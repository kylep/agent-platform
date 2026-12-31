"""U7 (plan §8, §12 P2): residents act on code alone; wishes and chatter."""
import json

from agentplatform.village import glue, residents
from agentplatform.village.contract import Command
from agentplatform.village.habits import validate
from agentplatform.village.mapdata import LANDMARKS
from agentplatform.village.materials import secs
from agentplatform.village.planner import IDLE_HINT, PlannerHub
from agentplatform.village.world import World


def sysc(action, **args):
    return Command("s1", "system", action, args)


def cmd(action, persona="pai", source="reflection", **args):
    return Command("s1", source, action, args, persona=persona)


def village(players=("pai",), length_min=8, **rules):
    w = World(rules={"players": list(players), "lively": "off", **rules})   # residents alone; the show has its own tests
    glue.install_world(w)
    w.apply(sysc("session_open", length_min=length_min))
    w.step()
    return w


def run(w, ticks):
    out = []
    for _ in range(ticks):
        out += w.step()
    return out


def kinds(events):
    return [e.kind for e in events]


def rain(w, duration_s=10):
    w.apply(Command("s1", "admin", "rain", {"in_s": 0, "duration_s": duration_s}))
    return run(w, secs(duration_s) + 4)


def finish(w, oid):
    """Fill an outline at once and finish it (the building itself is the world's test)."""
    obj = w.objects[oid]
    for i, slot in enumerate(obj["slots"]):
        pid = w.new_piece(slot["m"], obj["x"], obj["y"], f"slot:{oid}:{i}")
        w.pieces[pid]["wet"] = False
    w.finish_object(w.actors[obj["owner"]], obj, {"decor": []})


def start(w, caption, function, persona="pai", place=None):
    a = w.actors[persona]
    op = {"op": "start_project", "caption": caption, "function": function, "materials": ["wood"],
          "size": 1}
    if place:
        op["place"] = place
    res = w.apply(Command("s1", "planner", "edit_queue",
                          {"base_version": a["queue_version"], "ops": [op]}, persona=persona))
    return res.data["ops"][0]["object_id"]


# --- starters and ownership ---------------------------------------------------------

def test_starter_residents_are_seeded_per_character_and_owned():
    w = village(players=("pai", "kai", "olu"))
    owners = {r["name"]: r["owner"] for r in residents.residents(w)}
    assert owners == {"Tessa": "pai", "Ben": "pai", "Mara": "kai", "Ivo": "kai",
                      "Neri": "olu", "Sol": "olu"}
    assert residents.validate_roles() == []
    assert all(validate(r["habits"]) == [] for r in residents.residents(w))
    run(w, 4)
    assert len(residents.residents(w)) == 6            # seeding happens once


def test_residents_act_with_no_model_and_the_label_is_the_running_habit():
    w = village()
    tessa = w.actors["tessa"]
    labels, picked = set(), False
    for _ in range(secs(120)):
        ev = w.step()
        if tessa["habit"]:
            labels.add((tessa["habit"], tessa["caption"]))
        picked = picked or any(e.kind == "pickup" and e.actor == "tessa" for e in ev)
    assert picked                                       # stone hauled with no planner at all
    assert ("bringing stone before it runs out", "bringing stone before it runs out") in labels
    assert all(habit == caption for habit, caption in labels)


def test_a_character_creates_edits_and_retires_only_its_own_residents():
    w = village(players=("pai", "kai"))
    res = w.apply(cmd("resident", op="create", name="Wren", role="sower"))
    assert res.state == "refused" and "at most 2" in res.reason          # Tessa and Ben already
    w.apply(cmd("resident", op="retire", name="Ben"))
    assert "ben" not in w.actors
    res = w.apply(cmd("resident", op="create", name="Wren", role="sower"))
    assert res.state == "applied" and w.actors["wren"]["owner"] == "pai"
    assert w.actors["wren"]["habits"] == residents.ROLES["sower"]
    assert w.apply(cmd("resident", op="create", name="Wren", role="sower")).state == "refused"
    assert w.apply(cmd("resident", persona="kai", op="retire", name="Wren")).state == "refused"
    assert w.apply(cmd("resident", persona="kai", op="edit", name="Tessa", role="sower")).state == "refused"
    assert w.apply(cmd("resident", op="edit", name="Wren", role="nope")).state == "refused"
    assert w.apply(cmd("resident", op="edit", name="Wren", role="carver")).state == "applied"
    assert w.actors["wren"]["habits"] == residents.ROLES["carver"]
    assert w.apply(cmd("resident", op="create", name="Pai", role="sower")).state == "refused"
    # set_habits on an owned resident is the world's own rule
    assert w.apply(cmd("set_habits", persona="kai", target="wren", habits=[])).state == "refused"


# --- wishes -------------------------------------------------------------------------------

def test_a_wish_only_after_a_real_repeat_and_one_per_resident():
    w = village()
    tessa = w.actors["tessa"]
    tessa["x"], tessa["y"] = 10, 30
    ev = rain(w)
    assert tessa["wish"] is None and "wish_created" not in kinds(ev)    # one soaking is weather
    ev = rain(w)
    made = [e for e in ev if e.kind == "wish_created" and e.actor == "tessa"]
    assert len(made) == 1
    assert tessa["wish"]["event"] == "soaked" and tessa["wish"]["count"] == 2
    assert made[0].public_text == "Tessa keeps getting soaked when it rains; a shelter would help"
    for _ in range(3):                                   # a second kind of trouble: still one wish
        residents.habit_blocked(w, tessa, {"id": "h1"}, "can't cross the stream yet; it needs a footbridge")
        w.tick += secs(61)
    assert tessa["wish"]["event"] == "soaked"


def test_a_blocked_path_counts_once_per_minute_and_needs_three():
    w = village(players=("olu",))
    sol = w.actors["sol"]
    for _ in range(5):                                   # one occasion, however often it repeats
        residents.habit_blocked(w, sol, {"id": "h1"}, "can't cross the stream yet; it needs a footbridge")
    assert sol["res"]["blocked"] == 1 and sol["wish"] is None
    residents.habit_blocked(w, sol, {"id": "h1"}, "hands full (carrying 2)")      # not a path
    assert sol["res"]["blocked"] == 1
    w.tick += secs(61)
    residents.habit_blocked(w, sol, {"id": "h1"}, "there's no way to get there")
    w.tick += secs(61)
    residents.habit_blocked(w, sol, {"id": "h1"}, "can't cross the stream yet; it needs a footbridge")
    assert sol["wish"]["event"] == "blocked_path" and sol["wish"]["answer"] == {"kind": "footbridge"}


def test_sol_wishes_for_a_footbridge_on_his_own_and_rests_instead_of_spinning():
    w = village(players=("olu",), length_min=30)
    started = 0
    for _ in range(secs(9 * 60)):
        started += sum(1 for e in w.step() if e.kind == "habit_started" and e.actor == "sol")
        if w.actors["sol"]["wish"]:
            break
    assert w.actors["sol"]["wish"]["event"] == "blocked_path"
    assert started < 200                                 # a blocked habit rests, it doesn't spin


def test_a_granted_wish_clears_with_a_caption_and_the_resident_uses_it():
    w = village()
    tessa = w.actors["tessa"]
    tessa["x"], tessa["y"], tessa["habits"] = 10, 30, []      # she stays where she gets wet
    rain(w)
    rain(w)
    assert tessa["wish"] and (tessa["wish"]["x"], tessa["wish"]["y"]) == (10, 30)
    bench = start(w, "A bench", "sit", place="tile:11,30")
    finish(w, bench)
    def granted_to_tessa(ev):
        return [e for e in ev if e.kind == "wish_granted" and e.actor == "tessa"]
    assert not granted_to_tessa(run(w, 21))             # a bench doesn't keep the rain off
    far = start(w, "A far shelter", "shelter")           # by the square: nowhere near where she got wet
    finish(w, far)
    assert not granted_to_tessa(run(w, 21))
    oid = start(w, "A reed shelter", "shelter", place="tile:11,30")
    finish(w, oid)
    ev = run(w, 21)
    granted = next(e for e in ev if e.kind == "wish_granted" and e.actor == "tessa")
    assert granted.public_text == "Tessa stays dry under A reed shelter now"
    assert tessa["wish"] is None and tessa["res"]["soaked"] == 0
    run(w, secs(40))
    assert w.objects[oid]["used"]                        # first resident use (camera event)


def test_counting_pauses_while_a_wish_is_open_and_no_wish_when_the_answer_is_already_near():
    w = village()
    tessa = w.actors["tessa"]
    tessa["x"], tessa["y"] = 10, 30
    rain(w)
    rain(w)
    rain(w)
    assert tessa["wish"] and tessa["res"]["soaked"] == 0       # nothing piles up behind a wish
    w2 = village()
    t2 = w2.actors["tessa"]
    t2["x"], t2["y"], t2["habits"] = 10, 30, []
    finish(w2, start(w2, "A reed shelter", "shelter", place="tile:16,30"))
    rain(w2)
    rain(w2)
    assert t2["wish"] is None and t2["res"]["soaked"] == 0     # the answer is already there


def test_a_blocked_habit_backs_off_instead_of_retrying_every_tick():
    w = village(players=("kai",))
    for _ in range(12):
        w.wear_tool("hammer")                            # broken: repairs can't start
    bench = start(w, "A bench", "sit", persona="kai")
    finish(w, bench)
    w.objects[bench]["wear"] = 10                        # broken object for Mara to want
    ev = run(w, 400)
    mara = [e for e in ev if e.actor == "mara"]
    assert len(mara) <= 6, [e.kind for e in mara]


def test_an_idle_hour_with_six_residents_stays_inside_the_event_budget():
    w = village(players=("pai", "kai", "olu"), length_min=60)
    ids = {r["id"] for r in residents.residents(w)}
    ev = run(w, secs(60 * 60))
    mine = [e for e in ev if e.actor in ids]
    assert len(mine) <= 2000, len(mine)


def test_a_wish_expires_after_three_sessions():
    w = village()
    tessa = w.actors["tessa"]
    tessa["x"], tessa["y"] = 10, 30
    rain(w)
    rain(w)
    assert tessa["wish"]
    expired = []
    for _ in range(3):
        w.apply(sysc("freeze"))
        w.step()
        w.apply(sysc("session_open", length_min=8))
        expired += [e for e in run(w, 2) if e.kind == "wish_expired" and e.actor == "tessa"]
        if len(expired) == 0:
            assert tessa["wish"]
    assert len(expired) == 1 and tessa["wish"] is None


# --- chatter ------------------------------------------------------------------------------

def _pair(w):
    tessa, ben = w.actors["tessa"], w.actors["ben"]
    for r in (tessa, ben):
        r["habits"], r["habit_steps"], r["habit"] = [], [], None
        r["x"], r["y"] = LANDMARKS["square"]
    ben["x"] += 1
    return tessa, ben


def test_chatter_trades_lines_spaced_two_minutes_and_never_repeats():
    w = village(length_min=60)
    _pair(w)
    ev = run(w, secs(30 * 60))
    lines = [e for e in ev if e.kind == "chatter"]
    assert lines and {e.actor for e in lines} == {"tessa", "ben"}
    for who in ("tessa", "ben"):
        ticks = [e.tick for e in lines if e.actor == who]
        assert all(b - a >= secs(120) for a, b in zip(ticks, ticks[1:]))
    texts = [e.data["line"] for e in lines]
    assert len(texts) == len(set(texts))                 # no line twice in a session
    assert len(texts) <= len(residents.LINES)


def test_chatter_switch_off_silences_it():
    w = village(chatter="off")
    _pair(w)
    assert "chatter" not in kinds(run(w, secs(300)))


# --- sessions -----------------------------------------------------------------------------

def test_residents_persist_between_sessions_and_nothing_changes_while_they_sleep():
    w = village()
    run(w, secs(30))
    w.apply(sysc("freeze"))
    w.step()
    assert all(r["caption"] == "asleep" for r in residents.residents(w))
    h = w.state_hash()
    assert run(w, secs(60)) == [] and w.state_hash() == h
    w2 = World.from_snapshot(json.loads(json.dumps(w.to_snapshot())))
    glue.install_world(w2)
    assert [r["id"] for r in residents.residents(w2)] == ["ben", "tessa"]
    assert w2.state_hash() == h
    w2.apply(sysc("session_open", length_min=8))
    w.apply(sysc("session_open", length_min=8))
    run(w, secs(20))
    run(w2, secs(20))
    assert w2.state_hash() == w.state_hash()             # the same residents, the same day


def test_mid_session_break_in_the_square():
    w = village(length_min=12)
    tessa = w.actors["tessa"]
    seen = False
    for _ in range(secs(12 * 60 // 2 + 60)):
        w.step()
        seen = seen or any(s.get("say") == "taking a break in the square" for s in tessa["queue"])
    assert seen


def test_wishes_reach_the_planner_in_wait_and_the_idle_hint_points_at_them():
    import asyncio
    w = village()
    tessa = w.actors["tessa"]
    tessa["x"], tessa["y"] = 10, 30
    rain(w)
    rain(w)
    view = glue.EngineView(lambda: w)
    look = view.look("pai")
    mine = next(x for x in look["wishes"] if x["resident"] == "tessa")
    assert mine["name"] == "Tessa" and mine["owner"] == "pai" and mine["answer"] == {"function": "shelter"}
    hub = PlannerHub(view, {"planner_heartbeat_s": 0})
    reply = asyncio.run(hub.wait("pai", "0"))
    assert reply["look"]["wishes"] and reply["next"].startswith(IDLE_HINT) and "wish" in reply["next"]
    public = glue.public_view(w.to_snapshot())
    assert next(r for r in public["residents"] if r["id"] == "tessa")["wish"].startswith("Tessa keeps")


def _mid_haul(w):
    tessa = w.actors["tessa"]
    for _ in range(secs(60)):
        w.step()
        if tessa["act"] is not None and tessa["act"]["habit"]:
            return tessa
    raise AssertionError("Tessa never started a habit")


def test_a_role_change_mid_haul_ends_the_running_habit_cleanly():
    w = village()
    tessa = _mid_haul(w)
    assert w.apply(cmd("resident", op="edit", name="Tessa", role="sower")).state == "applied"
    assert tessa["act"] is None and tessa["habit_steps"] == []
    run(w, 50)                                           # no IndexError in the tick
    assert w.check_invariants() == []


def test_set_habits_mid_haul_ends_the_running_habit_cleanly():
    w = village()
    tessa = _mid_haul(w)
    res = w.apply(cmd("set_habits", target="tessa", habits=residents.ROLES["carver"]))
    assert res.state == "applied" and tessa["act"] is None
    run(w, 50)
    tessa["act"] = {"sid": "h9", "op": "walk", "habit": True, "target": "square"}
    tessa["habit_steps"] = []                            # a stale act can't crash the tick either
    run(w, 5)
    assert w.check_invariants() == []
