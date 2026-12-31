"""lively.py: a session has something to watch, whatever its planners do."""
import asyncio
import json
from collections import Counter

import pytest

from agentplatform.village import glue, lively, prompts
from agentplatform.village import reflection as R
from agentplatform.village.contract import OP_SCHEMA, STEP_SCHEMA, Command, check
from agentplatform.village.journal import advance
from agentplatform.village.materials import KIND_KEYWORDS, secs
from agentplatform.village.planner import PlannerHub
from agentplatform.village.world import World

PLAYERS = ["pai", "kai", "olu"]
SEEN = {"project_started", "piece_placed", "object_first_ready", "object_first_use", "gift_given", "invite",
        "invite_answered", "prize_found", "prize_taken", "act_started", "celebration"}


def sysc(w, action, **args):
    return w.apply(Command("s1", "system", action, args))


def village(length_min=30, players=PLAYERS, **rules):
    w = World(rules={"players": list(players), **rules})
    glue.install_world(w)
    sysc(w, "session_open", length_min=length_min)
    return w


def edit(w, persona, *ops):
    a = w.actors[persona]
    return w.apply(Command("s1", "planner", "edit_queue", {"base_version": a["queue_version"], "ops": list(ops)},
                           persona=persona))


def steps(*raw):
    return {"op": "append", "steps": list(raw)}


def run(w, s, each=None):
    out = []
    for _ in range(secs(s)):
        if each:
            each(w)
        out += advance(w)
    return out


def session(w, each=None):
    """The clock's closing sequence over the rest of a 30-minute session."""
    c = w.rules["closing"]
    out = run(w, (30 - c["no_big_jobs_min"]) * 60, each)
    sysc(w, "no_big_jobs")
    out += run(w, (c["no_big_jobs_min"] - c["walk_to_square_min"]) * 60, each)
    sysc(w, "walk_to_square")
    return out + run(w, c["walk_to_square_min"] * 60 - 1)


def resting_planner(w):
    """What the planners of 2026-12-31 did: harvest what isn't ripe, then rests."""
    if w.tick % secs(60) == 0:
        for p in PLAYERS:
            edit(w, p, steps({"op": "harvest", "target": "garden"}, *[{"op": "rest"}] * 10))


def rate(events):
    return sum(e.kind in SEEN for e in events) / 30


def test_a_session_of_resting_planners_still_builds_and_the_rule_turns_it_off():
    dull = session(village(lively="off"), resting_planner)
    w = village()
    ev = session(w, resting_planner)
    assert rate(dull) == 0 and rate(ev) >= 3
    ready = [e.tick for e in ev if e.kind == "object_first_ready"]
    assert ready[0] <= secs(5 * 60) and len(ready) >= 6
    assert not w.problems
    # every player finished something of its own, and no two builds share a tile
    assert {w.objects[o]["owner"] for o in w.session["show"]["built"]} >= set(PLAYERS)
    assert max(Counter((o["x"], o["y"]) for o in w.objects.values()).values()) == 1


def test_the_arc_opens_with_the_centrepiece_and_ends_in_one_celebration():
    w = village()
    ev = session(w)
    assert [e.data["act"] for e in ev if e.kind == "act_started"] == ["opening", "middle", "finale"]
    centre = w.objects[w.session["show"]["centre"]]
    assert centre["centrepiece"] and centre["ready"] and centre["owner"] is None
    party = [e for e in ev if e.kind == "celebration"]
    assert len(party) == 1 and party[0].data["lit"] and party[0].data["objects"]
    assert all(max(abs(a["x"] - 32), abs(a["y"] - 20)) <= 2 for a in lively.characters(w))
    assert any(e.kind == "chatter" and e.data.get("cheer") for e in ev)
    assert [e.data["ok"] for e in ev if e.kind == "guess_resolved"]           # Olu's flags were checked


def test_same_session_same_world_and_snapshots_round_trip():
    a, b = village(), village()
    run(a, 200)
    run(b, 100)
    b = World.from_snapshot(json.loads(json.dumps(b.to_snapshot())))
    glue.install_world(b)
    run(b, 100)
    assert a.state_hash() == b.state_hash()


def test_the_planners_steps_come_before_spare_time_work():
    w = village(players=["pai"])
    run(w, 5)
    assert w.actors["pai"]["act"]["habit"]                      # building in its spare time
    edit(w, "pai", steps({"op": "walk", "target": "dock", "id": "mine"}))
    run(w, 60)
    assert w.actors["pai"]["finished"]["mine"] == "done"


def test_a_list_keeps_one_rest_and_steps_after_a_trimmed_one_still_run():
    w = village()
    edit(w, "kai", steps({"op": "rest", "id": "r1"}, {"op": "rest", "id": "r2"},
                         {"op": "say", "say": "hello", "id": "after", "deps": ["r2"]}))
    q = w.actors["kai"]["queue"]
    assert [s["id"] for s in q] == ["r1", "after"] and q[1]["deps"] == []
    res = edit(w, "kai", steps({"op": "rest"}, {"op": "rest"}))
    assert res.state == "refused" and "one rest" in res.reason


def test_a_crop_traps_nobody_and_only_its_planter_is_woken():
    w = village()
    bed = w.new_object("pai", "A bed", "grow", ["wood"], 1, 24, 31)
    bed.update(ready=True, crop={"ripe_at": secs(120), "announced": False, "by": "olu"})
    edit(w, "kai", steps({"op": "harvest", "target": bed["id"], "id": "h"}))
    hub = PlannerHub(glue.EngineView(lambda: w))
    for p in PLAYERS:
        hub.chan(p)
    ev = run(w, 20)
    assert w.actors["kai"]["finished"]["h"] == "failed"         # 180 s before
    ev = [e for e in ev + run(w, 110) if e.kind == "garden_ripe"]
    assert ev and ev[0].data["by"] == "olu"
    hub.feed(ev)
    assert [p for p in PLAYERS if "notice" in hub.chan(p).pending] == ["olu"]


def test_builds_named_for_one_place_spread_out():
    w = World()
    a = w.actors["pai"]
    ids = [w.start_project(a, {"caption": f"Seat {i}", "function": "sit", "materials": ["wood"], "size": 1,
                               "place": "square"})[2]["object_id"] for i in range(6)]
    at = [(w.objects[i]["x"], w.objects[i]["y"]) for i in ids]
    assert all(max(abs(x - p), abs(y - q)) >= lively.SPACING for i, (x, y) in enumerate(at) for p, q in at[:i])
    assert (32, 20) not in at


def test_opening_a_session_gives_stacked_objects_their_own_tiles():
    w = World(rules={"players": PLAYERS})
    glue.install_world(w)
    for i in range(8):
        w.new_object("pai", f"Old {i}", "sit", ["wood"], 1, 32, 20)["ready"] = True
    sysc(w, "session_open", length_min=30)
    assert max(Counter((o["x"], o["y"]) for o in w.objects.values()).values()) == 1
    assert (w.objects["o1"]["x"], w.objects["o1"]["y"]) == (32, 20)


def test_a_gift_and_a_gift_back_make_a_swap():
    w = village()
    w.new_piece("wood", 0, 0, "carry:pai")
    edit(w, "pai", steps({"op": "drop", "target": "kai"}))
    first = next(e for e in run(w, 10) if e.kind == "gift_given")
    assert first.public_text == "Pai gave Kai wood" and first.subjects == ["kai"] and not first.data["swap"]
    w.new_piece("reeds", 0, 0, "carry:kai")
    edit(w, "kai", steps({"op": "drop", "target": "pai"}))
    back = next(e for e in run(w, 40) if e.kind == "gift_given" and e.actor == "kai")
    assert back.data["swap"] and "swapped" in back.public_text
    assert w.check_invariants() == []


def test_the_only_one_goes_to_whoever_asks_for_it_first():
    w = village()
    found = next(e for e in run(w, 301) if e.kind == "prize_found")
    pid = found.data["piece"]
    assert w.pieces[pid]["special"] and w.pieces[pid]["loc"].startswith("tile:")   # never taken by habit
    view = lively.view(w, w.actors["olu"])
    assert view["only_one"]["steps"] == [{"op": "pickup", "target": pid}]
    edit(w, "olu", steps(*view["only_one"]["steps"]))
    assert [e.actor for e in run(w, 90) if e.kind == "prize_taken"] == ["olu"]


def test_an_accepted_invitation_is_a_meeting():
    w = village()
    w.actors["olu"].update(x=45, y=22)
    made = edit(w, "pai", {"op": "invite", "to": "olu", "place": "dock", "line": "Come and look at the pond."})
    assert w.actors["pai"]["queue"][0]["op"] == "visit" and w.actors["pai"]["queue"][0]["target"] == "olu"
    edit(w, "olu", {"op": "answer_invite", "invite_id": made.data["ops"][0]["invite_id"], "reply": "accept"})
    assert any(e.kind == "visit_started" and e.data.get("together") for e in run(w, 60))


def test_a_reused_step_id_is_renamed_with_its_deps():
    w = village()
    edit(w, "olu", steps({"op": "say", "say": "one", "id": "q1"}))
    run(w, 2)
    edit(w, "olu", steps({"op": "say", "say": "two", "id": "q1"},
                         {"op": "walk", "target": "dock", "deps": ["q1"], "id": "w1"}))
    assert any(e.kind == "say" and e.public_text == "two" for e in run(w, 40))
    assert w.actors["olu"]["finished"]["w1"] == "done"


def test_the_pond_can_be_visited():
    w = World()
    edit(w, "pai", steps({"op": "walk", "target": "pond", "id": "p"}))
    for _ in range(secs(40)):
        w.step()
    assert w.actors["pai"]["finished"]["p"] == "done"


def test_a_resident_mends_the_hammer_before_it_stops_every_build():
    w = village()
    w.tools["hammer"]["wear"] = lively.TOOL_MEND_AT
    ev = run(w, 60)
    assert any(e.kind == "tool_repaired" for e in ev) and not any(e.kind == "tool_broken" for e in ev)


@pytest.mark.parametrize("persona", [*lively.IDEAS, "zed"])
def test_ideas_are_valid_projects(persona):
    w = village(players=[*PLAYERS, "zed"])
    a = w.actors[persona]
    ideas, seen = lively.IDEAS.get(persona, lively.ANYONE), set()
    for _ in ideas:
        op = lively.next_idea(w, a)
        assert check(OP_SCHEMA, op) == []
        assert not any(word in op["caption"].lower() for word, _ in KIND_KEYWORDS)
        ok, why, _ = w.start_project(a, op)
        assert ok, why
        seen.add(op["caption"])
    assert len(seen) == len(ideas)


def test_wait_replies_say_what_to_build_and_a_resting_list_counts_as_idle():
    w = village()
    hub = PlannerHub(glue.EngineView(lambda: w), {"planner_heartbeat_s": 0})
    first = asyncio.run(hub.wait("kai", "0"))
    assert first["show"]["act"] == "opening" and first["show"]["idea"]["op"] == "start_project"
    assert "no build under way" in first["next"]
    edit(w, "kai", first["show"]["idea"])
    edit(w, "kai", steps({"op": "rest"}))
    mine = asyncio.run(hub.wait("kai", first["cursor"]))
    assert mine["show"]["your_build"]["what"] == first["show"]["idea"]["caption"]
    todo = mine["show"]["your_build"]["steps"]
    assert todo and all(check(STEP_SCHEMA, s) == [] for s in todo) and "nothing on your list" in mine["next"]
    edit(w, "kai", steps(*todo))
    busy = asyncio.run(hub.wait("kai", mine["cursor"]))
    assert "nothing on your list" not in busy.get("next", "") and "goal" not in busy.get("show", {})   # unchanged
    assert len(json.dumps(mine["show"])) < 2500                 # it rides every reply


def test_prompts_ask_for_play_and_the_look_back_sees_what_a_viewer_saw():
    text = prompts.planner_prompt("olu", "Olu tests guesses.")
    assert "Always have a build of your own" in text and "Resting" in text
    w = village()
    run(w, 200)
    seen = lively.watched(w, w.actors["olu"])
    assert seen["pieces_placed"] >= 1
    text = R.build_prompt("olu", R.ReflectionBrief(watched=json.dumps(seen)), players=PLAYERS)
    assert "pieces_placed" in text and "What it says is yours to decide" in text


def test_a_new_site_and_a_step_say_where_they_are_and_nothing_private():
    w = village()
    site = next(e for e in w.drain_events() if e.kind == "project_started")      # the centrepiece
    centre = w.objects[w.session["show"]["centre"]]
    assert site.actor is None and (site.data["x"], site.data["y"]) == (centre["x"], centre["y"])
    assert site.data["kind"] == centre["kind"] and site.data["slots"] == [s["m"] for s in centre["slots"]]
    edit(w, "pai", {"op": "start_project", "caption": "A stool", "function": "sit", "materials": ["wood", "reeds"],
                    "size": 3, "place": "dock"})
    mine = next(e for e in w.drain_events() if e.kind == "project_started")
    assert mine.data["slots"] == ["wood", "reeds", "wood"] and mine.data["kind"] == "bench"
    oid = mine.data["object"]
    for step, want in (({"op": "visit", "target": mine.data["project"]}, oid), ({"op": "walk", "target": "Dock"}, "dock"),
                       ({"op": "pickup", "target": "tree1"}, "tree1"), ({"op": "pickup", "target": "wood"}, None),
                       ({"op": "visit", "target": "kai"}, None), ({"op": "say", "target": "a secret"}, None),
                       ({"op": "carry_to", "target": f"{oid}>dock"}, oid), ({"op": "rest", "target": None}, None)):
        assert w.step_target(step) == want


def test_a_helper_who_fits_the_last_piece_does_not_take_the_credit():
    w = village()
    obj = w.new_object("kai", "A tiny well", "look", ["wood"], 1, 25, 25)
    w.new_piece("wood", 25, 25, "carry:pai")
    w.actors["pai"].update(x=25, y=25)
    edit(w, "pai", steps({"op": "place", "target": obj["id"]}))
    ready = next(e for e in run(w, 5) if e.kind == "object_first_ready")
    assert ready.public_text == "A tiny well is ready: Kai built it with Pai" and ready.data["owner"] == "kai"
    assert w.session["show"]["tally"]["kai"]["built"] == 1 and "built" not in w.session["show"]["tally"]["pai"]


# --- after the first real session (2026-12-31) ------------------------------------------

def said(events, who=None):
    return [e.public_text for e in events if e.kind == "say" and (who is None or e.actor == who)]


def build(w, persona, caption, n=2):
    ok, why, data = w.start_project(w.actors[persona], {"caption": caption, "function": "look", "materials": ["wood"],
                                                        "size": n, "place": "tile:41,25"})
    assert ok, why
    return w.objects[data["object_id"]]


def test_the_centrepiece_takes_the_village_a_while():
    w = village()
    centre = w.objects[w.session["show"]["centre"]]
    assert len(centre["slots"]) == lively.CENTRE_MAX and w.session["show"]["share"] == lively.CENTRE_SHARE
    run(w, 150)
    assert not centre["ready"]


def test_a_line_that_calls_a_build_finished_waits_until_it_is():
    w = village()
    bench = build(w, "pai", "A workbench")
    assert "workbench is not finished" in lively.too_soon(w, "Workbench done! Beat you, Kai.")
    for fine in ("Workbench nearly done!", "Wood for the workbench, Kai! Lunch is ready.", "Pick up wood for my workbench"):
        assert lively.too_soon(w, fine) is None, fine
    assert edit(w, "pai", {"op": "say", "line": "The workbench is up!"}).state == "refused"
    bench["ready"] = True
    assert lively.too_soon(w, "Workbench done! Beat you, Kai.") is None


def test_the_same_line_is_said_once():
    w = village()
    edit(w, "kai", steps({"op": "say", "say": "Come and see!"}, {"op": "say", "say": "Come and see!"}))
    assert said(run(w, 10), "kai") == ["Come and see!"]


def test_a_line_on_a_visit_is_heard_but_the_engines_own_labels_are_not():
    w = village()
    edit(w, "olu", steps({"op": "visit", "target": "square", "say": "The tower is taller than me, Kai."}))
    assert "The tower is taller than me, Kai." in said(run(w, 60), "olu")
    w = village()
    edit(w, "kai", {"op": "invite", "to": "pai", "place": "square", "line": "Come and see!"})
    assert not [t for t in said(run(w, 60)) if t.startswith(("asking", "meeting"))]


def test_party_lines_read_like_speech():
    ev = session(village())
    lines = [e.public_text for e in ev if e.kind in ("say", "chatter") or e.kind == "celebration"]
    assert not [t for t in lines if " A " in t or "flag:" in t]
    cheers = [e.public_text.split(": ", 1)[1] for e in ev if e.kind == "chatter" and e.data.get("cheer")]
    assert len(set(cheers)) == len(cheers) >= 3
    assert len(set(said(ev, "ben") + said(ev, "ivo") + said(ev, "mara"))) == 3
