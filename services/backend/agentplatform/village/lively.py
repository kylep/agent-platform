"""The show (2026-12-31): what makes a session worth watching.

The session of 2026-12-31 built nothing: 487 of its players' 600 steps were
`rest`, three players waited on one crop, and nothing told a planner that this
was dull. This unit gives every session with a length

- an arc: an opening (raise the village's centrepiece together), a middle (own
  builds, swaps, one scarce find) and a finale (finish, tour, celebrate);
- spare-time work: when a character's list has nothing it can do right now, its
  hands carry on with its own open build, the centrepiece or a neighbour's
  build, and after a while start its next idea. The planner's own steps always
  come first, and `drop_plan` still drops a build;
- `view()`: the small `show` block in every planner `wait` reply.

`rules.lively = "off"` switches all of it off from the next session. The state
is `world.session["show"]`: plain JSON, inside the snapshot, gone when the next
session opens. Pure code: no clock, no I/O, no model.
"""
import re
from collections import Counter

from . import materials as M
from . import weather
from .contract import LIMITS, TICK_HZ
from .mapdata import BRIDGE, LANDMARKS, PATH, cheb, passable, terrain_at
from .materials import secs

OPENING_MAX_S = 300
CENTRE_SHARE, CENTRE_MAX = 8, 24  # the centrepiece: pieces a player, and in all (12 went up in 2 minutes)
HANDS_START_MAX = 7               # builds a session the hands may start unasked, per player
MAP_FULL = 120                    # objects standing: past this only a planner starts more
LAST_START = secs(150)            # not this close to the walk to the square
START_OWN_AFTER = secs(40)        # no build of its own for this long: the hands start the next idea
SPARE_COOL = secs(8)
GIVE_UP = secs(45)                # a blocked step (180 s without the show)
GIVE_UP_CROP = secs(12)
CROP_REASONS = ("nothing is ripe yet", "something is already growing")
WAIT_PATIENCE = secs(45)          # hands stand still for a neighbour this long
SWAP_WINDOW = secs(300)
LINE_EVERY = secs(15)             # a line written on a working step is said aloud at most this often
SPOKEN_OPS = frozenset({"visit", "place", "drop", "plant", "harvest", "use", "carry_to"})
NUDGE_EVERY = secs(120)
CHEER_EVERY = secs(10)
TOOL_MEND_AT = 6                  # of materials.TOOL_BREAK (12)
SPACING = 2                       # tiles between two objects
SPREAD_RADIUS = 14
TOUR_RADIUS = 16
IDLE_OPS = frozenset({"rest", "look"})

CENTREPIECES = ("A lantern tower", "A long supper table", "A wishing well", "A music stand", "A star pole")
PRIZES = ("the blue driftglass", "the old brass bell", "the striped shell", "the fallen star")
PRIZE_SPOTS = ("dock", "garden", "workshop", "woods", "hillside")

# (caption, function, materials, size, place): the first ones are small, so
# something is finished early. Starting points in each player's own style; a
# planner may build anything else instead.
IDEAS: dict[str, tuple] = {
    "pai": (("A job board", "look", ("wood", "reeds"), 3, "tile:38,24"),
            ("A workbench", "sit", ("wood", "wood", "stone"), 5, "tile:41,25"),
            ("A wish box", "store", ("reeds", "wood"), 4, "tile:39,22"),
            ("A tool rack", "store", ("wood", "reeds"), 6, "tile:42,28"),
            ("A mending stool", "sit", ("reeds", "wood"), 5, "tile:35,29"),
            ("A workshop lantern", "look", ("reeds", "wood", "stone"), 6, "tile:43,23"),
            ("A paint shed", "shelter", ("wood", "reeds"), 8, "tile:44,26"),
            ("A parcel shelf", "store", ("wood", "reeds"), 6, "tile:35,25"),
            ("A thank-you wall", "look", ("reeds", "wood", "reeds", "stone"), 8, "tile:40,30"),
            ("A sharpening wheel", "look", ("wood", "wood", "stone"), 6, "tile:45,29")),
    "kai": (("A tiny house", "shelter", ("wood", "reeds"), 3, "tile:25,18"),
            ("A tiny well", "look", ("wood", "stone"), 4, "tile:23,20"),
            ("A tiny mill", "look", ("wood", "reeds"), 6, "tile:25,22"),
            ("A tiny market stall", "store", ("reeds", "wood"), 5, "tile:26,20"),
            ("A tiny bell tower", "look", ("wood", "reeds", "stone"), 7, "tile:23,24"),
            ("A tiny inn", "shelter", ("wood", "wood", "stone"), 6, "tile:23,16"),
            ("A tiny bakery", "shelter", ("wood", "reeds"), 5, "tile:25,14"),
            ("A tiny library", "store", ("wood", "reeds"), 6, "tile:22,18"),
            ("A tiny town hall", "shelter", ("wood", "reeds", "wood", "stone"), 8, "tile:26,16"),
            ("A tiny boathouse", "shelter", ("reeds", "wood"), 5, "tile:26,24")),
    "olu": (("A flag: it rains before halfway", "look", ("reeds", "wood"), 2, "tile:40,18"),
            ("A flag: Pai finishes more than Kai", "look", ("reeds", "stone"), 4, "tile:38,16"),
            ("A lookout post", "look", ("reeds", "wood"), 6, "tile:45,23"),
            ("A flag: somebody trades today", "look", ("reeds", "wood"), 4, "tile:37,12"),
            ("A rain gauge", "look", ("reeds", "reeds", "stone"), 5, "tile:39,10"),
            ("A star chart table", "look", ("reeds", "wood"), 6, "tile:35,9"),
            ("A wind sock", "look", ("reeds",), 5, "tile:50,22"),
            ("A sundial", "look", ("reeds", "wood", "stone"), 6, "tile:28,13"),
            ("A sample shelf", "store", ("wood", "reeds"), 6, "tile:46,25")),
}
ANYONE = (("A little signpost", "look", ("wood", "reeds"), 3, "tile:26,26"),
          ("A picnic seat", "sit", ("reeds", "wood"), 5, "tile:42,24"),
          ("A reading nook", "shelter", ("reeds", "wood"), 6, "tile:30,26"))
# Flags whose guess the session itself can settle: (world, show) -> was it right?
FLAGS = {
    "A flag: it rains before halfway": lambda w, s: s["rain_at"] is not None and (
        s["rain_at"] - s["start"]) * 2 <= w.session["end_tick"] - s["start"],
    "A flag: Pai finishes more than Kai": lambda w, s: (
        s["tally"].get("pai", {}).get("built", 0) > s["tally"].get("kai", {}).get("built", 0)),
    "A flag: somebody trades today": lambda w, s: s["swaps"] > 0,
}

GOALS = {
    "opening": "Raise {centre} in the square together: every player brings {share} pieces.",
    "middle": "Finish your own build, then the next. Swap, help a neighbour, invite someone over.",
    "finale": "Finish what is open, then everyone gathers in the square to celebrate what was built.",
}


# --- state ----------------------------------------------------------------------------

def show(w) -> dict | None:
    return w.session.get("show")


def characters(w) -> list[dict]:
    return [a for _, a in sorted(w.actors.items()) if a["kind"] == "character" and not a.get("asleep")]


def open_session(w) -> None:
    """`session_open` with a length: spread old stacks out, set up the arc."""
    w.session["show"] = {
        "act": "opening", "start": w.tick, "centre": None, "share": 0, "prize": None, "prize_name": None,
        "built": [], "gifts": {}, "tally": {}, "no_build_since": {}, "party": False, "next_cheer": None,
        "cheers": 0, "started": {}, "said": {}, "rain_at": None, "huddled": True, "swaps": 0, "flags": {}}
    _unstack(w)
    s, players = show(w), characters(w)
    if not players:
        return
    standing = [o for _, o in sorted(w.objects.items()) if o.get("centrepiece") and not o["ready"]]
    if standing:
        obj = standing[0]                      # last session's, still unfinished
    else:
        done = sum(1 for o in w.objects.values() if o.get("centrepiece"))
        obj = w.new_object(None, CENTREPIECES[done % len(CENTREPIECES)], "look", ["wood", "reeds", "stone"],
                           min(CENTRE_MAX, CENTRE_SHARE * len(players)), *free_spot(w, *LANDMARKS["square"]))
        obj["centrepiece"] = True
        w.announce_site(obj, None, f"The village begins {obj['caption'][:1].lower()}{obj['caption'][1:]}")
    s["centre"] = obj["id"]
    s["share"] = -(-len(obj["slots"]) // len(players))
    _announce(w)


def goal(w) -> str:
    s = show(w)
    obj = w.objects.get(s["centre"]) or {}
    name = obj.get("caption") or "the centrepiece"
    return GOALS[s["act"]].format(centre=name[:1].lower() + name[1:], share=s["share"])


def _announce(w) -> None:
    s = show(w)
    w.emit("act_started", None, [s["centre"]] if s["centre"] else [], goal(w),
           {"act": s["act"], "object": s["centre"]})


# --- room on the map --------------------------------------------------------------------

def free_spot(w, x: int, y: int, skip: str | None = None) -> tuple[int, int]:
    """The nearest tile to (x, y) with room for an object: walkable, off the paths,
    places and sources, and SPACING tiles from every other object (next to it when
    (x, y) is under a roof, so work placed at a shelter stays dry)."""
    space = 1 if w.covered(x, y) else SPACING
    taken = [(o["x"], o["y"]) for oid, o in w.objects.items() if oid != skip]
    keep = {(s["x"], s["y"]) for s in w.sources.values()} | set(LANDMARKS.values())
    best = None
    for ty in range(y - SPREAD_RADIUS, y + SPREAD_RADIUS + 1):
        for tx in range(x - SPREAD_RADIUS, x + SPREAD_RADIUS + 1):
            if (tx, ty) in keep or not passable(tx, ty, w.bridge, w.paths) \
                    or terrain_at(tx, ty, w.bridge, w.paths) in (PATH, BRIDGE) \
                    or (ty < 6) != (y < 6) \
                    or any(cheb(tx, ty, ox, oy) < space for ox, oy in taken):
                continue
            key = (cheb(tx, ty, x, y), abs(tx - x) + abs(ty - y), ty, tx)
            best = key if best is None or key < best else best
    return (x, y) if best is None else (best[3], best[2])


def _unstack(w) -> None:
    """Objects from before `free_spot` share tiles (8 on the square's): keep the
    first where it stands and give each other one its own tile close by."""
    seen: set[tuple[int, int]] = set()
    for oid in sorted(w.objects, key=lambda i: int(i[1:])):
        o = w.objects[oid]
        if o["kind"] == "footbridge" or o.get("moving") or o.get("carried_by") \
                or any(a["cart"] == oid for a in w.actors.values()):
            continue
        if (o["x"], o["y"]) in seen:
            o["x"], o["y"] = free_spot(w, o["x"], o["y"], skip=oid)
            w.emit("object_moved", None, [oid], f"{o['caption'] or o['kind']} got a spot of its own",
                   {"object": oid, "x": o["x"], "y": o["y"]})
        seen.add((o["x"], o["y"]))


# --- builds ----------------------------------------------------------------------------

def needs(obj: dict) -> list[str]:
    return [s["m"] for s in obj["slots"] if s["piece"] is None]


def open_builds(w, owner: str | None = None) -> list[dict]:
    """Unfinished builds (the centrepiece aside), oldest first."""
    return [o for _, o in sorted(w.objects.items(), key=lambda kv: int(kv[0][1:]))
            if not o["ready"] and not o.get("moving") and not o.get("centrepiece")
            and (owner is None or o["owner"] == owner)]


def centrepiece(w) -> dict | None:
    s = show(w)
    obj = w.objects.get(s["centre"]) if s and s["centre"] else None
    return obj if obj is not None and not obj["ready"] else None


def _brought(w, aid: str) -> int:
    return (show(w)["tally"].get(aid) or {}).get("centre", 0)


def next_idea(w, a: dict) -> dict:
    """A `start_project` op for this player's next build. Pai answers wishes first."""
    if a["id"] == "pai":
        for r in w.actors.values():
            wish = r.get("wish")
            if wish and wish["answer"].get("function") == "shelter":
                cap = f"A shelter for {r['name']}"
                if not any(o["caption"] == cap for o in w.objects.values()):
                    return {"op": "start_project", "caption": cap, "function": "shelter",
                            "materials": ["wood", "reeds"], "size": 4, "place": f"tile:{wish['x']},{wish['y']}"}
    ideas = IDEAS.get(a["id"], ANYONE)
    count = Counter(o["caption"] for o in w.objects.values())
    cap, fn, mats, size, place = min(ideas, key=lambda i: (count[i[0]], ideas.index(i)))
    return {"op": "start_project", "caption": cap, "function": fn, "materials": list(mats), "size": size,
            "place": place}


def build_steps(w, a: dict, obj: dict) -> list[dict]:
    """Ready-made steps for one round trip: fetch what fits, then fit it. [] when
    nothing it needs can be had right now."""
    room = (LIMITS["cart_carry"] if a["cart"] else LIMITS["carry"]) - len(a["carry"])
    want, have = needs(obj), 0
    for pid in a["carry"]:
        p = w.pieces[pid]
        if p["split"] or (p["wet"] and p["m"] == "wood"):
            continue
        if p["m"] in want:
            want.remove(p["m"])
            have += 1
        elif p.get("special") and want:
            want.pop()
            have += 1
    steps: list[dict] = []
    if a["carry"] and not have and room <= 0:
        steps.append({"op": "drop"})
        room = LIMITS["carry"]
    x, y = a["x"], a["y"]
    while room > 0 and want:
        best = None
        for m in sorted(set(want)):
            if w.is_raining() and m in ("wood", "clay"):
                continue                       # it would soak on the way
            cand, _ = w.pick_candidate({**a, "x": x, "y": y}, m, True)
            if cand is None or (cand[0] == "piece" and w.pieces[cand[1]]["wet"]):
                continue
            src = w.sources[cand[1]] if cand[0] == "source" else None
            cx, cy = (src["x"], src["y"]) if src else w.piece_xy(w.pieces[cand[1]])
            key = (abs(x - cx) + abs(y - cy), m, cx, cy)
            best = key if best is None or key < best else best
        # A second material is only worth it when it is close to the way back.
        if best is None or (have and best[0] > 14):
            break
        _, m, x, y = best
        steps.append({"op": "pickup", "target": m})
        want.remove(m)
        room, have = room - 1, have + 1
    return steps + [{"op": "place", "target": obj["id"]}] * have if have else []


def spare_work(w, a: dict) -> tuple[str, list[dict]] | None:
    """(caption, steps) for a character whose own list has nothing it can do now."""
    s = show(w)
    if s is None or a["kind"] != "character" or w.closing["square"] or a.get("spare_cool", 0) > w.tick:
        return None
    if any(q["op"] == "wait_for" and q["state"] == "blocked" and w.tick - q["blocked_since"] < WAIT_PATIENCE
           for q in a["queue"]):
        return None                            # it chose to wait for someone
    if w.is_raining() and not w.covered(a["x"], a["y"]):
        dry = sorted((cheb(a["x"], a["y"], o["x"], o["y"]), oid) for oid, o in w.objects.items()
                     if o["function"] in M.INDOOR_FUNCTIONS and w.usable(o))
        if dry and dry[0][0] <= 25:
            o = w.objects[dry[0][1]]
            return f"running for cover under {called(o, w)}", [{"op": "walk", "target": f"tile:{o['x']},{o['y']}"},
                                                              {"op": "rest"}]
    if w.is_raining() and w.covered(a["x"], a["y"]):
        return "sheltering from the rain", [{"op": "rest"}]
    mine, centre = open_builds(w, a["id"]), centrepiece(w)
    owes = centre is not None and _brought(w, a["id"]) < s["share"]
    first_bit = owes and _brought(w, a["id"]) < 2          # the opening: two pieces each before anything else
    if not mine and not (first_bit and s["act"] == "opening") and \
            w.tick - s["no_build_since"].get(a["id"], s["start"]) >= START_OWN_AFTER:
        mine = _start_next(w, a)
    others = sorted((o for o in open_builds(w) if o["owner"] != a["id"]),
                    key=lambda o: (cheb(a["x"], a["y"], o["x"], o["y"]), o["id"]))
    first = [centre] if owes and (s["act"] == "finale" or not mine or first_bit) else []
    for obj in [*first, *mine, *([centre] if centre else []), *others]:
        steps = build_steps(w, a, obj)
        if steps:
            break
    else:      # nothing open can go on (one pile holds all the stone): begin another, two at most
        obj = next(iter(_start_next(w, a) if len(mine) == 1 else []), None)
        steps = build_steps(w, a, obj) if obj else []
        if not steps:
            return None
    what = obj["caption"] or obj["kind"]
    return (f"helping with {what}" if obj["owner"] not in (a["id"], None) else f"building {what}"), steps


def _start_next(w, a: dict) -> list[dict]:
    """The hands begin the player's next idea, a few times a session at most."""
    s = show(w)
    late = w.session["end_tick"] - w.rules["closing"]["walk_to_square_min"] * secs(60) - LAST_START
    if w.closing["no_big"] or w.tick >= late or s["started"].get(a["id"], 0) >= HANDS_START_MAX \
            or len(w.objects) >= MAP_FULL:
        return []
    ok, _, data = w.start_project(a, {k: v for k, v in next_idea(w, a).items() if k != "op"})
    if not ok:
        return []
    s["started"][a["id"]] = s["started"].get(a["id"], 0) + 1
    return [w.objects[data["object_id"]]]


# --- talk ------------------------------------------------------------------------------

_DONE = re.compile(r"\b(?:done|finished|complete|lit)\b|\bup(?:$|[:,])|"
                   r"(?:\bis|\bare|'s) (?:now )?(?:up|open|ready|turning|warm|planted|standing)\b", re.I)
_NOT_YET = re.compile(r"\b(?:nearly|almost|soon|when|once|until|till|not|isn't|if|before|first|will|half)\b|'ll\b", re.I)


def called(o: dict, w=None) -> str:
    """An object's caption inside a sentence: "the tiny house", "Olu's flag"."""
    cap = o["caption"] or o["kind"].replace("_", " ")
    if cap.startswith("A flag: "):
        return f"{w.name(o['owner'])}'s flag" if w is not None and o["owner"] else "the flag"
    return re.sub(r"^(?:An?|The) ", "the ", cap)


def _noun(o: dict) -> str:
    """The word a neighbour would call it by: "A seedling bed by the mill" -> "bed"."""
    head = re.split(r": | by | for | over | beside | in | near ", o["caption"] or "", maxsplit=1)[0]
    return head.split()[-1].lower() if head.split() else ""


def too_soon(w, line: str) -> str | None:
    """Why a line can't be said yet: it calls a build finished that is not."""
    if show(w) is None:
        return None
    claims = [p for p in re.split(r"[.!?;]+", line) if _DONE.search(p.strip()) and not _NOT_YET.search(p)]
    if not claims:
        return None
    words = set(re.findall(r"[a-z]+", " ".join(claims).lower()))
    nouns = {_noun(o) for o in w.objects.values() if o["ready"]}
    for o in [*open_builds(w), *([centrepiece(w)] if centrepiece(w) else [])]:
        if _noun(o) in words and _noun(o) not in nouns:
            return f"{called(o, w)} is not finished yet"
    return None


def speak(w, a: dict, line: str) -> None:
    """Say a line aloud, once: a list often carries the same one twice."""
    s, line = show(w), line[:LIMITS["say"]]
    if s is not None and a["kind"] == "character":
        said = s.setdefault("said", {}).setdefault(a["id"], {"at": 0, "lines": []})
        if line.lower() in said["lines"]:
            return
        said["at"], said["lines"] = w.tick, [*said["lines"], line.lower()][-30:]
    w.emit("say", a["id"], [], line, {"line": line})


def speak_step(w, a: dict, step: dict) -> None:
    """A planner's line on a visit or a placed piece is talk too (Olu wrote nearly
    all of hers there, and nobody heard them)."""
    s, line = show(w), step.get("say")
    if s is None or a["kind"] != "character" or not line or step["op"] not in SPOKEN_OPS:
        return
    last = (s.get("said") or {}).get(a["id"])
    if (last and w.tick - last["at"] < LINE_EVERY) or too_soon(w, line):
        return
    speak(w, a, line)


# --- the to-do list ----------------------------------------------------------------------

def trim_idle(w, a: dict, new: list[dict]) -> list[dict]:
    """At most one rest or look waits in a player's list: a list padded with rests
    looks busy to its planner and dead to a viewer. Steps that waited on a
    trimmed one no longer do."""
    if show(w) is None or a["kind"] != "character":
        return new
    room = not any(q["op"] in IDLE_OPS and q["state"] != "active" for q in a["queue"])
    kept, gone = [], set()
    for s in new:
        if s["op"] in IDLE_OPS and not s.get("guess"):
            if not room:
                gone.add(s["id"])
                continue
            room = False
        kept.append(s)
    for s in kept:
        s["deps"] = [d for d in s["deps"] if d not in gone]
    return kept


def give_up_after(w, s: dict) -> int:
    if show(w) is None or s["op"] == "wait_for":
        return LIMITS["give_up_blocked_s"] * TICK_HZ
    return GIVE_UP_CROP if (s["blocked_reason"] or "").startswith(CROP_REASONS) else GIVE_UP


def busy(step: dict) -> bool:
    """A step that shows something: not blocked, not a rest."""
    return step.get("state") in ("queued", "active") and step.get("op") not in IDLE_OPS


# --- gifts and the scarce find --------------------------------------------------------------

def give(w, a: dict, to: dict) -> None:
    """`drop` with a player as its target: hand over what is carried. Pieces go
    into free hands, the rest at the player's feet."""
    got = list(a["carry"])
    mats = [w.pieces[p]["m"] for p in got]
    names = [w.pieces[p]["special"] for p in got if w.pieces[p].get("special")]
    for pid in got:
        free = len(to["carry"]) < LIMITS["carry"] and not to.get("carry_obj")
        w.move_piece(pid, f"carry:{to['id']}" if free else f"tile:{to['x']},{to['y']}")
    gifts = show(w)["gifts"]
    back = gifts.get(f"{to['id']}>{a['id']}")
    swap = back is not None and w.tick - back[0] <= SWAP_WINDOW
    what = names[0] if names else " and ".join(sorted(set(mats)))
    text = (f"{a['name']} and {to['name']} swapped {back[1]} for {what}" if swap
            else f"{a['name']} gave {to['name']} {what}")
    if swap:
        show(w)["swaps"] += 1
        del gifts[f"{to['id']}>{a['id']}"]
    else:
        gifts[f"{a['id']}>{to['id']}"] = [w.tick, what]
    w.emit("gift_given", a["id"], [to["id"]], text,
           {"to": to["id"], "materials": mats, "pieces": got, "swap": swap, "x": to["x"], "y": to["y"]})


def _drop_prize(w) -> None:
    s = show(w)
    if any(p.get("special") and not p["loc"].startswith("slot:") for p in w.pieces.values()):
        return                                 # last session's find is still about
    taken = sum(1 for p in w.pieces.values() if p.get("special"))
    name, place = PRIZES[taken % len(PRIZES)], PRIZE_SPOTS[weather.rand(w) % len(PRIZE_SPOTS)]
    x, y = free_spot(w, *LANDMARKS[place])
    pid = w.new_piece("stone", x, y)
    w.pieces[pid]["special"] = name
    s["prize"], s["prize_name"] = pid, name
    w.emit("prize_found", None, [pid], f"{name} turned up near the {place}: there is only one",
           {"piece": pid, "name": name, "place": place, "x": x, "y": y})


# --- the arc ---------------------------------------------------------------------------------

def _act(w) -> str:
    s = show(w)
    if w.closing["no_big"] or w.closing["square"]:
        return "finale"
    length = w.session["end_tick"] - s["start"]
    return "opening" if w.tick - s["start"] < min(secs(OPENING_MAX_S), length // 5) else "middle"


def _bump(w, aid: str, key: str) -> None:
    t = show(w)["tally"].setdefault(aid, {})
    t[key] = t.get(key, 0) + 1


def _react(w, obj: dict) -> None:
    """Something was finished: the two nearest free residents come and try it."""
    from . import residents
    near = sorted((cheb(r["x"], r["y"], obj["x"], obj["y"]), r["id"]) for r in residents.residents(w)
                  if not r["queue"])
    for i, (_, rid) in enumerate(near[:2]):
        op = "use" if i == 0 and obj["function"] in ("sit", "shelter", "look") else "visit"
        residents.offer(w, w.actors[rid], {"op": op, "target": obj["id"],
                                           "say": f"coming to see {called(obj, w)}"[:LIMITS["step_say"]]})


def _huddle(w) -> None:
    """Once a shower: two players under one roof is a meeting."""
    s = show(w)
    for o in (o for _, o in sorted(w.objects.items()) if o["function"] in M.INDOOR_FUNCTIONS and o["ready"]):
        here = [a for a in characters(w) if cheb(a["x"], a["y"], o["x"], o["y"]) <= 1]
        if len(here) >= 2:
            s["huddled"] = True
            w.emit("visit_started", here[0]["id"], [a["id"] for a in here],
                   f"{' and '.join(a['name'] for a in here)} wait out the rain under {called(o, w)}",
                   {"together": True, "object": o["id"], "x": o["x"], "y": o["y"]})
            return


def _settle_flags(w) -> None:
    """The finale checks this session's guess flags, out loud."""
    s = show(w)
    for oid in s["built"]:
        o = w.objects.get(oid)
        test = FLAGS.get(o["caption"]) if o else None
        if test is None or oid in s["flags"]:
            continue
        ok = s["flags"][oid] = bool(test(w, s))
        guess = o["caption"].split(": ", 1)[1]
        w.emit("guess_resolved", o["owner"], [oid], f"{w.name(o['owner'])}'s flag was {'right' if ok else 'wrong'}: {guess}",
               {"object": oid, "guess": guess, "ok": ok, "x": o["x"], "y": o["y"]})


def _keep_tools(w) -> None:
    """A dozen pieces break the one hammer and every build in the village stops, so
    the nearest free resident mends a tool once it is well worn."""
    from . import residents
    for name, tool in sorted(w.tools.items()):
        if tool["wear"] < TOOL_MEND_AT or any(
                q["op"] == "repair" and q["target"] == name for a in w.actors.values() for q in a["queue"]):
            continue
        x, y = w.workshop
        near = sorted((cheb(r["x"], r["y"], x, y), r["id"]) for r in residents.residents(w) if not r["queue"])
        if near:
            residents.offer(w, w.actors[near[0][1]], {"op": "repair", "target": name,
                                                      "say": f"mending the {name} before it breaks"})


CHEERS = ("Three cheers for {it}!", "I love {it}!", "Hooray for {who}!", "{It} is my favourite!",
          "Look at {it}, all lit up!", "Well done, {who}!", "I want to visit {it} every day!")
GATHER = ("To the square, everyone!", "I wouldn't miss this!", "Is it starting? Wait for me!",
          "Look how it glows!", "What a day!", "Save me a good spot!")


def _cheer(w, n: int, o: dict) -> str:
    it = called(o, w)
    if o["owner"] and it.startswith("the "):
        it = f"{w.name(o['owner'])}'s {it[4:]}"
    return CHEERS[n % len(CHEERS)].format(it=it, It=it[:1].upper() + it[1:],
                                          who=w.name(o["owner"]) if o["owner"] else "all of us")


def _party(w) -> None:
    """Everyone is in the square: one celebration, then residents cheer each build."""
    s, end = show(w), w.session["end_tick"]
    built = [w.objects[o] for o in s["built"] if o in w.objects]
    if not s["party"]:
        if not (all(a["gathered"] for a in characters(w)) or end - w.tick <= secs(40)):
            return
        s["party"], s["next_cheer"] = True, w.tick + CHEER_EVERY
        names = [called(o, w) for o in built]
        what = (", ".join(names[:3]) + (f" and {len(names) - 3} more" if len(names) > 3 else "")) or "a day together"
        w.emit("celebration", None, [o["id"] for o in built], f"The village celebrates {what}",
               {"objects": [o["id"] for o in built], "object": s["centre"],
                "lit": bool((w.objects.get(s["centre"]) or {}).get("ready")),
                "x": LANDMARKS["square"][0], "y": LANDMARKS["square"][1]})
        return
    if built and w.tick >= s["next_cheer"] and w.rules.get("chatter", "on") == "on":
        from . import residents
        rs = residents.residents(w)
        if rs:
            r, o = rs[s["cheers"] % len(rs)], built[s["cheers"] % len(built)]
            w.emit("chatter", r["id"], [o["id"]], f"{r['name']}: {_cheer(w, s['cheers'], o)}",
                   {"object": o["id"], "cheer": True})
            s["cheers"] += 1
        s["next_cheer"] = w.tick + CHEER_EVERY


def tour(w, a: dict) -> list[dict]:
    """The finale walk: the newest build of each player within reach of the square."""
    s = show(w)
    last = {w.objects[o]["owner"]: w.objects[o] for o in s["built"] if o in w.objects and w.objects[o]["owner"]}
    sx, sy = LANDMARKS["square"]
    stops = sorted((cheb(sx, sy, o["x"], o["y"]), o["id"]) for o in last.values())
    out = [{"op": "visit", "target": oid, "say": f"admiring {called(w.objects[oid], w)}"[:LIMITS["step_say"]],
            "id": f"sq{w.tick}t{i}"} for i, (d, oid) in enumerate(stops) if d <= TOUR_RADIUS][:3]
    return out + ([{"op": "walk", "target": "square", "id": f"sq{w.tick}r"}] if out else [])


def last_words(w, a: dict) -> str:
    """What someone says on reaching the square."""
    if a["kind"] != "character":
        rs = sorted(x["id"] for x in w.actors.values() if x["kind"] != "character")
        return GATHER[rs.index(a["id"]) % len(GATHER)]
    mine = [w.objects[o] for o in show(w)["built"] if o in w.objects and w.objects[o]["owner"] == a["id"]]
    if not mine:
        return "What a day! Look at this place."
    it, turn = called(mine[-1], w), [c["id"] for c in characters(w)].index(a["id"]) % 3
    if it.startswith(a["name"]):
        it = "my flag"
    return (f"{len(mine)} builds today, and {it} is my favourite!" if len(mine) > 1 else f"I finished {it} today!",
            f"Did you see {it}? I'm so proud of it!",
            f"Come and see {it} before you go home!")[turn][:LIMITS["say"]]


def system(w) -> None:
    s = show(w)
    if w.mode != "live" or s is None:
        return
    for ev in list(w._out):
        d, who = ev.data or {}, ev.actor
        if ev.kind == "rain_started":
            s["rain_at"], s["huddled"] = w.tick, False
        player = who in w.actors and w.actors[who]["kind"] == "character"
        if ev.kind == "object_first_ready":
            obj = w.objects.get(d.get("object"))
            if obj is not None and obj["id"] not in s["built"]:
                s["built"].append(obj["id"])
                if obj["owner"]:              # its maker's, whoever fitted the last piece
                    _bump(w, obj["owner"], "built")
                _react(w, obj)
        elif not player:
            continue
        elif ev.kind == "piece_placed":
            _bump(w, who, "placed")
            if d.get("object") == s["centre"]:
                _bump(w, who, "centre")
            elif d.get("helper"):
                _bump(w, who, "helped")
        elif ev.kind == "gift_given":
            _bump(w, who, "gifts")
        elif ev.kind == "pickup" and d.get("piece") == s["prize"] and s["prize"]:
            s["prize"] = None
            w.emit("prize_taken", who, [d["piece"]], f"{w.name(who)} got to {s['prize_name']} first",
                   {"piece": d["piece"], "name": s["prize_name"]})
        elif ev.kind == "step_started" and d.get("op") == "rest":
            _bump(w, who, "rests")
    for a in characters(w):
        if open_builds(w, a["id"]):
            s["no_build_since"].pop(a["id"], None)
        else:
            s["no_build_since"].setdefault(a["id"], w.tick)
    if w.tick % 20 == 0:
        _keep_tools(w)
        if w.is_raining() and not s["huddled"]:
            _huddle(w)
    act = _act(w)
    if act != s["act"]:
        s["act"] = act
        _announce(w)
        if act == "middle":
            _drop_prize(w)
        elif act == "finale":
            _settle_flags(w)
    if w.closing["square"]:
        _party(w)


def install(w) -> None:
    if system not in w.systems:
        w.systems.append(system)


# --- what the minds read ------------------------------------------------------------------------

def _site(w, a: dict, obj: dict) -> dict:
    return {"id": obj["id"], "what": obj["caption"] or obj["kind"], "x": obj["x"], "y": obj["y"],
            "needs": needs(obj), "steps": build_steps(w, a, obj)}


def _nudge(w, a: dict) -> str | None:
    """One way to involve a neighbour, a different one every two minutes."""
    s, others = show(w), [o for o in characters(w) if o["id"] != a["id"]]
    if not others:
        return None
    turn = (w.tick - s["start"]) // NUDGE_EVERY + sorted(x["id"] for x in characters(w)).index(a["id"])
    o = others[turn % len(others)]
    n, i = o["name"], o["id"]
    site = next(iter(open_builds(w, i)), None)
    help_ = f"bring {n} a piece for {site['caption']} ({site['id']}) and place it" if site else \
        f"ask {n} what to build together"
    return (help_,
            f"invite {n} to see your build: the `invite` op with to={i}, then meet there",
            f"give {n} something: pickup it, then drop with target={i}; a gift back makes a swap",
            f"walk over to {n} (visit target={i}) and say one line about what they are making",
            f"race {n}: say who finishes first, then do it")[turn % 5]


def view(w, a: dict) -> dict | None:
    """The `show` block of a planner's `wait` reply: public facts only."""
    s = show(w)
    if s is None:
        return None
    mine, centre = open_builds(w, a["id"]), centrepiece(w)
    out: dict = {"act": s["act"], "goal": goal(w)}
    if mine:
        out["your_build"] = _site(w, a, mine[0])
    elif s["act"] != "finale":
        out["idea"] = next_idea(w, a)
    if centre is not None:
        out["centrepiece"] = {**_site(w, a, centre), "you_brought": _brought(w, a["id"]), "share": s["share"]}
    others = [{"id": o["id"], "owner": o["owner"], "what": o["caption"], "needs": needs(o)}
              for o in open_builds(w) if o["owner"] != a["id"]][:3]
    if others:
        out["neighbours_builds"] = others
    if s["prize"] in w.pieces:
        x, y = w.piece_xy(w.pieces[s["prize"]])
        out["only_one"] = {"what": s["prize_name"], "x": x, "y": y,
                           "steps": [{"op": "pickup", "target": s["prize"]}]}
    held = next((w.pieces[p]["special"] for p in a["carry"] if w.pieces[p].get("special")), None)
    if held:
        out["you_hold"] = f"{held}: fits any build, or makes a rare gift"
    flags = [{"id": o, "what": w.objects[o]["caption"], "was_right": ok}
             for o, ok in s["flags"].items() if o in w.objects and w.objects[o]["owner"] == a["id"]]
    if flags:
        out["your_flags"] = flags
    if s["act"] == "finale":
        out["together"] = "say one line about something a neighbour built today"
    else:
        nudge = _nudge(w, a)
        if nudge:
            out["together"] = nudge
    return out


def hint(w, a: dict) -> str | None:
    """What to do next when nothing in the list shows; None while something does."""
    if show(w) is None or w.closing["square"] or any(busy(q) for q in a["queue"]):
        return None
    if open_builds(w, a["id"]) or w.closing["no_big"]:
        return ("nothing on your list can be seen: append the `steps` of your_build (or of the centrepiece), "
                "plus one thing from `together`, with edit_queue, then wait")
    return ("you have no build under way: start_project with `idea` or one of your own, plus one thing from "
            "`together`, with edit_queue, then wait")


def watched(w, a: dict) -> dict:
    """For a look-back: what a viewer saw this player do this session."""
    s = show(w)
    if s is None:
        return {}
    t = s["tally"].get(a["id"]) or {}
    return {"things_finished": t.get("built", 0), "pieces_placed": t.get("placed", 0),
            "helped_neighbours": t.get("helped", 0), "gifts": t.get("gifts", 0), "rests": t.get("rests", 0),
            "village_finished": len(s["built"])}
