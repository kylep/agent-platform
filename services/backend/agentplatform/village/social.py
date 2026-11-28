"""Social play (plan §5.2 ops, §7 actions; design "Social play", "Reminders",
"Pulls", "Shared visits"): invitations and shared visits, pulls, told news,
and the private desk that hands each planner its own knowledge and reminders.

Two halves:
- World side (deterministic, snapshotted under `world.ext["social"]`):
  `install(world)` registers the `invite` / `answer` / `pull` actions, their
  `op:` twins for `edit_queue`, and one per-tick system that runs shared
  visits. Code never sends or repeats an invitation; a visit happens only when
  the invitee accepts (its own queue gets the `visit` step), and whoever
  arrives first waits at most `invite_wait_s` (60 s) before moving on.
- Engine side (`PrivateDesk`): PRIVATE text. Knowledge rows (told / tried /
  saw) derived from tick events and reminders from the persona's own notes.
  It lives outside the world, so nothing here can reach a snapshot, event,
  frame or public API; the planner gets it only inside its own `wait` reply
  (one `village_data_block`). Rows are persisted by `flush` from the host's
  slow loop.
"""
import logging
from typing import Any

from .contract import LIMITS, TICK_HZ, VIEW_RADIUS
from .mapdata import cheb

log = logging.getLogger("village.social")

INVITE_OPEN = ("open", "later")
INVITE_FINAL = ("declined", "met", "lapsed", "expired")
INVITE_EXPIRE_S = 600          # an unanswered or never-attended invitation quietly lapses
AT_PLACE = 2                   # tiles: "arrived" at a visit place
PASSES = 2                     # tiles: a reminder's place or object is "passed"
HISTORY_CAP = 50
VISITS_CAP = 100
PULL_DIRECTIONS = ("toward", "away")
MAX_REMINDERS = 2
PEER_STEPS = {"none": 0, "next1": 1, "next3_in_view": 3, "full": None}


# --- world state -------------------------------------------------------------------

def state(w) -> dict:
    return w.ext.setdefault("social", {"invites": {}, "pulls": {}, "visits": []})


def _ticks(s: float) -> int:
    return int(s * TICK_HZ)


def _character(w, who: str | None) -> dict | None:
    o = w.actors.get((who or "").strip().lower())
    if o is None:
        o = next((x for x in w.actors.values() if x["name"].lower() == (who or "").strip().lower()), None)
    return o if o is not None and o["kind"] == "character" else None


# --- invitations ----------------------------------------------------------------------

def invite(w, a: dict, args: dict):
    to = _character(w, args.get("to"))
    if to is None:
        return False, f"nobody called '{args.get('to')}' to invite (only characters can be invited)", {}
    if to["id"] == a["id"]:
        return False, "you can't invite yourself", {}
    loc = w.locate(args.get("place"), a)
    if loc is None or loc["kind"] == "actor":
        return False, f"don't know the place '{args.get('place')}'; name a place, object or tile:x,y", {}
    inv = state(w)["invites"]
    if any(i["from"] == a["id"] and i["to"] == to["id"] and i["state"] in INVITE_OPEN + ("accepted",)
           for i in inv.values()):
        return False, f"you already invited {to['name']}; wait for the answer", {}
    iid = w.nid("i")
    line = args["line"][:LIMITS["line"]]
    inv[iid] = {"id": iid, "from": a["id"], "to": to["id"], "place": args["place"],
                "x": loc["x"], "y": loc["y"], "line": line, "state": "open", "at": w.tick,
                "answered_at": None, "arrived": {}}
    w.emit("invite", a["id"], [to["id"]], f"{a['name']} invites {to['name']}: {line}",
           {"invite": iid, "to": to["id"], "place": args["place"], "line": line})
    return True, None, {"invite_id": iid}


def answer(w, a: dict, args: dict):
    inv = state(w)["invites"].get(str(args.get("invite_id")))
    if inv is None or inv["to"] != a["id"]:
        return False, f"no invitation '{args.get('invite_id')}' for you", {}
    if inv["state"] not in INVITE_OPEN:
        return False, f"that invitation is already {inv['state']}", {}
    reply = args["reply"]
    inv["answered_at"] = w.tick
    data: dict[str, Any] = {}
    if reply == "accept":
        inv["state"] = "accepted"
        # The invitee chose it, so its own list gets the visit, after everything
        # already queued (design "Order": commitments, habits, then chosen visits).
        from . import tasks
        sid = f"v{inv['id']}"
        res = tasks.edit_queue(w, a, {"base_version": a["queue_version"], "ops": [
            {"op": "append", "steps": [{"op": "visit", "target": inv["place"], "id": sid,
                                        "say": f"meeting {w.name(inv['from'])}"[:LIMITS["step_say"]]}]}]})
        data["visit_step"] = sid if res.state == "applied" else None
    elif reply == "decline":
        inv["state"] = "declined"
        _release_waits(w, inv["from"], a["id"], f"{a['name']} said no")
    else:
        inv["state"] = "later"
    w.emit("invite_answered", a["id"], [inv["from"]],
           f"{a['name']} {'accepted' if reply == 'accept' else 'said ' + reply} "
           f"{w.name(inv['from'])}'s invitation",
           {"invite": inv["id"], "reply": reply})
    return True, None, data


def _release_waits(w, aid: str, other: str, reason: str) -> None:
    """`aid` stops waiting for `other`: unfinished wait_for steps are skipped (no penalty)."""
    from . import tasks
    a = w.actors.get(aid)
    if a is None:
        return
    for s in list(a["queue"]):
        if s["op"] == "wait_for" and (s.get("target") or "").lower() in (other, w.name(other).lower()) \
                and s["state"] in ("queued", "active", "blocked"):
            if s["state"] == "active":
                tasks.release(w, a)
            tasks._finish(w, a, s, "skipped", reason)


def _at(w, aid: str, inv: dict) -> bool:
    o = w.actors.get(aid)
    return o is not None and cheb(o["x"], o["y"], inv["x"], inv["y"]) <= AT_PLACE


def _visiting_there(a: dict, inv: dict, w) -> bool:
    act = a.get("act")
    if not act or act.get("op") != "visit" or act.get("habit"):
        return False
    loc = w.locate(act.get("target"), a)
    return loc is not None and cheb(loc["x"], loc["y"], inv["x"], inv["y"]) <= AT_PLACE


def tick(w) -> None:
    """Per-tick system: meet, wait (≤ invite_wait_s), lapse, expire."""
    soc = state(w)
    wait = _ticks(LIMITS["invite_wait_s"])
    for iid in sorted(soc["invites"]):
        inv = soc["invites"][iid]
        st = inv["state"]
        if st in INVITE_FINAL:
            continue
        if st in INVITE_OPEN:
            if w.tick - inv["at"] >= _ticks(INVITE_EXPIRE_S):
                inv["state"] = "expired"
            continue
        pair = (inv["from"], inv["to"])
        here = [p for p in pair if _at(w, p, inv)]
        for p in here:
            inv["arrived"].setdefault(p, w.tick)
        if len(here) == 2:
            inv["state"] = "met"
            soc["visits"].append({"invite": iid, "who": list(pair), "place": inv["place"],
                                  "x": inv["x"], "y": inv["y"], "t": w.tick})
            del soc["visits"][:-VISITS_CAP]
            w.emit("visit_started", inv["from"], list(pair),
                   f"{w.name(inv['from'])} and {w.name(inv['to'])} meet at the "
                   f"{str(inv['place']).replace('_', ' ')}",
                   {"invite": iid, "together": True, "x": inv["x"], "y": inv["y"]})
            continue
        if inv["arrived"]:
            first = min(inv["arrived"].values())
            if w.tick - first >= wait:
                inv["state"] = "lapsed"
                for p in inv["arrived"]:
                    _release_waits(w, p, pair[1] if p == pair[0] else pair[0], "moving on")
                waiter = sorted(inv["arrived"], key=lambda p: inv["arrived"][p])[0]
                w.emit("visit_ended", waiter, list(pair), f"{w.name(waiter)} waited a while and moved on",
                       {"invite": iid, "lapsed": True})
                continue
            for p in inv["arrived"]:
                a = w.actors[p]
                act = a.get("act")
                # Whoever arrived first lingers until the other comes (or the wait runs out).
                if _visiting_there(a, inv, w) and act.get("timer") == "linger" and act.get("left", 0) <= 1:
                    act["left"] = 2
        elif w.tick - (inv["answered_at"] or inv["at"]) >= _ticks(INVITE_EXPIRE_S):
            inv["state"] = "expired"
    _wait_for_cap(w, soc, wait)


def _wait_for_cap(w, soc: dict, wait: int) -> None:
    """Nobody waits past 60 s for an invitation partner: a blocked wait_for on
    someone you share an unfinished invitation with gives way, without penalty."""
    partners: dict[str, set[str]] = {}
    for inv in soc["invites"].values():
        if inv["state"] in INVITE_OPEN + ("accepted",):
            partners.setdefault(inv["from"], set()).add(inv["to"])
            partners.setdefault(inv["to"], set()).add(inv["from"])
    for aid in sorted(partners):
        a = w.actors.get(aid)
        if a is None:
            continue
        for s in list(a["queue"]):
            other = (s.get("target") or "").lower()
            if s["op"] == "wait_for" and other in partners[aid] and s["state"] == "blocked" \
                    and s.get("blocked_since") is not None and w.tick - s["blocked_since"] >= wait:
                _release_waits(w, aid, other, "moving on")


# --- pulls -----------------------------------------------------------------------------

def pull(w, a: dict, args: dict):
    toward = str(args.get("toward", "")).strip().lower()
    if toward not in PULL_DIRECTIONS:
        return False, "toward must be 'toward' (drawn to it) or 'away' (put off by it)", {}
    target = str(args.get("target", "")).strip()
    loc = w.locate(target, a)
    if loc is None or (loc["kind"] == "actor" and loc["id"] == a["id"]):
        return False, f"don't know '{target}'; a pull is about a place, object or character", {}
    rec = state(w)["pulls"].setdefault(a["id"], {"active": [], "history": []})
    key = loc["id"]
    line = args["line"][:LIMITS["line"]]
    for old in [p for p in rec["active"] if p["about"] == key]:
        rec["active"].remove(old)
        rec["history"].append({**old, "until": w.tick})
    while len(rec["active"]) >= LIMITS["pulls_active"]:
        rec["history"].append({**rec["active"].pop(0), "until": w.tick})
    rec["active"].append({"about": key, "target": target, "toward": toward, "line": line, "at": w.tick})
    del rec["history"][:-HISTORY_CAP]
    subjects = [key] if loc["kind"] == "actor" else []
    w.emit("pull_set", a["id"], subjects, f"{a['name']}: {line}",
           {"about": key, "toward": toward, "x": loc["x"], "y": loc["y"]})
    return True, None, {"active": len(rec["active"])}


# --- what a character sees ---------------------------------------------------------------

def self_view(w, aid: str) -> dict[str, Any]:
    """Invitations to and from `aid`, and its own pulls (all public words)."""
    soc = state(w)
    got = [{"id": i["id"], "from": i["from"], "place": i["place"], "line": i["line"], "state": i["state"]}
           for _, i in sorted(soc["invites"].items()) if i["to"] == aid and i["state"] in INVITE_OPEN]
    sent = [{"id": i["id"], "to": i["to"], "place": i["place"], "state": i["state"]}
            for _, i in sorted(soc["invites"].items())
            if i["from"] == aid and i["state"] in INVITE_OPEN + ("accepted",)]
    pulls = [{k: p[k] for k in ("target", "toward", "line")}
             for p in (soc["pulls"].get(aid) or {}).get("active", [])]
    out: dict[str, Any] = {}
    if got:
        out["invitations"] = got
    if sent:
        out["invited"] = sent
    if pulls:
        out["pulls"] = pulls
    return out


def peer_steps(other: dict, rule: str) -> list[dict[str, Any]] | None:
    """Another actor's upcoming steps as `peer_queue_visibility` allows (the
    caller only lists actors inside the viewer's view circle)."""
    n = PEER_STEPS.get(rule, 0)
    if n == 0:
        return None
    steps = [s for s in other.get("queue") or [] if s.get("state") in ("queued", "active", "blocked")]
    return [{k: s[k] for k in ("op", "target", "say", "state") if s.get(k)}
            for s in (steps if n is None else steps[:n])]


# --- engine side: the private desk -------------------------------------------------------

def knowledge_rows(w, events) -> list[dict[str, Any]]:
    """told (listeners in view of a `tell`), tried (the actor of a rule outcome)
    and saw (its witnesses). Only characters keep knowledge."""
    out: list[dict[str, Any]] = []

    def chars(ids):
        return [i for i in ids or [] if (w.actors.get(i) or {}).get("kind") == "character"]

    for ev in events:
        if ev.kind == "tell":
            claim = ev.data.get("claim") or ev.data.get("line")
            for who in chars(ev.data.get("witnesses")):
                if who != ev.actor:
                    out.append({"agent": who, "kind": "told", "rule_key": ev.data.get("rule_key"),
                                "claim": claim, "text": claim, "source_agent": ev.actor})
        elif ev.kind == "rule_outcome":
            claim = ev.data.get("claim")
            if (w.actors.get(ev.actor or "") or {}).get("kind") == "character":
                out.append({"agent": ev.actor, "kind": "tried", "rule_key": ev.data.get("rule_key"),
                            "claim": claim, "text": ev.public_text or claim, "source_agent": None})
            for who in chars(ev.data.get("witnesses")):
                if who != ev.actor:
                    out.append({"agent": who, "kind": "saw", "rule_key": ev.data.get("rule_key"),
                                "claim": claim, "text": ev.public_text or claim, "source_agent": ev.actor})
    return out


def _source(row: dict) -> str:
    who = row.get("source_agent")
    return f"agent:{who}" if who else "the village"


class PrivateDesk:
    """Per-persona private inbox for one session. Sync (the planner hub reads
    it inside `wait`); `flush` persists from the slow loop."""

    def __init__(self) -> None:
        self.session_id: str | None = None
        self.inbox: dict[str, list[dict[str, Any]]] = {}
        self.notes: dict[str, list[dict[str, Any]]] = {}
        self.fired: set[str] = set()
        self.rows: list[dict[str, Any]] = []          # knowledge rows to insert
        self.shown: list[str] = []                    # note ids fired this session

    def open(self, session_id: str, notes: list[dict[str, Any]] | None = None) -> None:
        self.session_id = session_id
        self.inbox, self.notes, self.fired, self.rows, self.shown = {}, {}, set(), [], []
        for n in notes or []:
            self.add_note(n["agent"], n)

    def add_note(self, persona: str, note: dict[str, Any]) -> None:
        if note.get("links"):
            self.notes.setdefault(persona, []).append(
                {"id": note["id"], "text": note["text"], "links": list(note["links"])})

    def observe(self, w, events) -> None:
        if w is None or self.session_id is None:
            return
        for row in knowledge_rows(w, events):
            self.inbox.setdefault(row["agent"], []).append(
                {"kind": row["kind"], "text": row["text"], "source": _source(row)})
            self.rows.append({**row, "session_id": self.session_id})

    def _triggered(self, w, a: dict, links: list[str]) -> bool:
        for link in links:
            loc = w.locate(str(link), a)
            if loc is None or (loc["kind"] == "actor" and loc["id"] == a["id"]):
                continue
            reach = VIEW_RADIUS if loc["kind"] == "actor" else PASSES
            if cheb(a["x"], a["y"], loc["x"], loc["y"]) <= reach:
                return True
        return False

    def take(self, persona: str, w) -> dict[str, Any]:
        """New knowledge (once) and up to two reminders (each once per session)."""
        knowledge = self.inbox.pop(persona, [])
        reminders: list[str] = []
        a = w.actors.get(persona) if w is not None else None
        if a is not None:
            for n in self.notes.get(persona, []):
                if len(reminders) >= MAX_REMINDERS:
                    break
                if n["id"] in self.fired or not self._triggered(w, a, n["links"]):
                    continue
                self.fired.add(n["id"])
                self.shown.append(n["id"])
                reminders.append(n["text"])
        return {"knowledge": knowledge, "reminders": reminders}

    async def flush(self, sf) -> None:
        if not self.rows and not self.shown:
            return
        from sqlalchemy import update

        from agentplatform.db import VillageKnowledge, VillageNote
        rows, shown, sid = self.rows, self.shown, self.session_id
        self.rows, self.shown = [], []
        try:
            async with sf() as s:
                for r in rows:
                    s.add(VillageKnowledge(agent=r["agent"], kind=r["kind"], rule_key=(r.get("rule_key") or None)
                                           and str(r["rule_key"])[:64], claim=(r.get("claim") or "")[:140] or None,
                                           text=(r.get("text") or "")[:280], source_agent=r.get("source_agent"),
                                           session_id=r["session_id"]))
                if shown:
                    await s.execute(update(VillageNote).where(VillageNote.id.in_(shown))
                                    .values(shown_session_id=sid))
                await s.commit()
        except Exception:
            log.warning("village: private rows not saved; retrying next loop", exc_info=True)
            self.rows, self.shown = rows + self.rows, shown + self.shown


async def load_notes(sf, session_id: str, personas: list[str]) -> list[dict[str, Any]]:
    """Each persona's linked notes that have not reminded it this session."""
    from sqlalchemy import or_, select

    from agentplatform.db import VillageNote
    async with sf() as s:
        rows = (await s.execute(select(VillageNote).where(
            VillageNote.agent.in_(personas),
            or_(VillageNote.shown_session_id.is_(None), VillageNote.shown_session_id != session_id))
            .order_by(VillageNote.created_at))).scalars()
        return [{"id": r.id, "agent": r.agent, "text": r.text, "links": r.links or []}
                for r in rows if r.links]


# --- install -----------------------------------------------------------------------------

WORLD_HANDLERS = {"invite": invite, "answer": answer, "pull": pull,
                  "op:invite": invite, "op:answer_invite": answer, "op:pull": pull}


def install(world) -> None:
    for name, fn in WORLD_HANDLERS.items():
        world.register(name, fn)
    if tick not in world.systems:
        world.systems.append(tick)
