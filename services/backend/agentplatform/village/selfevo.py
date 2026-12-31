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
  (exactly one more session). If the section was edited since the trial
  applied, it is left alone (`lapsed_skipped`).
- Kyle's `undo` (api/village.py) writes a change's `section_before` back
  through the same helper, and refuses when the section was edited since.
  Undoing a pending change only cancels it; undoing an older change drops
  the later ones.
- A change the helper refuses at close becomes `failed` with its reason.

Section text is private: it lives in `village_prompt_changes` and the agent
prompt, goes to the persona's own runs, and to Kyle's admin Changes list.
Events carry only plain sentences built here, never the section or a note.
"""
import logging
import re
import uuid
from typing import Any

from sqlalchemy import func, select, update

from agentplatform.db import AgentDef, VillageEvent, VillageMark, VillagePromptChange, utcnow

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


def _world_trial(world, actor: dict, args: dict):
    """The row changed with the journal row; this is the public line."""
    keep = args.get("op") == "keep"
    world.emit("trial_kept" if keep else "trial_renewed", actor["id"], [],
               f"{actor['name']} keeps the new way to play" if keep
               else f"{actor['name']} tries the new way to play one more session",
               {"change_id": args.get("change_id")})
    return True, None, {}


def install(world) -> None:
    world.register("mark", _world_mark)
    # The op was in the schema with no handler: every try was refused as "not available yet".
    world.register("op:mark_moment", lambda w, a, op: (
        False, "to mark a moment call the tool with action=mark, not an edit_queue op", {}))
    world.register("prompt", _world_noop)
    world.register("trial", _world_trial)


# --- prompt changes -------------------------------------------------------------

async def current_section(s, persona: str) -> str:
    """The section in the agent prompt now. Raises PlaySectionError (409) when
    the markers are malformed: nothing may be written over a broken section."""
    from agentplatform.api.agent_self import play_section
    row = await s.get(AgentDef, persona)
    return play_section(row.prompt if row is not None else "")


async def latest_pending(s, persona: str) -> VillagePromptChange | None:
    return (await s.execute(select(VillagePromptChange).where(
        VillagePromptChange.agent == persona, VillagePromptChange.state == "pending")
        .order_by(VillagePromptChange.created_at.desc(), VillagePromptChange.id.desc())
        .limit(1).execution_options(populate_existing=True))).scalar_one_or_none()


async def pending_ids(s, persona: str) -> list[str]:
    return list((await s.execute(select(VillagePromptChange.id).where(
        VillagePromptChange.agent == persona,
        VillagePromptChange.state == "pending"))).scalars())


async def check_prompt(s, persona: str, session_id: str, rules: dict, mark_id: str | None) -> str:
    """Refuses past the per-session cap, a mark that isn't the caller's, or a
    prompt whose markers are broken. Returns the section in force now."""
    from agentplatform.api.agent_self import PlaySectionError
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
    try:
        return await current_section(s, persona)
    except PlaySectionError:
        raise SelfEvoRefused("your prompt's 'how I play' markers are broken, so no change can "
                             "apply; Kyle has to fix them first")


def new_change(persona: str, session_id: str, *, before: str, section: str, kind: str,
               note: str | None, mark_id: str | None) -> VillagePromptChange:
    """The pending row (`before` is the section in force now; the close
    rewrites it with the text the change actually replaced)."""
    return VillagePromptChange(agent=persona, session_id=session_id, section_before=before,
                               section_after=section, kind=kind, note=note or None,
                               mark_id=mark_id or None, state="pending")


def stub(s, change_id: str) -> VillagePromptChange:
    """An existing row attached for an UPDATE without a read, so a journal
    `side` (sync, inside the journal row's transaction) can change it."""
    from sqlalchemy.orm import make_transient_to_detached
    row = VillagePromptChange(id=change_id)
    make_transient_to_detached(row)
    s.add(row)
    return row


def supersede_in(s, ids: list[str]) -> None:
    """A later pending edit replaces every earlier one (§6.2). `ids` were read
    under the persona's lock, so the set is the one this edit replaces."""
    for change_id in ids:
        stub(s, change_id).state = SUPERSEDED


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
    """An in-force trial lapses at this close unless this very close applied
    it (a retried close must not lapse a fresh trial) or it was renewed
    during the session now closing."""
    if row.closed_in == session_id:
        return False
    return not (row.state == "renewed" and row.trial_session_id == session_id)


async def in_force_trials(s, persona: str) -> list[VillagePromptChange]:
    """Trials applied at an earlier close and still counting down (row-locked
    where the database supports it)."""
    return list((await s.execute(select(VillagePromptChange).where(
        VillagePromptChange.agent == persona, VillagePromptChange.kind == "trial",
        VillagePromptChange.state.in_(TRIAL_STATES))
        .order_by(VillagePromptChange.created_at).with_for_update())).scalars())


async def _move(s, change_id: str, from_states: tuple[str, ...], **values: Any) -> bool:
    """One conditional state transition: true only if the row was still in
    `from_states` (Postgres row-locks it until commit, so a concurrent undo or
    close sees the new state). Never trust a state read earlier."""
    res = await s.execute(update(VillagePromptChange)
                          .where(VillagePromptChange.id == change_id,
                                 VillagePromptChange.state.in_(from_states))
                          .values(**values).execution_options(synchronize_session=False))
    return res.rowcount == 1


async def lock_agent(s, persona: str) -> int:
    """Lock the persona's AgentDef row for this transaction and return its
    current version: every "is the section still X" check happens under the
    lock, and the write passes the version so an intervening save is a 409."""
    from agentplatform.agentdefs import next_version
    await s.get(AgentDef, persona, with_for_update=True)
    return await next_version(s, persona) - 1


async def _settle(s, persona: str, session_id: str, cap: int, marker: str) -> bool:
    """One persona's close inside one transaction. Returns True when the agent
    prompt was written. Raises PlaySectionError for the caller to record."""
    from agentplatform.api.agent_self import apply_play_section
    version = await lock_agent(s, persona)
    trials = await in_force_trials(s, persona)
    pending = await latest_pending(s, persona)
    due = [t for t in trials if _due(t, session_id)]
    if pending is None and not due:
        return False
    current = await current_section(s, persona)
    now = utcnow()
    # Claim the rows first, conditionally: a change Kyle undid a moment ago is
    # no longer pending and is neither applied nor written.
    if pending is not None and not await _move(s, pending.id, ("pending",), state="applied",
                                               applied_at=now, closed_in=session_id):
        pending = None
    # A new change ends every trial in force. A trial reverts only if the
    # section is still the one it wrote; if someone (Kyle) edited it since,
    # it is left as it is (`lapsed_skipped`).
    ending = trials if pending is not None else due
    ending = [t for t in ending if t.closed_in != session_id
              and await _move(s, t.id, (t.state,), state="lapsed", closed_in=session_id)]
    if pending is None and not ending:
        return False
    edited = bool(ending) and current != ending[-1].section_after
    base = current if (edited or not ending) else ending[0].section_before
    wrote = False
    if pending is not None or (ending and not edited):
        target = pending.section_after if pending is not None else base
        out = await apply_play_section(s, persona, target, "village", version,
                                       changed_by=marker, max_chars=cap)
        wrote = out["changed"]
        if pending is not None:
            await _move(s, pending.id, ("applied",), section_before=base,
                        agent_version=out["version"])
    if edited:
        for t in ending:
            await _move(s, t.id, ("lapsed",), state="lapsed_skipped")
    return wrote


async def close_session(sf, session_id: str, rules: dict, personas: list[str] | None = None,
                        ) -> tuple[list[c.Event], bool]:
    """T-0, after every village run is cancelled: at most one section write per
    persona, each in one transaction with its rows. A change the helper
    refuses becomes `failed` (with the reason) and stops being played; a save
    that raced the close (409) is retried once first.
    Returns (the public events of this close, whether any prompt was written).
    The events are derived from the rows settled in this close, so a retried
    close returns the ones it has not emitted yet (see `unsent`)."""
    from agentplatform.api.agent_self import PlaySectionError
    cap = int(rules.get("play_section_max_chars") or c.LIMITS["section"])
    marker = f"system:village:{session_id}"[:128]
    async with sf() as s:
        names = set(personas or [])
        names |= set((await s.execute(select(VillagePromptChange.agent).where(
            VillagePromptChange.state.in_(("pending", *TRIAL_STATES))))).scalars())
    wrote = False
    for persona in sorted(names):
        reason = None
        for attempt in range(2):
            async with sf() as s:
                try:
                    wrote = await _settle(s, persona, session_id, cap, marker) or wrote
                    await s.commit()
                    reason = None
                    break
                except PlaySectionError as exc:
                    await s.rollback()
                    reason = exc.reason
                    if exc.status != 409 or "changed" not in exc.reason:
                        break
        if reason is None:
            continue
        log.warning("village: %s's section was not written at close: %s", persona, reason)
        async with sf() as s:
            pending = await latest_pending(s, persona)
            if pending is not None:
                await _move(s, pending.id, ("pending",), state="failed", closed_in=session_id,
                            reason=f"not applied: {reason}"[:256])
                await s.commit()
    return await unsent(sf, session_id), wrote


def _event_of(row: VillagePromptChange) -> c.Event | None:
    name = display_name(row.agent)
    data = {"change_id": row.id, "state": row.state}
    if row.state == "applied":
        text = (f"{name} starts a trial of a new way to play" if row.kind == "trial"
                else f"{name} changed how they play")
        return c.Event(0, "prompt_change_applied", row.agent, [], text, {**data, "kind": row.kind})
    if row.state == "lapsed":
        return c.Event(0, "prompt_change_lapsed", row.agent, [], f"{name}'s trial ended", data)
    if row.state == "lapsed_skipped":
        return c.Event(0, "prompt_change_lapsed", row.agent, [],
                       f"{name}'s trial ended; the way to play had been edited since, so it stays",
                       data)
    return None                         # failed: shown on Kyle's Changes list, not in public


async def unsent(sf, session_id: str) -> list[c.Event]:
    """Events for rows settled in this close that the session's event log
    doesn't have yet: emitting them twice is what a retried close must not do."""
    kinds = ("prompt_change_applied", "prompt_change_lapsed")
    async with sf() as s:
        rows = (await s.execute(select(VillagePromptChange).where(
            VillagePromptChange.closed_in == session_id)
            .order_by(VillagePromptChange.agent, VillagePromptChange.created_at))).scalars().all()
        logged = (await s.execute(select(VillageEvent.kind, VillageEvent.data).where(
            VillageEvent.session_id == session_id, VillageEvent.kind.in_(kinds)))).all()
    seen = {(k, (d or {}).get("change_id")) for k, d in logged}
    out = []
    for row in rows:
        ev = _event_of(row)
        if ev is not None and (ev.kind, row.id) not in seen:
            out.append(ev)
    return out


async def undo(s, change_id: str, *, by: str, max_chars: int = 1500) -> dict[str, Any]:
    """Kyle's undo (§6.2). Does not commit; the caller commits and reloads the
    agent store. Writes `section_before` back only if the section is still the
    one the newest live change wrote: an edit made since is never silently
    reverted. Every state move is conditional, so a close settling the same
    row at once can't also apply it. Raises SelfEvoRefused (409) or
    LookupError (404); on a raise nothing may be committed."""
    from agentplatform.api.agent_self import PlaySectionError, apply_play_section
    row = await s.get(VillagePromptChange, change_id)
    if row is None:
        raise LookupError(change_id)
    version = await lock_agent(s, row.agent)
    await s.refresh(row, with_for_update=True)
    if row.state not in UNDOABLE:
        raise SelfEvoRefused(f"that change is already {row.state}")
    later = list((await s.execute(select(VillagePromptChange).where(
        VillagePromptChange.agent == row.agent, VillagePromptChange.id != row.id,
        VillagePromptChange.created_at >= row.created_at,
        VillagePromptChange.state.in_(UNDOABLE)).with_for_update())).scalars())
    later = sorted((r for r in later if (r.created_at, r.id) > (row.created_at, row.id)),
                   key=lambda r: (r.created_at, r.id))
    live = [r for r in (row, *later) if r.state in LIVE_STATES]
    for r in (row, *later):
        if not await _move(s, r.id, (r.state,), state="undone"):
            raise SelfEvoRefused("that change moved on while undoing it; reload and try again")
    written = None
    if live:
        try:
            current = await current_section(s, row.agent)
        except PlaySectionError as exc:
            raise SelfEvoRefused(exc.reason)
        if current != live[-1].section_after:
            raise SelfEvoRefused("the section was edited since this change; "
                                 "nothing was undone, edit it by hand")
        try:
            out = await apply_play_section(s, row.agent, row.section_before, "village", version,
                                           changed_by=f"undo:{by}"[:128], max_chars=max_chars)
        except PlaySectionError as exc:
            raise SelfEvoRefused(exc.reason)
        written = out["version"]
    return {"id": row.id, "agent": row.agent, "state": "undone", "agent_version": written,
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
            "agent_version": row.agent_version, "reason": row.reason,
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
