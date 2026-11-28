"""GEN-11 T5: three players (plan §4, §5.1, §6 Concurrency, §13 `players`).

Joining a world that already exists, sleeping a dropped player, the numeric
test-session quota override, and the run budget: three planners plus
look-backs never hold more than the village's share of AP_GLOBAL_CONCURRENCY."""
from datetime import timedelta

import pytest
from sqlalchemy import select, update

from agentplatform.db import Run, RunState, VillageConfig, VillageRun, VillageSession
from agentplatform.village import contract as c
from agentplatform.village import glue, host
from agentplatform.village import reflection as R
from agentplatform.village.clock import QuotaView, decide_start
from agentplatform.village.contract import Command
from agentplatform.village.main import Engine, NullLock, default_make_world
from agentplatform.village.world import World, new_world
from tests.test_village_e2e import PAI_PROMPT, _no_codex, _no_quota, _set_run, _ticks, launches  # noqa: F401
from tests.test_village_reflection import FakeHost
from tests.test_village_store import T0, Now

THREE = ["pai", "kai", "olu"]
VILLAGE = "mcp__platform__village"


def _p1_world() -> World:
    w = new_world({"players": ["pai"]})
    glue.install_world(w)
    return w


def _open(w: World, players, sid="s1") -> None:
    args = {"length_min": 30}
    if players is not None:
        args["players"] = players
    assert w.apply(Command(sid, "system", "session_open", args)).state == "applied"


def _tick(w: World, n: int) -> list:
    out = []
    for _ in range(n):
        out += w.step()
    return out


# --- joining ------------------------------------------------------------------------

def test_new_players_join_an_existing_world_with_their_starter_residents():
    w = _p1_world()
    _open(w, ["pai"], "s0")
    _tick(w, 40)
    w.apply(Command("s0", "system", "freeze", {}))
    assert sorted(a for a, x in w.actors.items() if x["kind"] == "character") == ["pai"]

    _open(w, THREE)
    events = w.drain_events()
    assert [e.actor for e in events if e.kind == "character_joined"] == ["kai", "olu"]
    kai, olu = w.actors["kai"], w.actors["olu"]
    assert (kai["x"], kai["y"]) == (32, 21) and (olu["x"], olu["y"]) == (34, 20)
    assert kai["queue"] == [] and kai["goals"] == [] and kai["owner"] == "kai"
    _tick(w, 1)                                          # residents.py seeds on the next live tick
    owned = {a["name"]: a["owner"] for a in w.actors.values() if a["kind"] == "resident"}
    assert owned == {"Tessa": "pai", "Ben": "pai", "Mara": "kai", "Ivo": "kai",
                     "Neri": "olu", "Sol": "olu"}
    assert not w.check_invariants()


def test_joining_is_idempotent_and_replays_to_the_same_world():
    w = _p1_world()
    snap = w.to_snapshot()
    _open(w, THREE)
    _tick(w, 5)
    _open(w, THREE)                                      # a second open joins nobody again
    assert not [e for e in w.drain_events() if e.kind == "character_joined"]
    assert len([a for a in w.actors.values() if a["kind"] == "character"]) == 3
    assert len([a for a in w.actors.values() if a["kind"] == "resident"]) == 6

    a, b = World.from_snapshot(snap), World.from_snapshot(snap)
    for x in (a, b):
        glue.install_world(x)
        _open(x, THREE)
        _tick(x, 30)
    assert a.state_hash() == b.state_hash()
    again = World.from_snapshot(a.to_snapshot())
    glue.install_world(again)
    assert again.state_hash() == a.state_hash() and set(again.actors) == set(a.actors)


def test_an_old_session_open_row_without_players_changes_nobody():
    w = _p1_world()
    _open(w, None)
    assert sorted(a for a, x in w.actors.items() if x["kind"] == "character") == ["pai"]


def test_a_dropped_player_sleeps_and_is_never_deleted():
    w = new_world()
    glue.install_world(w)
    _open(w, THREE, "s0")
    _tick(w, 2)
    w.apply(Command("s0", "system", "freeze", {}))
    _open(w, ["pai", "kai"])
    olu = w.actors["olu"]
    assert olu["asleep"] and olu["caption"] == "asleep"
    where = (olu["x"], olu["y"])
    res = w.apply(Command("s1", "planner", "say", {"line": "hi"}, persona="olu"))
    assert res.state == "refused" and "asleep" in res.reason
    w.apply(Command("s1", "system", "walk_to_square", {}))
    _tick(w, 40)
    assert (olu["x"], olu["y"]) == where and olu["queue"] == []
    assert any(r["owner"] == "olu" for r in w.actors.values() if r["kind"] == "resident")
    _open(w, THREE, "s2")                                # named again: awake where it slept
    assert not w.actors["olu"].get("asleep") and (olu["x"], olu["y"]) == where


def test_a_player_name_that_clashes_with_a_resident_is_not_seated():
    w = _p1_world()
    _open(w, ["pai"], "s0")
    _tick(w, 1)                                          # Tessa exists
    w.apply(Command("s0", "system", "freeze", {}))
    _open(w, ["pai", "tessa", "Not A Name"])
    assert w.actors["tessa"]["kind"] == "resident"
    assert any("tessa" in p for p in w.problems)


# --- quota override (L9) ------------------------------------------------------------

RULES = c.merged_rules(None)


@pytest.mark.parametrize("numbers,state,length", [
    ({"seven_day": 0.72}, "live", 30),
    ({"seven_day": 0.86}, "rest", 0),
    ({"five_hour": 0.86}, "skipped", 0),
    ({"seven_day": 0.10, "five_hour": 0.10}, "live", 60),
])
def test_numeric_override_feeds_the_real_gates(numbers, state, length):
    now = T0
    gate = decide_start(RULES, None, None, now, requested_length=60, quota_override=numbers)
    assert (gate.state, gate.length_min) == (state, length)
    assert gate.quota["quota_override"] == numbers and gate.quota["override"] is False


def test_override_keys_left_out_keep_the_snapshot_value():
    real = QuotaView(five_hour=90, seven_day=20, observed_at=T0)
    gate = decide_start(RULES, real, None, T0, requested_length=60, quota_override={"seven_day": 0.5})
    assert gate.state == "skipped"                       # the real 5h number still gates


async def test_the_clock_honours_the_numbers_only_for_test_sessions(sf, producer):
    eng = Engine(sf, producer, lock=NullLock(), now=Now(T0), quota=_no_quota, codex_in_use=_no_codex)
    await eng.acquire_lock_once()
    await eng.boot()
    async with sf() as s:
        s.add(VillageSession(id="t9", day="2026-11-27", kind="test", state="scheduled", length_min=60,
                             quota_at_start={"override": False, "quota_override": {"seven_day": 0.86}}))
        await s.commit()
    await eng.clock.poll()
    async with sf() as s:
        row = await s.get(VillageSession, "t9")
    assert row.state == "rest" and not eng.live
    assert row.quota_at_start["quota_override"] == {"seven_day": 0.86}


async def test_test_session_api_validates_the_override(admin_client):
    bad = await admin_client.post("/api/village/sessions/test", json={"quota_override": {"seven_day": 72}})
    assert bad.status_code == 422
    both = await admin_client.post("/api/village/sessions/test",
                                   json={"override": True, "quota_override": {"five_hour": 0.9}})
    assert both.status_code == 422
    extra = await admin_client.post("/api/village/sessions/test", json={"quota_override": {"weekly": 0.5}})
    assert extra.status_code == 422
    ok = await admin_client.post("/api/village/sessions/test",
                                 json={"length_min": 30, "quota_override": {"seven_day": 0.72}})
    assert ok.status_code == 200
    q = ok.json()["quota_at_start"]
    assert q["override"] is False and q["quota_override"] == {"seven_day": 0.72}


async def test_config_refuses_a_bad_players_list(admin_client):
    for value in ([], ["pai", "pai"], ["Pai"], "pai", ["pai", 3]):
        r = await admin_client.put("/api/village/config", json={"rules": {"players": value}})
        assert r.status_code == 422, value
    r = await admin_client.put("/api/village/config", json={"rules": {"players": THREE}})
    assert r.status_code == 200 and r.json()["rules"]["players"] == THREE


def test_the_default_is_all_three_players():
    assert c.DEFAULT_RULES["players"] == THREE


def test_the_grant_script_sends_back_every_agent_field():
    """scripts/village_grant_players.sh PUTs the whole definition: its field
    list must be AgentDefIn's (extra=forbid), or the PUT 422s or resets a field."""
    import json
    import pathlib
    import re
    from agentplatform.api.schemas import AgentDefIn, AgentDefOut
    text = (pathlib.Path(__file__).parents[3] / "scripts" / "village_grant_players.sh").read_text()
    fields = json.loads(re.search(r"FIELDS='(\[.*?\])'", text, re.S).group(1))
    assert set(fields) == set(AgentDefIn.model_fields) - {"name"}
    assert set(fields) <= set(AgentDefOut.model_fields)      # the GET carries every one back


# --- capacity --------------------------------------------------------------------------

GLOBAL = 8                                               # AP_GLOBAL_CONCURRENCY on pai


def test_village_share_and_cap_at_eight():
    assert R.village_share(GLOBAL) == 5                  # 3 stay for Relay, crons, coding agents
    assert R.reflection_cap(GLOBAL, 3) == 2
    assert R.reflection_cap(GLOBAL, 1) == 2
    assert R.reflection_cap(3, 3) == 0                   # a small cluster runs planners only


@pytest.mark.parametrize("length,finish_after_s", [(60, None), (60, 30), (30, None), (30, 30)])
async def test_look_backs_never_exceed_the_share_and_finals_wait_their_turn(length, finish_after_s):
    """Three planners held all session; every look-back either runs to its
    timeout (worst case) or finishes in 30 s (P1 measured)."""
    fake = FakeHost()
    sch = R.ReflectionScheduler(fake, c.merged_rules({"players": THREE}), length, THREE,
                                max_active=R.reflection_cap(GLOBAL, len(THREE)))
    started: dict[str, float] = {}
    peak = 0
    for t in range(0, length * 60 + 1, 5):
        for run_id, st in fake.states.items():
            if st == "queued":
                fake.states[run_id], started[run_id] = "running", t
            elif st == "running" and finish_after_s and t - started[run_id] >= finish_after_s:
                fake.states[run_id] = "succeeded"
        await sch.poll(t)
        peak = max(peak, len(sch.active))
        assert len(THREE) + len(sch.active) <= R.village_share(GLOBAL), t
    await sch.close()
    assert peak <= 2
    finals = {p for p, name, *_ in fake.launched if name == "final"}
    if finish_after_s:
        assert finals == set(THREE)                      # staggered, none lost
        assert not [r for r in fake.records if r[3] == "too many look-backs at once" and r[1] == "final"]


# --- end to end: a P1 world gains Kai and Olu ------------------------------------------------

def _p1_factory(state):
    if state is not None:
        return default_make_world(state)
    return _p1_world()


async def _held(sf) -> int:
    async with sf() as s:
        return len((await s.execute(select(VillageRun).where(
            VillageRun.state.in_(("launching", "running"))))).scalars().all())


async def test_three_players_end_to_end_in_a_p1_world(sf, producer, seed_agent, launches):  # noqa: F811
    for p in THREE:
        await seed_agent(p, prompt=PAI_PROMPT.replace("Pai", p.title()), platform_tools=[VILLAGE])
    async with sf() as s:
        s.add(VillageConfig(id=1, rules={"players": ["pai"]}))
        await s.commit()
    now, mono = Now(T0), [0.0]

    def engine():
        return Engine(sf, producer, lock=NullLock(), now=now, quota=_no_quota, codex_in_use=_no_codex,
                      make_world=_p1_factory)

    # --- day 1: Pai alone (the live P1 world) -------------------------------------
    eng = engine()
    await eng.acquire_lock_once()
    await eng.boot()
    village = host.attach(eng, global_concurrency=GLOBAL, clock=lambda: mono[0])
    async with sf() as s:
        s.add(VillageSession(id="d1", day="2026-11-27", kind="test", state="scheduled",
                             length_min=8, quota_at_start={"override": True}))
        await s.commit()
    await eng.clock.poll()
    _ticks(eng, 20)
    async with sf() as s:
        await s.execute(update(VillageSession).where(VillageSession.id == "d1").values(planned_end=now.t))
        await s.commit()
    await eng.clock.poll()
    _ticks(eng, 1)
    await eng.close_session()
    assert sorted(a for a, x in eng.world.actors.items() if x["kind"] == "character") == ["pai"]

    # --- day 2: the config names all three; a restarted engine opens the session ------
    async with sf() as s:
        (await s.get(VillageConfig, 1)).rules = {"players": THREE}
        await s.commit()
    launches.clear()
    now.t = T0 + timedelta(days=1)
    eng = engine()
    await eng.acquire_lock_once()
    await eng.boot()
    village = host.attach(eng, global_concurrency=GLOBAL, clock=lambda: mono[0])
    async with sf() as s:
        s.add(VillageSession(id="d2", day="2026-11-28", kind="test", state="scheduled",
                             length_min=30, quota_at_start={"override": True}))
        await s.commit()
    await eng.clock.poll()
    planners = {spec["requested_by"].rsplit(":", 1)[1]: spec["run_id"] for spec, _ in launches}
    assert sorted(planners) == sorted(THREE)
    assert all(spec["agent"] == "village-planner" for spec, _ in launches)
    for run_id in planners.values():
        await _set_run(sf, run_id)
    _ticks(eng, 3)
    w = eng.world
    assert {a for a, x in w.actors.items() if x["kind"] == "character"} == set(THREE)
    assert {x["owner"] for x in w.actors.values() if x["kind"] == "resident"} == set(THREE)

    for p, run_id in planners.items():                  # each planner sees its own character
        got = (await village.port.call("village-planner", run_id,
                                       {"action": "wait", "args": {"cursor": "0"}}))["data"]
        assert got["look"]["self"]["id"] == p
    edit = {"action": "edit_queue", "args": {"request_id": "k1", "base_version": 0, "ops": [
        {"op": "append", "steps": [{"op": "walk", "target": "garden", "id": "k1"}]}]}}
    receipt = (await village.port.call("village-planner", planners["kai"], edit))["data"]
    done = eng.wait_for(receipt["seq"])
    _ticks(eng, 3)
    assert done.result().state == "applied" and w.actors["kai"]["queue"][0]["id"] == "k1"

    # --- a restart mid-session replays the join to the same world --------------------
    await eng.writer.flush()
    live_hash, live_tick = eng.world.state_hash(), eng.world.tick
    again = engine()
    await again.acquire_lock_once()
    await again.boot()
    assert again.world.tick == live_tick and again.world.state_hash() == live_hash
    resumed = host.attach(again, global_concurrency=GLOBAL, clock=lambda: mono[0])
    async with sf() as s:                                # the config changing mid-session
        (await s.get(VillageConfig, 1)).rules = {"players": ["pai"]}
        await s.commit()
    await resumed.resume()
    assert resumed.players == THREE                      # the journaled list, not the new row

    # --- the run budget through the session (look-backs finish in ~30 s) -------------
    eng, village = again, resumed
    started: dict[str, float] = {}
    peak = 0
    for second in range(0, 30 * 60, 20):
        now.t = T0 + timedelta(days=1, seconds=second)
        mono[0] = float(second)
        await village.tend()
        async with sf() as s:
            for vr in (await s.execute(select(VillageRun).where(VillageRun.role == c.REFLECTION))).scalars():
                run = await s.get(Run, vr.run_id)
                if run.state == RunState.QUEUED:
                    run.state, started[vr.run_id] = RunState.RUNNING, second
                elif run.state == RunState.RUNNING and second - started.get(vr.run_id, second) >= 30:
                    run.state = RunState.SUCCEEDED
            await s.commit()
        peak = max(peak, await _held(sf))
        assert await _held(sf) <= R.village_share(GLOBAL), second
    async with sf() as s:
        rows = list((await s.execute(select(VillageRun).where(VillageRun.role == c.REFLECTION))).scalars())
    assert {r.persona for r in rows if r.slot == "final"} == set(THREE)
    assert peak <= 5
