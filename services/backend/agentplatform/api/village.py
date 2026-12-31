"""The village spectator API (GEN-11, plan 2026-11-27-village-game §9, §10.5, §11).

Read-only over the engine's `village_*` tables. The engine is the single writer
of world state, so nothing here writes a world table. The admin controls
write only `village_sessions` rows, which the engine's clock acts on: Start
test inserts a `kind=test, state=scheduled` row (the clock opens it within
seconds), Stop pulls `planned_end` in so the clock runs the T-3 walk and the
T-0 freeze (plan §4).

Every serializer is an allowlist. `village_notes`, `village_knowledge`,
planner briefs and `wait` deltas are never selected. "How I play" sections
appear in exactly one place, Kyle's Changes list (`/api/village/changes`,
§9: the section diff is what he reviews before an undo); every other route
and the stream leave them out, and snapshot state is filtered by key allowlist plus a recursive private-name
deny list, so a field the engine adds later cannot leak by accident.

The live stream follows the durable `village_events` rows (Postgres is the
source of truth, plan §11) and passes on the engine's 2 Hz `village.frames`
from memory, with the latest snapshot's positions as the fallback."""
import asyncio
import importlib
from collections import deque
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from datetime import date, timedelta

from pydantic import BaseModel, Field
from sqlalchemy import select

from agentplatform.api import relay as relay_api
from agentplatform.api.auth import require_role, still_signed_in, stream_cookie
from agentplatform.events import TOPIC_VILLAGE_FRAMES, consume_forever
from agentplatform.db import (AgentDef, VillageConfig, VillageEvent, VillagePlannerCycle,
                              VillagePromptChange, VillageRun, VillageSession, VillageSnapshot,
                              VillageViewerSettings, utcnow)
from agentplatform.village import contract, glue, mapdata, recap, selfevo
from agentplatform.village.clock import local_day

router = APIRouter(tags=["village"])

ADMIN = require_role()  # no roles listed: admin only (the console's Gate)
VILLAGE_TOOL = "mcp__platform__village"

EVENT_PAGE = 200
STREAM_POLL_S = 1.0       # Postgres: new event rows, the session
FRAME_EVERY_S = 2.0       # Postgres: the snapshot the frames fall back to
FRAME_CHECK_S = 0.1       # memory only: engine frames waiting to be sent
SNAPSHOT_LEAD_TICKS = int(FRAME_EVERY_S * contract.TICK_HZ)

# Snapshot state keys a spectator may see, and names that are private wherever
# they appear in the tree.
SNAPSHOT_KEYS = ("tick", "time", "map", "characters", "residents", "objects", "projects",
                 "sources", "piles", "weather", "pond", "path_wear", "places",
                 "loose", "paths", "bridge", "broken_tools", "show")
PRIVATE_KEYS = frozenset({
    "notes", "note", "knowledge", "brief", "persona_brief", "wait_delta", "delta",
    "section", "section_before", "section_after", "how_i_play", "play_section",
    "prompt", "private", "memory", "mark_sentence",
    # sealed off events by village/social.py; listed again as defence in depth
    "claim", "witnesses",
})
MAX_PUBLIC_STEPS = 5
# The fixed base map (one letter per tile, row by row) so the Live page can
# draw the pond, woods and stream. Static and public: it never changes.
TERRAIN = ["".join(mapdata.base_terrain(x, y) for x in range(contract.MAP_W))
           for y in range(contract.MAP_H)]


def _iso(value) -> str | None:
    return value.isoformat() if value is not None else None


def _scrub(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _scrub(v) for k, v in value.items() if k not in PRIVATE_KEYS}
    if isinstance(value, list):
        return [_scrub(v) for v in value]
    return value


def _public_state(state: dict[str, Any]) -> dict[str, Any]:
    if "actors" in state:                  # the engine's World snapshot (village/world.py)
        state = glue.public_view(state)
    out = {k: _scrub(state[k]) for k in SNAPSHOT_KEYS if k in state}
    chars = out.get("characters")
    items = chars.values() if isinstance(chars, dict) else (chars or [])
    for ch in items:
        if isinstance(ch, dict):
            for key in ("steps", "queue"):
                if isinstance(ch.get(key), list):
                    ch[key] = ch[key][:MAX_PUBLIC_STEPS]
    return out


def session_out(row: VillageSession) -> dict[str, Any]:
    return {"id": row.id, "day": row.day, "kind": row.kind, "state": row.state,
            "length_min": row.length_min, "planned_start": _iso(row.planned_start),
            "planned_end": _iso(row.planned_end), "started_at": _iso(row.started_at),
            "ended_at": _iso(row.ended_at), "end_reason": row.end_reason,
            "quota_at_start": row.quota_at_start, "quota_reason": row.quota_reason}


def event_out(row: VillageEvent) -> dict[str, Any]:
    return {"seq": row.seq, "session_id": row.session_id, "tick": row.tick,
            "kind": row.kind, "actor": row.actor, "subjects": row.subjects or [],
            "public_text": row.public_text, "data": _scrub(row.data or {}),
            "superseded": bool(row.superseded), "at": _iso(row.created_at)}


def run_out(row: VillageRun) -> dict[str, Any]:
    return {"id": row.id, "session_id": row.session_id, "persona": row.persona,
            "role": row.role, "run_id": row.run_id, "slot": row.slot,
            "attempt": row.attempt, "state": row.state, "reason": row.reason,
            "launched_at": _iso(row.launched_at), "finished_at": _iso(row.finished_at)}


def cycle_out(row: VillagePlannerCycle) -> dict[str, Any]:
    """Metadata only (§10.5): never the wait delta or the ops themselves."""
    return {"persona": row.persona, "run_id": row.run_id, "wake_reason": row.wake_reason,
            "think_ms": row.think_ms, "ops_applied": row.ops_applied,
            "ops_refused": len(row.ops_refused or []),
            "wait_returned_at": _iso(row.wait_returned_at), "edit_at": _iso(row.edit_at)}


async def _current_session(s, session_id: str | None = None) -> VillageSession | None:
    if session_id:
        return await s.get(VillageSession, session_id)
    live = (await s.execute(select(VillageSession).where(
        VillageSession.state.in_(("live", "closing")))
        .order_by(VillageSession.created_at.desc()).limit(1))).scalar_one_or_none()
    if live is not None:
        return live
    return (await s.execute(select(VillageSession)
                            .order_by(VillageSession.created_at.desc()).limit(1))).scalar_one_or_none()


async def _latest_snapshot(s, session_id: str) -> VillageSnapshot | None:
    return (await s.execute(select(VillageSnapshot)
                            .where(VillageSnapshot.session_id == session_id)
                            .order_by(VillageSnapshot.tick.desc(),
                                      VillageSnapshot.created_at.desc()).limit(1))).scalar_one_or_none()


async def _last_seq(s, session_id: str) -> int:
    row = (await s.execute(select(VillageEvent.seq).where(VillageEvent.session_id == session_id)
                           .order_by(VillageEvent.seq.desc()).limit(1))).scalar_one_or_none()
    return int(row or 0)


async def _rules(s) -> dict[str, Any]:
    row = await s.get(VillageConfig, 1)
    return contract.merged_rules(row.rules if row else None)


def _snapshot_out(snap: VillageSnapshot | None) -> dict[str, Any] | None:
    if snap is None:
        return None
    return {"tick": snap.tick, "kind": snap.kind, "state_hash": snap.state_hash,
            "last_applied_seq": snap.last_applied_seq, "at": _iso(snap.created_at),
            "state": _public_state(snap.state or {})}


@router.get("/api/village/state")
async def get_state(request: Request, session_id: str | None = None, terrain: bool = True,
                    caller: str = Depends(ADMIN)):
    """What a late joiner needs first: the session, the latest snapshot, the
    newest event seq (the SSE cursor) and the public rules."""
    async with request.app.state.session_factory() as s:
        sess = await _current_session(s, session_id)
        rules = await _rules(s)
        public_rules = {k: rules[k] for k in ("spectator_queue_visibility", "players",
                                              "session_start_local", "session_tz")}
        if sess is None:
            return {"session": None, "snapshot": None, "last_seq": 0, "rules": public_rules,
                    "terrain": TERRAIN if terrain else None, "now": _iso(utcnow())}
        snap = _snapshot_out(await _latest_snapshot(s, sess.id))
        frames = _frames(request)
        live = frames.get(sess.id) if frames else None
        if snap is not None and live is not None and live["tick"] > snap["tick"]:
            snap = {**snap, "frame_tick": live["tick"], "state": _overlay(snap["state"], live)}
        return {"session": session_out(sess),
                "snapshot": snap,
                "last_seq": await _last_seq(s, sess.id), "rules": public_rules,
                "terrain": TERRAIN if terrain else None, "now": _iso(utcnow())}


@router.get("/api/village/events")
async def list_events(request: Request, session_id: str | None = None, after: int = 0,
                      limit: int = 100, caller: str = Depends(ADMIN)):
    limit = max(1, min(limit, EVENT_PAGE))
    async with request.app.state.session_factory() as s:
        sess = await _current_session(s, session_id)
        if sess is None:
            return {"events": [], "last_seq": after}
        rows = (await s.execute(select(VillageEvent)
                                .where(VillageEvent.session_id == sess.id,
                                       VillageEvent.seq > after)
                                .order_by(VillageEvent.seq).limit(limit))).scalars().all()
    events = [event_out(r) for r in rows]
    return {"session_id": sess.id, "events": events,
            "last_seq": events[-1]["seq"] if events else after}


@router.get("/api/village/sessions")
async def list_sessions(request: Request, limit: int = 30, caller: str = Depends(ADMIN)):
    async with request.app.state.session_factory() as s:
        rows = (await s.execute(select(VillageSession)
                                .order_by(VillageSession.created_at.desc())
                                .limit(max(1, min(limit, 100))))).scalars().all()
    return {"sessions": [session_out(r) for r in rows]}


@router.get("/api/village/admin")
async def admin_strip(request: Request, caller: str = Depends(ADMIN)):
    """Session state, planner/reflection runs and per-persona think stats."""
    async with request.app.state.session_factory() as s:
        sess = await _current_session(s)
        if sess is None:
            return {"session": None, "runs": [], "personas": {}, "recent_cycles": []}
        runs = (await s.execute(select(VillageRun).where(VillageRun.session_id == sess.id)
                                .order_by(VillageRun.launched_at))).scalars().all()
        cycles = (await s.execute(select(VillagePlannerCycle)
                                  .where(VillagePlannerCycle.session_id == sess.id)
                                  .order_by(VillagePlannerCycle.wait_returned_at))).scalars().all()
    personas: dict[str, dict[str, Any]] = {}
    for c in cycles:
        p = personas.setdefault(c.persona, {"think_ms": [], "last_wait": None, "cycles": 0,
                                            "waits": 0})
        # Every wait is a row (edit_at None until an edit answers it); an edit adds its own.
        if c.edit_at is None:
            p["waits"] += 1
        else:
            p["cycles"] += 1
        if c.think_ms is not None:
            p["think_ms"].append(c.think_ms)
        p["last_wait"] = _iso(c.wait_returned_at)
    for p in personas.values():
        ms = sorted(p.pop("think_ms"))
        p["think_ms_p50"] = ms[len(ms) // 2] if ms else None
    return {"session": session_out(sess), "runs": [run_out(r) for r in runs],
            "personas": personas,
            "recent_cycles": [cycle_out(c) for c in cycles if c.edit_at is not None][-20:]}


class ConfigBody(BaseModel):
    rules: dict[str, Any]


@router.get("/api/village/config")
async def get_config(request: Request, caller: str = Depends(ADMIN)):
    async with request.app.state.session_factory() as s:
        return {"rules": await _rules(s),
                "choices": {k: list(v) for k, v in contract.RULE_CHOICES.items()}}


async def _check_players(s, value: Any, global_concurrency: int) -> None:
    """422 unless `value` is a list the village can actually run: names the
    world seats (world.seat_players), no more than the run budget leaves a
    look-back place for (one planner each), and each an existing, non-system
    agent that already holds the village tool (grant first, then configure)."""
    from agentplatform.village.prompts import PERSONA_RE
    from agentplatform.village.reflection import max_players
    if not (isinstance(value, list) and value and len(set(map(str, value))) == len(value)
            and all(isinstance(p, str) and PERSONA_RE.match(p) for p in value)):
        raise HTTPException(422, "players must be distinct lowercase agent names")
    room = max_players(global_concurrency)
    if len(value) > room:
        raise HTTPException(422, f"at most {room} players fit AP_GLOBAL_CONCURRENCY="
                                 f"{global_concurrency} (one planner each, plus a look-back place)")
    for name in value:
        row = await s.get(AgentDef, name)
        if row is None:
            raise HTTPException(422, f"no agent called {name!r}")
        if row.system:
            raise HTTPException(422, f"{name!r} is a system agent")
        if VILLAGE_TOOL not in (row.platform_tools or []):
            raise HTTPException(422, f"{name!r} does not hold {VILLAGE_TOOL}; grant it first")


@router.put("/api/village/config")
async def put_config(body: ConfigBody, request: Request, caller: str = Depends(ADMIN)):
    """Merge keys into the config row. Unknown keys and values outside a
    rule's closed choices are refused."""
    for key, value in body.rules.items():
        if key not in contract.DEFAULT_RULES:
            raise HTTPException(422, f"unknown rule {key!r}")
        choices = contract.RULE_CHOICES.get(key)
        if choices is not None and value not in choices:
            raise HTTPException(422, f"{key} must be one of {list(choices)}")
    async with request.app.state.session_factory() as s:
        if "players" in body.rules:
            await _check_players(s, body.rules["players"], request.app.state.settings.global_concurrency)
        row = await s.get(VillageConfig, 1)
        if row is None:
            row = VillageConfig(id=1, rules={})
            s.add(row)
        row.rules = {**(row.rules or {}), **body.rules}
        row.updated_by = caller
        await s.commit()
        return {"rules": contract.merged_rules(row.rules)}


OPEN_STATES = ("scheduled", "live", "closing")


class QuotaOverride(BaseModel):
    """Simulated utilization fractions for the start gate (L9): each stands in
    for the stored Claude snapshot's value; a key left out keeps the real one."""
    model_config = {"extra": "forbid"}
    seven_day: float | None = Field(None, ge=0, le=1)
    five_hour: float | None = Field(None, ge=0, le=1)


class TestSessionBody(BaseModel):
    length_min: int = Field(8, ge=1, le=60)
    # Test sessions skip the quota gates unless asked not to (§4: honoured only
    # for tests). Left unset it is true, unless `quota_override` is given:
    # simulated numbers mean "run the gates on these".
    override: bool | None = None
    quota_override: QuotaOverride | None = None

    def quota_at_start(self, caller: str) -> dict[str, Any]:
        numbers = (self.quota_override.model_dump(exclude_none=True)
                   if self.quota_override is not None else {})
        if numbers and self.override:
            raise HTTPException(422, "override skips the gates; quota_override feeds them: pick one")
        out: dict[str, Any] = {"override": not numbers if self.override is None else self.override,
                               "by": caller}
        if numbers:
            out["quota_override"] = numbers
        return out


@router.post("/api/village/sessions/test")
async def start_test_session(request: Request, body: TestSessionBody | None = None,
                             caller: str = Depends(ADMIN)):
    body = body or TestSessionBody()
    quota_at_start = body.quota_at_start(caller)
    async with request.app.state.session_factory() as s:
        busy = (await s.execute(select(VillageSession).where(
            VillageSession.state.in_(OPEN_STATES)).limit(1))).scalar_one_or_none()
        if busy is not None:
            raise HTTPException(409, f"a session is already {busy.state}")
        rules = await _rules(s)
        row = VillageSession(day=local_day(utcnow(), rules).isoformat(), kind="test",
                             state="scheduled", length_min=body.length_min,
                             quota_at_start=quota_at_start)
        s.add(row)
        await s.commit()
        return session_out(row)


@router.post("/api/village/sessions/{session_id}/stop")
async def stop_session(session_id: str, request: Request, caller: str = Depends(ADMIN)):
    async with request.app.state.session_factory() as s:
        row = await s.get(VillageSession, session_id)
        if row is None:
            raise HTTPException(404, "no such session")
        if row.state not in OPEN_STATES:
            raise HTTPException(409, f"the session is already {row.state}")
        now = utcnow()
        if row.state == "scheduled":
            row.state, row.ended_at, row.length_min = "skipped", now, 0
        else:
            rules = await _rules(s)
            soon = now + timedelta(minutes=rules["closing"]["walk_to_square_min"])
            end = row.planned_end
            if end is not None and end.tzinfo is None:
                end = end.replace(tzinfo=soon.tzinfo)
            row.planned_end = soon if end is None or end > soon else end
        row.end_reason = f"stopped by {caller}"[:256]
        await s.commit()
        return session_out(row)


# --- self-evolution panels (§9 Changes, trial tags; U8b) -----------------------------

CHANGES_PAGE = 100


@router.get("/api/village/changes")
async def list_changes(request: Request, agent: str | None = None, limit: int = 50,
                       caller: str = Depends(ADMIN)):
    """Kyle's undo list, newest first: each change's section diff, state, clip
    (or "written away from play") and the purpose-line words it touches."""
    async with request.app.state.session_factory() as s:
        stmt = select(VillagePromptChange)
        if agent:
            stmt = stmt.where(VillagePromptChange.agent == agent)
        rows = (await s.execute(stmt.order_by(VillagePromptChange.created_at.desc(),
                                              VillagePromptChange.id.desc())
                                .limit(max(1, min(limit, CHANGES_PAGE))))).scalars().all()
        purposes: dict[str, str] = {}
        out = []
        for r in rows:
            if r.agent not in purposes:
                d = await s.get(AgentDef, r.agent)
                purposes[r.agent] = (d.description or "") if d is not None else ""
            out.append(selfevo.change_out(r, purpose=purposes[r.agent],
                                          clip_=await selfevo.clip(s, r.mark_id)))
    later: dict[str, int] = {}
    for item in out:                       # newest first: count undoable changes after each
        item["later_undoable"] = later.get(item["agent"], 0)
        if item["state"] in selfevo.UNDOABLE:
            later[item["agent"]] = later.get(item["agent"], 0) + 1
    return {"changes": out}


@router.post("/api/village/changes/{change_id}/undo")
async def undo_change(change_id: str, request: Request, caller: str = Depends(ADMIN)):
    """Write the change's `section_before` back (section only, through
    apply_play_section). A pending change is just cancelled; later edits of
    the same persona are dropped and listed."""
    from agentplatform.api.agent_self import PlaySectionError
    st = request.app.state
    async with st.session_factory() as s:
        cap = int((await _rules(s))["play_section_max_chars"])
        try:
            out = await selfevo.undo(s, change_id, by=caller, max_chars=cap)
        except LookupError:
            raise HTTPException(404, "no such change")
        except selfevo.SelfEvoRefused as exc:
            raise HTTPException(409, exc.reason)
        except PlaySectionError as exc:
            raise HTTPException(exc.status, exc.reason)
        await s.commit()
    if out["agent_version"] is not None:
        await st.agent_store.reload()
    return out


@router.get("/api/village/trials")
async def list_trials(request: Request, caller: str = Depends(ADMIN)):
    """Trial tags for the Live page ("Olu is trying slower walks"): the
    persona's own public note only, never the section."""
    async with request.app.state.session_factory() as s:
        return {"trials": await selfevo.trials_public(s)}


# --- recap, past days and replay (§9 Today so far / Since last time / Replay; U10) ---------

PAST_STATES = ("closed", "rest", "skipped")
DAYS_PAGE = 60


async def _latest_closed(s, include_test: bool) -> VillageSession | None:
    """The newest closed session; daily ones win unless `include_test`, and a
    test one stands in only when no daily session has closed yet."""
    stmt = (select(VillageSession).where(VillageSession.state == "closed")
            .order_by(VillageSession.created_at.desc()).limit(1))
    if not include_test:
        row = (await s.execute(stmt.where(VillageSession.kind == "daily"))).scalar_one_or_none()
        if row is not None:
            return row
    return (await s.execute(stmt)).scalar_one_or_none()


def _as_day(ref: str) -> str | None:
    try:
        return date.fromisoformat(ref).isoformat() if len(ref) == 10 else None
    except ValueError:
        return None


async def _replay_session(s, ref: str, include_test: bool) -> VillageSession | None:
    """`ref` is a session id, a day (YYYY-MM-DD: that day's closed daily
    session, else its newest closed one) or `latest`."""
    if ref == "latest":
        return await _latest_closed(s, include_test)
    day = _as_day(ref)
    if day is not None:
        rows = (await s.execute(select(VillageSession).where(VillageSession.day == day)
                                .order_by(VillageSession.created_at.desc()))).scalars().all()
        return (next((r for r in rows if r.kind == "daily" and r.state == "closed"), None)
                or next((r for r in rows if r.state == "closed"), None)
                or (rows[0] if rows else None))
    return await s.get(VillageSession, ref)


@router.get("/api/village/recap")
async def get_recap(request: Request, include_test: bool = False, caller: str = Depends(ADMIN)):
    """Today so far (`current`: the live session, else the newest) and the
    Since-last-time strip (`last_closed`: the newest closed daily session, a
    test one only if `include_test` or none other exists). Built by code from
    public rows; a closed session's recap is the one saved at close."""
    async with request.app.state.session_factory() as s:
        cur = await _current_session(s)
        last = await _latest_closed(s, include_test)
        current = None
        if cur is not None:
            current = (await recap.stored_recap(s, cur, session_out(cur))
                       if cur.state == "closed" else await recap.recap_for(s, session_out(cur)))
        last_closed = await recap.stored_recap(s, last, session_out(last)) if last else None
        await s.commit()          # a recap built on first read is kept
    return {"current": current, "last_closed": last_closed}


@router.get("/api/village/days")
async def list_days(request: Request, limit: int = 14, caller: str = Depends(ADMIN)):
    """Past sessions, newest first, each closed one with the recap saved at
    close (built and saved on first read for older rows). Rest and skipped
    days are listed too, with their reason and no recap."""
    async with request.app.state.session_factory() as s:
        rows = (await s.execute(select(VillageSession)
                                .where(VillageSession.state.in_(PAST_STATES))
                                .order_by(VillageSession.day.desc(),
                                          VillageSession.created_at.desc())
                                .limit(max(1, min(limit, DAYS_PAGE))))).scalars().all()
        out = []
        for r in rows:
            sess = session_out(r)
            out.append({"session": sess, "recap": await recap.stored_recap(s, r, sess)})
        await s.commit()
    return {"days": out}


@router.get("/api/village/replay/{ref}")
async def get_replay(ref: str, request: Request, include_test: bool = False,
                     caller: str = Depends(ADMIN)):
    """A closed session to scrub or play: frames from its snapshots, its
    public story events, the pauses (== Today so far), each character's
    shared moment and the things to outline at the end. `latest` skips test
    sessions unless `include_test` or none other exists."""
    async with request.app.state.session_factory() as s:
        row = await _replay_session(s, ref, include_test)
        if row is None:
            raise HTTPException(404, "no such session")
        if row.state != "closed":
            raise HTTPException(409, f"the session is {row.state}; a replay needs a closed one")
        sess = session_out(row)
        saved = await recap.stored_recap(s, row, sess)
        await s.commit()          # a recap built on first read is kept
        return await recap.replay_for(s, sess, saved)


@router.get("/api/village/glossary")
async def get_glossary(caller: str = Depends(ADMIN)):
    """Served from `village/glossary.py` (U5) once it exists."""
    try:
        mod = importlib.import_module("agentplatform.village.glossary")
    except ImportError:
        return {"terms": {}}
    return {"terms": dict(getattr(mod, "GLOSSARY", {}))}


class ViewerSettings(BaseModel):
    """The spectator's own page settings (§9 Settings), kept server side per
    principal. Sound is off until the viewer turns it on."""
    model_config = {"extra": "forbid"}
    sound: bool = False
    volume: int = Field(60, ge=0, le=100)
    sound_building: bool = True
    sound_delivery: bool = True
    sound_speech: bool = True
    sound_notice: bool = True
    looping: bool = True
    intro_card: bool = True
    since_last_time: bool = True
    character_moments: bool = True
    resident_chatter: bool = True


def _settings_out(raw: dict[str, Any] | None) -> dict[str, Any]:
    known = {k: v for k, v in (raw or {}).items() if k in ViewerSettings.model_fields}
    try:
        return ViewerSettings(**known).model_dump()
    except ValueError:
        return ViewerSettings().model_dump()


@router.get("/api/village/settings")
async def get_settings(request: Request, caller: str = Depends(ADMIN)):
    async with request.app.state.session_factory() as s:
        row = await s.get(VillageViewerSettings, caller)
        return {"settings": _settings_out(row.settings if row else None)}


class ViewerSettingsPatch(BaseModel):
    """A partial update: only the keys sent change (§9 Settings)."""
    model_config = {"extra": "forbid"}
    sound: bool | None = None
    volume: int | None = Field(None, ge=0, le=100)
    sound_building: bool | None = None
    sound_delivery: bool | None = None
    sound_speech: bool | None = None
    sound_notice: bool | None = None
    looping: bool | None = None
    intro_card: bool | None = None
    since_last_time: bool | None = None
    character_moments: bool | None = None
    resident_chatter: bool | None = None


def _insert_for(s):
    if s.get_bind().dialect.name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert
    else:
        from sqlalchemy.dialects.sqlite import insert
    return insert


@router.put("/api/village/settings")
async def put_settings(body: ViewerSettingsPatch, request: Request,
                       caller: str = Depends(ADMIN)):
    """Merge the sent keys into this viewer's settings. The row is created
    with an upsert and then locked, so two first writes (or two partial
    writes) cannot collide or drop each other's keys."""
    change = body.model_dump(exclude_none=True)
    async with request.app.state.session_factory() as s:
        insert = _insert_for(s)
        await s.execute(insert(VillageViewerSettings)
                        .values(principal=caller, settings={}, updated_at=utcnow())
                        .on_conflict_do_nothing(index_elements=["principal"]))
        row = (await s.execute(select(VillageViewerSettings)
                               .where(VillageViewerSettings.principal == caller)
                               .with_for_update())).scalar_one()
        merged = {**_settings_out(row.settings), **change}
        row.settings = merged
        row.updated_at = utcnow()
        await s.commit()
    return {"settings": merged}


# --- the live frame source ------------------------------------------------------
# The engine publishes a public frame on `village.frames` every 2 Hz tick pair
# (village/main.py → bus.frame). Snapshots are written only once a minute after
# the first five, so the live map and the blocked/thinking signs follow these
# frames; the snapshot is the fallback when no frame has arrived (Kafka down,
# a pod just started). Frames pass the same allowlist + private-name scrub.

FRAME_CHAR_KEYS = ("id", "x", "y", "now", "blocked_reason", "thinking", "steps", "carry", "cart")
FRAME_STEP_KEYS = ("op", "target", "say", "state", "blocked_reason")
FRAME_RESIDENT_KEYS = ("id", "x", "y", "owner", "now", "role", "carry", "cart")


def _allow(actor: dict[str, Any], keys: tuple[str, ...]) -> dict[str, Any]:
    """`keys` of one actor; `carry` can only ever be a list of material names."""
    out = {k: actor[k] for k in keys if k in actor}
    if "carry" in out:
        carry = out["carry"] if isinstance(out["carry"], list) else []
        out["carry"] = [m for m in carry if m in contract.MATERIALS]
    return out


def public_frame(raw: dict[str, Any]) -> dict[str, Any]:
    """Allowlist one engine frame for spectators."""
    raw = _scrub(raw if isinstance(raw, dict) else {})
    chars = []
    for c in raw.get("characters") or []:
        if not isinstance(c, dict) or "id" not in c:
            continue
        out = _allow(c, tuple(k for k in FRAME_CHAR_KEYS if k != "steps"))
        if isinstance(c.get("steps"), list):
            out["steps"] = [{k: s[k] for k in FRAME_STEP_KEYS if k in s}
                            for s in c["steps"][:MAX_PUBLIC_STEPS] if isinstance(s, dict)]
        chars.append(out)
    residents = [_allow(r, FRAME_RESIDENT_KEYS)
                 for r in raw.get("residents") or [] if isinstance(r, dict) and "id" in r]
    return {"characters": chars, "residents": residents}


class VillageFrames:
    """The newest public frames per session, fed by a `village.frames`
    consumer on the API's lifespan (a fresh group per pod, from `latest`).
    A few recent ones are kept so each open stream can send every frame once,
    in order; a stream that falls further behind skips ahead."""

    KEEP = 8      # sessions remembered; only the live one matters
    RECENT = 6    # frames per session: 3 s at 2 Hz

    def __init__(self):
        self.latest: dict[str, dict[str, Any]] = {}
        self.recent: dict[str, deque[dict[str, Any]]] = {}

    def put(self, session_id: str, tick: int, frame: dict[str, Any]) -> None:
        cur = self.latest.get(session_id)
        if cur is not None and cur["tick"] >= tick:
            return
        self.latest.pop(session_id, None)
        self.latest[session_id] = {"tick": int(tick), **public_frame(frame)}
        self.recent.setdefault(session_id, deque(maxlen=self.RECENT)).append(self.latest[session_id])
        while len(self.latest) > self.KEEP:
            gone = next(iter(self.latest))
            self.latest.pop(gone)
            self.recent.pop(gone, None)

    def get(self, session_id: str) -> dict[str, Any] | None:
        return self.latest.get(session_id)

    def since(self, session_id: str, tick: int | None) -> list[dict[str, Any]]:
        """Frames after `tick`, oldest first; just the newest for a new viewer."""
        if tick is None:
            newest = self.latest.get(session_id)
            return [newest] if newest is not None else []
        return [f for f in self.recent.get(session_id, ()) if f["tick"] > tick]

    async def run(self, consumer, producer=None) -> None:
        await consume_forever(consumer, producer, self._on_message)

    async def _on_message(self, msg, data: dict) -> None:
        if msg.topic != TOPIC_VILLAGE_FRAMES or not isinstance(data, dict):
            return
        sid, tick = data.get("session_id"), data.get("tick")
        if isinstance(sid, str) and isinstance(tick, int):
            self.put(sid, tick, data)


def _frames(request: Request) -> VillageFrames | None:
    return getattr(request.app.state, "village_frames", None)


def _overlay(state: dict[str, Any], frame: dict[str, Any]) -> dict[str, Any]:
    """The snapshot's public state with a newer frame's live fields on top."""
    by_id = {c["id"]: c for c in frame.get("characters") or []}
    chars = state.get("characters")
    items = ([{"id": k, **v} for k, v in chars.items()] if isinstance(chars, dict) else list(chars or []))
    merged = [{**c, **by_id.pop(c.get("id"), {})} for c in items if isinstance(c, dict)]
    merged += list(by_id.values())
    res_by = {r["id"]: r for r in frame.get("residents") or []}
    residents = [{**r, **res_by.get(r.get("id"), {})} for r in state.get("residents") or []
                 if isinstance(r, dict)]
    return {**state, "characters": merged, "residents": residents, "tick": frame["tick"]}


def _positions(state: dict[str, Any]) -> list[dict[str, Any]]:
    chars = state.get("characters") or []
    items = ([{"id": k, **v} for k, v in chars.items() if isinstance(v, dict)]
             if isinstance(chars, dict) else [c for c in chars if isinstance(c, dict)])
    keep = ("id", "x", "y", "target", "speed", "now", "path", "carry", "cart")
    return [{k: c[k] for k in keep if k in c} for c in items]


@router.get("/api/village/stream", response_class=StreamingResponse)
async def stream(request: Request, session_id: str | None = None, after: int = 0,
                 caller: str = Depends(ADMIN)):
    """SSE: `event` frames (public narrative rows past the cursor), `frame`
    frames (each of the engine's 2 Hz `village.frames` as it reaches this pod,
    else positions from the latest snapshot, checked every ~2 s), `session`
    frames when the session or its state changes, a heartbeat in between."""
    sf = request.app.state.session_factory
    cookie = stream_cookie(request)
    frames = _frames(request)

    async def gen():
        cursor, last_tick, last_state, since_frame = after, None, None, FRAME_EVERY_S
        while True:
            if cookie and not await still_signed_in(request.app, cookie):
                return
            async with sf() as s:
                sess = await _current_session(s, session_id)
                rows, snap = [], None
                if sess is not None:
                    rows = (await s.execute(select(VillageEvent)
                                            .where(VillageEvent.session_id == sess.id,
                                                   VillageEvent.seq > cursor)
                                            .order_by(VillageEvent.seq)
                                            .limit(EVENT_PAGE))).scalars().all()
                    if since_frame >= FRAME_EVERY_S:
                        snap = await _latest_snapshot(s, sess.id)
                        since_frame = 0.0
            sent = False
            if sess is not None and (sess.id, sess.state) != last_state:
                if last_state is not None and last_state[0] != sess.id:
                    last_tick = None             # a new session restarts the tick count
                last_state = (sess.id, sess.state)
                yield relay_api._frame("session", session_out(sess))
                sent = True
            for r in rows:
                cursor = r.seq
                yield relay_api._frame("event", event_out(r))
                sent = True
            live = frames.since(sess.id, last_tick) if (frames and sess is not None) else []
            for f in live:
                last_tick = f["tick"]
                yield relay_api._frame("frame", {"session_id": sess.id, **f})
                sent = True
            # A snapshot can reach us a moment before the frame of the same tick:
            # it only stands in once the frames are a whole check behind it.
            behind = 0 if last_tick is None or not (frames and frames.get(sess.id)) else SNAPSHOT_LEAD_TICKS
            if snap is not None and not live and (last_tick is None or snap.tick > last_tick + behind):
                last_tick = snap.tick
                yield relay_api._frame("frame", {
                    "session_id": sess.id, "tick": snap.tick,
                    "characters": _positions(_public_state(snap.state or {}))})
                sent = True
            if not sent:
                yield ": heartbeat\n\n"
            # Until the next Postgres poll, pass on engine frames as they arrive.
            waited = 0.0
            while waited < STREAM_POLL_S:
                nap = min(FRAME_CHECK_S, STREAM_POLL_S - waited)
                await asyncio.sleep(nap)
                waited += nap
                for f in (frames.since(sess.id, last_tick) if (frames and sess is not None) else []):
                    last_tick = f["tick"]
                    yield relay_api._frame("frame", {"session_id": sess.id, **f})
            since_frame += STREAM_POLL_S

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
