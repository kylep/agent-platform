"""U8b self-evolution (plan §6.2, §7 mark/prompt/trial, §9 Changes, §12 P2).

Marks (≤3 a session, never pausing work), pending "how I play" changes the
planner reads at once under `prompt_apply=next_planner_call`, one section
write per persona at close, trials that lapse or renew, and Kyle's undo."""
import json

import pytest
from sqlalchemy import select, update

from agentplatform.api.agent_self import apply_play_section, play_section
from agentplatform.db import (AgentDef, AgentVersion, VillageConfig, VillageEvent, VillageMark,
                              VillagePromptChange, VillageRun, VillageSession)
from agentplatform.village import glue, host, runs, selfevo
from agentplatform.village.commands import Refused
from agentplatform.village.contract import Command, merged_rules
from agentplatform.village.main import Engine, NullLock
from agentplatform.village.world import World

from .test_village_injection import _no_codex, _no_quota, _set_run
from .test_village_store import T0, Now

PURPOSE = "Pai keeps the household running and protects Kyle's focus."
RULES = merged_rules({"players": ["pai", "kai"], "prompt_apply": "next_planner_call"})


async def seed(seed_agent, *names):
    for p in names:
        await seed_agent(p, agent_type="persona", prompt=f"You are {p}.",
                         description=PURPOSE if p == "pai" else f"{p} plays.",
                         platform_tools=["mcp__platform__village"])


async def live(sf, producer, seed_agent, sid="se1"):
    """A live session with Pai's and Kai's planners running, under next_planner_call."""
    await seed(seed_agent, "pai", "kai")
    async with sf() as s:
        s.add(VillageConfig(id=1, rules={"players": ["pai", "kai"],
                                         "prompt_apply": "next_planner_call"}))
        await s.commit()
    mono = [0.0]
    eng = Engine(sf, producer, lock=NullLock(), now=Now(T0), quota=_no_quota,
                 codex_in_use=_no_codex)
    await eng.acquire_lock_once()
    await eng.boot()
    if "kai" not in eng.world.actors:
        pai = eng.world.actors["pai"]
        eng.world.add_actor("kai", "Kai", "character", pai["x"] + 1, pai["y"])
    village = host.attach(eng, global_concurrency=8, clock=lambda: mono[0])
    async with sf() as s:
        s.add(VillageSession(id=sid, day="2026-11-28", kind="test", state="scheduled",
                             length_min=30, quota_at_start={"override": True}))
        await s.commit()
    await eng.clock.poll()
    async with sf() as s:
        planners = {r.persona: r.run_id for r in (await s.execute(select(VillageRun))).scalars()}
    for run_id in planners.values():
        await _set_run(sf, run_id)
    return eng, village, planners, mono


async def look_back(sf, producer, persona="pai", sid="se1", slot="r1"):
    run_id = await runs.launch_reflection(sf, producer, session_id=sid, persona=persona, slot=slot,
                                          timeout_s=480, prompt="look back",
                                          memory_query=f"village: {persona}")
    await _set_run(sf, run_id)
    return run_id


async def call(village, agent, run_id, action, **args):
    return (await village.port.call(agent, run_id, {"action": action, "args": args}))["data"]


async def close(eng, sf, sid="se1"):
    async with sf() as s:
        await s.execute(update(VillageSession).where(VillageSession.id == sid)
                        .values(planned_end=T0))
        await s.commit()
    await eng.clock.poll()
    eng.tick_once()
    await eng.close_session()
    async with sf() as s:
        assert (await s.get(VillageSession, sid)).state == "closed"


async def closeit(sf, sid, personas):
    """selfevo.close_session's public events (the engine emits them)."""
    events, _ = await selfevo.close_session(sf, sid, RULES, personas)
    return events


async def logged(sf, sid, events):
    """What the engine's emit would leave in the session's event log."""
    async with sf() as s:
        for e in events:
            s.add(VillageEvent(session_id=sid, epoch="e1", tick=0, kind=e.kind, actor=e.actor,
                               public_text=e.public_text, data=e.data))
        await s.commit()


async def section(sf, agent="pai"):
    async with sf() as s:
        return play_section((await s.get(AgentDef, agent)).prompt)


async def changes(sf, agent="pai"):
    async with sf() as s:
        return list((await s.execute(select(VillagePromptChange).where(
            VillagePromptChange.agent == agent)
            .order_by(VillagePromptChange.created_at))).scalars())


# --- marks -------------------------------------------------------------------------

def test_a_mark_does_not_pause_tasks():
    w = World(rules={"players": ["pai"]})
    glue.install_world(w)
    a = w.actors["pai"]
    w.apply(Command("s1", "planner", "edit_queue", {"base_version": a["queue_version"], "ops": [
        {"op": "append", "steps": [{"op": "walk", "target": "dock", "id": "w1"}]}]}, persona="pai"))
    for _ in range(4):
        w.step()
    before = (a["x"], a["y"], [s["state"] for s in a["queue"]])
    res = w.apply(Command("s1", "planner", "mark", {"sentence": "the dock in fog", "shared": True,
                                                     "mark_id": "m1"}, persona="pai"))
    assert res.state == "applied"
    assert [s["state"] for s in a["queue"]] == before[2] == ["active"]
    for _ in range(8):
        w.step()
    assert (a["x"], a["y"]) != before[:2]            # still walking
    evs = w.drain_events()
    assert not [e for e in evs if e.kind in ("step_failed", "step_skipped")]


def test_an_unshared_mark_makes_no_public_event():
    w = World(rules={"players": ["pai"]})
    glue.install_world(w)
    w.apply(Command("s1", "planner", "mark", {"sentence": "secret moment", "mark_id": "m1"},
                    persona="pai"))
    shared = w.apply(Command("s1", "planner", "mark", {"sentence": "the bench", "shared": True,
                                                        "mark_id": "m2"}, persona="pai"))
    assert shared.state == "applied"
    evs = [e for e in w.drain_events() if e.kind == "moment_marked"]
    assert [e.public_text for e in evs] == ["Pai: the bench"]


async def test_marks_record_place_and_a_fourth_is_refused(sf, producer, seed_agent):
    eng, village, planners, _ = await live(sf, producer, seed_agent)
    pai = eng.world.actors["pai"]
    for i in range(3):
        out = await call(village, "village-planner", planners["pai"], "mark",
                         request_id=f"m{i}", sentence=f"moment {i}", shared=i == 0)
        assert out["state"] == "accepted"
    fourth = await call(village, "village-planner", planners["pai"], "mark",
                        request_id="m3", sentence="one too many")
    assert fourth["state"] == "refused" and "3 moments" in fourth["reason"]
    # A retry of an earlier mark is its first receipt, not a 4th row.
    again = await call(village, "village-planner", planners["pai"], "mark",
                       request_id="m0", sentence="moment 0", shared=True)
    assert again.get("repeat") is True
    async with sf() as s:
        marks = list((await s.execute(select(VillageMark))).scalars())
    assert len(marks) == 3 and {(m.x, m.y) for m in marks} == {(pai["x"], pai["y"])}
    # Kai has his own three.
    out = await call(village, "village-planner", planners["kai"], "mark",
                     request_id="k0", sentence="Kai's")
    assert out["state"] == "accepted"
    rid = await look_back(sf, producer)
    seen = (await call(village, "pai", rid, "look"))["self_evolution"]
    assert seen["marks_left"] == 0 and len(seen["marks"]) == 3
    assert all("Kai" not in m["sentence"] for m in seen["marks"])


# --- prompt changes -------------------------------------------------------------------

async def test_pending_change_reaches_the_planner_at_once_and_applies_at_close(
        sf, producer, seed_agent):
    eng, village, planners, mono = await live(sf, producer, seed_agent)
    first = await call(village, "village-planner", planners["pai"], "wait", cursor="0")
    rid = await look_back(sf, producer)
    await call(village, "pai", rid, "prompt", request_id="p1", kind="permanent",
               section="I carry stone before wood.")
    await call(village, "pai", rid, "prompt", request_id="p2", kind="permanent",
               section="I fetch reeds early.", note="earlier reeds")
    # next_planner_call: the brief in force changes now; the agent prompt doesn't.
    mono[0] += 60
    reply = await call(village, "village-planner", planners["pai"], "wait",
                       cursor=first["cursor"])
    assert "I fetch reeds early." in reply["brief"]["text"]
    assert "I fetch reeds early." in await village.planner_prompt("pai", 2)
    assert "reeds" not in await village.planner_prompt("kai", 2)
    assert await section(sf) == ""
    rows = await changes(sf)
    assert [r.state for r in rows] == ["superseded", "pending"]

    async with sf() as s:
        versions_before = len(list((await s.execute(select(AgentVersion).where(
            AgentVersion.agent == "pai"))).scalars()))
    reloads = []

    class Store:
        async def reload(self):
            reloads.append(1)
    village.agent_store = Store()
    await close(eng, sf)
    assert await section(sf) == "I fetch reeds early."
    assert reloads == [1]
    rows = await changes(sf)
    assert [r.state for r in rows] == ["superseded", "applied"]
    async with sf() as s:
        vs = list((await s.execute(select(AgentVersion).where(
            AgentVersion.agent == "pai").order_by(AgentVersion.version))).scalars())
        events = list((await s.execute(select(VillageEvent))).scalars())
    assert len(vs) == versions_before + 1 and vs[-1].changed_via == "village"
    assert rows[1].agent_version == vs[-1].version
    # Public events say a change happened, never what it says.
    applied = [e for e in events if e.kind == "prompt_change_applied"]
    assert [e.public_text for e in applied] == ["Pai changed how they play"]
    blob = json.dumps([[e.public_text, e.data] for e in events], default=str)
    assert "reeds early" not in blob and "stone before wood" not in blob
    assert "reeds early" not in json.dumps(producer.published, default=str)


async def test_prompt_edits_are_capped_and_marks_must_be_your_own(sf, producer, seed_agent):
    eng, village, planners, _ = await live(sf, producer, seed_agent)
    kai_mark = await call(village, "village-planner", planners["kai"], "mark",
                          request_id="k", sentence="Kai's moment")
    assert kai_mark["state"] == "accepted"
    async with sf() as s:
        (mark,) = (await s.execute(select(VillageMark))).scalars()
    rid = await look_back(sf, producer)
    out = await call(village, "pai", rid, "prompt", request_id="x", kind="permanent",
                     section="copy Kai", mark_id=mark.id)
    assert out["state"] == "refused" and "no marked moment" in out["reason"]
    for i in range(3):
        await call(village, "pai", rid, "prompt", request_id=f"p{i}", kind="permanent",
                   section=f"edit {i}")
    out = await call(village, "pai", rid, "prompt", request_id="p3", kind="permanent",
                     section="edit 3")
    assert out["state"] == "refused" and "3 prompt changes" in out["reason"]
    with pytest.raises(Refused):        # the planner can't write prompts at all
        await call(village, "village-planner", planners["pai"], "prompt", request_id="q",
                   kind="permanent", section="from the planner")


async def test_one_section_write_per_persona_at_close(sf, seed_agent):
    """A lapsing trial and a new pending change in the same close: one version."""
    await seed(seed_agent, "pai")
    async with sf() as s:
        await apply_play_section(s, "pai", "base way")
        await s.commit()
        s.add(VillagePromptChange(id="t1", agent="pai", session_id="s0", kind="trial",
                                  section_before="base way", section_after="trial way",
                                  state="applied", agent_version=2))
        await apply_play_section(s, "pai", "trial way")
        await s.commit()
        s.add(VillagePromptChange(id="p1", agent="pai", session_id="s1", kind="permanent",
                                  section_before="trial way", section_after="new way"))
        await s.commit()
        n0 = len(list((await s.execute(select(AgentVersion))).scalars()))
    events = await closeit(sf, "s1", ["pai"])
    assert {e.kind for e in events} == {"prompt_change_lapsed", "prompt_change_applied"}
    assert await section(sf) == "new way"
    async with sf() as s:
        assert len(list((await s.execute(select(AgentVersion))).scalars())) == n0 + 1
        t1, p1 = await s.get(VillagePromptChange, "t1"), await s.get(VillagePromptChange, "p1")
    assert (t1.state, p1.state) == ("lapsed", "applied")
    assert p1.section_before == "base way"     # undoing it never brings the trial back
    # A retried close writes nothing more, and re-sends only events not logged yet.
    again, wrote = await selfevo.close_session(sf, "s1", RULES, ["pai"])
    assert wrote is False and {e.kind for e in again} == {e.kind for e in events}
    await logged(sf, "s1", events[:1])
    assert [e.kind for e in await closeit(sf, "s1", ["pai"])] == [events[1].kind]
    await logged(sf, "s1", events[1:])
    assert await closeit(sf, "s1", ["pai"]) == []
    async with sf() as s:
        assert len(list((await s.execute(select(AgentVersion))).scalars())) == n0 + 1


async def test_close_survives_a_persona_it_cannot_write(sf, seed_agent):
    await seed_agent("bot", prompt="I am a bot.")              # not a persona
    async with sf() as s:
        s.add(VillagePromptChange(agent="bot", session_id="s1", section_after="x"))
        await s.commit()
    assert await closeit(sf, "s1", ["bot"]) == []             # failures are not public
    (row,) = await changes(sf, "bot")
    assert row.state == "failed" and "persona" in row.reason


async def test_a_failed_change_leaves_the_brief_and_shows_on_changes(
        sf, producer, seed_agent, admin_client):
    eng, village, planners, _ = await live(sf, producer, seed_agent, sid="sf1")
    rid = await look_back(sf, producer, sid="sf1")
    await call(village, "pai", rid, "prompt", request_id="p", kind="permanent",
               section="I stack stone neatly.")
    assert "stack stone" in await village.planner_brief("pai")
    async with sf() as s:                      # Kyle breaks the markers mid-session
        row = await s.get(AgentDef, "pai")
        row.prompt += "\n<!-- village:how-i-play -->\n"
        await s.commit()
    await close(eng, sf, "sf1")
    (change,) = await changes(sf)
    assert change.state == "failed" and "malformed" in change.reason
    assert "stack stone" not in await village.planner_brief("pai")
    listed = (await admin_client.get("/api/village/changes")).json()["changes"]
    assert listed[0]["state"] == "failed" and "malformed" in listed[0]["reason"]


async def test_a_prompt_over_broken_markers_is_refused(sf, producer, seed_agent):
    eng, village, planners, _ = await live(sf, producer, seed_agent, sid="sf2")
    async with sf() as s:
        row = await s.get(AgentDef, "pai")
        row.prompt += "\n<!-- /village:how-i-play -->\n"
        await s.commit()
    rid = await look_back(sf, producer, sid="sf2")
    out = await call(village, "pai", rid, "prompt", request_id="p", kind="permanent",
                     section="anything")
    assert out["state"] == "refused" and "markers are broken" in out["reason"]
    assert await changes(sf) == []


async def test_caps_hold_for_concurrent_callers(sf, producer, seed_agent):
    import asyncio
    eng, village, planners, _ = await live(sf, producer, seed_agent, sid="sf3")
    rid = await look_back(sf, producer, sid="sf3")
    marks = await asyncio.gather(*[
        call(village, "village-planner" if i % 2 else "pai", planners["pai"] if i % 2 else rid,
             "mark", request_id=f"m{i}", sentence=f"moment {i}") for i in range(6)])
    assert sorted(m["state"] for m in marks) == ["accepted"] * 3 + ["refused"] * 3
    prompts = await asyncio.gather(*[
        call(village, "pai", rid, "prompt", request_id=f"p{i}", kind="permanent",
             section=f"edit {i}") for i in range(5)])
    assert sorted(p["state"] for p in prompts) == ["accepted"] * 3 + ["refused"] * 2
    states = sorted(r.state for r in await changes(sf))
    assert states == ["pending", "superseded", "superseded"]
    async with sf() as s:
        assert len(list((await s.execute(select(VillageMark))).scalars())) == 3


async def test_supersede_and_trial_ride_the_journal_row(sf, producer, seed_agent):
    """The row changes commit with the journal row: a retry (served from the
    journal) has nothing left to do."""
    eng, village, planners, _ = await live(sf, producer, seed_agent, sid="sf4")
    async with sf() as s:
        s.add(VillagePromptChange(id="t1", agent="pai", session_id="old", kind="trial",
                                  section_after="slower walks", state="applied"))
        await s.commit()
    rid = await look_back(sf, producer, sid="sf4")
    await call(village, "pai", rid, "prompt", request_id="p1", kind="permanent", section="a")
    await call(village, "pai", rid, "prompt", request_id="p2", kind="permanent", section="b")
    out = await call(village, "pai", rid, "trial", request_id="r", change_id="t1", op="renew")
    assert out["state"] == "accepted"
    again = await call(village, "pai", rid, "trial", request_id="r", change_id="t1", op="renew")
    assert again.get("repeat") is True
    rows = {r.id: r for r in await changes(sf)}
    assert rows["t1"].state == "renewed" and rows["t1"].trial_session_id == "sf4"
    assert rows["t1"].section_after == "slower walks"          # the UPDATE touched only its fields
    assert sorted(r.state for r in rows.values()) == ["pending", "renewed", "superseded"]
    for _ in range(3):
        eng.tick_once()
    async with sf() as s:
        await eng.writer.flush()
        kinds = [e.kind for e in (await s.execute(select(VillageEvent))).scalars()]
    assert "trial_renewed" in kinds


# --- trials ---------------------------------------------------------------------------

async def _trial_applied_at(sf, sid: str) -> None:
    async with sf() as s:
        s.add(VillagePromptChange(id="t1", agent="pai", session_id=sid, kind="trial",
                                  section_after="slower walks", note="slower walks"))
        await s.commit()
    await closeit(sf, sid, ["pai"])


async def test_a_trial_lapses_after_one_session(sf, seed_agent):
    await seed(seed_agent, "pai")
    async with sf() as s:
        await apply_play_section(s, "pai", "walk fast")
        await s.commit()
    await _trial_applied_at(sf, "s0")
    assert await section(sf) == "slower walks"
    async with sf() as s:
        assert (await selfevo.trials_public(s))[0]["tag"] == "Pai is trying slower walks"
    events = await closeit(sf, "s1", ["pai"])     # its one session
    assert [e.kind for e in events] == ["prompt_change_lapsed"]
    assert await section(sf) == "walk fast"
    assert [r.state for r in await changes(sf)] == ["lapsed"]
    async with sf() as s:
        assert await selfevo.trials_public(s) == []


async def test_a_lapsing_trial_leaves_a_section_edited_since(sf, seed_agent):
    await seed(seed_agent, "pai")
    async with sf() as s:
        await apply_play_section(s, "pai", "walk fast")
        await s.commit()
    await _trial_applied_at(sf, "s0")
    async with sf() as s:                       # Kyle edits it by hand
        await apply_play_section(s, "pai", "Kyle's own words", changed_by="admin")
        await s.commit()
    events = await closeit(sf, "s1", ["pai"])
    assert await section(sf) == "Kyle's own words"
    assert [r.state for r in await changes(sf)] == ["lapsed_skipped"]
    assert [e.public_text for e in events] == [
        "Pai's trial ended; the way to play had been edited since, so it stays"]


async def test_a_renewed_trial_runs_exactly_one_more(sf, seed_agent):
    await seed(seed_agent, "pai")
    await _trial_applied_at(sf, "s0")
    async with sf() as s:
        row = await selfevo.check_trial(s, "pai", "t1", "renew")
        selfevo.set_trial(row, "s1", "renew")
        await s.commit()
    assert await closeit(sf, "s1", ["pai"]) == []
    assert await section(sf) == "slower walks"
    async with sf() as s:
        with pytest.raises(selfevo.SelfEvoRefused, match="already renewed"):
            await selfevo.check_trial(s, "pai", "t1", "renew")
    await closeit(sf, "s2", ["pai"])
    assert await section(sf) == ""
    assert [r.state for r in await changes(sf)] == ["lapsed"]


async def test_a_kept_trial_stays_and_trial_actions_check_their_target(sf, seed_agent):
    await seed(seed_agent, "pai", "kai")
    async with sf() as s:
        s.add(VillagePromptChange(id="t1", agent="pai", session_id="s0", kind="trial",
                                  section_after="slower walks"))
        await s.commit()
        with pytest.raises(selfevo.SelfEvoRefused, match="isn't in force yet"):
            await selfevo.check_trial(s, "pai", "t1", "keep")
    await closeit(sf, "s0", ["pai"])
    async with sf() as s:
        with pytest.raises(selfevo.SelfEvoRefused, match="no trial"):
            await selfevo.check_trial(s, "kai", "t1", "keep")
        selfevo.set_trial(await selfevo.check_trial(s, "pai", "t1", "keep"), "s1", "keep")
        await s.commit()
    assert await closeit(sf, "s1", ["pai"]) == []
    assert await section(sf) == "slower walks"
    assert [r.state for r in await changes(sf)] == ["kept"]


async def test_trial_keep_through_the_tool(sf, producer, seed_agent):
    eng, village, planners, _ = await live(sf, producer, seed_agent, sid="se2")
    async with sf() as s:
        s.add(VillagePromptChange(id="t1", agent="pai", session_id="old", kind="trial",
                                  section_after="slower walks", state="applied"))
        await s.commit()
    rid = await look_back(sf, producer, sid="se2")
    seen = (await call(village, "pai", rid, "look"))["self_evolution"]
    assert seen["prompt_changes"] == [{"id": "t1", "kind": "trial", "state": "applied",
                                       "note": None, "in_force": True}]
    out = await call(village, "pai", rid, "trial", request_id="k", change_id="t1", op="keep")
    assert out["state"] == "accepted"
    assert [r.state for r in await changes(sf)] == ["kept"]
    out = await call(village, "pai", rid, "trial", request_id="k2", change_id="t1", op="renew")
    assert out["state"] == "refused" and "already kept" in out["reason"]


# --- Kyle's Changes list and undo ----------------------------------------------------------

async def test_clips_linked_and_unlinked_survive_close_and_undo(
        sf, producer, seed_agent, admin_client):
    eng, village, planners, _ = await live(sf, producer, seed_agent, sid="se3")
    await call(village, "village-planner", planners["pai"], "say", request_id="s",
               line="Look at the fog.")
    await call(village, "village-planner", planners["pai"], "mark", request_id="m",
               sentence="fog on the pond", shared=True)
    for _ in range(4):
        eng.tick_once()
    async with sf() as s:
        (mark,) = (await s.execute(select(VillageMark))).scalars()
    rid = await look_back(sf, producer, sid="se3")
    await call(village, "pai", rid, "prompt", request_id="p1", kind="permanent",
               section="I watch the pond at dawn.", mark_id=mark.id)
    await close(eng, sf, "se3")
    async with sf() as s:
        s.add(VillagePromptChange(agent="pai", session_id="se4", section_after="away text"))
        await s.commit()

    r = await admin_client.get("/api/village/changes")
    assert r.status_code == 200
    newest, linked = r.json()["changes"]
    assert newest["clip"] is None and newest["clip_label"] == "written away from play"
    assert linked["clip_label"] == "one moment, not proof"
    assert linked["clip"]["sentence"] == "fog on the pond"
    assert any(e["kind"] == "say" for e in linked["clip"]["events"])
    assert linked["section_after"] == "I watch the pond at dawn." and linked["state"] == "applied"
    assert linked["later_undoable"] == 1 and newest["later_undoable"] == 0

    undo = await admin_client.post(f"/api/village/changes/{linked['id']}/undo")
    assert undo.status_code == 200, undo.text
    assert undo.json()["dropped"] == [newest["id"]]
    assert await section(sf) == ""
    after = (await admin_client.get("/api/village/changes")).json()["changes"]
    assert [c["state"] for c in after] == ["undone", "undone"]
    assert after[1]["clip"]["sentence"] == "fog on the pond"          # still served
    again = await admin_client.post(f"/api/village/changes/{linked['id']}/undo")
    assert again.status_code == 409


async def test_undo_refuses_when_the_section_was_edited_since(sf, seed_agent, admin_client):
    await seed(seed_agent, "pai")
    async with sf() as s:
        await apply_play_section(s, "pai", "mine")
        s.add(VillagePromptChange(id="a1", agent="pai", session_id="s1", state="applied",
                                  section_before="", section_after="mine"))
        await s.commit()
        await apply_play_section(s, "pai", "Kyle's edit", changed_by="admin")
        await s.commit()
    r = await admin_client.post("/api/village/changes/a1/undo")
    assert r.status_code == 409 and "edited since" in r.json()["detail"]
    assert await section(sf) == "Kyle's edit"
    assert [c.state for c in await changes(sf)] == ["applied"]


async def test_undoing_a_pending_change_cancels_it(sf, seed_agent, admin_client):
    await seed(seed_agent, "pai")
    async with sf() as s:
        s.add(VillagePromptChange(id="p1", agent="pai", session_id="s1", section_after="new"))
        await s.commit()
        n0 = len(list((await s.execute(select(AgentVersion))).scalars()))
    r = await admin_client.post("/api/village/changes/p1/undo")
    assert r.status_code == 200 and r.json()["agent_version"] is None
    assert [c.state for c in await changes(sf)] == ["undone"]
    assert await closeit(sf, "s1", ["pai"]) == []
    async with sf() as s:
        assert len(list((await s.execute(select(AgentVersion))).scalars())) == n0
    assert (await admin_client.post("/api/village/changes/nope/undo")).status_code == 404


async def test_undoing_a_trial_mid_session_ends_it_now(sf, producer, seed_agent, admin_client):
    eng, village, planners, mono = await live(sf, producer, seed_agent, sid="se5")
    async with sf() as s:
        await apply_play_section(s, "pai", "walk fast")
        await s.commit()
        s.add(VillagePromptChange(id="t1", agent="pai", session_id="old", kind="trial",
                                  section_before="walk fast", section_after="slower walks",
                                  state="applied"))
        await s.commit()
        await apply_play_section(s, "pai", "slower walks")
        await s.commit()
    first = await call(village, "village-planner", planners["pai"], "wait", cursor="0")
    await village.sync_brief("pai")          # the brief the planner holds now
    r = await admin_client.post("/api/village/changes/t1/undo")
    assert r.status_code == 200 and r.json()["agent_version"] is not None
    assert await section(sf) == "walk fast"
    assert [c.state for c in await changes(sf)] == ["undone"]
    await village.sync_brief("pai")
    mono[0] += 60
    reply = await call(village, "village-planner", planners["pai"], "wait",
                       cursor=first["cursor"])
    assert "walk fast" in reply["brief"]["text"] and "slower" not in reply["brief"]["text"]
    # Nothing to revert at close any more.
    await close(eng, sf, "se5")
    assert await section(sf) == "walk fast"


async def test_core_purpose_words_are_flagged():
    assert selfevo.core_words(PURPOSE, "I protect focus time.", "I chat all day.") == [
        "focus", "protect"]
    assert selfevo.core_words(PURPOSE, "walk slow", "walk fast") == []


async def test_changes_routes_are_admin_only(client):
    for method, path in (("get", "/api/village/changes"), ("get", "/api/village/trials"),
                         ("post", "/api/village/changes/x/undo")):
        r = await getattr(client, method)(path)
        assert r.status_code in (401, 403), (path, r.status_code)


# --- P2 review repairs ------------------------------------------------------------------

async def test_a_retried_close_keeps_the_trial_it_just_applied(sf, seed_agent):
    await seed(seed_agent, "pai")
    async with sf() as s:
        await apply_play_section(s, "pai", "walk fast")
        await s.commit()
    await _trial_applied_at(sf, "s0")
    assert await section(sf) == "slower walks"
    await closeit(sf, "s0", ["pai"])     # a restart before s0 reached `closed` settles again
    assert await section(sf) == "slower walks"
    assert [r.state for r in await changes(sf)] == ["applied"]


async def test_close_skips_a_change_undone_after_it_was_read(sf, seed_agent, monkeypatch):
    await seed(seed_agent, "pai")
    async with sf() as s:
        s.add(VillagePromptChange(id="p1", agent="pai", session_id="s1", section_after="new"))
        await s.commit()
    real = selfevo.latest_pending

    async def read_then_undone(s, persona):
        row = await real(s, persona)
        if row is not None:      # Kyle's undo lands between the read and the claim
            await s.execute(update(VillagePromptChange).where(VillagePromptChange.id == row.id)
                            .values(state="undone"))
        return row
    monkeypatch.setattr(selfevo, "latest_pending", read_then_undone)
    events, wrote = await selfevo.close_session(sf, "s1", RULES, ["pai"])
    assert (events, wrote) == ([], False)
    assert await section(sf) == ""
    assert [r.state for r in await changes(sf)] == ["undone"]


async def test_a_save_between_check_and_write_is_not_overwritten(sf, seed_agent, monkeypatch):
    """The write carries the version read under the lock: a stale one is a 409."""
    await seed(seed_agent, "pai")
    async with sf() as s:
        await apply_play_section(s, "pai", "mine")
        s.add(VillagePromptChange(id="a1", agent="pai", session_id="s1", state="applied",
                                  section_before="", section_after="mine"))
        await s.commit()
    real = selfevo.lock_agent

    async def stale(s, persona):
        return await real(s, persona) - 1          # someone saved after our check
    monkeypatch.setattr(selfevo, "lock_agent", stale)
    async with sf() as s:
        with pytest.raises(selfevo.SelfEvoRefused, match="changed"):
            await selfevo.undo(s, "a1", by="admin")
    assert await section(sf) == "mine"

    calls = []                                     # at close the race is retried once

    async def stale_once(s, persona):
        calls.append(1)
        return await real(s, persona) - (1 if len(calls) == 1 else 0)
    monkeypatch.setattr(selfevo, "lock_agent", stale_once)
    async with sf() as s:
        s.add(VillagePromptChange(id="p2", agent="pai", session_id="s2", section_after="newer"))
        await s.commit()
    await closeit(sf, "s2", ["pai"])
    assert len(calls) == 2 and await section(sf) == "newer"
