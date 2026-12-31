"""The day recap and the replay (GEN-11 U10, plan §9 Replay / Since last time /
Today so far, §10.5).

Everything here is built by code from three public sources, never a model
call:

- `village_events` rows that are not superseded (public by construction;
  `data` is cut down to `DATA_KEYS`, so a field an emitter adds later does
  not leak by accident);
- snapshots, read only through `glue.public_view` (an allowlist; a snapshot
  that is not the engine's World shape contributes its tick and nothing else);
- marked moments with `shared=True`. Unshared marks are never loaded.

Prompt changes appear as who and which state only: never the section, never
the note.

The pure builders take plain dicts so the tests and the routes share them;
`load_*` read the rows.
"""
from __future__ import annotations

import re
from typing import Any, Iterable

from sqlalchemy import func, select

from agentplatform.db import AgentDef, VillageEvent, VillageMark, VillageSession, VillageSnapshot

from .contract import MAP_H, MAP_W, STEP_OPS, TICK_HZ
from .glue import public_view
from .mapdata import LANDMARKS, starting_sources
from .store import CLIP_HALF_WINDOW_TICKS

EMPTY_STRIP = "Nothing new was built last session."
QUIET_HEADLINE = "A quiet day in the village."
STRIP_MAX = 3
TODAY_MAX = 3
REPLAY_S = 60            # "Today in one minute"
QUIET_REPLAY_S = 15      # a quiet day gets a short replay, with nothing added
PAUSE_S = 2              # the replay holds on each Today-so-far event
FRAMES_MAX = 240
HIGHLIGHT_MAX = 12       # per highlight list; `counts` keeps the true totals
# Frequent kinds the replay thins (evenly, in SQL) to this many each; every
# other story kind is kept whole, so a long day never loses its start.
THIN_KINDS = ("say", "chatter", "step_blocked", "pickup", "drop", "step_started", "step_done")
THIN_MAX = 400
# Frames further apart than this make the tweened motion a guess.
APPROXIMATE_GAP_S = 90

# Today so far: the biggest kinds first; ties go to the earliest.
TODAY_RANK = {"object_first_ready": 0, "wish_granted": 1, "object_first_use": 2,
              "guess_resolved": 3}
# Since last time: build, then dismantle, then move; one item per object.
STRIP_RANK = {"object_first_ready": 0, "object_dismantled": 1, "object_moved": 2}
STRIP_VERB = {"object_first_ready": "built", "object_dismantled": "took apart",
              "object_moved": "moved"}
CHANGE_KINDS = ("prompt_change_applied", "prompt_change_lapsed", "prompt_change_reverted",
                "prompt_change_undone", "trial_kept", "trial_renewed")
RECAP_KINDS = frozenset({*TODAY_RANK, *STRIP_RANK, *CHANGE_KINDS, "invite", "invite_answered",
                         "visit_started", "piece_placed", "say", "tell"})
# What the replay plays back: the story, not the bookkeeping (no heartbeats,
# per-step chatter or refused commands). Pickups and drops are here for the
# picture only (WORDLESS_KINDS).
REPLAY_KINDS = frozenset({
    *RECAP_KINDS, "session_opened", "session_closing", "session_closed", "no_big_jobs",
    "walk_to_square", "quota_close", "character_joined", "project_started", "project_cancelled",
    "object_repaired", "tool_broken", "keepsake_added", "rack_done", "garden_ripe",
    "shared_meal", "guess_made", "visit_ended", "pull_set", "moment_marked",
    "resident_created", "chatter", "wish_created", "wish_expired", "rain_notice",
    "rain_started", "rain_stopped", "goals_set", "plan_dropped", "step_blocked",
    "pickup", "drop", "act_started", "gift_given", "prize_found", "prize_taken", "celebration",
    "step_started", "step_done",
})
DATA_KEYS = ("object", "kind", "x", "y", "together", "reply", "material", "level")
# More keys, only for the kinds whose emitter is known to put plain ids there.
KIND_DATA_KEYS = {"pickup": ("from", "piece"), "drop": ("pieces", "materials"),
                  "project_started": ("project", "size", "slots"), "guess_resolved": ("ok",),
                  "object_first_ready": ("owner",),
                  "step_started": ("op", "target"), "step_done": ("op", "target"),
                  "piece_placed": ("slot", "helper"), "act_started": ("act",),
                  "gift_given": ("to", "materials", "pieces", "swap"), "prize_found": ("piece",),
                  "prize_taken": ("piece",), "celebration": ("objects", "lit")}
# Sent without their sentence, so they never crowd the replay's captions.
STEP_KINDS = frozenset({"step_started", "step_done"})
WORDLESS_KINDS = frozenset({"pickup", "drop"}) | STEP_KINDS
# A step's target and id are the planner's own strings: only ids and places the
# world made leave, whatever the stored row says.
_TARGET_RE = re.compile(r"o\d+|tile:\d{1,2},\d{1,2}")
_SOURCES = starting_sources()
_TARGETS = frozenset({*LANDMARKS, *(s["id"] for s in _SOURCES)})


# --- rows → plain public dicts ---------------------------------------------------------

def public_event(e: Any) -> dict[str, Any]:
    get = (lambda k: e.get(k)) if isinstance(e, dict) else (lambda k: getattr(e, k, None))
    data, kind = get("data") or {}, get("kind")
    keys = DATA_KEYS + KIND_DATA_KEYS.get(kind, ())
    step = kind in STEP_KINDS
    if step:
        target = data.get("target")
        ok = isinstance(target, str) and (target in _TARGETS or _TARGET_RE.fullmatch(target))
        keys, data = ("op", "target"), {"op": data.get("op") if data.get("op") in STEP_OPS else None,
                                        "target": target if ok else None}
    return {"seq": get("seq"), "tick": int(get("tick") or 0), "kind": kind,
            "actor": get("actor"), "subjects": [] if step else list(get("subjects") or []),
            "public_text": None if kind in WORDLESS_KINDS else get("public_text"),
            "data": {k: data[k] for k in keys if k in data}}


def _live(events: Iterable[Any]) -> list[dict[str, Any]]:
    out = []
    for e in events:
        sup = e.get("superseded") if isinstance(e, dict) else getattr(e, "superseded", False)
        if not sup:
            out.append(public_event(e))
    out.sort(key=lambda e: (e["seq"] or 0, e["tick"]))
    return out


def _view(state: dict | None) -> dict[str, Any] | None:
    """The public view of a World snapshot (or of a slimmed one, which keeps
    only its public frame: store.VillagePruner), or None for anything else."""
    if isinstance(state, dict) and isinstance(state.get("frame"), dict):
        f = state["frame"]
        return {"characters": f.get("characters") or [], "residents": f.get("residents") or [],
                "objects": f.get("objects") or [], "weather": f.get("weather")}
    if not isinstance(state, dict) or "actors" not in state:
        return None
    return public_view(state)


def _objects(view: dict | None) -> dict[str, dict[str, Any]]:
    return {o["id"]: o for o in (view or {}).get("objects") or []}


def _names(*views: dict | None) -> dict[str, str]:
    out: dict[str, str] = {}
    for v in views:
        for a in [*((v or {}).get("characters") or []), *((v or {}).get("residents") or [])]:
            if a.get("name"):
                out[a["id"]] = a["name"]
    return out


def _name(names: dict[str, str], aid: str | None) -> str:
    return names.get(aid or "", (aid or "someone").capitalize())


def _what(obj_id: str | None, *views: dict | None) -> str | None:
    for v in views:
        o = _objects(v).get(obj_id or "")
        if o is not None:
            return o.get("name") or o.get("kind")
    return None


# --- the pieces ------------------------------------------------------------------------

def today_so_far(events: Iterable[Any]) -> list[dict[str, Any]]:
    """Up to 3 big events: the biggest kinds first, then shown in the order they happened."""
    big = [e for e in _live(events) if e["kind"] in TODAY_RANK]
    picked = sorted(big, key=lambda e: (TODAY_RANK[e["kind"]], e["tick"], e["seq"] or 0))[:TODAY_MAX]
    picked.sort(key=lambda e: (e["tick"], e["seq"] or 0))
    return [{"seq": e["seq"], "tick": e["tick"], "kind": e["kind"], "actor": e["actor"],
             "object": e["data"].get("object"), "caption": e["public_text"] or ""}
            for e in picked]


def since_last_time(events: Iterable[Any], open_state: dict | None,
                    close_state: dict | None) -> dict[str, Any]:
    """Up to 3 build/move/dismantle items, each with the object before (open
    snapshot) and after (close snapshot). Only what the saved close state
    agrees with counts: a thing built and taken apart again isn't news."""
    before, after = _view(open_state), _view(close_state)
    have = _objects(after) if after is not None else None
    best: dict[str, dict[str, Any]] = {}
    for e in _live(events):
        oid = e["data"].get("object")
        if e["kind"] not in STRIP_RANK or not oid:
            continue
        if have is not None and (oid in have) == (e["kind"] == "object_dismantled"):
            continue
        cur = best.get(oid)
        if cur is None or STRIP_RANK[e["kind"]] < STRIP_RANK[cur["kind"]]:
            best[oid] = e
    picked = sorted(best.values(), key=lambda e: (STRIP_RANK[e["kind"]], e["tick"]))[:STRIP_MAX]
    picked.sort(key=lambda e: (e["tick"], e["seq"] or 0))
    items = []
    for e in picked:
        oid = e["data"]["object"]
        items.append({"kind": e["kind"], "verb": STRIP_VERB[e["kind"]], "object": oid,
                      "actor": e["actor"], "tick": e["tick"], "sentence": e["public_text"] or "",
                      "before": _objects(before).get(oid), "after": _objects(after).get(oid)})
    return {"items": items, "empty": None if items else EMPTY_STRIP}


def _shared(marks: Iterable[Any]) -> list[dict[str, Any]]:
    out = []
    for m in marks:
        get = (lambda k: m.get(k)) if isinstance(m, dict) else (lambda k: getattr(m, k, None))
        if get("shared") is True:
            out.append({"agent": get("agent"), "tick": int(get("tick")), "x": get("x"),
                        "y": get("y"), "sentence": get("sentence")})
    out.sort(key=lambda m: m["tick"])
    return out


def moments(marks: Iterable[Any]) -> list[dict[str, Any]]:
    """"A moment from each character": each one's first shared mark, its exact
    sentence and its clip window (±5 s). Characters without one have no slot."""
    seen: dict[str, dict[str, Any]] = {}
    for m in _shared(marks):
        seen.setdefault(m["agent"], {**m, "from_tick": m["tick"] - CLIP_HALF_WINDOW_TICKS,
                                     "to_tick": m["tick"] + CLIP_HALF_WINDOW_TICKS})
    return sorted(seen.values(), key=lambda m: m["tick"])


def highlights(events: Iterable[Any], marks: Iterable[Any], *views: dict | None) -> dict[str, Any]:
    evs = _live(events)
    built, wishes, visits, invites, changes = [], [], [], [], []
    per: dict[str, dict[str, int]] = {}

    def bump(aid: str | None, key: str) -> None:
        if aid:
            per.setdefault(aid, {"built": 0, "placed": 0, "said": 0})[key] += 1

    for e in evs:
        k, oid = e["kind"], e["data"].get("object")
        if k == "object_first_ready":
            # Its owner built it, whoever fitted the last piece; None is everyone's.
            maker = e["data"]["owner"] if "owner" in e["data"] else e["actor"]
            built.append({"actor": maker, "object": oid,
                          "what": _what(oid, *views) or e["public_text"] or "something",
                          "tick": e["tick"]})
            bump(maker, "built")
        elif k == "piece_placed":
            bump(e["actor"], "placed")
        elif k in ("say", "tell"):
            bump(e["actor"], "said")
        elif k == "wish_granted":
            wishes.append({"actor": e["actor"], "text": e["public_text"] or "", "tick": e["tick"]})
        elif k == "visit_started" and e["data"].get("together"):
            visits.append({"text": e["public_text"] or "", "who": e["subjects"], "tick": e["tick"]})
        elif k in ("invite", "invite_answered"):
            invites.append({"actor": e["actor"], "text": e["public_text"] or "", "tick": e["tick"]})
        elif k in CHANGE_KINDS:
            changes.append({"agent": e["actor"], "state": k.removeprefix("prompt_change_"),
                            "kind": e["data"].get("kind"), "tick": e["tick"]})
    shared = [{"agent": m["agent"], "sentence": m["sentence"], "tick": m["tick"]}
              for m in _shared(marks)]
    lists = {"built": built, "wishes": wishes, "visits": visits, "invitations": invites,
             "moments": shared, "prompt_changes": changes}
    return {**{k: v[:HIGHLIGHT_MAX] for k, v in lists.items()},
            "counts": {k: len(v) for k, v in lists.items()}, "by_character": per}


def headline(h: dict[str, Any], names: dict[str, str]) -> str:
    n = h["counts"]
    parts = [f"{_name(names, b['actor']) if b['actor'] else 'Everyone'} built {b['what']}" for b in h["built"][:2]]
    if n["built"] > 2:
        parts.append(f"{n['built'] - 2} more things went up")
    if n["wishes"]:
        parts.append("a wish came true" if n["wishes"] == 1 else f"{n['wishes']} wishes came true")
    if n["visits"]:
        parts.append("two neighbours met" if n["visits"] == 1 else f"{n['visits']} visits")
    if n["moments"]:
        parts.append(f"{n['moments']} shared {'moment' if n['moments'] == 1 else 'moments'}")
    if not parts:
        return QUIET_HEADLINE
    text = "; ".join(parts)
    return text[0].upper() + text[1:] + "."


def _quiet(h: dict[str, Any], today: list, strip: dict) -> bool:
    return not (today or strip["items"] or h["built"] or h["wishes"] or h["visits"]
                or h["invitations"] or h["moments"] or h["prompt_changes"])


def build_recap(session: dict[str, Any], events: Iterable[Any], open_state: dict | None,
                close_state: dict | None, marks: Iterable[Any]) -> dict[str, Any]:
    events, marks = list(events), list(marks)
    before, after = _view(open_state), _view(close_state)
    h = highlights(events, marks, after, before)
    today = today_so_far(events)
    strip = since_last_time(events, open_state, close_state)
    quiet = _quiet(h, today, strip)
    return {"session_id": session["id"], "day": session.get("day"), "kind": session.get("kind"),
            "headline": QUIET_HEADLINE if quiet else headline(h, _names(after, before)),
            "quiet": quiet, "today": today, "since_last_time": strip, "highlights": h}


def replay_frame(state: dict[str, Any], tick: int) -> dict[str, Any]:
    """The public replay frame of one snapshot: what a thinned `replay`
    snapshot keeps (store.VillagePruner) and what the replay sends."""
    return _frame({"tick": tick, "kind": "replay", "state": state})


# What lies on the ground, kept small: a source is its id and how much is left (where
# it stands never changes: the replay's own `sources`). None in frames saved before
# 2026-12-31.
GROUND_KEYS = ("loose", "sources", "paths", "pond")


def _frame(snap: dict[str, Any]) -> dict[str, Any]:
    state = snap.get("state")
    tick = int(snap.get("tick") or 0)
    if isinstance(state, dict) and isinstance(state.get("frame"), dict):
        return {**dict.fromkeys(GROUND_KEYS), **state["frame"], "tick": tick, "kind": snap.get("kind")}
    view = _view(state)
    if view is None:
        return {"tick": tick, "kind": snap.get("kind"), "characters": [], "residents": [],
                "objects": [], "weather": None, **dict.fromkeys(GROUND_KEYS)}
    keep = ("id", "name", "x", "y", "now", "say", "blocked_reason", "thinking", "owner", "wish",
            "role", "carry", "cart")
    return {"tick": tick, "kind": snap.get("kind"),
            "characters": [{k: a.get(k) for k in keep} for a in view["characters"]],
            "residents": [{k: a.get(k) for k in keep} for a in view["residents"]],
            "objects": view["objects"], "weather": view["weather"],
            "loose": [{k: p[k] for k in ("id", "m", "x", "y", "special") if p.get(k) is not None}
                      for p in view["loose"]],
            "sources": {x["id"]: x["amount"] for x in view["sources"]},
            "paths": view["paths"], "pond": view["pond"]}


def _sample(snaps: list[dict[str, Any]], cap: int) -> list[dict[str, Any]]:
    if len(snaps) <= cap:
        return snaps
    step = (len(snaps) - 1) / (cap - 1)
    return [snaps[round(i * step)] for i in range(cap)]


def build_replay(session: dict[str, Any], events: Iterable[Any], snapshots: Iterable[dict],
                 marks: Iterable[Any], faces: dict[str, str] | None = None,
                 saved: dict[str, Any] | None = None) -> dict[str, Any]:
    """"Today in one minute": frames to tween between, the story events, the
    pauses (== Today so far), each character's shared moment, and the new
    things to outline at the end. `saved` is the recap saved at close: its
    counts come from every event, not the replay's thinned sample."""
    events, marks = list(events), list(marks)
    snaps = sorted(snapshots, key=lambda s: (int(s.get("tick") or 0),
                                             {"open": 0, "periodic": 1, "replay": 1, "close": 2}.get(s.get("kind"), 1)))
    opened = next((s for s in snaps if s.get("kind") == "open"), snaps[0] if snaps else None)
    closed = next((s for s in reversed(snaps) if s.get("kind") == "close"),
                  snaps[-1] if snaps else None)
    open_state = opened.get("state") if opened else None
    close_state = closed.get("state") if closed else None
    rc = saved or build_recap(session, events, open_state, close_state, marks)
    frames = [_frame(s) for s in _sample(snaps, FRAMES_MAX)]
    last_objects: list = []
    for f in frames:                    # thinned frames omit unchanged objects
        if f.get("objects") is None:
            f["objects"] = last_objects
        last_objects = f["objects"]
    story = [e for e in _live(events) if e["kind"] in REPLAY_KINDS]
    ticks = [f["tick"] for f in frames] + [e["tick"] for e in story]
    start, end = (min(ticks), max(ticks)) if ticks else (0, 0)
    seconds = QUIET_REPLAY_S if rc["quiet"] else REPLAY_S
    plan = {"seconds": seconds, "pause_s": PAUSE_S,
            "ticks_per_s": max(1.0, (end - start) / seconds),
            "pauses": [{"tick": t["tick"], "caption": t["caption"]} for t in rc["today"]]}
    before = _objects(_view(open_state))
    new = [oid for oid in _objects(_view(close_state)) if oid not in before]
    gaps = [b["tick"] - a["tick"] for a, b in zip(frames, frames[1:])]
    max_gap_s = round(max(gaps) / TICK_HZ) if gaps else 0
    return {"session": session, "recap": rc, "tick_start": start, "tick_end": end,
            "approximate": max_gap_s > APPROXIMATE_GAP_S, "max_gap_s": max_gap_s,
            "map": {"w": MAP_W, "h": MAP_H}, "places": {k: list(v) for k, v in sorted(LANDMARKS.items())},
            "sources": [{"id": x["id"], "kind": x["kind"], "material": x["m"], "x": x["x"], "y": x["y"]}
                        for x in _SOURCES],
            "faces": faces or {},
            "frames": frames, "events": story, "moments": moments(marks), "plan": plan,
            "new_objects": new}


# --- loading ---------------------------------------------------------------------------

def _events_where(session_id: str):
    return (VillageEvent.session_id == session_id, VillageEvent.superseded.is_(False))


async def load_events(s, session_id: str, kinds: Iterable[str]) -> list[VillageEvent]:
    return list((await s.execute(select(VillageEvent).where(
        *_events_where(session_id), VillageEvent.kind.in_(tuple(kinds)))
        .order_by(VillageEvent.seq))).scalars())


async def load_story(s, session_id: str) -> list[VillageEvent]:
    """The replay's events: every story kind whole, the frequent ones thinned
    evenly per kind in SQL (ROW_NUMBER over the kind, every n-th row, n =
    ceil(count / THIN_MAX)), so each keeps about THIN_MAX rows from start to end."""
    rows = await load_events(s, session_id, REPLAY_KINDS - set(THIN_KINDS))
    ranked = select(
        VillageEvent.seq.label("seq"),
        func.row_number().over(partition_by=VillageEvent.kind, order_by=VillageEvent.seq).label("rn"),
        func.count().over(partition_by=VillageEvent.kind).label("n"),
    ).where(*_events_where(session_id), VillageEvent.kind.in_(THIN_KINDS)).subquery()
    # `//`: `/` is true division, and Postgres' `% 1.16` keeps 3 rows of 65.
    every = (ranked.c.n + (THIN_MAX - 1)) // THIN_MAX          # ceil(n / THIN_MAX)
    picked = select(ranked.c.seq).where((ranked.c.rn - 1) % every == 0)
    rows += list((await s.execute(select(VillageEvent).where(VillageEvent.seq.in_(picked))
                                  .order_by(VillageEvent.seq))).scalars())
    rows.sort(key=lambda r: r.seq)
    return rows


async def load_shared_marks(s, session_id: str) -> list[VillageMark]:
    return list((await s.execute(select(VillageMark).where(
        VillageMark.session_id == session_id, VillageMark.shared.is_(True))
        .order_by(VillageMark.tick))).scalars())


async def load_snapshots(s, session_id: str, kinds: Iterable[str] | None = None) -> list[dict]:
    stmt = select(VillageSnapshot).where(VillageSnapshot.session_id == session_id)
    if kinds is not None:
        stmt = stmt.where(VillageSnapshot.kind.in_(tuple(kinds)))
    rows = (await s.execute(stmt.order_by(VillageSnapshot.tick,
                                          VillageSnapshot.created_at))).scalars()
    return [{"tick": r.tick, "kind": r.kind, "state": r.state} for r in rows]


def _ends(snaps: list[dict]) -> tuple[dict | None, dict | None]:
    opened = next((x["state"] for x in snaps if x["kind"] == "open"), None)
    closed = next((x["state"] for x in reversed(snaps) if x["kind"] == "close"), None)
    if opened is None and snaps:
        opened = snaps[0]["state"]
    if closed is None and snaps:
        closed = snaps[-1]["state"]
    return opened, closed


async def recap_for(s, session: dict[str, Any]) -> dict[str, Any]:
    """The recap from durable rows: recap kinds only, open/close snapshots only."""
    sid = session["id"]
    snaps = await load_snapshots(s, sid, ("open", "close"))
    if not any(x["kind"] == "close" for x in snaps):
        # a live session: its newest world snapshot stands in for the close
        latest = (await s.execute(select(VillageSnapshot).where(
            VillageSnapshot.session_id == sid, VillageSnapshot.kind != "replay")
            .order_by(VillageSnapshot.tick.desc(), VillageSnapshot.created_at.desc())
            .limit(1))).scalar_one_or_none()
        if latest is not None:
            snaps.append({"tick": latest.tick, "kind": "close", "state": latest.state})
    opened, closed = _ends(snaps)
    return build_recap(session, await load_events(s, sid, RECAP_KINDS), opened, closed,
                       await load_shared_marks(s, sid))


async def replay_for(s, session: dict[str, Any], saved: dict[str, Any] | None = None) -> dict[str, Any]:
    sid = session["id"]
    snaps = await load_snapshots(s, sid)
    names = {c["id"] for x in snaps[-1:] for c in (_view(x["state"]) or {}).get("characters") or []}
    faces = {}
    if names:
        rows = (await s.execute(select(AgentDef.name, AgentDef.icon)
                                .where(AgentDef.name.in_(names)))).all()
        faces = {n: i for n, i in rows if i}
    return build_replay(session, await load_story(s, sid), snaps,
                        await load_shared_marks(s, sid), faces, saved)


async def stored_recap(s, row: VillageSession, session: dict[str, Any]) -> dict[str, Any] | None:
    """A closed session's saved recap, built and saved on first read when the
    close didn't save one. Only closed sessions have one."""
    if row.state != "closed":
        return None
    if row.recap is None:
        row.recap = await recap_for(s, session)
    return row.recap


async def save_recap(sf, session_id: str) -> None:
    """At close (main.Engine.close_session), once the session is `closed`."""
    async with sf() as s:
        row = await s.get(VillageSession, session_id)
        if row is None or row.state != "closed":
            return
        row.recap = await recap_for(s, {"id": row.id, "day": row.day, "kind": row.kind})
        await s.commit()
