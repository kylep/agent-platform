"""Residents, wishes and chatter (plan §8): villagers run entirely by code.

A resident is an ordinary world actor (`kind="resident"`) owned by one character
(`add_actor(..., owner=)`). It works through its habits with no model, takes a
break in the square mid-session, gathers at T-3 like everyone else and sleeps
between sessions (a frozen world runs no systems).

Wishes: one plain sentence about something that keeps going wrong, raised only
after the same event repeats (soaked by 2 showers, path blocked 3 times). One
per resident; it clears with a caption when a built object answers it, and it
expires after 3 sessions. Wishes are public, and the planners see them in every
`wait` (glue.EngineView), which gives a character open-ended work.

Chatter: two residents within 3 tiles trade one templated line each; a resident
speaks at most once per 2 minutes, no line repeats within a session, and
`rules.chatter=off` silences it.

`install(world)` wires the per-tick system and the `resident` / `habit_blocked`
handlers; handlers are code, so it runs on every load. All state lives in the
actor dicts and `world.ext["residents"]`, so snapshots round-trip it.
"""
import copy
import re

from . import habits as H
from . import tasks
from .contract import LIMITS
from . import materials as M
from .mapdata import LANDMARKS, cheb, find_path, passable
from .materials import WEAR_BROKEN, secs

SOAK_WISH_AT = 2                 # showers that soaked the resident
BLOCK_WISH_AT = 3                # separate blocked-path occasions
BLOCK_COUNT_GAP = secs(60)       # one occasion per minute at most
WISH_SESSIONS = 3
CHATTER_RADIUS = 3
CHATTER_GAP = secs(120)
ENJOY_RADIUS = 12
ENJOY_GAP = secs(180)
PATH_REASONS = ("can't cross the stream", "there's no way to get there", "the cart can't leave")

_NAME_RE = re.compile(r"^[A-Za-z][A-Za-z' -]{0,31}$")


def _h(when: dict, do: dict, say: str) -> dict:
    return {"when": when, "do": do, "say": say}


IDLE = {"kind": "idle"}

# role -> the habits a resident of that role starts with (the §7.1 grammar).
ROLES: dict[str, list[dict]] = {
    "repairer": [
        _h({"kind": "broken_object_within", "r": 20}, {"kind": "repair_nearest"}, "mending what's broken"),
        _h(IDLE, {"kind": "repair_nearest"}, "mending cracks"),
        _h(IDLE, {"kind": "rest_at", "place": "workshop"}, "waiting by the workshop for repairs"),
    ],
    "carver": [
        _h({"kind": "loose_near_work", "material": "wood"}, {"kind": "stack_loose"}, "tidying the offcuts"),
        _h(IDLE, {"kind": "walk_path", "a": "workshop", "b": "square"}, "looking for makers' names to carve"),
    ],
    "stone_hauler": [
        _h({"kind": "pile_below", "material": "stone", "n": 6},
           {"kind": "fetch", "material": "stone", "to": "pile"}, "bringing stone before it runs out"),
        _h(IDLE, {"kind": "rest_at", "place": "pile"}, "minding the stone pile"),
    ],
    "tool_carrier": [
        _h({"kind": "broken_object_within", "r": 20}, {"kind": "carry_tools_to_broken"},
           "carrying tools to something broken"),
        _h(IDLE, {"kind": "rest_at", "place": "workshop"}, "minding the tools"),
    ],
    "sower": [
        _h({"kind": "ripe_garden"}, {"kind": "harvest"}, "harvesting the garden"),
        _h({"kind": "pile_below", "material": "seeds", "n": 2},
           {"kind": "fetch", "material": "seeds", "to": "pile"}, "gathering seeds"),
        _h(IDLE, {"kind": "rest_at", "place": "garden"}, "tending the garden"),
    ],
    "reed_cutter": [
        _h({"kind": "pile_below", "material": "reeds", "n": 3},
           {"kind": "fetch", "material": "reeds", "to": "pile"}, "cutting reeds"),
        _h({"kind": "pile_below", "material": "clay", "n": 2},
           {"kind": "fetch", "material": "clay", "to": "pile"}, "fetching clay from the far bank"),
        _h(IDLE, {"kind": "walk_path", "a": "pile", "b": "dock"}, "marking the path to the dock"),
    ],
}

# [A21] the starters, per owning character.
STARTERS: dict[str, list[tuple[str, str]]] = {
    "kai": [("Mara", "repairer"), ("Ivo", "carver")],
    "pai": [("Tessa", "stone_hauler"), ("Ben", "tool_carrier")],
    "olu": [("Neri", "sower"), ("Sol", "reed_cutter")],
}

# wish kind -> what raises it and what answers it.
WISHES: dict[str, dict] = {
    "soaked": {"at": SOAK_WISH_AT, "answer": {"function": "shelter"}, "radius": 12,
               "text": "{name} keeps getting soaked when it rains; a shelter would help",
               "granted": "{name} stays dry under {obj} now"},
    "blocked_path": {"at": BLOCK_WISH_AT, "answer": {"kind": "footbridge"}, "radius": None,
                     "text": "{name} keeps getting stuck at the stream; a footbridge would help",
                     "granted": "{name} can cross on {obj} now"},
}

# Chatter templates; {a} speaks to {b}. Each is used at most once per session.
LINES = (
    "{b}, mind the wet planks by the pond.",
    "Morning, {b}. The reeds are tall today.",
    "{b}, have you seen who left the saw out?",
    "The square feels busier lately, {b}.",
    "I heard the stream is louder after rain, {b}.",
    "{b}, the stone pile was low again.",
    "Nice day for hauling, {b}.",
    "{b}, someone built something new near here.",
    "I'll sit a while after this, {b}.",
    "{b}, the garden smells good this time of day.",
    "Do you think the far bank has clay, {b}?",
    "{b}, my back aches from all this carrying.",
    "Busy hands, {b}, busy hands.",
    "{b}, did the rain soak you too?",
    "There's always another crack to mend, {b}.",
    "{b}, I like the sound of hammering.",
)


# --- state ----------------------------------------------------------------------

def _meta(w) -> dict:
    m = w.ext.setdefault("residents", {})
    m.setdefault("sessions", 0)
    m.setdefault("seeded", [])
    m.setdefault("lines_used", [])
    m.setdefault("break_at", None)
    return m


def residents(w, owner: str | None = None) -> list[dict]:
    return [a for _, a in sorted(w.actors.items())
            if a["kind"] == "resident" and (owner is None or a.get("owner") == owner)]


def wishes(w) -> list[dict]:
    """Open wishes, public (the side panel and every planner's `wait`)."""
    out = []
    for r in residents(w):
        wish = r.get("wish")
        if wish:
            out.append({"id": wish["id"], "resident": r["id"], "name": r["name"], "owner": r["owner"],
                        "text": wish["text"], "event": wish["event"], "count": wish["count"],
                        "answer": dict(wish["answer"])})
    return out


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def _name_problem(w, name: str, rid: str | None = None) -> str | None:
    if not _NAME_RE.match(name):
        return "a resident's name is letters, spaces, ' and - only"
    slug = _slug(name)
    from .world import PLAYER_NAMES
    reserved = (set(PLAYER_NAMES) | set(LANDMARKS) | set(w.sources) | set(w.objects) | set(w.projects)
                | set(M.TOOLS) | M.MATERIAL_SET | set(M.SOURCE_KINDS) | set(M.KIND_BY_FUNCTION.values())
                | {kind for _, kind in M.KIND_KEYWORDS} | {"piece", "object", "project", "tile"})
    captions = {_slug(o.get("caption") or "") for o in w.objects.values()}
    if slug in reserved or slug in captions:
        return f"'{name}' is already a name in the village"
    for a in w.actors.values():
        if a["id"] != rid and (a["id"] == slug or a["name"].lower() == name.lower()):
            return f"'{name}' is already a name in the village"
    return None


def create(w, owner: str, name: str, role: str, look: str | None = None,
           x: int | None = None, y: int | None = None) -> tuple[dict | None, str | None]:
    """A new resident owned by `owner` with its role's starting habits."""
    if role not in ROLES:
        return None, f"unknown role '{role}'; roles are {', '.join(ROLES)}"
    if len(residents(w, owner)) >= LIMITS["residents_live"]:
        return None, f"at most {LIMITS['residents_live']} residents each; retire one first"
    why = _name_problem(w, name)
    if why:
        return None, why
    if x is None or y is None:
        x, y = LANDMARKS["square"]
    a = w.add_actor(_slug(name), name, "resident", x, y, owner=owner)
    a.update({"role": role, "look": (look or "")[:LIMITS["ref"]], "wish": None,
              "res": {"soaked": 0, "blocked": 0, "last_block": None, "last_line": None,
                      "enjoyed": None}})
    a["habits"] = copy.deepcopy(ROLES[role])
    w.emit("resident_created", owner, [a["id"]], f"{w.name(owner)} welcomed {name} to the village",
           {"resident": a["id"], "role": role})
    return a, None


def _seed(w) -> None:
    m = _meta(w)
    for pid in sorted(w.actors):
        p = w.actors[pid]
        if p["kind"] != "character" or pid in m["seeded"]:
            continue
        m["seeded"].append(pid)
        for i, (name, role) in enumerate(STARTERS.get(pid, [])):
            if _name_problem(w, name) is None:
                create(w, pid, name, role, x=p["x"] + i + 1, y=p["y"] + 1)


# --- the `resident` action ----------------------------------------------------------

def _owned(w, a: dict, name: str):
    r = w.actors.get(_slug(name))
    if r is None:
        r = next((o for o in w.actors.values() if o["name"].lower() == name.lower()), None)
    if r is None or r["kind"] != "resident":
        return None, f"no resident called '{name}'"
    if r.get("owner") != a["id"]:
        return None, f"{r['name']} isn't one of your residents"
    return r, None


def resident_action(w, a: dict, args: dict):
    """create | edit | retire (reflection only, the caller's own residents)."""
    op, name = args["op"], args["name"]
    if a["kind"] != "character":
        return False, "only characters look after residents", {}
    if op == "create":
        r, why = create(w, a["id"], name, args.get("role") or "", args.get("look"), a["x"], a["y"])
        return (r is not None), why, ({"resident": r["id"]} if r else {})
    r, why = _owned(w, a, name)
    if r is None:
        return False, why, {}
    if op == "retire":
        tasks.release(w, r)
        w.drop_all(r)
        del w.actors[r["id"]]
        w.emit("resident_retired", a["id"], [r["id"]], f"{r['name']} retired from the village",
               {"resident": r["id"]})
        return True, None, {"resident": r["id"]}
    role = args.get("role")
    if role is not None and role not in ROLES:
        return False, f"unknown role '{role}'; roles are {', '.join(ROLES)}", {}
    if role is not None and w.rules["habit_edits"] == "between_sessions" and w.mode == "live":
        return False, "habit changes wait until the session ends", {}
    if role is not None and role != r["role"]:
        r["role"], r["habits"] = role, copy.deepcopy(ROLES[role])
        r["habit_steps"], r["habit"] = [], None
    if args.get("look") is not None:
        r["look"] = args["look"][:LIMITS["ref"]]
    w.emit("resident_edited", a["id"], [r["id"]], f"{a['name']} changed {r['name']}",
           {"resident": r["id"], "role": r["role"]})
    return True, None, {"resident": r["id"]}


# --- offering steps -------------------------------------------------------------------

def offer(w, r: dict, step: dict) -> bool:
    """Append one step to a resident's list, never touching what it is doing:
    only when the list has room, nobody is gathering, and the place is reachable."""
    if w.closing["square"] or len(r["queue"]) >= tasks.QUEUE_CAP:
        return False
    if step.get("target"):
        loc = w.locate(step["target"], r)
        if loc is None:
            return False
        stop = loc["stop"] if passable(loc["x"], loc["y"]) else 2
        if cheb(r["x"], r["y"], loc["x"], loc["y"]) > stop and find_path(
                (r["x"], r["y"]), (loc["x"], loc["y"]), stop, w.bridge, w.paths, r["cart"] is not None) is None:
            return False
    new, _ = tasks.normalize(w, r, step)
    if new is None:
        return False
    r["queue"].append(new)
    r["queue_version"] += 1
    return True


# --- wishes -------------------------------------------------------------------------

def _answering(w, wish_or_spec: dict, x: int, y: int) -> dict | None:
    """A ready object that answers this wish within its range of (x, y)."""
    spec = WISHES[wish_or_spec["event"]] if "event" in wish_or_spec else wish_or_spec
    rng = spec.get("radius")
    for oid in sorted(w.objects):
        o = w.objects[oid]
        if answers(spec, o) and w.usable(o) and (rng is None or cheb(x, y, o["x"], o["y"]) <= rng):
            return o
    return None


def _count(w, r: dict, event: str) -> None:
    if r.get("wish"):
        return                                   # one wish at a time; nothing piles up behind it
    res = r["res"]
    key = "soaked" if event == "soaked" else "blocked"
    res[key] += 1
    spec = WISHES[event]
    if res[key] < spec["at"]:
        return
    count, res[key] = res[key], 0
    if _answering(w, {**spec, "event": event}, r["x"], r["y"]) is not None:
        return                                   # the answer is already built nearby
    m = _meta(w)
    r["wish"] = {"id": w.nid("w"), "event": event, "count": count, "answer": dict(spec["answer"]),
                 "text": spec["text"].format(name=r["name"]), "session": m["sessions"], "tick": w.tick,
                 "x": r["x"], "y": r["y"]}
    w.emit("wish_created", r["id"], [r["id"]], r["wish"]["text"],
           {"wish": r["wish"]["id"], "event": event, "count": count, "owner": r["owner"],
            "answer": dict(spec["answer"])})


def answers(wish: dict, obj: dict) -> bool:
    ans = wish["answer"]
    return bool(obj.get("ready")) and all(obj.get(k) == v for k, v in ans.items())


def _grant(w, r: dict, obj: dict) -> None:
    wish, r["wish"] = r["wish"], None
    r["res"]["soaked"] = r["res"]["blocked"] = 0
    label = obj.get("caption") or obj["kind"]
    text = WISHES[wish["event"]]["granted"].format(name=r["name"], obj=label)
    w.emit("wish_granted", r["id"], [obj["id"], r["id"]], text,
           {"wish": wish["id"], "object": obj["id"], "event": wish["event"]})
    offer(w, r, {"op": "use", "target": obj["id"], "say": f"trying out {label}"[:LIMITS["step_say"]]})


def _grants(w) -> None:
    if w.closing["square"]:
        return
    for r in residents(w):
        wish = r.get("wish")
        if wish:
            obj = _answering(w, wish, wish["x"], wish["y"])
            if obj is not None:
                _grant(w, r, obj)


def habit_blocked(w, a: dict, step: dict, reason: str | None) -> None:
    """tasks hook: a resident's habit step could not go on (tasks cools the habit)."""
    if a["kind"] != "resident" or not reason:
        return
    _on_block(w, a, reason)


def _on_block(w, r: dict, reason: str) -> None:
    if w.closing["square"] or not any(reason.startswith(p) for p in PATH_REASONS):
        return
    res = r["res"]
    if res["last_block"] is None or w.tick - res["last_block"] >= BLOCK_COUNT_GAP:
        res["last_block"] = w.tick           # one occasion per minute, however often it repeats
        _count(w, r, "blocked_path")


def _new_session(w) -> None:
    m = _meta(w)
    m["sessions"] += 1
    w.session["_res"] = m["sessions"]
    m["lines_used"] = []
    end = w.session.get("end_tick")
    m["break_at"] = (w.tick + end) // 2 if end else None
    for r in residents(w):
        wish = r.get("wish")
        if wish and m["sessions"] - wish["session"] >= WISH_SESSIONS:
            r["wish"] = None
            r["res"]["soaked"] = r["res"]["blocked"] = 0
            w.emit("wish_expired", r["id"], [r["id"]], f"{r['name']} stopped hoping for it",
                   {"wish": wish["id"], "event": wish["event"]})


# --- routine, chatter, free time ------------------------------------------------------

def _break(w) -> None:
    m = _meta(w)
    if m["break_at"] is None or w.tick < m["break_at"] or w.closing["square"]:
        return
    m["break_at"] = None
    say = "taking a break in the square"
    for r in residents(w):
        if offer(w, r, {"op": "walk", "target": "square", "say": say}):
            offer(w, r, {"op": "rest", "say": say})
            offer(w, r, {"op": "rest", "say": say})


def _chatter(w) -> None:
    if w.rules.get("chatter", "on") != "on":
        return
    m = _meta(w)
    rs = residents(w)
    for i, a in enumerate(rs):
        for b in rs[i + 1:]:
            if cheb(a["x"], a["y"], b["x"], b["y"]) > CHATTER_RADIUS:
                continue
            if not (_can_speak(w, a) and _can_speak(w, b)):
                continue
            free = [k for k in range(len(LINES)) if k not in m["lines_used"]]
            if len(free) < 2:
                return
            start = (w.tick + len(m["lines_used"])) % len(free)
            for speaker, hearer, k in ((a, b, free[start]), (b, a, free[(start + 1) % len(free)])):
                m["lines_used"].append(k)
                speaker["res"]["last_line"] = w.tick
                line = LINES[k].format(a=speaker["name"], b=hearer["name"])
                w.emit("chatter", speaker["id"], [hearer["id"]], f"{speaker['name']}: {line}",
                       {"line": k, "to": hearer["id"]})


def _can_speak(w, r: dict) -> bool:
    last = r["res"]["last_line"]
    return last is None or w.tick - last >= CHATTER_GAP


def _enjoy(w, r: dict) -> None:
    """Free time: a resident resting near a seat or shelter goes and sits there a
    while. A visit, not a use: it neither wears the object nor counts as its first use."""
    act = r.get("act")
    if not act or act["op"] != "rest" or not act["habit"] or r["queue"]:
        return
    res = r["res"]
    if res["enjoyed"] is not None and w.tick - res["enjoyed"] < ENJOY_GAP:
        return
    best = None
    for oid in sorted(w.objects):
        o = w.objects[oid]
        if o["function"] in ("sit", "shelter", "look") and w.usable(o) and o["wear"] < WEAR_BROKEN:
            d = cheb(r["x"], r["y"], o["x"], o["y"])
            if d <= ENJOY_RADIUS and (best is None or d < best[0]):
                best = (d, o)
    if best is None:
        return
    res["enjoyed"] = w.tick
    o = best[1]
    offer(w, r, {"op": "visit", "target": o["id"],
                 "say": f"enjoying {o.get('caption') or o['kind']}"[:LIMITS["step_say"]]})


# --- the per-tick system ----------------------------------------------------------------

GRANT_EVERY = 20


def system(w) -> None:
    if w.mode != "live":
        return
    if "_res" not in w.session:
        _new_session(w)
    _seed(w)
    rs = {r["id"]: r for r in residents(w)}
    for ev in list(w._out):
        if ev.kind == "rain_started":
            for r in rs.values():
                if not w.covered(r["x"], r["y"]):
                    _count(w, r, "soaked")
        elif ev.kind == "step_blocked" and ev.actor in rs:
            _on_block(w, rs[ev.actor], ev.data.get("reason") or "")
    if w.tick % GRANT_EVERY == 0:
        _grants(w)
    _break(w)
    for r in rs.values():
        _enjoy(w, r)
    _chatter(w)


def _before_freeze(prev):
    def hook(w) -> None:
        if prev is not None:
            prev(w)
        for r in residents(w):
            r["caption"] = "asleep"
    return hook


def install(w) -> None:
    w.register("resident", resident_action)
    w.register("habit_blocked", habit_blocked)
    if system not in w.systems:
        w.systems.append(system)
    if not getattr(w.handlers.get("before_freeze"), "_residents", False):
        hook = _before_freeze(w.handlers.get("before_freeze"))
        hook._residents = True
        w.register("before_freeze", hook)


def validate_roles() -> list[str]:
    """Every starter habit list passes the habit grammar (a unit test calls this)."""
    errs: list[str] = []
    for role, hs in ROLES.items():
        errs += [f"{role}: {e}" for e in H.validate(hs)]
    return errs

