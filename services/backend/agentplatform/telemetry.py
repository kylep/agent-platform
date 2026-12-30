"""Agent-run telemetry for New Relic: what happened, never what was said.

Each finished run becomes one trace (the run, its time in the queue, and its
platform tool calls) plus queryable events. An agent that invokes another shares
its trace, so a chain reads as one picture.

Everything sent is readable by the persona agents and leaves the network, so
content never enters this module: queries name their columns and leave out
prompts, replies, summaries, tool arguments and results. Run errors are read
only to pick a `failure_kind`. Every string passes `label`, which cannot carry
a sentence."""
import asyncio
import logging
import re
from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import func, select

from agentplatform.db import ACTIVE_STATES, Run, RunModelUsage, RunState, SecretMeta, ToolAudit
from agentplatform.events import (
    TOPIC_ARTIFACTS_EVENTS, TOPIC_DEAD_LETTER, TOPIC_QUOTA_EVENTS,
    TOPIC_RELAY_INVOCATIONS, TOPIC_RUN_DLQ, TOPIC_RUN_EVENTS, TOPIC_TICKETS_EVENTS,
    TOPIC_TOOL_AUDIT, TOPIC_UI_DESIGNER_EVENTS, TOPIC_WIKI_EVENTS,
    TOPIC_WORKBENCH_EVENTS)

log = logging.getLogger("telemetry")

TOPICS = (
    TOPIC_RUN_EVENTS, TOPIC_RUN_DLQ, TOPIC_TOOL_AUDIT, TOPIC_QUOTA_EVENTS,
    TOPIC_RELAY_INVOCATIONS, TOPIC_TICKETS_EVENTS, TOPIC_WIKI_EVENTS,
    TOPIC_ARTIFACTS_EVENTS, TOPIC_WORKBENCH_EVENTS, TOPIC_UI_DESIGNER_EVENTS,
    TOPIC_DEAD_LETTER)

# Fields of a platform event worth grouping by. Anything else in the payload,
# titles and text included, is ignored.
EVENT_FIELDS = ("agent", "action", "event", "kind", "decision", "reason",
                "state", "status", "provider", "source_topic", "tool")

_LABEL = re.compile(r"[\w.:/@+-]{1,64}")
_TRACE_ID = re.compile(r"[0-9a-f]{32}")

_FAILURE_KINDS = (
    ("quota", r"quota|rate.?limit|session limit|usage limit|overloaded"),
    ("timeout", r"time[d ]?.?out|deadline"),
    ("out_of_memory", r"oom|out of memory"),
    ("auth", r"credential|unauthori[sz]ed|forbidden|authenticat|expired token|\b40[13]\b"),
    ("not_ready", r"not ready|blocked|missing secret|readiness"),
    ("image", r"image ?pull|errimage"),
    ("network", r"connect|unreachable|dns|resolve"),
)


def label(value) -> str | None:
    """A value safe to send: short and without spaces, or the word "other"."""
    if value is None or value == "":
        return None
    text = str(value)
    return text if _LABEL.fullmatch(text) else "other"


def failure_kind(state: str, error: str | None) -> str | None:
    if state == RunState.SUCCEEDED:
        return None
    if not error:
        return "no_detail"
    for kind, pattern in _FAILURE_KINDS:
        if re.search(pattern, error, re.IGNORECASE):
            return kind
    return "other"


def _aware(ts: datetime | None) -> datetime | None:
    return ts.replace(tzinfo=timezone.utc) if ts is not None and ts.tzinfo is None else ts


def _seconds(start, end) -> float | None:
    return round((end - start).total_seconds(), 3) if start and end else None


def _clean(fields: dict) -> dict:
    return {k: v for k, v in fields.items() if v is not None}


def _event(event_type: str, ts: datetime | None, fields: dict) -> dict:
    ts = ts or datetime.now(timezone.utc)
    return {"eventType": event_type, "timestamp": int(ts.timestamp() * 1000), **_clean(fields)}


def tool_call_event(call: dict, ts: datetime | None = None) -> dict:
    decision = str(call.get("decision") or "unknown")
    outcome, _, reason = decision.partition(":")
    return _event("AgentToolCall", ts, {
        "agent": label(call.get("agent")), "tool": label(call.get("tool")),
        "action": label(call.get("action")), "outcome": label(outcome),
        "reason": label(reason.strip()), "run_id": label(call.get("run_id")),
        "latency_ms": int(call.get("latency_ms") or 0),
        "result_bytes": int(call.get("result_bytes") or 0),
    })


def platform_event(topic: str, envelope: dict, data: dict) -> dict:
    fields = {f: label(data.get(f)) for f in EVENT_FIELDS}
    return _event("AgentPlatformEvent", None,
                  {**fields, "topic": topic, "type": label(envelope.get("type"))})


def quota_event(data: dict) -> dict:
    def used(window):
        return (data.get(window) or {}).get("utilization")
    return _event("AgentQuota", None, {
        "provider": label(data.get("provider")), "status": label(data.get("status")),
        "five_hour_utilization": used("five_hour"),
        "seven_day_utilization": used("seven_day"),
        "stale": str(bool(data.get("stale"))).lower(),
    })


def run_events(run: dict, usage: list[dict]) -> list[dict]:
    created, started, finished = (_aware(run[k]) for k in ("created_at", "started_at", "finished_at"))
    base = {"run_id": run["id"], "agent": label(run["agent"])}
    events = [_event("AgentRun", finished, {
        **base, "root_run_id": run["root_id"], "parent_run_id": run["parent_run_id"],
        "depth": run["depth"], "state": label(run["state"]),
        "failure_kind": failure_kind(run["state"], run["error"]),
        "model": label(run["model"]), "runtime": label(run["runtime"]),
        "trigger": label(run["trigger"]), "location": label(run["execution_location"]),
        "fallback_used": str(bool(run["fallback_used"])).lower(),
        "authority_lost_reason": label(run["authority_lost_reason"]),
        "exit_code": run["exit_code"], "agent_version": run["agent_version"],
        "queue_seconds": _seconds(created, started),
        "run_seconds": _seconds(started, finished),
        "total_seconds": _seconds(created, finished),
        "tokens_in": run["tokens_in"], "tokens_out": run["tokens_out"],
        "tokens_cache_read": run["tokens_cache_read"],
        "tokens_cache_creation": run["tokens_cache_creation"],
        "tool_calls": run["tool_calls"],
        "permission_denials": len(run["permission_denials"] or []),
        "from_ticket": str(bool(run["ticket_id"])).lower(),
        "from_conversation": str(bool(run["conversation_id"])).lower(),
    })]
    events += [_event("AgentModelUsage", finished, {
        **base, "model": label(u["model"]), "tokens_in": u["tokens_in"],
        "tokens_out": u["tokens_out"], "tokens_cache_read": u["tokens_cache_read"],
        "tokens_cache_creation": u["tokens_cache_creation"],
    }) for u in usage]
    return events


def _attributes(fields: dict) -> list[dict]:
    def value(v):
        if isinstance(v, bool):
            return {"boolValue": v}
        if isinstance(v, int):
            return {"intValue": str(v)}
        return {"doubleValue": v} if isinstance(v, float) else {"stringValue": v}
    return [{"key": k, "value": value(v)} for k, v in _clean(fields).items()]


def _nanos(ts: datetime) -> str:
    return str(int(ts.timestamp() * 1_000_000) * 1000)


def run_trace(run: dict, calls: list[dict]) -> dict | None:
    """The run as an OTLP trace, or None when its ids or times can't make one.
    Run ids are 32 hex characters, which is exactly a trace id."""
    created, started, finished = (_aware(run[k]) for k in ("created_at", "started_at", "finished_at"))
    if not (created and finished and _TRACE_ID.fullmatch(run["id"]) and _TRACE_ID.fullmatch(run["root_id"])):
        return None
    failed = run["state"] != RunState.SUCCEEDED
    span_id, agent = run["id"][:16], label(run["agent"]) or "unknown"

    def span(sid, parent, name, kind, start, end, error, fields):
        return _clean({
            "traceId": run["root_id"], "spanId": sid, "parentSpanId": parent,
            "name": name, "kind": kind,
            "startTimeUnixNano": _nanos(start), "endTimeUnixNano": _nanos(max(start, end)),
            "status": {"code": 2 if error else 1}, "attributes": _attributes(fields)})

    spans = [span(span_id, run["parent_run_id"][:16] if run["parent_run_id"] else None,
                  f"run {agent}", 2, created, finished, failed, {
        "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": agent,
        "gen_ai.request.model": label(run["model"]),
        "gen_ai.usage.input_tokens": run["tokens_in"],
        "gen_ai.usage.output_tokens": run["tokens_out"],
        "run_id": run["id"], "run_state": label(run["state"]),
        "trigger": label(run["trigger"]), "runtime": label(run["runtime"]),
        "failure_kind": failure_kind(run["state"], run["error"])})]
    if started:
        spans.append(span(run["id"][16:], span_id, "queued", 1, created, started, False, {}))
    for call in calls:
        end = _aware(call["ts"])
        start = max(created, end - timedelta(milliseconds=call["latency_ms"] or 0))
        tool, action = label(call["tool"]), label(call["action"])
        outcome = str(call["decision"] or "").partition(":")[0]
        spans.append(span(call["id"][:16], span_id, f"{tool}.{action}" if action else str(tool),
                          3, start, end, outcome != "allow", {
            "gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": tool,
            "action": action, "outcome": label(outcome),
            "result_bytes": call["result_bytes"]}))
    return {"resourceSpans": [{
        "resource": {"attributes": _attributes({
            "service.name": f"agent-{agent}", "service.namespace": "agent-platform"})},
        "scopeSpans": [{"scope": {"name": "agentplatform.telemetry"}, "spans": spans}]}]}


RUN_COLUMNS = [getattr(Run, c) for c in (
    "id", "agent", "execution_location", "runtime", "fallback_used", "model",
    "agent_version", "trigger", "parent_run_id", "depth", "conversation_id",
    "ticket_id", "state", "created_at", "started_at", "finished_at", "exit_code",
    "error", "tokens_in", "tokens_out", "tokens_cache_read", "tokens_cache_creation",
    "tool_calls", "permission_denials", "authority_lost_reason")]
CALL_COLUMNS = [getattr(ToolAudit, c) for c in (
    "id", "ts", "tool", "action", "decision", "latency_ms", "result_bytes")]
USAGE_COLUMNS = [getattr(RunModelUsage, c) for c in (
    "model", "tokens_in", "tokens_out", "tokens_cache_read", "tokens_cache_creation")]


class NewRelic:
    """Sends to New Relic. Telemetry is worth a few retries and never worth
    blocking on: after those it is dropped with a warning."""

    def __init__(self, license_key: str, account_id: str, client: httpx.AsyncClient | None = None,
                 retry_seconds: float = 2.0):
        self._events_url = f"https://insights-collector.newrelic.com/v1/accounts/{account_id}/events"
        self._traces_url = "https://otlp.nr-data.net/v1/traces"
        self._headers = {"Api-Key": license_key}
        self._client = client or httpx.AsyncClient(timeout=15)
        self._retry = retry_seconds

    async def events(self, events: list[dict]) -> bool:
        return await self._post(self._events_url, events) if events else True

    async def trace(self, trace: dict | None) -> bool:
        return await self._post(self._traces_url, trace) if trace else True

    async def _post(self, url: str, body) -> bool:
        problem = "?"
        for attempt in range(5):
            try:
                r = await self._client.post(url, json=body, headers=self._headers)
                if r.is_success:
                    return True
                problem = f"HTTP {r.status_code}"
                if r.status_code < 500 and r.status_code not in (408, 429):
                    break
            except httpx.HTTPError as e:
                problem = type(e).__name__
            await asyncio.sleep(self._retry * 2 ** attempt)
        log.warning("telemetry dropped: %s from %s", problem, httpx.URL(url).host)
        return False

    async def close(self) -> None:
        await self._client.aclose()


class Telemetry:
    def __init__(self, session_factory, sink: NewRelic, *, settle_seconds: float = 10.0):
        self.sf = session_factory
        self.sink = sink
        # The recorder and the audit ingestor learn of a finished run from Kafka
        # at the same moment we do; this lets their rows land first.
        self._settle = settle_seconds

    async def handle(self, topic: str, envelope: dict, data: dict) -> None:
        if topic == TOPIC_TOOL_AUDIT:
            await self.sink.events([tool_call_event(data)])
        elif topic == TOPIC_QUOTA_EVENTS:
            await self.sink.events([quota_event(data)])
        else:
            await self.sink.events([platform_event(topic, envelope, data)])
        if topic == TOPIC_RUN_DLQ or (topic == TOPIC_RUN_EVENTS and data.get("state") not in ACTIVE_STATES):
            run_id = data.get("run_id") or envelope.get("key")
            if run_id:
                await self.export_run(str(run_id))

    async def export_run(self, run_id: str) -> bool:
        for _ in range(4):
            await asyncio.sleep(self._settle)
            loaded = await self._load(run_id)
            if loaded is None:
                return False
            run, calls, usage = loaded
            if run["state"] not in ACTIVE_STATES and run["finished_at"]:
                await self.sink.events(run_events(run, usage))
                await self.sink.trace(run_trace(run, calls))
                return True
        log.warning("run %s never settled; not exported", run_id)
        return False

    async def _load(self, run_id: str):
        async with self.sf() as s:
            row = (await s.execute(select(*RUN_COLUMNS).where(Run.id == run_id))).mappings().first()
            if row is None:
                return None
            run = dict(row)
            run["root_id"], parent = run["id"], run["parent_run_id"]
            for _ in range(32):  # chains are depth-limited; this only stops a cycle
                if not parent:
                    break
                run["root_id"] = parent
                parent = (await s.execute(select(Run.parent_run_id).where(Run.id == parent))).scalar()
            calls = (await s.execute(select(*CALL_COLUMNS).where(ToolAudit.run_id == run_id)
                                     .order_by(ToolAudit.ts).limit(500))).mappings().all()
            usage = (await s.execute(select(*USAGE_COLUMNS).where(RunModelUsage.run_id == run_id))).mappings().all()
            return run, [dict(c) for c in calls], [dict(u) for u in usage]

    async def backfill(self, hours: int) -> int:
        """Send runs that finished before this service first started."""
        since = datetime.now(timezone.utc) - timedelta(hours=hours)
        async with self.sf() as s:
            ids = (await s.execute(select(Run.id).where(
                Run.finished_at > since, Run.state.not_in(ACTIVE_STATES))
                .order_by(Run.finished_at))).scalars().all()
        self._settle = 0
        return sum([await self.export_run(i) for i in ids])

    async def gauges(self) -> dict:
        """How busy the platform is right now."""
        async with self.sf() as s:
            counts = dict((await s.execute(select(Run.state, func.count()).where(
                Run.state.in_(ACTIVE_STATES)).group_by(Run.state))).all())
            oldest = _aware((await s.execute(select(func.min(Run.created_at)).where(
                Run.state == RunState.QUEUED))).scalar())
        return _event("AgentPlatformStatus", None, {
            **{f"runs_{state}": counts.get(state, 0) for state in map(str, ACTIVE_STATES)},
            "oldest_queued_seconds": _seconds(oldest, datetime.now(timezone.utc)) or 0.0})

    async def credentials(self) -> list[dict]:
        """Each credential's name and last check result, never its value."""
        async with self.sf() as s:
            rows = (await s.execute(select(SecretMeta.name, SecretMeta.status))).all()
        return [_event("AgentCredential", None, {"name": label(name), "status": label(status)})
                for name, status in rows]


# The API's own consumers get a new group per pod and read only new messages, so
# their leftover groups would look like endless backlog.
_PER_POD_GROUP = re.compile(r"^api-|^repair-check-")


async def kafka_lag(bootstrap: str) -> list[dict]:
    """Messages each service has yet to handle, summed over its topics."""
    from aiokafka import AIOKafkaConsumer
    from aiokafka.admin import AIOKafkaAdminClient

    admin = AIOKafkaAdminClient(bootstrap_servers=bootstrap)
    consumer = AIOKafkaConsumer(bootstrap_servers=bootstrap, enable_auto_commit=False)
    await admin.start()
    try:
        await consumer.start()
        try:
            groups = [g[0] for g in await admin.list_consumer_groups() if not _PER_POD_GROUP.match(g[0])]
            events = []
            for group in groups:
                committed = {tp: m.offset for tp, m in
                             (await admin.list_consumer_group_offsets(group)).items() if m.offset >= 0}
                ends = await consumer.end_offsets(list(committed)) if committed else {}
                lag = sum(max(0, ends[tp] - offset) for tp, offset in committed.items())
                events.append(_event("AgentKafkaLag", None, {"consumer_group": label(group), "lag": lag}))
            return events
        finally:
            await consumer.stop()
    finally:
        await admin.close()
