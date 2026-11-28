"""A how-I-play section write is not an authority change (Kyle, 2026-11-28).

Village closes, undos and trial lapses write the section daily at noon. If
they bumped `authorization_generation`, every queued and running run of the
persona (scheduled jobs, backtests, chats) would be refused. Only a grant
change revokes, as the admin PUT already does."""
import uuid

from agentplatform.api.agent_self import apply_play_section, play_section
from agentplatform.authority import ensure_run_authority
from agentplatform.db import AgentDef, Run, RunState, VillagePromptChange
from agentplatform.village import selfevo
from agentplatform.village.contract import merged_rules

RULES = merged_rules({"players": ["pai"]})


async def _pai(seed_agent):
    await seed_agent("pai", agent_type="persona", prompt="You are Pai.", description="Pai.",
                     platform_tools=["mcp__platform__village"])


async def _ordinary_runs(sf) -> list[str]:
    """A queued and a running run of pai that have nothing to do with the game."""
    ids = []
    async with sf() as s:
        gen = (await s.get(AgentDef, "pai")).authorization_generation or 0
        for state in (RunState.QUEUED, RunState.RUNNING):
            rid = uuid.uuid4().hex
            s.add(Run(id=rid, agent="pai", trigger="schedule", requested_by="job:backtest",
                      prompt="run the backtest", state=state, authorization_generation=gen))
            ids.append(rid)
        await s.commit()
    return ids


async def _still_authorized(sf, ids) -> list[bool]:
    async with sf() as s:
        return [await ensure_run_authority(s, await s.get(Run, rid)) for rid in ids]


async def test_close_applying_a_section_keeps_other_runs(sf, seed_agent):
    await _pai(seed_agent)
    ids = await _ordinary_runs(sf)
    async with sf() as s:
        s.add(VillagePromptChange(agent="pai", session_id="s1", section_after="new way"))
        await s.commit()
    _, wrote = await selfevo.close_session(sf, "s1", RULES, ["pai"])
    assert wrote
    async with sf() as s:
        assert play_section((await s.get(AgentDef, "pai")).prompt) == "new way"
    assert await _still_authorized(sf, ids) == [True, True]


async def test_undo_and_trial_lapse_keep_other_runs(sf, seed_agent):
    await _pai(seed_agent)
    async with sf() as s:
        s.add(VillagePromptChange(id="t1", agent="pai", session_id="s0", kind="trial",
                                  section_after="trial way"))
        await s.commit()
    await selfevo.close_session(sf, "s0", RULES, ["pai"])      # the trial applies
    ids = await _ordinary_runs(sf)
    await selfevo.close_session(sf, "s1", RULES, ["pai"])      # ...and lapses
    async with sf() as s:
        assert (await s.get(VillagePromptChange, "t1")).state == "lapsed"
    assert await _still_authorized(sf, ids) == [True, True]

    async with sf() as s:
        await apply_play_section(s, "pai", "mine")
        s.add(VillagePromptChange(id="a1", agent="pai", session_id="s2", state="applied",
                                  section_before="", section_after="mine"))
        await s.commit()
    ids = await _ordinary_runs(sf)
    async with sf() as s:
        out = await selfevo.undo(s, "a1", by="admin")
        await s.commit()
    assert out["agent_version"] is not None
    assert await _still_authorized(sf, ids) == [True, True]


async def test_a_grant_change_still_revokes(sf, seed_agent, admin_client):
    await _pai(seed_agent)
    ids = await _ordinary_runs(sf)
    got = (await admin_client.get("/api/agents/pai")).json()
    body = {k: v for k, v in got.items() if k not in (
        "name", "secret_set", "face", "system_source", "system_revision", "image_artifact_id")}
    body["platform_tools"] = []
    r = await admin_client.put("/api/agents/pai", json=body)
    assert r.status_code == 200, r.text
    assert await _still_authorized(sf, ids) == [False, False]
