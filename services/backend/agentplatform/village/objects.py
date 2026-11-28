"""Working objects (plan §3 "Working objects", design "Materials and making things").

The world owns the object state machine (outline → ready, use, wear, repair,
racks drying, crops ripening, decor, keepsakes, moving and dismantling). This
module adds what happens *because* of an object:

- a ripe garden bed offers a shared meal to everyone within 10 tiles. It is an
  offer, never an order: idle residents who can reach the bed add a `visit` to
  the end of their lists; characters see it under `meals` in their `wait` and
  choose for themselves. Nobody's active step or list version is touched;
- `status(world)` is the public object summary (wear, broken tools, drying
  racks, ripe beds) the planner delta and the page read.

Pure code, run as a world system; nothing here runs while the world is frozen.
"""
from . import materials as M
from . import residents
from .contract import LIMITS
from .mapdata import cheb
from .materials import secs

MEAL_RADIUS = 10
MEAL_OFFER_TICKS = secs(120)


def _meal(w, obj: dict) -> None:
    if w.closing["square"]:
        return                       # the last minutes belong to the square
    label = obj.get("caption") or "the garden"
    near = [a for _, a in sorted(w.actors.items())
            if cheb(a["x"], a["y"], obj["x"], obj["y"]) <= MEAL_RADIUS]
    step = {"op": "visit", "target": obj["id"], "say": f"a shared meal at {label}"[:LIMITS["step_say"]]}
    coming = [a["id"] for a in near if a["kind"] == "resident" and not a["queue"]
              and residents.offer(w, a, dict(step))]
    invited = [a["id"] for a in near if a["kind"] == "character"]
    meals = [m for m in w.ext.get("meals", []) if m["until"] > w.tick and m["object"] != obj["id"]]
    meals.append({"object": obj["id"], "caption": label, "x": obj["x"], "y": obj["y"],
                  "until": w.tick + MEAL_OFFER_TICKS})
    w.ext["meals"] = meals
    w.emit("shared_meal", None, [obj["id"], *coming, *invited], f"a shared meal is ready at {label}",
           {"object": obj["id"], "coming": coming, "invited": invited, "x": obj["x"], "y": obj["y"]})


def offers(w, a: dict) -> list[dict]:
    """Shared meals this character could still walk to (plan §3: theirs to choose)."""
    return [{"object": m["object"], "caption": m["caption"], "step": {"op": "visit", "target": m["object"]}}
            for m in w.ext.get("meals", [])
            if m["until"] > w.tick and cheb(a["x"], a["y"], m["x"], m["y"]) <= MEAL_RADIUS]


def system(w) -> None:
    if w.mode != "live":
        return
    for ev in list(w._out):
        if ev.kind == "garden_ripe":
            obj = w.objects.get((ev.data or {}).get("object"))
            if obj is not None:
                _meal(w, obj)


def status(w) -> dict:
    tools = {name: ("broken" if t["broken"] else f"wear {t['wear']}/{M.TOOL_BREAK}")
             for name, t in sorted(w.tools.items())}
    worn = [oid for oid, o in sorted(w.objects.items()) if o["ready"] and o["wear"] >= M.WEAR_WORN]
    ripe = [oid for oid, o in sorted(w.objects.items())
            if (o.get("crop") or {}).get("ripe_at", 1 << 60) <= w.tick]
    drying = [oid for oid, o in sorted(w.objects.items()) if o["rack"]["pieces"]]
    return {"tools": tools, "worn": worn, "ripe": ripe, "drying": drying}


def install(w) -> None:
    if system not in w.systems:
        w.systems.append(system)
