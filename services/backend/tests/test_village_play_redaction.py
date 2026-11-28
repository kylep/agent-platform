"""GEN-11 §6.1 P2 review: with play_section_scope=village_only a persona's
"how I play" section is game data. Readers (READ_ROLES, agents_edit keys) see
the markers with "(village only)" in the agent, the listing and every logged
version; Kyle (admin) sees it all; a reader's full-definition PUT can't wipe it."""
from sqlalchemy import select

from agentplatform.api.agent_self import (PLAY_END, PLAY_START, apply_play_section,
                                          play_section, redact_play_section,
                                          unredact_play_section)
from agentplatform.db import AgentDef, AgentVersion, VillageConfig

from .test_relay_api import _human_token

SECRET = "I hoard the rope by the dock."


async def _pai(sf, seed_agent):
    await seed_agent("pai", agent_type="persona", prompt="You are Pai.", description="Pai.")
    async with sf() as s:
        await apply_play_section(s, "pai", SECRET)
        await s.commit()
        return (await s.execute(select(AgentVersion.version).where(
            AgentVersion.agent == "pai").order_by(AgentVersion.version.desc()))).scalars().first()


def test_redact_and_restore_round_trip():
    prompt = f"You are Pai.\n\n{PLAY_START}\n## How I play the village game\n{SECRET}\n{PLAY_END}\n"
    hidden = redact_play_section(prompt)
    assert SECRET not in hidden and "(village only)" in hidden and PLAY_START in hidden
    assert unredact_play_section(hidden + "Be kind.", prompt) == prompt + "Be kind."
    edited = hidden.replace("(village only)", "my own words")
    assert unredact_play_section(edited, prompt) == edited      # a real edit is kept
    assert redact_play_section("no section") == "no section"


async def test_reader_sees_the_markers_admin_sees_the_section(
        sf, seed_agent, admin_client, token_client):
    version = await _pai(sf, seed_agent)
    reader = await _human_token(sf, "kyle-reader", "reader")
    for path in ("/api/agents/pai", "/api/agents", f"/api/agents/pai/versions/{version}"):
        r = await token_client.get(path, headers=reader)
        assert r.status_code == 200, (path, r.text)
        assert SECRET not in r.text and "(village only)" in r.text, path
        a = await admin_client.get(path)
        assert SECRET in a.text, path


async def test_everywhere_scope_shows_it_to_readers(sf, seed_agent, token_client):
    await _pai(sf, seed_agent)
    async with sf() as s:
        s.add(VillageConfig(id=1, rules={"play_section_scope": "everywhere"}))
        await s.commit()
    reader = await _human_token(sf, "kyle-reader", "reader")
    r = await token_client.get("/api/agents/pai", headers=reader)
    assert SECRET in r.text


async def test_a_redacted_round_trip_put_keeps_the_section(sf, seed_agent, agent_store,
                                                          token_client):
    from .test_agents_api import AGENTS_EDIT, _run_headers
    await _pai(sf, seed_agent)
    editor = await _run_headers(sf, seed_agent, agent_store, "ops", grants=(AGENTS_EDIT,))
    got = (await token_client.get("/api/agents/pai", headers=editor)).json()
    assert SECRET not in got["prompt"]
    body = {k: v for k, v in got.items() if k not in (
        "name", "secret_set", "face", "system_source", "system_revision", "image_artifact_id")}
    body["description"] = "Pai, edited."
    r = await token_client.put("/api/agents/pai", json=body, headers=editor)
    assert r.status_code == 200, r.text
    assert SECRET not in r.text
    async with sf() as s:
        assert play_section((await s.get(AgentDef, "pai")).prompt) == SECRET
