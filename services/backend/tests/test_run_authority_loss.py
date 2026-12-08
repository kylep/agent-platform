"""OPS-62: a live run whose authority lapses mid-flight is refused (auth is
unchanged), and the run record now says when and why, so a run that still
ends `succeeded` no longer hides that its later calls were turned away."""
from agentplatform.db import AgentDef, Conversation, Run, RunState
from .test_relay_api import _agent_token, _human_token


async def _live_run(sf, seed_agent, agent_store, name="lapsed", state=RunState.RUNNING):
    await seed_agent(name, agent_type="persona", runtime="codex")
    await agent_store.reload()
    async with sf() as session:
        row = await session.get(AgentDef, name)
        conv = Conversation(connector="web", agent=name, title="authority test")
        session.add(conv)
        await session.flush()
        run = Run(agent=name, trigger="conversation", requested_by="test", prompt="test",
                  runtime="codex", conversation_id=conv.id, state=state,
                  authorization_generation=row.authorization_generation)
        session.add(run)
        await session.commit()
        run_id = run.id
    return run_id, await _agent_token(sf, name, run_id=run_id)


async def _bump_generation(sf, name):
    async with sf() as session:
        row = await session.get(AgentDef, name)
        row.authorization_generation = (row.authorization_generation or 0) + 1
        await session.commit()


async def _run(sf, run_id):
    async with sf() as session:
        return await session.get(Run, run_id)


async def test_authorized_run_is_not_stamped(client, sf, seed_agent, agent_store):
    run_id, headers = await _live_run(sf, seed_agent, agent_store)
    assert (await client.get("/api/whoami", headers=headers)).status_code == 200
    run = await _run(sf, run_id)
    assert run.authority_lost_at is None and run.authority_lost_reason is None


async def test_live_run_refused_after_generation_bump_is_stamped_once(client, sf, seed_agent, agent_store):
    run_id, headers = await _live_run(sf, seed_agent, agent_store)
    await _bump_generation(sf, "lapsed")
    assert (await client.get("/api/whoami", headers=headers)).status_code == 401
    first = await _run(sf, run_id)
    assert first.authority_lost_reason == "generation_changed"
    assert first.authority_lost_at is not None
    # A later refusal keeps the first moment: that is when the writes stopped.
    assert (await client.get("/api/whoami", headers=headers)).status_code == 401
    again = await _run(sf, run_id)
    assert again.authority_lost_at == first.authority_lost_at


async def test_disabled_agent_is_recorded_as_unavailable(client, sf, seed_agent, agent_store):
    run_id, headers = await _live_run(sf, seed_agent, agent_store)
    async with sf() as session:
        (await session.get(AgentDef, "lapsed")).enabled = False
        await session.commit()
    assert (await client.get("/api/whoami", headers=headers)).status_code == 401
    assert (await _run(sf, run_id)).authority_lost_reason == "agent_unavailable"


async def test_finished_run_refusal_is_not_recorded(client, sf, seed_agent, agent_store):
    run_id, headers = await _live_run(sf, seed_agent, agent_store, state=RunState.SUCCEEDED)
    await _bump_generation(sf, "lapsed")
    assert (await client.get("/api/whoami", headers=headers)).status_code == 401
    run = await _run(sf, run_id)
    assert run.authority_lost_at is None and run.authority_lost_reason is None


async def test_run_detail_shows_the_loss_after_the_run_succeeds(client, sf, seed_agent, agent_store):
    client.cookies.clear()  # the run's bearer, not a session cookie, must answer whoami
    admin = await _human_token(sf, "kyle", "admin")
    run_id, headers = await _live_run(sf, seed_agent, agent_store)
    detail = (await client.get(f"/api/runs/{run_id}", headers=admin)).json()
    assert detail["authority_lost_at"] is None and detail["authority_lost_reason"] is None
    await _bump_generation(sf, "lapsed")
    assert (await client.get("/api/whoami", headers=headers)).status_code == 401
    # The run then finishes normally; the stamp survives the terminal state.
    async with sf() as session:
        (await session.get(Run, run_id)).state = RunState.SUCCEEDED
        await session.commit()
    detail = (await client.get(f"/api/runs/{run_id}", headers=admin)).json()
    assert detail["state"] == "succeeded"
    assert detail["authority_lost_reason"] == "generation_changed"
    assert detail["authority_lost_at"]


async def test_whoami_401_names_the_refused_run(client, sf, seed_agent, agent_store):
    # OPS-62 ask b: the broker attributes the refused tool call from this body.
    run_id, headers = await _live_run(sf, seed_agent, agent_store)
    await _bump_generation(sf, "lapsed")
    response = await client.get("/api/whoami", headers=headers)
    assert response.status_code == 401
    assert response.json()["detail"] == {"error": "run_authority_lost", "agent": "lapsed",
                                         "run_id": run_id, "reason": "generation_changed"}


async def test_whoami_401_for_an_unknown_token_names_nothing(client):
    client.cookies.clear()
    response = await client.get("/api/whoami", headers={"Authorization": "Bearer ap_nope"})
    assert response.status_code == 401
    assert response.json()["detail"] == "Unauthorized"
