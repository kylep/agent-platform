"""Pure adapters between the world (U1) and the units that read it (plan §1).

No I/O, no awaits. `install_world` adds the engine-owned actions the world does
not know about (handlers are code, not state, so they are re-installed on every
load). `EngineView` is planner.WorldView over the live World. `public_view`
turns a World snapshot into the spectator shape the API serves.
"""
from typing import Any, Callable

from . import objects as objects_unit
from . import lively, residents, selfevo, social, tasks, weather
from .contract import LIMITS, MAP_H, MAP_W, TICK_HZ, VIEW_RADIUS, Event
from .mapdata import LANDMARKS, cheb
from .materials import COLOURS, FACINGS, GARDEN_RIPE_TICKS, POND_CYCLE, WEAR_BROKEN, WORK, actor_load

FINISHED = ("done", "failed", "skipped")
STEP_FIELDS = ("op", "id", "target", "say", "deps", "needs", "big", "guess", "decor")
QUEUE_FIELDS = ("id", "op", "target", "say", "deps", "needs", "state", "blocked_reason")
TRAVEL_OPS = frozenset({"walk", "carry_to", "visit", "pickup", "place", "use", "repair", "plant",
                        "harvest", "dismantle", "drop", "keepsake"})
TRAVEL_GUESS_S = 8.0          # a rough walk per step: the runway estimate, not a promise
TOMORROW_MAX_S = 600          # §7: "tomorrow" is at most ten minutes of work
SOURCES_PER_MATERIAL = 3


# --- time estimates ----------------------------------------------------------

def step_seconds(step: dict[str, Any]) -> float:
    op = step.get("op")
    work = WORK.get(op, 0) / TICK_HZ
    if op in TRAVEL_OPS:
        work += TRAVEL_GUESS_S
    return work or 1.0


def estimate_seconds(steps: list[dict[str, Any]]) -> float:
    return sum(step_seconds(s) for s in steps if s.get("state") not in FINISHED)


def plain_step(step: dict[str, Any]) -> dict[str, Any]:
    """A queue step back in planner (STEP_SCHEMA) form."""
    return {k: step[k] for k in STEP_FIELDS if step.get(k) not in (None, [], False, "")}


# --- world handlers -----------------------------------------------------------

def _note(world, actor: dict, args: dict):
    """Notes live in village_notes; the journal row is what makes the write
    idempotent, and the world has nothing to change."""
    return True, None, {}


def _tomorrow(world, actor: dict, args: dict):
    steps = [plain_step(s) for s in args["steps"]][:LIMITS["tomorrow_steps"]]
    actor["tomorrow"] = {"steps": steps, "away_note": args.get("away_note"), "copied": False}
    world.emit("tomorrow_written", actor["id"], [], f"{actor['name']} wrote tomorrow's list",
               {"steps": len(steps)})
    return True, None, {"steps": len(steps)}


def _start_tomorrow(world, actor: dict, args: dict):
    """Session open (§6 "Tomorrow's list"): the hands start on it at once."""
    plan = actor.pop("tomorrow", None)
    steps = (plan or {}).get("steps") or []
    if not steps:
        return True, None, {"steps": 0}
    actor["queue"] = [s for s in actor["queue"] if s["state"] == "active"]
    actor["queue_version"] += 1
    cap = LIMITS["steps_per_edit"]
    for i in range(0, len(steps), cap):
        tasks.edit_queue(world, actor, {"base_version": actor["queue_version"],
                                        "ops": [{"op": "append", "steps": steps[i:i + cap]}]})
    return True, None, {"steps": len(steps)}


def _before_freeze(world) -> None:
    """T-0 fallback: a character whose final look-back wrote no list keeps its
    remaining queue as tomorrow's (test "Tomorrow's list exists before close")."""
    for aid in sorted(world.actors):
        a = world.actors[aid]
        if a["kind"] != "character" or "tomorrow" in a:
            continue
        steps = [plain_step(s) for s in a["queue"]
                 if s["state"] not in FINISHED and not s["id"].startswith("sq")]
        a["tomorrow"] = {"steps": steps[:LIMITS["tomorrow_steps"]], "away_note": None, "copied": True}
        world.emit("tomorrow_written", aid, [], f"{a['name']}'s list carries over to tomorrow",
                   {"steps": len(a["tomorrow"]["steps"]), "copied": True})


WORLD_HANDLERS: dict[str, Callable] = {
    "note": _note, "tomorrow": _tomorrow, "start_tomorrow": _start_tomorrow,
}


def install_world(world) -> None:
    for name, fn in WORLD_HANDLERS.items():
        world.register(name, fn)
    world.register("before_freeze", _before_freeze)
    for unit in (weather, objects_unit, residents):      # U7: per-tick systems and their handlers
        unit.install(world)
    social.install(world)
    selfevo.install(world)
    lively.install(world)          # last: it reads what the other systems emitted


# --- planner.WorldView over the World ------------------------------------------

def _queue(a: dict) -> list[dict[str, Any]]:
    return [{k: s.get(k) for k in QUEUE_FIELDS if s.get(k) not in (None, [])} for s in a["queue"]]


class EngineView:
    """planner.WorldView. `get_world` returns the engine's current World (it is
    replaced on boot); every method is a read."""

    def __init__(self, get_world: Callable[[], Any], desk: "social.PrivateDesk | None" = None):
        self._world = get_world
        self._last: dict[str, dict[str, Any]] = {}
        self.desk = desk

    def _actor(self, persona: str) -> dict | None:
        w = self._world()
        return None if w is None else w.actors.get(persona)

    def queue(self, persona: str) -> list[dict[str, Any]]:
        a = self._actor(persona)
        return _queue(a) if a else []

    def queue_version(self, persona: str) -> int:
        a = self._actor(persona)
        return a["queue_version"] if a else 0

    def queue_seconds(self, persona: str) -> float:
        a = self._actor(persona)
        if a is None:
            return float("inf")
        if lively.show(self._world()) is not None:      # blocked steps and rests are not work ahead
            return estimate_seconds([s for s in a["queue"] if lively.busy(s)])
        return estimate_seconds(a["queue"])

    def show(self, persona: str) -> dict[str, Any] | None:
        """lively.py: the `show` block, with `hint` when the list shows nothing."""
        w, a = self._world(), self._actor(persona)
        block = lively.view(w, a) if a else None
        if block is None:
            return None
        hint = lively.hint(w, a)
        return {**block, **({"hint": hint} if hint else {})}

    def _state(self, persona: str) -> dict[str, Any]:
        w, a = self._world(), self._actor(persona)
        if a is None:
            return {"self": None}
        x, y = a["x"], a["y"]
        near = lambda ox, oy: cheb(x, y, ox, oy) <= VIEW_RADIUS   # noqa: E731
        rule = w.rules.get("peer_queue_visibility", "none")
        people = []
        for oid, o in sorted(w.actors.items()):
            if oid == persona or not near(o["x"], o["y"]):
                continue
            row = {"id": o["id"], "name": o["name"], "kind": o["kind"], "x": o["x"], "y": o["y"],
                   "doing": o["caption"]}
            steps = social.peer_steps(o, rule)      # only ever for someone inside the view circle
            if steps is not None:
                row["next"] = steps
            people.append(row)
        objects = [{"id": o["id"], "kind": o["kind"], "caption": o.get("caption"), "x": o["x"],
                    "y": o["y"], "ready": o["ready"],
                    "filled": sum(1 for s in o["slots"] if s["piece"]), "size": len(o["slots"])}
                   for _, o in sorted(w.objects.items()) if near(o["x"], o["y"])]
        loose: dict[str, int] = {}
        for p in w.pieces.values():
            if p["loc"].startswith("tile:") and near(*w.piece_xy(p)):
                loose[p["m"]] = loose.get(p["m"], 0) + 1
        sources: dict[str, list[dict[str, Any]]] = {}
        for s in sorted(w.sources.values(), key=lambda s: (cheb(x, y, s["x"], s["y"]), s["id"])):
            if s["amount"] > 0 and len(sources.setdefault(s["m"], [])) < SOURCES_PER_MATERIAL:
                sources[s["m"]].append({"id": s["id"], "x": s["x"], "y": s["y"], "left": s["amount"]})
        end = (w.session or {}).get("end_tick")
        return {
            "self": {"id": a["id"], "name": a["name"], "x": x, "y": y, "where": w.near_name(x, y),
                     "carrying": [w.pieces[pid]["m"] for pid in a["carry"] if pid in w.pieces],
                     "doing": a["caption"], "queue": _queue(a), "queue_version": a["queue_version"],
                     "goals": list(a["goals"]), "habits": list(a["habits"]),
                     **social.self_view(w, persona)},
            "nearby": {"people": people, "objects": objects, "loose": loose},
            "sources": sources,
            "village": {"raining": w.is_raining(), "closing": dict(w.closing),
                        "time_left_s": max(0, (end - w.tick) // TICK_HZ) if end else None,
                        "weather": weather.forecast(w), "objects": objects_unit.status(w)},
            # Residents' wishes are open-ended work for any character (plan §8).
            "wishes": residents.wishes(w),
            "meals": objects_unit.offers(w, a),
        }

    def look(self, persona: str) -> dict[str, Any]:
        out = self._state(persona)
        out["places"] = sorted(LANDMARKS)
        self._last[persona] = out
        return out

    def changes(self, persona: str) -> dict[str, Any]:
        cur, prev = self._state(persona), self._last.get(persona) or {}
        self._last[persona] = {**cur, "places": prev.get("places")}
        out = {"self": cur["self"]}
        out.update({k: v for k, v in cur.items() if k != "self" and prev.get(k) != v})
        return out

    def is_near(self, persona: str, event: Event) -> bool:
        w, a = self._world(), self._actor(persona)
        if a is None or w is None:
            return False
        other = w.actors.get(event.actor or "")
        if other is not None:
            return cheb(a["x"], a["y"], other["x"], other["y"]) <= VIEW_RADIUS
        x, y = event.data.get("x"), event.data.get("y")
        return isinstance(x, int) and isinstance(y, int) and cheb(a["x"], a["y"], x, y) <= VIEW_RADIUS

    def private(self, persona: str) -> dict[str, Any]:
        """This persona's new knowledge rows (each once) and triggered reminders
        from its own notes (each once per session). Never another persona's."""
        if self.desk is None:
            return {"knowledge": [], "reminders": []}
        return self.desk.take(persona, self._world())


# --- the spectator shape -------------------------------------------------------

PUBLIC_STEPS = 5


def _public_actor(a: dict, pieces: dict) -> dict[str, Any]:
    queue = [s for s in a.get("queue") or [] if s.get("state") not in FINISHED]
    blocked = next((s.get("blocked_reason") for s in queue if s.get("state") == "blocked"), None)
    return {"id": a["id"], "name": a.get("name"), "kind": a.get("kind"), "x": a["x"], "y": a["y"],
            "now": a.get("caption") or "", "say": a.get("say") or "",
            "steps": [{"op": s.get("op"), "target": s.get("target"), "say": s.get("say"),
                       "state": s.get("state"), "blocked_reason": s.get("blocked_reason")}
                      for s in queue[:PUBLIC_STEPS]],
            "blocked_reason": blocked, "planner": a.get("planner"),
            "thinking": a.get("planner") in ("thinking", "thinking_slowly"), "owner": a.get("owner"),
            "wish": (a.get("wish") or {}).get("text"), "role": a.get("role"),
            **actor_load(a, pieces)}


def _public_decor(options: list[str] | None) -> dict[str, str | None]:
    """Facing and colour only: carved `name:` text is the player's own words."""
    menu = dict(o.split(":", 1) for o in options or [] if isinstance(o, str) and ":" in o)
    return {"facing": menu.get("facing") if menu.get("facing") in FACINGS else None,
            "colour": menu.get("colour") if menu.get("colour") in COLOURS else None}


def _public_object(o: dict) -> dict[str, Any]:
    slots, wear = o.get("slots") or [], o.get("wear") or 0
    crop, rack = o.get("crop") or {}, o.get("rack") or {}
    ripe_at, load = crop.get("ripe_at"), len(rack.get("pieces") or [])
    return {"id": o["id"], "kind": o.get("kind"), "name": o.get("caption"), "x": o["x"], "y": o["y"],
            "ready": bool(o.get("ready")), "owner": o.get("owner"),
            "centrepiece": bool(o.get("centrepiece")), "special": o.get("special"),
            "filled": sum(1 for s in slots if s.get("piece")), "size": len(slots),
            "slots": [{"m": s.get("m"), "filled": bool(s.get("piece"))} for s in slots],
            "wear": wear, "cracked": bool(o.get("cracked")), "broken": wear >= WEAR_BROKEN,
            "decor": _public_decor(o.get("decor")),
            # the world keeps only ripe_at; every crop takes the same time to grow
            "crop": None if ripe_at is None else {"ripe_at": ripe_at,
                                                  "planted_at": ripe_at - GARDEN_RIPE_TICKS},
            "rack": {"load": load, "done_at": rack.get("done_at")} if load else None,
            "moving": bool(o.get("moving") or o.get("carried_by"))}


def _loose(pieces: dict) -> list[dict[str, Any]]:
    out = []
    for pid, p in sorted(pieces.items()):
        kind, _, xy = (p.get("loc") or "").partition(":")
        if kind == "tile":
            x, y = xy.split(",")
            out.append({"id": pid, "m": p.get("m"), "x": int(x), "y": int(y),
                        "wet": bool(p.get("wet")), "aside": p.get("aside"),
                        "special": p.get("special")})
    return out


def public_view(state: dict[str, Any]) -> dict[str, Any]:
    """A World snapshot (`to_snapshot()`) as the Live page reads it. Only the
    fields named here leave; goals, habits, sections and notes never do."""
    actors, pieces = state.get("actors") or {}, state.get("pieces") or {}
    chars = [_public_actor(a, pieces) for _, a in sorted(actors.items()) if a.get("kind") == "character"]
    residents = [_public_actor(a, pieces) for _, a in sorted(actors.items()) if a.get("kind") != "character"]
    objects = [_public_object(o) for _, o in sorted((state.get("objects") or {}).items())]
    sources = [{"id": s["id"], "kind": s.get("kind"), "material": s.get("m"), "x": s["x"], "y": s["y"],
                "amount": s.get("amount")}
               for _, s in sorted((state.get("sources") or {}).items())]
    projects = [{"id": p["id"], "owner": p.get("owner"), "caption": p.get("caption"),
                 "state": p.get("state"), "object_id": p.get("object_id")}
                for _, p in sorted((state.get("projects") or {}).items())]
    rain, pond = state.get("rain") or {}, state.get("pond")
    show = (state.get("session") or {}).get("show")
    return {"tick": state.get("tick"), "map": {"w": MAP_W, "h": MAP_H}, "characters": chars,
            "residents": residents, "objects": objects, "sources": sources, "projects": projects,
            "weather": {"raining": bool(rain.get("raining")), "wetness": rain.get("wetness", 0)},
            "loose": _loose(pieces), "paths": [list(t) for t in state.get("paths") or []],
            "bridge": [list(t) for t in state.get("bridge") or []],
            "show": {"act": show["act"], "centrepiece": show["centre"], "prize": show["prize"],
                     "celebrating": show["party"]} if show else None,
            "pond": {"level": POND_CYCLE[(pond.get("idx") or 0) % len(POND_CYCLE)]} if pond else None,
            "broken_tools": sorted(k for k, t in (state.get("tools") or {}).items() if t.get("broken")),
            "places": {k: list(v) for k, v in sorted(LANDMARKS.items())}}
