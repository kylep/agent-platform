"""Self-evolution (plan §6.2, §7 mark/prompt/trial, §9 Changes; U8b).

A character changes only its own "how I play" section, and only like this:

- `mark` keeps a moment (≤3 per session) as a `village_marks` row at the
  current tick and place. A shared mark also becomes a public
  `moment_marked` event; an unshared one never leaves the row.
- `prompt` writes a `pending` `village_prompt_changes` row. A later pending
  edit in the same session supersedes the earlier one. Under
  `prompt_apply=next_planner_call` the planner brief shows it at once
  (host.py); the platform write still waits for the close.
- At close (`close_session`, after every village run was cancelled) each
  persona gets at most ONE `apply_play_section` write: in-force trials that
  are due lapse back to their `section_before`, and the latest pending change
  applies. One AgentVersion, `changed_via="village"`.
- A `trial` change is in force for the session after its close. At that
  session's close it lapses (the engine writes `section_before` back, section
  only) unless the persona called `trial keep` (permanent) or `trial renew`
  (exactly one more session).
- Kyle's `undo` (api/village.py) writes a change's `section_before` back
  through the same helper. Undoing a pending change only cancels it; undoing
  an older change drops the later ones.

Section text is private: it lives in `village_prompt_changes` and the agent
prompt, goes to the persona's own runs, and to Kyle's admin Changes list.
Events carry only plain sentences built here, never the section or a note.
"""
import logging
import re
import uuid
from typing import Any

from sqlalchemy import func, select

from agentplatform.db import AgentDef, AgentVersion, VillageEvent, VillageMark, VillagePromptChange, utcnow

from . import contract as c
from .store import CLIP_HALF_WINDOW_TICKS

log = logging.getLogger("village.selfevo")

UNLINKED = "written away from play"
CLIP_LABEL = "one moment, not proof"
# A change whose section is the one in the agent prompt right now.
LIVE_STATES = ("applied", "kept", "renewed")
# A trial still counting down (kept is permanent).
TRIAL_STATES = ("applied", "renewed")
SUPERSEDED = "superseded"
UNDOABLE = ("pending", *LIVE_STATES)


def new_id() -> str:
    return uuid.uuid4().hex


def display_name(persona: str) -> str:
    return persona[:1].upper() + persona[1:]


class SelfEvoRefused(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


# --- marks ---------------------------------------------------------------------

async def marks_in_session(s, persona: str, session_id: str) -> int:
    return int((await s.execute(select(func.count()).select_from(VillageMark).where(
        VillageMark.agent == persona, VillageMark.session_id == session_id))).scalar() or 0)


async def check_mark(s, persona: str, session_id: str) -> None:
    """The 4th mark in a session is refused (§7)."""
    cap = c.LIMITS["marks_per_session"]
    if await marks_in_session(s, persona, session_id) >= cap:
        raise SelfEvoRefused(f"you have already marked {cap} moments this session")


def new_mark(persona: str, session_id: str, *, tick: int, x: int, y: int, sentence: str,
             shared: bool) -> VillageMark:
    return VillageMark(agent=persona, session_id=session_id, tick=int(tick), x=int(x), y=int(y),
                       sentence=sentence[:c.LIMITS["mark"]], shared=bool(shared))


def _world_mark(world, actor: dict, args: dict):
    """The journaled `mark` command. It never touches the queue (a mark doesn't
    pause tasks); a shared mark is a public moment with its exact sentence."""
    if args.get("shared"):
        world.emit("moment_marked", actor["id"], [], f"{actor['name']}: {args['sentence']}",
                   {"mark_id": args.get("mark_id"), "shared": True,
                    "x": actor["x"], "y": actor["y"]})
    return True, None, {"mark_id": args.get("mark_id")}


def _world_noop(world, actor: dict, args: dict):
    """`prompt` and `trial` change rows, not the world; the journal row is what
    makes the write idempotent."""
    return True, None, {}


def install(world) -> None:
    world.register("mark", _world_mark)
    world.register("prompt", _world_noop)
    world.register("trial", _world_noop)


# --- prompt changes -------------------------------------------------------------

async def current_section(s, persona: str) -> str:
    from agentplatform.api.agent_self import PlaySectionError, play_section
    row = await s.get(AgentDef, persona)
    try:
        return play_section(row.prompt if row is not None else "")
    except PlaySectionError:
        return ""


async def latest_pending(s, persona: str) -> VillagePromptChange | None:
    return (await s.execute(select(VillagePromptChange).where(
        VillagePromptChange.agent == persona, VillagePromptChange.state == "pending")
        .order_by(VillagePromptChange.created_at.desc(), VillagePromptChange.id.desc())
        .limit(1))).scalar_one_or_none()


async def check_prompt(s, persona: str, session_id: str, rules: dict, mark_id: str | None) -> None:
    cap = int(rules.get("prompt_edits_per_session") or 3)
    n = int((await s.execute(select(func.count()).select_from(VillagePromptChange).where(
        VillagePromptChange.agent == persona,
        VillagePromptChange.session_id == session_id))).scalar() or 0)
    if n >= cap:
        raise SelfEvoRefused(f"you have already written {cap} prompt changes this session")
    if mark_id:
        mark = await s.get(VillageMark, mark_id)
        if mark is None or mark.agent != persona:
            raise SelfEvoRefused(f"no marked moment '{mark_id}' of yours; leave mark_id out "
                                 "or use one from `look`")


def new_change(persona: str, session_id: str, *, before: str, section: str, kind: str,
               note: str | None, mark_id: str | None) -> VillagePromptChange:
    """The pending row (`before` is the section in force now; the close
    rewrites it with the text the change actually replaced)."""
    return VillagePromptChange(agent=persona, session_id=session_id, section_before=before,
                               section_after=section, kind=kind, note=note or None,
                               mark_id=mark_id or None, state="pending")


async def supersede(s, persona: str, keep_id: str) -> int:
    """A later pending edit replaces every earlier one (§6.2)."""
    n = 0
    for old in (await s.execute(select(VillagePromptChange).where(
            VillagePromptChange.agent == persona, VillagePromptChange.state == "pending",
            VillagePromptChange.id != keep_id))).scalars():
        old.state, n = SUPERSEDED, n + 1
    return n


async def check_trial(s, persona: str, change_id: str, op: str) -> VillagePromptChange:
    row = await s.get(VillagePromptChange, change_id)
    if row is None or row.agent != persona or row.kind != "trial":
        raise SelfEvoRefused(f"no trial '{change_id}' of yours")
    if row.state == "pending":
        raise SelfEvoRefused("that trial isn't in force yet; it starts when this session closes")
    if row.state not in TRIAL_STATES:
        raise SelfEvoRefused(f"that trial is already {row.state}")
    if op == "renew" and row.state == "renewed":
        raise SelfEvoRefused("that trial was already renewed once; keep it or let it lapse")
    return row


def set_trial(row: VillagePromptChange, session_id: str, op: str) -> None:
    if op == "keep":
        row.state = "kept"
    else:
        row.state, row.trial_session_id = "renewed", session_id


def _due(row: VillagePromptChange, session_id: str) -> bool:
    """An in-force trial lapses at this close unless it was renewed during it."""
    return not (row.state == "renewed" and row.trial_session_id == session_id)


async def in_force_trials(s, persona: str) -> list[VillagePromptChange]:
    """Trials applied at an earlier close and still counting down."""
    return list((await s.execute(select(VillagePromptChange).where(
        VillagePromptChange.agent == persona, VillagePromptChange.kind == "trial",
        VillagePromptChange.state.in_(TRIAL_STATES))
        .order_by(VillagePromptChange.created_at))).scalars())


async def close_session(sf, session_id: str, rules: dict, personas: list[str] | None = None,
                        ) -> list[c.Event]:
    """T-0, after every village run is cancelled: at most one section write per
    persona. Returns the public events to emit (plain sentences only). A
    persona whose write fails keeps its rows as they were, for the next close."""
    from agentplatform.api.agent_self import PlaySectionError, apply_play_section
    cap = int(rules.get("play_section_max_chars") or c.LIMITS["section"])
    async with sf() as s:
        names = set(personas or [])
        names |= set((await s.execute(select(VillagePromptChange.agent).where(
            VillagePromptChange.state.in_(("pending", *TRIAL_STATES))))).scalars())
    events: list[c.Event] = []
    marker = f"system:village:{session_id}"[:128]
    for persona in sorted(names):
        async with sf() as s:
            done = (await s.execute(select(AgentVersion.version).where(
                AgentVersion.agent == persona, AgentVersion.changed_by == marker)
                .limit(1))).scalar_one_or_none()
            if done is not None:          # a retried close: this persona was written already
                continue
            trials = await in_force_trials(s, persona)
            pending = await latest_pending(s, persona)
            due = [t for t in trials if _due(t, session_id)]
            if pending is None and not due:
                continue
            current = await current_section(s, persona)
            # A new change ends every trial in force; its `before` is the text
            # under the oldest one, so undoing it never brings a trial back.
            ending = trials if pending is not None else due
            base = ending[0].section_before if ending else current
            target = pending.section_after if pending is not None else base
            try:
                out = await apply_play_section(s, persona, target, "village",
                                               changed_by=marker,
                                               max_chars=cap)
            except PlaySectionError as exc:
                await s.rollback()
                log.warning("village: %s's section was not written at close: %s",
                            persona, exc.reason)
                continue
            now, name = utcnow(), display_name(persona)
            for t in ending:
                t.state = "lapsed"
                events.append(c.Event(0, "prompt_change_lapsed", persona, [],
                                      f"{name}'s trial ended", {"change_id": t.id}))
            if pending is not None:
                pending.state, pending.applied_at = "applied", now
                pending.section_before = base
                pending.agent_version = out["version"]
                text = (f"{name} starts a trial of a new way to play" if pending.kind == "trial"
                        else f"{name} changed how they play")
                events.append(c.Event(0, "prompt_change_applied", persona, [], text,
                                      {"change_id": pending.id, "kind": pending.kind}))
            await s.commit()
    return events


async def undo(s, change_id: str, *, by: str, max_chars: int = 1500) -> dict[str, Any]:
    """Kyle's undo (§6.2). Does not commit; the caller commits and reloads the
    agent store. Raises SelfEvoRefused (409) or LookupError (404)."""
    from agentplatform.api.agent_self import apply_play_section
    row = await s.get(VillagePromptChange, change_id)
    if row is None:
        raise LookupError(change_id)
    if row.state not in UNDOABLE:
        raise SelfEvoRefused(f"that change is already {row.state}")
    later = list((await s.execute(select(VillagePromptChange).where(
        VillagePromptChange.agent == row.agent, VillagePromptChange.id != row.id,
        VillagePromptChange.created_at >= row.created_at,
        VillagePromptChange.state.in_(UNDOABLE)))).scalars())
    later = [r for r in later if (r.created_at, r.id) > (row.created_at, row.id)]
    version = None
    if row.state in LIVE_STATES or any(r.state in LIVE_STATES for r in later):
        out = await apply_play_section(s, row.agent, row.section_before, "village",
                                       changed_by=f"undo:{by}"[:128], max_chars=max_chars)
        version = out["version"]
    for r in (row, *later):
        r.state = "undone"
    return {"id": row.id, "agent": row.agent, "state": "undone", "agent_version": version,
            "dropped": [r.id for r in later]}


# --- what the persona, the planner and Kyle see -------------------------------------

async def own_view(s, persona: str, session_id: str, rules: dict) -> dict[str, Any]:
    """`look`'s self-evolution part: the caller's own marks and changes (ids it
    can link and trial), never another persona's."""
    marks = (await s.execute(select(VillageMark).where(
        VillageMark.agent == persona, VillageMark.session_id == session_id)
        .order_by(VillageMark.created_at))).scalars().all()
    changes = (await s.execute(select(VillagePromptChange).where(
        VillagePromptChange.agent == persona,
        VillagePromptChange.state.in_(("pending", *TRIAL_STATES)))
        .order_by(VillagePromptChange.created_at))).scalars().all()
    edits = int((await s.execute(select(func.count()).select_from(VillagePromptChange).where(
        VillagePromptChange.agent == persona,
        VillagePromptChange.session_id == session_id))).scalar() or 0)
    return {
        "marks": [{"id": m.id, "sentence": m.sentence, "shared": m.shared, "tick": m.tick}
                  for m in marks],
        "marks_left": max(0, c.LIMITS["marks_per_session"] - len(marks)),
        "prompt_changes": [{"id": r.id, "kind": r.kind, "state": r.state, "note": r.note,
                            "in_force": r.state in TRIAL_STATES}
                           for r in changes],
        "prompt_edits_left": max(0, int(rules.get("prompt_edits_per_session") or 3) - edits),
    }


async def reflection_lines(s, persona: str, session_id: str) -> tuple[str, str]:
    """(marked moments, trials and pending changes) for the look-back prompt."""
    view = await own_view(s, persona, session_id, {})
    marks = "\n".join(f"- {m['id']}: {m['sentence']}" for m in view["marks"])
    rows = []
    for ch in view["prompt_changes"]:
        what = ("trial in force (keep or renew with `trial`)" if ch["in_force"]
                else f"{ch['kind']} change waiting for the close")
        rows.append(f"- {ch['id']}: {what}" + (f"; note: {ch['note']}" if ch["note"] else ""))
    return marks, "\n".join(rows)


_WORD = re.compile(r"[A-Za-z][A-Za-z'-]{4,}")
_COMMON = frozenset({"about", "their", "there", "which", "would", "these", "other", "while",
                     "where", "agent", "village", "always", "every", "should", "things"})


def core_words(purpose: str, before: str, after: str) -> list[str]:
    """Purpose-line words a change adds or removes (§9: flagged loudly)."""
    def stem(w: str) -> str:
        for end in ("ing", "ed", "es", "s"):
            if w.endswith(end) and len(w) - len(end) >= 4:
                return w[:-len(end)]
        return w

    def words(t: str) -> dict[str, str]:
        found = {w.lower() for w in _WORD.findall(t or "")} - _COMMON
        return {stem(w): w for w in sorted(found, reverse=True)}
    core, old, new = words(purpose), words(before), words(after)
    touched = core.keys() & (old.keys() ^ new.keys())
    return sorted(old.get(k) or new[k] for k in touched)     # as the section wrote it


async def clip(s, mark_id: str | None) -> dict[str, Any] | None:
    """A linked change's clip: the mark and the public events within ±5 s."""
    if not mark_id:
        return None
    mark = await s.get(VillageMark, mark_id)
    if mark is None:
        return None
    rows = (await s.execute(select(VillageEvent).where(
        VillageEvent.session_id == mark.session_id,
        VillageEvent.tick >= mark.tick - CLIP_HALF_WINDOW_TICKS,
        VillageEvent.tick <= mark.tick + CLIP_HALF_WINDOW_TICKS,
        VillageEvent.superseded.is_(False), VillageEvent.kind != "heartbeat")
        .order_by(VillageEvent.seq).limit(60))).scalars().all()
    return {"label": CLIP_LABEL, "session_id": mark.session_id, "tick": mark.tick,
            "x": mark.x, "y": mark.y, "sentence": mark.sentence,
            "events": [{"seq": r.seq, "tick": r.tick, "kind": r.kind, "actor": r.actor,
                        "public_text": r.public_text} for r in rows]}


def change_out(row: VillagePromptChange, *, purpose: str, clip_: dict | None) -> dict[str, Any]:
    """Kyle's Changes entry (admin only): the section diff is the point of it."""
    return {"id": row.id, "agent": row.agent, "session_id": row.session_id, "kind": row.kind,
            "state": row.state, "note": row.note, "mark_id": row.mark_id,
            "section_before": row.section_before, "section_after": row.section_after,
            "agent_version": row.agent_version,
            "in_force": row.state in LIVE_STATES,
            "created_at": row.created_at.isoformat() if row.created_at else None,
            "applied_at": row.applied_at.isoformat() if row.applied_at else None,
            "core_words": core_words(purpose, row.section_before, row.section_after),
            "clip": clip_, "clip_label": CLIP_LABEL if clip_ else UNLINKED}


async def trials_public(s) -> list[dict[str, Any]]:
    """The Live page's trial tags: who is trying something, in their own note
    (the persona wrote it for people to read). Never the section."""
    rows = (await s.execute(select(VillagePromptChange).where(
        VillagePromptChange.kind == "trial", VillagePromptChange.state.in_(TRIAL_STATES))
        .order_by(VillagePromptChange.created_at))).scalars().all()
    out = []
    for r in rows:
        if r.applied_at is None:
            continue
        name = display_name(r.agent)
        out.append({"agent": r.agent, "change_id": r.id, "has_clip": bool(r.mark_id),
                    "tag": f"{name} is trying {r.note}" if r.note
                    else f"{name} is trying a new way to play"})
    return out
