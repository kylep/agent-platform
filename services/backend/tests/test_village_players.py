"""GEN-11 T5: three players (plan §4, §5.1, §6 Concurrency, §13 `players`).

Joining a world that already exists, sleeping a dropped player, the numeric
test-session quota override, and the run budget: three planners plus
look-backs never hold more than the village's share of AP_GLOBAL_CONCURRENCY."""
from datetime import timedelta
from unittest.mock import ANY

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


async def test_config_refuses_a_players_list_the_village_cannot_run(admin_client, seed_agent):
    admin_client._transport.app.state.settings.global_concurrency = 8
    for p in THREE + ["ivy"]:
        await seed_agent(p, platform_tools=[VILLAGE])
    await seed_agent("bare", platform_tools=[])
    await seed_agent("sysop", platform_tools=[VILLAGE], system=True)
    for value, why in (([], "names"), (["pai", "pai"], "names"), (["Pai"], "names"), ("pai", "names"),
                       (["pai", 3], "names"), (["pai", "ghost"], "no agent"),
                       (["pai", "bare"], "grant it first"), (["pai", "sysop"], "system agent"),
                       (THREE + ["ivy", "kai2"], "at most 4")):
        r = await admin_client.put("/api/village/config", json={"rules": {"players": value}})
        assert r.status_code == 422 and why in r.text, (value, r.text)
    r = await admin_client.put("/api/village/config", json={"rules": {"players": THREE}})
    assert r.status_code == 200 and r.json()["rules"]["players"] == THREE
    admin_client._transport.app.state.settings.global_concurrency = 6     # share 3: two players
    r = await admin_client.put("/api/village/config", json={"rules": {"players": THREE}})
    assert r.status_code == 422 and "at most 2" in r.text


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
    assert R.max_players(GLOBAL) == 4 and R.max_players(6) == 2


async def _drive(sch, fake, length, finish_after_s, *, start=0, step=5, poll_from=0):
    """The dispatcher, played by hand: queued runs start at once and end at
    `finish_after_s` or, worst case, at their own run timeout."""
    started: dict[str, float] = {}
    timeouts = {f"run-{p}-{name}": to for p, name, to, _ in fake.launched}
    peak = 0
    for t in range(start, length * 60 + 1, step):
        timeouts.update({f"run-{p}-{name}": to for p, name, to, _ in fake.launched})
        for run_id, st in fake.states.items():
            if st == "queued":
                fake.states[run_id], started[run_id] = "running", t
            elif st == "running":
                age = t - started.setdefault(run_id, t)
                if finish_after_s and age >= finish_after_s:
                    fake.states[run_id] = "succeeded"
                elif age >= timeouts[run_id]:
                    fake.states[run_id] = "timed_out"
        await sch.poll(t)
        peak = max(peak, len(sch.active))
        assert len(THREE) + len(sch.active) <= R.village_share(GLOBAL), t
    return peak


@pytest.mark.parametrize("length,finish_after_s", [(60, None), (60, 30), (30, None), (30, 30)])
async def test_look_backs_never_exceed_the_share_and_all_three_finals_run(length, finish_after_s):
    """Three planners held all session, cap 2 look-backs. Worst case every
    run lasts to its own timeout; the finals still all run, taking turns."""
    fake = FakeHost()
    sch = R.ReflectionScheduler(fake, c.merged_rules({"players": THREE}), length, THREE,
                                max_active=R.reflection_cap(GLOBAL, len(THREE)))
    peak = await _drive(sch, fake, length, finish_after_s)
    await sch.close()
    assert peak <= 2
    finals = [(p, to) for p, name, to, _ in fake.launched if name == "final"]
    assert {p for p, _ in finals} == set(THREE)
    # the final window (T-13:20 on) split into 2 turns, so the third fits
    assert sch._final_budget_s == 400 and all(to <= 400 for _, to in finals)
    assert not [r for r in fake.records if r[1] == "final" and r[2] not in ("done", "running")
                and r[3] not in ("timed_out", "the session ended")]


async def test_a_final_takes_the_place_of_another_personas_regular_look_back():
    fake = FakeHost()
    sch = R.ReflectionScheduler(fake, c.merged_rules({"players": THREE}), 60, THREE, max_active=2)
    olu_final = next(s for s in sch.plan if s.persona == "olu" and s.final)
    for p, ago in (("pai", 90), ("kai", 60)):           # two long regulars hold both places
        at = olu_final.offset_s - ago
        sch.adopt(R.Slot(p, "r4", at, 480), f"run-{p}-r4", at, True)
        fake.states[f"run-{p}-r4"] = "running"
    await sch.poll(olu_final.offset_s)
    assert "olu" in sch.active and sch.active["olu"].slot.final
    assert [rid for rid, _ in fake.cancelled] == ["run-pai-r4"]
    assert ("pai", "r4", "cancelled", "the final look-backs came first", ANY) in fake.records


async def test_finals_wait_when_the_platform_is_full():
    fake = FakeHost(free=0)
    sch = R.ReflectionScheduler(fake, c.merged_rules({"players": ["pai"]}), 30, ["pai"], max_active=2)
    final = next(s for s in sch.plan if s.final)
    await sch.poll(final.offset_s)
    assert not fake.launched and ("pai", "final") not in sch.handled
    fake.free = 1
    await sch.poll(final.offset_s + 20)
    assert [x[1] for x in fake.launched] == ["final"]


async def test_regulars_stop_once_the_finals_begin():
    fake = FakeHost()
    sch = R.ReflectionScheduler(fake, c.merged_rules({"players": THREE}), 60, THREE, max_active=2)
    first_final = min(s.offset_s for s in sch.plan if s.final)
    late = R.Slot("pai", "r9", first_final - 30, 480)
    sch.plan.append(late)
    sch.plan.sort(key=lambda s: (s.offset_s, s.persona))
    sch.handled |= {(s.persona, s.name) for s in sch.plan if s is not late}
    await sch.poll(first_final)
    assert ("pai", "r9", "skipped", "the final look-backs come first", ANY) in fake.records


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
        (await s.get(VillageConfig, 1)).rules = {"players": THREE, "water_cycle": "off",
                                                 "peer_queue_visibility": "none"}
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
    # The config edits reached the existing world, and the minds use the same dict.
    assert w.rules["water_cycle"] == "off" and w.rules["peer_queue_visibility"] == "none"
    assert village.rules == w.rules

    for p, run_id in planners.items():                  # each planner sees its own character
        got = (await village.port.call("village-planner", run_id,
                                       {"action": "wait", "args": {"cursor": "0"}}))["data"]
        assert got["look"]["self"]["id"] == p
        # peers stand next to each other at the square, but no step strip shows
        people = got["look"]["nearby"]["people"]
        assert people and not [x for x in people if "next" in x]
    edit = {"action": "edit_queue", "args": {"request_id": "k1", "base_version": 0, "ops": [
        {"op": "append", "steps": [{"op": "walk", "target": "garden", "id": "k1"}]}]}}
    receipt = (await village.port.call("village-planner", planners["kai"], edit))["data"]
    done = eng.wait_for(receipt["seq"])
    _ticks(eng, 3)
    assert done.result().state == "applied" and w.actors["kai"]["queue"][0]["id"] == "k1"

    # --- a restart mid-session replays the join to the same world --------------------
    while eng.world.tick % c.HEARTBEAT_EVERY_TICKS:       # recovery runs to the newest saved event
        _ticks(eng, 1)
    await eng.writer.flush()
    live_hash, live_tick = eng.world.state_hash(), eng.world.tick
    again = engine()
    await again.acquire_lock_once()
    await again.boot()
    assert again.world.tick == live_tick and again.world.state_hash() == live_hash
    resumed = host.attach(again, global_concurrency=GLOBAL, clock=lambda: mono[0])
    async with sf() as s:                                # the config changing mid-session
        (await s.get(VillageConfig, 1)).rules = {"players": ["pai"], "water_cycle": "on"}
        await s.commit()
    await resumed.resume()
    assert resumed.players == THREE                      # the journaled list, not the new row
    assert again.world.rules["water_cycle"] == "off" and resumed.rules == again.world.rules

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


# --- repair round 1 -------------------------------------------------------------------------

async def _live_engine(sf, producer, now, quota=_no_quota, make_world=_p1_factory):
    eng = Engine(sf, producer, lock=NullLock(), now=now, quota=quota, codex_in_use=_no_codex,
                 make_world=make_world)
    await eng.acquire_lock_once()
    await eng.boot()
    return eng


async def _rows(sf):
    async with sf() as s:
        return list((await s.execute(select(VillageRun))).scalars())


@pytest.mark.parametrize("asked,closes", [
    ({"override": True}, None),                                       # gates off for the test
    ({"override": False, "quota_override": {"seven_day": 0.5, "five_hour": 0.5}}, None),
    # a key left out keeps the live number, which rises past 95% mid-session
    ({"override": False, "quota_override": {"seven_day": 0.5}}, "quota:5h"),
])
async def test_the_mid_session_gate_uses_the_test_override(sf, producer, asked, closes):
    now, five = Now(T0), [10]

    async def quota(provider):
        return QuotaView(five[0], 99, now.t) if provider == "claude" else None
    eng = await _live_engine(sf, producer, now, quota=quota)
    async with sf() as s:
        s.add(VillageSession(id="m1", day="2026-11-27", kind="test", state="scheduled", length_min=30,
                             quota_at_start=asked))
        await s.commit()
    await eng.clock.poll()
    assert eng.live
    now.t, five[0] = T0 + timedelta(minutes=2), 97                    # the real numbers would close it
    await eng.clock.poll()
    async with sf() as s:
        row = await s.get(VillageSession, "m1")
    assert row.end_reason == closes
    assert await eng.journal.system_sent("m1", "quota_close") is (closes is not None)


async def test_a_running_look_back_survives_a_restart_and_is_cancelled_at_close(sf, producer, seed_agent):
    for p in THREE:
        await seed_agent(p, prompt=PAI_PROMPT, platform_tools=[VILLAGE])
    now, mono = Now(T0), [0.0]
    eng = await _live_engine(sf, producer, now)
    village = host.attach(eng, global_concurrency=GLOBAL, clock=lambda: mono[0])
    async with sf() as s:
        s.add(VillageSession(id="a1", day="2026-11-27", kind="test", state="scheduled", length_min=30,
                             quota_at_start={"override": True}))
        await s.commit()
    await eng.clock.poll()
    now.t = T0 + timedelta(minutes=5, seconds=2)
    await village.tend()
    (look,) = [r for r in await _rows(sf) if r.role == c.REFLECTION]
    await _set_run(sf, look.run_id)
    await village.tend()
    await eng.writer.flush()

    again = await _live_engine(sf, producer, now)
    resumed = host.attach(again, global_concurrency=GLOBAL, clock=lambda: mono[0])
    await resumed.resume()
    act = resumed.scheduler.active["pai"]
    assert act.run_id == look.run_id and act.running and ("pai", "r1") in resumed.scheduler.handled
    assert not [k for k in resumed.scheduler.handled if k[1] == "final"]   # not due yet: still waiting
    await resumed.on_close(again.session_row)
    cancels = [d["run_id"] for t, k, d in producer.published if d.get("type") == "cancel"]
    assert look.run_id in cancels
    assert {r.state for r in await _rows(sf)} == {"cancelled"}


async def test_a_p1_session_resumed_without_players_keeps_the_seated_characters(sf, producer):
    eng = await _live_engine(sf, producer, Now(T0))
    async with sf() as s:
        s.add(VillageSession(id="p1", day="2026-11-27", kind="test", state="live", length_min=30,
                             started_at=T0, planned_start=T0, planned_end=T0 + timedelta(minutes=30)))
        await s.commit()
    await eng.journal.system("p1", "session_open", {"length_min": 30, "day": "2026-11-27", "kind": "test"})
    village = host.attach(eng, global_concurrency=GLOBAL)
    async with sf() as s:
        row = await s.get(VillageSession, "p1")
    rules, players = await village._session_rules(row, fresh=False)
    assert players == ["pai"] and c.DEFAULT_RULES["players"] == THREE
    assert rules == c.merged_rules(None)


async def test_planners_never_outnumber_the_share(sf, producer, seed_agent, launches):  # noqa: F811
    for p in THREE:
        await seed_agent(p, prompt=PAI_PROMPT, platform_tools=[VILLAGE])
    eng = await _live_engine(sf, producer, Now(T0))
    village = host.attach(eng, global_concurrency=6)       # share 3: room for 2 planners
    async with sf() as s:
        s.add(VillageSession(id="c1", day="2026-11-27", kind="test", state="scheduled", length_min=30,
                             quota_at_start={"override": True}))
        await s.commit()
    await eng.clock.poll()
    assert [spec["requested_by"].rsplit(":", 1)[1] for spec, _ in launches] == ["pai", "kai"]
    assert village.scheduler.max_active == 1


# --- live fix 2026-11-28 (session 8f41b8f9) ----------------------------------------------

def _planner_personas(launches):
    return sorted(spec["requested_by"].rsplit(":", 1)[1] for spec, _ in launches
                  if spec["agent"] == "village-planner")


async def test_open_racing_the_slow_loop_launches_one_planner_each(sf, producer, seed_agent,
                                                                    launches):  # noqa: F811
    """Live: the slow loop's supervisor.tick ran while open() was still
    launching and launched a second planner for every persona."""
    import asyncio
    for p in THREE:
        await seed_agent(p, prompt=PAI_PROMPT, platform_tools=[VILLAGE])
    now = Now(T0)
    eng = await _live_engine(sf, producer, now)
    village = host.attach(eng, global_concurrency=GLOBAL)
    async with sf() as s:
        s.add(VillageSession(id="dup", day="2026-11-27", kind="test", state="scheduled", length_min=30,
                             quota_at_start={"override": True}))
        await s.commit()
    stop = asyncio.Event()

    async def slow_loop():
        while not stop.is_set():
            await village.tend()
            await asyncio.sleep(0)
    loop = asyncio.create_task(slow_loop())
    try:
        await eng.clock.poll()
        for _ in range(20):
            await asyncio.sleep(0)
    finally:
        stop.set()
        await loop
    assert _planner_personas(launches) == sorted(THREE)
    for _ in range(3):
        await village.tend()
    assert _planner_personas(launches) == sorted(THREE)

    # a restart mid-session adopts the live rows; the next tick launches nobody
    await eng.writer.flush()
    again = await _live_engine(sf, producer, now)
    resumed = host.attach(again, global_concurrency=GLOBAL)
    await resumed.resume()
    await resumed.tend()
    await resumed.supervisor.open()           # even a stray second open() doubles nothing
    assert _planner_personas(launches) == sorted(THREE)
    async with sf() as s:
        rows = list((await s.execute(select(VillageRun).where(VillageRun.role == c.PLANNER))).scalars())
    assert sorted(r.persona for r in rows) == sorted(THREE)


async def test_planner_concurrency_below_the_players_caps_the_planners(sf, producer, seed_agent,
                                                                       launches, caplog):  # noqa: F811
    for p in THREE:
        await seed_agent(p, prompt=PAI_PROMPT, platform_tools=[VILLAGE])
    await seed_agent("village-planner", concurrency=2, platform_tools=[VILLAGE])
    eng = await _live_engine(sf, producer, Now(T0))
    host.attach(eng, global_concurrency=GLOBAL)
    async with sf() as s:
        s.add(VillageSession(id="cc", day="2026-11-27", kind="test", state="scheduled", length_min=30,
                             quota_at_start={"override": True}))
        await s.commit()
    await eng.clock.poll()
    assert _planner_personas(launches) == ["kai", "pai"]        # never a planner left `queued`
    assert "olu run on habits" in caplog.text


async def test_the_planner_seed_covers_the_player_cap(sf):
    from agentplatform.db import AgentDef
    async with sf() as s:
        row = await s.get(AgentDef, "village-planner")
    assert row.concurrency >= R.max_players(GLOBAL) == 4
