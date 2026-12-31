"""Run-metrics rollups: per-agent and platform-wide aggregates computed on
read from the runs table. Portable (Python aggregation, no engine-specific
date math) and cheap at this scale; a bounded recent window caps the work."""
from collections import Counter, defaultdict
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import defer

from agentplatform.api.auth import READ_ROLES, require_role
from agentplatform.db import AgentDef, ACTIVE_STATES, Run, RunModelUsage, RunState, utcnow
from agentplatform.scheduler import as_utc

from agentplatform.api import schemas as S
router = APIRouter()


@router.get('/api/metrics/memory', dependencies=[Depends(require_role(*READ_ROLES))])
async def memory_calls(request: Request, agent: str | None = None,
                       run_id: str | None = None, limit: int = Query(100, ge=1, le=1000)):
    """Per-call memory telemetry; query text is private to its namespace.

    Admin sees all or filters explicitly. Agent readers see only their own
    queries, regardless of broader run-metadata access. Historical counts are
    null, not zero; hit counts do not measure applicability or successful use.
    """
    from agentplatform.db import ToolAudit
    own = getattr(request.state, 'api_key_agent', None)
    if not own and getattr(request.state, 'resolved_role', None) != 'admin':
        raise HTTPException(403, 'admin or owning namespace required for memory telemetry')
    if own and agent and own != agent:
        raise HTTPException(403, 'cross-namespace memory telemetry denied')
    stmt = select(ToolAudit).where(ToolAudit.tool == 'memory')
    if own or agent:
        stmt = stmt.where(ToolAudit.agent == (own or agent))
    if run_id:
        stmt = stmt.where(ToolAudit.run_id == run_id)
    async with request.app.state.session_factory() as s:
        rows = (await s.execute(stmt.order_by(ToolAudit.ts.desc(), ToolAudit.id.desc()).limit(limit))).scalars().all()
    return [{'id': r.id, 'ts': r.ts.isoformat(), 'agent': r.agent, 'run_id': r.run_id,
             'action': r.action, 'query': r.memory_query,
             'query_truncated': r.memory_query_truncated, 'mode': r.memory_mode,
             'result_count': r.memory_result_count, 'decision': r.decision,
             'latency_ms': r.latency_ms, 'details': r.memory_details} for r in rows]

# Cap how many recent runs a rollup scans, so metrics stay cheap as history grows.
_WINDOW = 5000
_SUCCESS = RunState.SUCCEEDED


def _duration(run: Run) -> float | None:
    s, f = as_utc(run.started_at), as_utc(run.finished_at)
    if s and f:
        return max(0.0, (f - s).total_seconds())
    return None


def _agg(runs: list[Run]) -> dict:
    by_state = Counter(r.state for r in runs)
    terminal = [r for r in runs if r.state not in ACTIVE_STATES]
    succeeded = by_state.get(_SUCCESS, 0)
    durations = [d for d in (_duration(r) for r in terminal) if d is not None]
    last = max((as_utc(r.created_at) for r in runs if r.created_at), default=None)
    return {
        "total": len(runs),
        "by_state": dict(by_state),
        "active": sum(by_state.get(s, 0) for s in ACTIVE_STATES),
        "succeeded": succeeded,
        "success_rate": round(succeeded / len(terminal), 4) if terminal else None,
        "tokens_in": sum(r.tokens_in or 0 for r in runs),
        "tokens_out": sum(r.tokens_out or 0 for r in runs),
        "tokens_cache_read": sum(r.tokens_cache_read or 0 for r in runs),
        "tokens_cache_creation": sum(r.tokens_cache_creation or 0 for r in runs),
        "tool_calls": sum(r.tool_calls or 0 for r in runs),
        "avg_duration_seconds": round(sum(durations) / len(durations), 2) if durations else None,
        "max_duration_seconds": round(max(durations), 2) if durations else None,
        "last_run_at": last.isoformat() if last else None,
    }


def _failure_streak(runs: list[Run]) -> int:
    """Consecutive most-recent terminal runs that did not succeed. Feeds the
    alerting hook (a run of failures on one agent)."""
    streak = 0
    for r in sorted(runs, key=lambda r: as_utc(r.created_at) or utcnow(), reverse=True):
        if r.state in ACTIVE_STATES or r.state == RunState.KILLED:
            continue  # stopped on purpose, as the village does to its planners
        if r.state == _SUCCESS:
            break
        streak += 1
    return streak


def _last_failure(runs: list[Run]):
    """When the newest terminal non-success run was created, or None. Lets the
    dashboard say how stale a failure streak is: a streak whose last failure
    predates the fix is history, not a live problem."""
    failed = [as_utc(r.created_at) for r in runs
              if r.state not in ACTIVE_STATES and r.state not in (_SUCCESS, RunState.KILLED) and r.created_at]
    return max(failed).isoformat() if failed else None


# Metrics read 5000 runs at a time: their big text/JSON columns (a whole agent
# definition per run, prompts, results) are never aggregated, and loading them
# OOMKilled the 256Mi dispatcher once the health checker called this (OPS-53).
_HEAVY_RUN_COLUMNS = (Run.definition_snapshot, Run.user_message, Run.prompt, Run.memory_query,
                      Run.error, Run.summary, Run.result, Run.permission_denials)


async def recent_runs(session_factory) -> list[Run]:
    async with session_factory() as s:
        return list((await s.execute(
            select(Run).options(*(defer(c, raiseload=True) for c in _HEAVY_RUN_COLUMNS))
            .where(Run.execution_location == "cluster").order_by(Run.created_at.desc()).limit(_WINDOW))).scalars())


@router.get("/api/metrics/overview", response_model=S.MetricsOverview, dependencies=[Depends(require_role(*READ_ROLES))])
async def overview(request: Request):
    runs = await recent_runs(request.app.state.session_factory)
    now = utcnow()
    day = [r for r in runs if r.created_at and as_utc(r.created_at) >= now - timedelta(days=1)]
    week = [r for r in runs if r.created_at and as_utc(r.created_at) >= now - timedelta(days=7)]
    out = _agg(runs)
    out["runs_24h"] = len(day)
    out["runs_7d"] = len(week)
    out["dlq"] = out["by_state"].get(RunState.DLQ, 0)
    out["window"] = _WINDOW
    from pathlib import Path
    from agentplatform.api.backups import backup_status
    out["backups"] = backup_status(Path(request.app.state.settings.backup_output_dir),
                                   now.timestamp())
    return out


@router.get("/api/metrics/models", response_model=list[S.ModelUsage], dependencies=[Depends(require_role(*READ_ROLES))])
async def by_model(request: Request, agent: str | None = None):
    """Token usage grouped by model, optionally filtered to one agent. Sorted by
    total tokens desc."""
    from sqlalchemy import func
    stmt = (select(RunModelUsage.model,
                   func.count(func.distinct(RunModelUsage.run_id)),
                   func.sum(RunModelUsage.tokens_in), func.sum(RunModelUsage.tokens_out),
                   func.sum(RunModelUsage.tokens_cache_read),
                   func.sum(RunModelUsage.tokens_cache_creation))
            .group_by(RunModelUsage.model))
    if agent:
        stmt = stmt.where(RunModelUsage.agent == agent)
    async with request.app.state.session_factory() as s:
        rows = (await s.execute(stmt)).all()
    out = [{"model": m, "runs": runs, "tokens_in": ti or 0, "tokens_out": to or 0,
            "tokens_cache_read": cr or 0, "tokens_cache_creation": cc or 0}
           for m, runs, ti, to, cr, cc in rows]
    out.sort(key=lambda r: r["tokens_in"] + r["tokens_out"], reverse=True)
    return out


@router.get("/api/metrics/durations", response_model=list[S.RunDurationPoint], dependencies=[Depends(require_role(*READ_ROLES))])
async def durations(request: Request, days: int = 14, agent: str | None = None):
    """Individual run durations over time — the seconds-per-run chart's data.
    Raw points rather than pre-bucketed averages: at this platform's volume a
    scatter of real runs is more informative, and the client can average.
    Bounded by a day window (clamped 1–90) and a hard row cap."""
    days = max(1, min(days, 90))
    cutoff = utcnow() - timedelta(days=days)
    stmt = (select(Run)
            .where(Run.execution_location == 'cluster', Run.finished_at.isnot(None), Run.started_at.isnot(None),
                   Run.finished_at >= cutoff)
            .order_by(Run.finished_at.desc()).limit(2000))
    if agent:
        stmt = stmt.where(Run.agent == agent)
    async with request.app.state.session_factory() as s:
        runs = list((await s.execute(stmt)).scalars())
    out = []
    for r in runs:
        d = _duration(r)
        if d is None:
            continue
        out.append({"run_id": r.id, "agent": r.agent, "state": r.state,
                    "finished_at": as_utc(r.finished_at).isoformat(),
                    "seconds": round(d, 2)})
    out.reverse()   # chronological for plotting
    return out


def agent_rows(runs: list[Run], enabled: dict[str, bool]) -> list[dict]:
    buckets: dict[str, list[Run]] = defaultdict(list)
    for r in runs:
        buckets[r.agent].append(r)
    rows = []
    for agent, agent_runs in buckets.items():
        row = _agg(agent_runs)
        row["agent"] = agent
        row["enabled"] = bool(enabled.get(agent, False))
        row["failure_streak"] = _failure_streak(agent_runs)
        row["last_failed_at"] = _last_failure(agent_runs)
        rows.append(row)
    rows.sort(key=lambda r: r["total"], reverse=True)
    return rows


@router.get("/api/metrics/agents", response_model=list[S.AgentMetrics], dependencies=[Depends(require_role(*READ_ROLES))])
async def per_agent(request: Request):
    sf = request.app.state.session_factory
    runs = await recent_runs(sf)
    async with sf() as session:
        enabled = dict((await session.execute(select(AgentDef.name, AgentDef.enabled))).all())
    return agent_rows(runs, enabled)


@router.get("/api/metrics/tools", response_model=list[S.ToolMetrics], dependencies=[Depends(require_role(*READ_ROLES))])
async def metrics_tools(request: Request, hours: int = 24):
    return await tool_rows(request.app.state.session_factory, hours)


async def tool_rows(session_factory, hours: int = 24) -> list[dict]:
    """Per-tool call aggregates from the audit trail (docs/design/13 E):
    volumes, denials, errors, latency — what health-monitor watches for
    denial spikes and what the Reporting page charts."""
    from sqlalchemy import case, func
    from agentplatform.db import ToolAudit
    hours = max(1, min(int(hours), 24 * 14))
    cutoff = utcnow() - timedelta(hours=hours)
    stmt = (select(ToolAudit.tool,
                   func.count().label("calls"),
                   func.sum(case((ToolAudit.decision.like("deny%"), 1), else_=0)).label("denials"),
                   func.sum(case((ToolAudit.decision.like("error%"), 1), else_=0)).label("errors"),
                   func.avg(ToolAudit.latency_ms).label("avg_latency_ms"))
            .where(ToolAudit.ts >= cutoff).group_by(ToolAudit.tool)
            .order_by(func.count().desc()))
    async with session_factory() as s:
        rows = (await s.execute(stmt)).all()
        # Give the health worker enough evidence to distinguish a broken
        # scheduled reader from correctly rejected unauthenticated traffic.
        # Five newest denials per tool, same window as the aggregate. Never
        # expose arguments, their digests, credentials or result content.
        ranked = (select(ToolAudit.tool, ToolAudit.ts, ToolAudit.agent,
                         ToolAudit.run_id, ToolAudit.action, ToolAudit.decision,
                         func.row_number().over(partition_by=ToolAudit.tool,
                             order_by=ToolAudit.ts.desc()).label("rank"))
                  .where(ToolAudit.ts >= cutoff,
                         ToolAudit.decision.like("deny%"))).subquery()
        samples = (await s.execute(select(ranked).where(ranked.c.rank <= 5)
                                  .order_by(ranked.c.ts.desc()))).all()
        calls = (select(ToolAudit.tool, ToolAudit.ts, ToolAudit.agent,
                        ToolAudit.run_id, ToolAudit.action, ToolAudit.decision,
                        func.row_number().over(partition_by=ToolAudit.tool,
                            order_by=ToolAudit.ts.desc()).label("rank"))
                 .where(ToolAudit.ts >= cutoff,
                        ToolAudit.tool.in_(CALLER_VISIBLE_TOOLS))).subquery()
        call_samples = (await s.execute(select(calls).where(calls.c.rank <= 20)
                                       .order_by(calls.c.ts.desc()))).all()
    def sample_of(sample):
        return {"ts": as_utc(sample.ts).isoformat() if sample.ts else None,
                "agent": sample.agent, "run_id": sample.run_id,
                "action": sample.action, "decision": sample.decision}
    by_tool, calls_by_tool = defaultdict(list), defaultdict(list)
    for sample in samples:
        by_tool[sample.tool].append(sample_of(sample))
    for sample in call_samples:
        calls_by_tool[sample.tool].append(sample_of(sample))
    return [{"tool": r.tool, "calls": int(r.calls or 0),
             "denials": int(r.denials or 0), "errors": int(r.errors or 0),
             "avg_latency_ms": round(float(r.avg_latency_ms or 0), 1),
             "recent_denials": by_tool[r.tool],
             "recent_calls": calls_by_tool[r.tool]}
            for r in rows]


# Tools that change what an agent is or may do. Their newest calls are listed
# with caller and action, not just counted, so the security watch can say who
# changed a definition (Pai's standing ask since 2026-11-24).
CALLER_VISIBLE_TOOLS = ("agents_edit", "agents_grant", "agent_self")
