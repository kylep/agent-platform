"""One bad journaled command never stops the engine: step ids that collide with the
engine's own, and commands that raise, live and on replay."""
import json
import logging

import pytest
from sqlalchemy import select

from agentplatform.db import VillageCommand
from agentplatform.village import glue
from agentplatform.village import journal as J
from agentplatform.village.contract import Command
from agentplatform.village.main import NullLock
from agentplatform.village.world import World
from tests.test_village_store import live_engine, make_engine, run_ticks

ENGINE_IDS = ("vi1", "ai1", "hi1")


def real_world(state):
    w = World(rules={"players": ["pai", "kai", "olu"]}) if state is None else World.from_snapshot(state)
    glue.install_world(w)
    return w


def cmd(action, persona=None, source="planner", **args):
    return Command("s1", source, action, args, persona=persona)


def edit(w, persona, *ops):
    return w.apply(cmd("edit_queue", persona, base_version=w.actors[persona]["queue_version"], ops=list(ops)))


def village():
    w = real_world(None)
    w.apply(cmd("session_open", source="system", length_min=30))
    w.actors["olu"].update(x=45, y=22)
    return w


def say(sid):
    return {"op": "append", "steps": [{"op": "say", "say": "hm", "id": sid}]}


def test_planner_steps_never_keep_an_engine_shaped_id():
    w = village()
    edit(w, "olu", {"op": "append", "steps": [{"op": "walk", "target": "dock", "id": "vi1"},
                                              {"op": "say", "say": "x", "id": "sq5b", "deps": ["vi1"]},
                                              {"op": "say", "say": "y", "id": "visit1"}]})
    first, second, third = w.actors["olu"]["queue"]
    assert first["id"] not in ENGINE_IDS and second["deps"] == [first["id"]]
    assert not second["id"].startswith("sq") and third["id"] == "visit1"


@pytest.mark.parametrize("where", ["queue", "finished"])
def test_an_id_an_old_snapshot_already_holds_does_not_break_a_meeting(where):
    w = village()
    for p in ("pai", "olu"):
        for sid in ENGINE_IDS:
            if where == "finished":
                w.actors[p]["finished"][sid] = "done"
                w.actors[p]["fin_order"].append(sid)
            else:
                edit(w, p, say(f"{p}{sid}"))
                w.actors[p]["queue"][-1]["id"] = sid
    made = edit(w, "pai", {"op": "invite", "to": "olu", "place": "dock", "line": "Come and look."})
    res = edit(w, "olu", {"op": "answer_invite", "invite_id": made.data["ops"][0]["invite_id"], "reply": "accept"})
    row = res.data["ops"][0]
    assert row["state"] == "applied"
    step = next(s for s in w.actors["olu"]["queue"] if s["id"] == row["visit_step"])
    assert step["op"] == "visit" and row["visit_step"] != "vi1"
    ids = [s["id"] for s in w.actors["olu"]["queue"]]
    assert len(ids) == len(set(ids))
    seen = [e for _ in range(300) for e in w.step()]
    assert any(e.kind == "visit_started" and e.data.get("together") for e in seen)


def test_the_closing_walk_survives_a_held_sq_id():
    w = village()
    for sid in (f"sq{w.tick}", f"sq{w.tick}b"):
        edit(w, "kai", say("mine" + sid))
        w.actors["kai"]["queue"][-1]["id"] = sid
    w.apply(cmd("walk_to_square", source="system"))
    q = w.actors["kai"]["queue"]
    assert q[0]["op"] == "walk" and q[0]["id"].startswith("sq") and len({s["id"] for s in q}) == len(q)


def test_a_command_that_raises_is_rolled_back_refused_and_logged(caplog):
    w = village()
    w.drain_events()

    def half_done(world, actor, args):
        actor["queue"].append({"broken": True})
        world.emit("say", actor["id"], [], "half")
        raise RuntimeError("boom")
    w.register("op:pull", half_done)
    before, actors = w.state_hash(), w.handlers
    bad = cmd("edit_queue", "pai", base_version=w.actors["pai"]["queue_version"],
              ops=[{"op": "pull", "target": "dock", "toward": "toward", "line": "x"}])
    with caplog.at_level(logging.ERROR, logger="village.journal"):
        res = J.apply_command(w, bad)
    assert res.state == "refused" and res.reason == J.CRASH_REASON
    assert w.state_hash() == before and w.drain_events() == [] and w.handlers is actors
    assert any(r.levelno == logging.ERROR and "raised" in r.message for r in caplog.records)
    assert J.advance(w) and J.apply_command(w, cmd("edit_queue", "pai", base_version=w.actors["pai"]["queue_version"],
                                                   ops=[say("ok")])).state == "applied"


async def _submit(eng, action, args, persona=None, source="planner"):
    return (await eng.journal.submit(eng.session_id, source, action, args, persona=persona)).command


def _real(eng):
    eng.make_world = real_world
    return eng


async def test_colliding_ids_live_and_replayed_from_the_journal(sf):
    eng = await _live(sf)
    w = eng.world
    await _submit(eng, "edit_queue", {"base_version": w.actors["olu"]["queue_version"],
                                      "ops": [say(i) for i in ENGINE_IDS]}, "olu")
    await run_ticks(eng, 1)
    await _submit(eng, "invite", {"to": "olu", "place": "dock", "line": "Come."}, "pai")
    await run_ticks(eng, 1)
    (iid,) = w.ext["social"]["invites"]
    last = await _submit(eng, "answer", {"invite_id": iid, "reply": "accept"}, "olu")
    await run_ticks(eng, 18 - (w.tick - eng.tick_start) % 20 + 2)
    want = w.state_hash()
    again = _real(make_engine(sf, epoch="b"))
    await again.boot()
    assert again.world.state_hash() == want and again.recovery.mismatches == []
    async with sf() as s:
        assert (await s.get(VillageCommand, last.seq)).state == "applied"


async def _live(sf):
    import tests.test_village_store as store
    real, store.fake_world = store.fake_world, real_world
    try:
        return await live_engine(sf, epoch="a", lock=NullLock())
    finally:
        store.fake_world = real


async def test_a_journaled_command_that_raises_is_refused_live_and_at_every_boot(sf, monkeypatch):
    def boom(world, actor, args):
        actor["queue"].append({"broken": True})
        raise AttributeError("'NoneType' object has no attribute 'x'")
    monkeypatch.setitem(glue.WORLD_HANDLERS, "note", boom)
    eng = await _live(sf)
    bad = await _submit(eng, "note", {"text": "x"}, "pai")
    await run_ticks(eng, 40)                               # it goes on ticking
    async with sf() as s:
        row = await s.get(VillageCommand, bad.seq)
        assert row.state == "refused" and row.reason == J.CRASH_REASON
    pending = await _submit(eng, "note", {"text": "y"}, "kai")       # journaled, then the process died
    for epoch in ("b", "c"):
        again = _real(make_engine(sf, epoch=epoch))
        await again.boot()
        await again.writer.flush()
        assert again.world.state_hash() == eng.world.state_hash() and again.recovery.mismatches == []
    async with sf() as s:
        rows = (await s.execute(select(VillageCommand).where(VillageCommand.action == "note"))).scalars().all()
        assert {r.seq: r.state for r in rows} == {bad.seq: "refused", pending.seq: "refused"}
    json.dumps(again.world.to_snapshot())
