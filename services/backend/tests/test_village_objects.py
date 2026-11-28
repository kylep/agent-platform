"""U7 (plan §3 Working objects, §12 P2): tools, racks, gardens, decor, keepsakes."""
from agentplatform.village import glue, objects
from agentplatform.village import materials as M
from agentplatform.village.contract import Command
from agentplatform.village.materials import secs
from agentplatform.village.world import World


def sysc(action, **args):
    return Command("s1", "system", action, args)


def village(**rules):
    w = World(rules={"players": ["pai"], **rules})
    glue.install_world(w)
    w.apply(sysc("session_open", length_min=8))    # short: no shower to get in the way
    for r in [a for a in w.actors.values() if a["kind"] == "resident"]:
        del w.actors[r["id"]]                      # not seeded yet; keep these tests about objects
    w.ext.setdefault("residents", {})["seeded"] = list(w.rules["players"])
    return w


def run(w, ticks):
    out = []
    for _ in range(ticks):
        out += w.step()
    return out


def edit(w, steps=None, ops=None, persona="pai"):
    a = w.actors[persona]
    return w.apply(Command("s1", "planner", "edit_queue",
                           {"base_version": a["queue_version"],
                            "ops": ops or [{"op": "append", "steps": steps}]}, persona=persona))


def give(w, material, n=1):
    a = w.actors["pai"]
    return [w.new_piece(material, a["x"], a["y"], "carry:pai") for _ in range(n)]


def built(w, caption, function, size=1, material="wood", decor=None):
    res = edit(w, ops=[{"op": "start_project", "caption": caption, "function": function,
                        "materials": [material], "size": size, **({"decor": decor} if decor else {})}])
    oid = res.data["ops"][0]["object_id"]
    obj = w.objects[oid]
    for i, slot in enumerate(obj["slots"]):
        pid = w.new_piece(slot["m"], obj["x"], obj["y"], f"slot:{oid}:{i}")
        w.pieces[pid]["wet"] = False
    w.finish_object(w.actors["pai"], obj, {"decor": []})
    return oid


def kinds(events):
    return [e.kind for e in events]


def test_tools_wear_out_and_get_repaired():
    w = village()
    for _ in range(M.TOOL_BREAK):
        w.wear_tool("hammer")
    assert w.tools["hammer"]["broken"] and objects.status(w)["tools"]["hammer"] == "broken"
    res = edit(w, ops=[{"op": "start_project", "caption": "A bench", "function": "sit",
                        "materials": ["wood"], "size": 1}])
    oid = res.data["ops"][0]["object_id"]
    give(w, "wood")
    edit(w, [{"op": "place", "target": oid}])
    run(w, 8)
    step = w.actors["pai"]["queue"][0]
    assert step["state"] == "blocked" and "hammer is broken" in step["blocked_reason"]
    edit(w, ops=[{"op": "insert_after", "after": step["id"], "steps": [{"op": "repair", "target": "hammer"}]}])
    ev = run(w, secs(90))
    assert "tool_repaired" in kinds(ev) and not w.tools["hammer"]["broken"]
    assert w.objects[oid]["ready"]                                     # building went on


def test_a_rack_finishes_drying_with_nobody_near():
    w = village()
    rack = built(w, "A drying rack", "dry")
    give(w, "reeds", 2)
    edit(w, [{"op": "use", "target": rack}, {"op": "walk", "target": "hillside"}])
    run(w, secs(10))
    assert len(w.objects[rack]["rack"]["pieces"]) == 2
    ev = run(w, M.RACK_TICKS)
    a, obj = w.actors["pai"], w.objects[rack]
    assert "rack_done" in kinds(ev) and abs(a["x"] - obj["x"]) > 6
    ropes = [p for p in w.pieces.values() if p["m"] == "rope"]
    assert len(ropes) == 2 and all(p["loc"] == f"tile:{obj['x']},{obj['y']}" for p in ropes)


def test_a_ripe_garden_brings_everyone_near_to_a_shared_meal():
    w = village(players=["pai", "kai"])
    bed = built(w, "A seed bed", "grow")
    obj = w.objects[bed]
    kai, pai = w.actors["kai"], w.actors["pai"]
    kai["x"], kai["y"] = obj["x"] + 20, obj["y"]                        # too far away
    edit(w, [{"op": "walk", "target": "tile:31,21"}])
    run(w, 1)
    version, active = pai["queue_version"], pai["act"]
    obj["crop"] = {"ripe_at": w.tick + 2, "announced": False}
    ev = run(w, 3)
    meal = next(e for e in ev if e.kind == "shared_meal")
    assert meal.data["invited"] == ["pai"] and meal.data["coming"] == []
    # a character is offered the meal, never ordered: its list and active step are untouched
    assert pai["queue_version"] == version and pai["act"] == active
    look = glue.EngineView(lambda: w).look("pai")
    assert look["meals"] == [{"object": bed, "caption": "A seed bed",
                              "step": {"op": "visit", "target": bed}}]
    assert glue.EngineView(lambda: w).look("kai")["meals"] == []
    assert all(s["op"] != "visit" for s in kai["queue"])


def test_idle_residents_join_the_meal_busy_or_cut_off_ones_do_not():
    w = village(players=["pai", "olu"])
    w.ext["residents"]["seeded"] = []
    run(w, 1)                                            # seeds Tessa, Ben (pai) and Neri, Sol (olu)
    bed = built(w, "A seed bed", "grow")
    obj = w.objects[bed]
    tessa, ben, neri, sol = (w.actors[k] for k in ("tessa", "ben", "neri", "sol"))
    for r in (tessa, ben, neri, sol):
        r["habits"], r["habit_steps"], r["habit"], r["act"] = [], [], None, None
        r["x"], r["y"] = obj["x"] + 1, obj["y"]
    sol["x"], sol["y"] = 30, 3                           # the far bank: no way across
    w.actors["olu"]["x"], w.actors["olu"]["y"] = 30, 3
    ben["queue"] = [{"op": "rest", "id": f"b{i}", "target": None, "say": None, "deps": [], "needs": None,
                     "big": False, "guess": None, "decor": [], "state": "queued", "blocked_reason": None,
                     "blocked_since": None} for i in range(3)]
    neri["queue"] = [dict(ben["queue"][0], id=f"n{i}") for i in range(60)]       # full list
    obj["crop"] = {"ripe_at": w.tick + 1, "announced": False}
    ev = run(w, 2)
    meal = next(e for e in ev if e.kind == "shared_meal")
    assert meal.data["coming"] == ["tessa"]
    assert tessa["queue"][-1]["op"] == "visit" and len(neri["queue"]) <= 60
    assert sol["wish"] is None and sol["res"]["blocked"] == 0


def test_no_meal_once_everyone_is_heading_to_the_square():
    w = village()
    bed = built(w, "A seed bed", "grow")
    w.apply(sysc("walk_to_square"))
    w.objects[bed]["crop"] = {"ripe_at": w.tick + 1, "announced": False}
    ev = run(w, 3)
    assert "garden_ripe" in kinds(ev) and "shared_meal" not in kinds(ev)


def test_decor_in_the_menu_is_applied_and_the_rest_is_built_plain():
    w = village()
    res = edit(w, ops=[{"op": "start_project", "caption": "A bench", "function": "sit",
                        "materials": ["wood"], "size": 1, "decor": ["colour:red", "gold leaf"]}])
    oid = res.data["ops"][0]["object_id"]
    give(w, "wood")
    edit(w, [{"op": "place", "target": oid, "decor": ["name:Pai's bench"]}])
    ev = run(w, secs(10))
    assert w.objects[oid]["ready"] and w.objects[oid]["decor"] == ["colour:red", "name:Pai's bench"]
    skipped = next(e for e in ev if e.kind == "decor_skipped")
    assert skipped.public_text == "built plain: 'gold leaf' isn't an option"


def test_a_keepsake_goes_with_its_object_but_the_owner_keeps_their_notes():
    w = village()
    bench = built(w, "A bench", "sit")
    w.apply(Command("s1", "planner", "keepsake", {"object_id": bench, "sentence": "we sat here"},
                    persona="pai"))
    note = w.apply(Command("s1", "reflection", "note", {"text": "the bench mattered"}, persona="pai"))
    assert note.state == "applied" and w.objects[bench]["keepsakes"]
    before = w.state_hash()
    edit(w, [{"op": "dismantle", "target": bench}])
    ev = run(w, secs(10))
    assert before != w.state_hash() and bench not in w.objects
    removed = next(e for e in ev if e.kind == "keepsake_removed")
    assert removed.data == {"by": "pai"} and "we sat here" not in (removed.public_text or "")
    # notes live in village_notes, never in the world: dismantling can't touch them
    assert "the bench mattered" not in str(w.to_snapshot())


def test_status_summarises_objects_for_the_planner():
    w = village()
    rack = built(w, "A drying rack", "dry")
    bed = built(w, "A seed bed", "grow")
    w.objects[bed]["crop"] = {"ripe_at": w.tick, "announced": True}
    w.objects[rack]["wear"] = M.WEAR_WORN
    st = objects.status(w)
    assert st["ripe"] == [bed] and st["worn"] == [rack] and st["drying"] == []
    look = glue.EngineView(lambda: w).look("pai")
    assert look["village"]["objects"]["ripe"] == [bed]
