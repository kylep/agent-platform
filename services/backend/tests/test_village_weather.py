"""U7 (plan §3 Rain, §12 P2): the session's shower, rain pauses, drying, the pond."""
import json

from agentplatform.village import glue, weather
from agentplatform.village.contract import Command
from agentplatform.village.materials import POND_PERIOD, secs
from agentplatform.village.world import World


def sysc(action, **args):
    return Command("s1", "system", action, args)


def village(seed=1, length_min=60, **rules):
    w = World(seed=seed, rules={"players": ["pai"], "lively": "off", **rules})   # the show has its own tests
    glue.install_world(w)
    w.apply(sysc("session_open", length_min=length_min))
    return w


def run(w, ticks):
    out = []
    for _ in range(ticks):
        out += w.step()
    return out


def edit(w, steps=None, ops=None):
    a = w.actors["pai"]
    return w.apply(Command("s1", "planner", "edit_queue",
                           {"base_version": a["queue_version"],
                            "ops": ops or [{"op": "append", "steps": steps}]}, persona="pai"))


def test_each_session_gets_one_deterministic_shower_announced_ahead():
    w = village(seed=7)
    w.step()
    start = w.rain["start_at"]
    assert start is not None and secs(12 * 60) <= start <= secs(37 * 60)
    assert w.rain["notice_at"] == start - secs(60)                       # rules.rain_notice_s
    twin = village(seed=7)
    twin.step()
    assert twin.rain == w.rain                                           # seeded: replay agrees
    ev = run(w, start - w.tick + secs(200))
    order = [e.kind for e in ev if e.kind in ("rain_notice", "rain_started", "rain_stopped")]
    assert order == ["rain_notice", "rain_started", "rain_stopped"]
    notice = next(e for e in ev if e.kind == "rain_notice")
    began = next(e for e in ev if e.kind == "rain_started")
    assert began.tick - notice.tick == secs(60)
    assert w.rain["start_at"] is None                                    # one shower, then dry


def test_short_sessions_stay_dry_and_a_frozen_world_has_no_weather():
    w = village(length_min=8)
    w.step()
    assert w.rain["start_at"] is None
    w.apply(sysc("freeze"))
    h = w.state_hash()
    run(w, 50)
    assert w.state_hash() == h


def test_forecast_tells_only_what_was_announced():
    w = village(seed=3)
    w.step()
    assert weather.forecast(w) == {"raining": False, "pond": "middling"}
    run(w, w.rain["notice_at"] - w.tick)
    assert weather.forecast(w)["rain_coming"] is True
    assert weather.forecast(w) == (w.step(), weather.forecast(w))[1]     # no countdown to resend
    assert "pond" not in weather.forecast(village(water_cycle="off"))


def test_rain_pauses_outdoor_building_while_carrying_continues():
    w = village(length_min=8)
    a = w.actors["pai"]
    res = edit(w, ops=[{"op": "start_project", "caption": "A bench", "function": "sit",
                        "materials": ["wood"], "size": 1}])
    oid = res.data["ops"][0]["object_id"]
    for _ in range(2):
        pid = w.new_piece("wood", a["x"], a["y"], "carry:pai")
    w.apply(Command("s1", "admin", "rain", {"in_s": 0, "duration_s": 60}))
    run(w, 2)
    edit(w, [{"op": "place", "target": oid}, {"op": "carry_to", "target": "dock"}])
    run(w, secs(20))
    place = next(s for s in a["queue"] if s["op"] == "place")
    assert place["state"] == "blocked" and place["blocked_reason"] == "paused for rain"
    assert "done" in a["finished"].values()                             # the carry went on
    assert not w.objects[oid]["ready"] and w.pieces[pid]["loc"] == "carry:pai"


def test_wet_wood_dries_and_rain_never_removes_anything():
    w = village(length_min=8)
    pids = [w.new_piece("wood", 5, 30) for _ in range(3)]
    counts, n_obj = w.material_counts(), len(w.objects)
    w.apply(Command("s1", "admin", "rain", {"in_s": 0, "duration_s": 30}))
    run(w, secs(31))
    assert all(w.pieces[p]["wet"] for p in pids)
    assert w.material_counts() == counts and len(w.objects) == n_obj
    run(w, secs(125))
    assert not any(w.pieces[p]["wet"] for p in pids)
    assert set(pids) <= set(w.pieces)


def test_pond_cycle_washes_stones_ashore_only_when_the_water_cycle_is_on():
    w = village()
    pile = w.sources["stone_pile1"]
    w.apply(sysc("admin_deplete", source="stone_pile1"))
    ev = run(w, 3 * POND_PERIOD + 4)
    assert [e.data["level"] for e in ev if e.kind == "pond_level"] == [2, 1, 0]
    assert any(e.kind == "stones_washed_ashore" for e in ev) and pile["amount"] > 0
    off = village(water_cycle="off")        # Pai's live rule: no tide
    off.apply(sysc("admin_deplete", source="stone_pile1"))
    ev = run(off, 3 * POND_PERIOD + 4)
    assert not any(e.kind in ("pond_level", "stones_washed_ashore") for e in ev)
    assert off.sources["stone_pile1"]["amount"] > 0                    # the timer refills it


def test_weather_survives_a_snapshot_mid_shower():
    w = village(seed=11)
    w.step()
    run(w, w.rain["start_at"] - w.tick + 10)
    assert w.is_raining()
    w2 = World.from_snapshot(json.loads(json.dumps(w.to_snapshot())))
    glue.install_world(w2)
    run(w, secs(200))
    run(w2, secs(200))
    assert w2.state_hash() == w.state_hash() and not w2.is_raining()
