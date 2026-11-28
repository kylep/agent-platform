"""Working objects (plan §3 "Working objects", design "Materials and making things").

The world owns the object state machine (outline → ready, use, wear, repair,
racks drying, crops ripening, decor, keepsakes, moving and dismantling). This
module adds what happens *because* of an object:

- a ripe garden bed brings everyone within 10 tiles (characters and residents)
  to a shared meal: a short `visit` put at the front of their lists, and one
  `shared_meal` event naming who came;
- `status(world)` is the public object summary (wear, broken tools, drying
  racks, ripe beds) the planner delta and the page read.

Pure code, run as a world system; nothing here runs while the world is frozen.
"""
from . import materials as M
from . import tasks
from .contract import LIMITS
from .mapdata import cheb

MEAL_RADIUS = 10


def _meal(w, obj: dict) -> None:
    if w.closing["square"]:
        return                       # the last minutes belong to the square
    diners = sorted(aid for aid, a in w.actors.items()
                    if cheb(a["x"], a["y"], obj["x"], obj["y"]) <= MEAL_RADIUS)
    label = obj.get("caption") or "the garden"
    for aid in diners:
        tasks.prepend(w, w.actors[aid], [{"op": "visit", "target": obj["id"],
                                         "say": f"a shared meal at {label}"[:LIMITS["step_say"]]}])
    if diners:
        names = ", ".join(w.name(d) for d in diners)
        w.emit("shared_meal", None, [obj["id"], *diners], f"a shared meal at {label}: {names}",
               {"object": obj["id"], "diners": diners})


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
