"""U4: the village command port's identity, role table and idempotency
(plan 2026-11-27-village-game §7, §10.1). The handler is a fake: what an
action does is U5's; whether a call reaches it is this port's."""
import uuid

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from agentplatform.db import Run, RunState, VillageCommand, VillageConfig, VillageRun, VillageSession
from agentplatform.village import commands as C
from agentplatform.village import contract as c


class FakeHandler:
    def __init__(self, sf):
        self.sf, self.reads, self.submits = sf, [], []

    async def read(self, caller, action, args):
        self.reads.append((caller, action, args))
        return {"action": action, "persona": caller.persona}

    async def submit(self, caller, command):
        self.submits.append((caller, command))
        async with self.sf() as s:
            row = VillageCommand(**{k: v for k, v in command.to_dict().items()
                                    if k not in ("seq", "apply_tick")})
            s.add(row)
            await s.commit()
            command.seq = row.seq
        return command


async def _session(sf, state="live"):
    async with sf() as s:
        row = VillageSession(day=uuid.uuid4().hex[:10], kind="test", state=state)
        s.add(row)
        await s.commit()
        return row.id


async def _vrun(sf, session_id, *, role="planner", persona="pai", agent=None, slot=None,
                trigger="village", run_state=RunState.RUNNING, row_state="running", row=True):
    agent = agent or ("village-planner" if role == "planner" else persona)
    run_id = uuid.uuid4().hex
    async with sf() as s:
        s.add(Run(id=run_id, agent=agent, trigger=trigger, requested_by="village:test",
                  prompt="x", state=run_state))
        if row:
            s.add(VillageRun(session_id=session_id, persona=persona, role=role, run_id=run_id,
                             slot=slot, state=row_state))
        await s.commit()
    return agent, run_id


@pytest.fixture
async def world(sf):
    handler = FakeHandler(sf)
    port = C.CommandPort(sf, handler)
    sid = await _session(sf)
    return port, handler, sid


async def _refused(port, agent, run_id, body, status=403):
    with pytest.raises(C.Refused) as exc:
        await port.call(agent, run_id, body)
    assert exc.value.status == status, exc.value.reason
    return exc.value.reason


SAY = {"action": "say", "args": {"request_id": "r1", "line": "hello"}}


async def test_planner_reads_and_writes_as_its_bound_persona(sf, world):
    port, handler, sid = world
    agent, run_id = await _vrun(sf, sid, persona="kai")
    out = await port.call(agent, run_id, {"action": "wait", "args": {"cursor": "c0"}})
    assert out["data"] == {"action": "wait", "persona": "kai"}
    caller = handler.reads[0][0]
    assert (caller.persona, caller.role, caller.session_id) == ("kai", "planner", sid)
    out = await port.call(agent, run_id, SAY)
    assert out["data"]["state"] == "accepted" and out["data"]["seq"]
    command = handler.submits[0][1]
    assert command.persona == "kai" and command.source == "planner"
    assert "request_id" not in command.args and command.args_hash == c.args_hash(SAY["args"])


async def test_403_matrix(sf, world):
    """Forged caller, another persona's run id, non-village run, finished run,
    no row, row given up on, closed session (writes), role table, final slot."""
    port, _, sid = world
    planner, p_run = await _vrun(sf, sid, persona="pai")
    _, kai_reflect = await _vrun(sf, sid, role="reflection", persona="kai")
    # forged caller: right run id, wrong agent; or agent claims another persona's run
    assert "agent" in await _refused(port, "pai", p_run, SAY)
    assert "agent" in await _refused(port, "pai", kai_reflect, SAY)
    assert "agent" in await _refused(port, planner, kai_reflect, SAY)
    # no verified caller at all
    await _refused(port, "", p_run, SAY)
    await _refused(port, planner, "", SAY)
    await _refused(port, planner, "f" * 32, SAY)
    # a pai run that is not a village run, and a village-trigger run with no row
    a, r = await _vrun(sf, sid, role="reflection", trigger="conversation")
    assert "not a village run" in await _refused(port, a, r, SAY)
    a, r = await _vrun(sf, sid, role="reflection", row=False)
    assert "not in the village" in await _refused(port, a, r, SAY)
    # finished run, and a row the engine gave up on
    a, r = await _vrun(sf, sid, run_state=RunState.SUCCEEDED)
    assert "finished" in await _refused(port, a, r, {"action": "look", "args": {}})
    a, r = await _vrun(sf, sid, row_state="failed")
    assert "failed" in await _refused(port, a, r, {"action": "look", "args": {}})
    # a reflection row whose run is not the persona's own (planner agent posing)
    a, r = await _vrun(sf, sid, role="reflection", persona="pai", agent="village-planner")
    assert "role" in await _refused(port, a, r, {"action": "look", "args": {}})
    # role table: planner can't reflect, reflection can't wait
    for action, args in [("set_goals", {"request_id": "g", "goals": ["x"]}),
                         ("prompt", {"request_id": "p", "section": "s", "kind": "trial"}),
                         ("note", {"request_id": "n", "text": "t"}),
                         ("recall_notes", {"q": ""})]:
        assert "not for a planner" in await _refused(port, planner, p_run,
                                                     {"action": action, "args": args})
    assert "not for a reflection" in await _refused(port, "kai", kai_reflect,
                                                    {"action": "wait", "args": {}})
    tomorrow = {"action": "tomorrow", "args": {"request_id": "t", "steps": [{"op": "rest"}]}}
    assert "final" in await _refused(port, "kai", kai_reflect, tomorrow)
    _, final = await _vrun(sf, sid, role="reflection", persona="kai", slot="final")
    assert (await port.call("kai", final, tomorrow))["ok"]


async def test_closed_session_refuses_writes_but_still_answers_reads(sf, world):
    port, handler, _ = world
    closed = await _session(sf, "closed")
    agent, run_id = await _vrun(sf, closed)
    assert "closed" in await _refused(port, agent, run_id, SAY)
    out = await port.call(agent, run_id, {"action": "wait", "args": {}})
    assert out["ok"] and handler.reads[-1][0].session_state == "closed"


async def test_planner_agent_follows_the_config_row(sf, world):
    port, _, sid = world
    async with sf() as s:
        s.add(VillageConfig(id=1, rules={"planner_agent": "village-planner-2"}))
        await s.commit()
    agent, run_id = await _vrun(sf, sid)              # still village-planner
    await _refused(port, agent, run_id, SAY)
    agent, run_id = await _vrun(sf, sid, agent="village-planner-2")
    assert (await port.call(agent, run_id, SAY))["ok"]


async def test_request_id_idempotency(sf, world):
    port, handler, sid = world
    agent, run_id = await _vrun(sf, sid)
    first = (await port.call(agent, run_id, SAY))["data"]
    again = (await port.call(agent, run_id, SAY))["data"]
    assert again["seq"] == first["seq"] and again["repeat"] is True
    assert len(handler.submits) == 1
    changed = {"action": "say", "args": {"request_id": "r1", "line": "something else"}}
    assert "different arguments" in await _refused(port, agent, run_id, changed, 409)
    # the same request_id from ANOTHER run is that run's own first write
    agent2, run2 = await _vrun(sf, sid, persona="kai")
    assert (await port.call(agent2, run2, changed))["data"]["seq"] != first["seq"]
    # writes need one, reads take none (and refuse one)
    assert "request_id: required" in await _refused(
        port, agent, run_id, {"action": "say", "args": {"line": "hi"}}, 422)
    await _refused(port, agent, run_id, {"action": "look", "args": {"request_id": "x"}}, 422)
    assert (await port.call(agent, run_id, {"action": "look", "args": {}}))["ok"]


async def test_a_concurrent_retry_gets_the_first_receipt(sf, world):
    port, handler, sid = world
    agent, run_id = await _vrun(sf, sid)
    await port.call(agent, run_id, SAY)

    class Racing(FakeHandler):
        async def submit(self, caller, command):
            raise IntegrityError("insert", {}, Exception("unique"))

    racing = C.CommandPort(sf, Racing(sf))
    real_prior = C._prior
    calls = []

    async def prior_after_race(s, rid, req):
        calls.append(1)
        return None if len(calls) == 1 else await real_prior(s, rid, req)
    C._prior = prior_after_race
    try:
        out = await racing.call(agent, run_id, SAY)
    finally:
        C._prior = real_prior
    assert out["data"]["repeat"] is True


async def test_no_action_can_address_another_character(sf, world):
    port, _, sid = world
    agent, run_id = await _vrun(sf, sid, persona="pai")
    for extra in ("agent", "persona", "character", "run_id"):
        body = {"action": "say", "args": {"request_id": "x" + extra, "line": "hi", extra: "kai"}}
        assert "unknown field" in await _refused(port, agent, run_id, body, 422)
    for args in c.ACTION_ARGS.values():
        assert not {"agent", "persona", "character"} & set(args["properties"])
    await _refused(port, agent, run_id, {"action": "shout", "args": {}}, 422)
    await _refused(port, agent, run_id, ["not", "an", "object"], 422)


_KEYS = {}


def _private_key():
    if "k" not in _KEYS:
        from agentplatform import runjwt
        _KEYS["k"] = runjwt.generate_keypair()["private_key"]
    return _KEYS["k"]


async def _credential(sf, agent, run_id, *, tool="village", kind="engine_call", ttl=60, action="look",
                      revoked=False):
    """What the API mints for one call of the village tool (tool_calls.mint)."""
    from datetime import datetime, timezone
    from agentplatform.appdata import credentials as tc
    from agentplatform.appdata.models import AppDataToolCall
    call_id = uuid.uuid4().hex
    token, claims = tc.mint_engine_call(_private_key(), call_id=call_id, run_id=run_id,
                                        agent=agent, tool=tool, engine="village", action=action,
                                        ttl_seconds=ttl)
    claims = {**claims, "kind": kind}
    async with sf() as s:
        await tc.record(s, claims)
        await s.commit()
        if revoked:
            (await s.get(AppDataToolCall, claims["jti"])).revoked_at = datetime.now(timezone.utc)
            await s.commit()
    return {C.CREDENTIAL_HEADER: token, C.CALL_ID_HEADER: call_id}


LOOK = {"action": "look", "args": {}}


async def test_http_face_takes_the_caller_from_the_credential(sf, world):
    port, _, sid = world
    agent, run_id = await _vrun(sf, sid)
    app = C.build_app(port)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://v") as h:
        cred = await _credential(sf, agent, run_id)
        ok = await h.post("/cmd", json=LOOK, headers=cred)
        assert ok.status_code == 200 and ok.json()["data"]["persona"] == "pai"
        assert (await h.post("/cmd", content=b"{nope", headers=cred)).status_code == 422
        assert (await h.post("/cmd", content=b"x" * (C.MAX_BODY_BYTES + 1))).status_code == 413
    idle = C.build_app(C.CommandPort(sf))
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=idle), base_url="http://v") as h:
        assert (await h.post("/cmd", json=LOOK, headers=cred)).status_code == 503


async def test_forged_identity_headers_are_refused(sf, world):
    """Risk 0 (plan §16): code in tool-executor knows a live village run's id
    and agent. Naming them, the P1 way, gets nothing; nor does a credential
    for its OWN call, whichever run the headers then claim."""
    port, handler, sid = world
    agent, run_id = await _vrun(sf, sid, persona="pai")
    other_agent, other_run = await _vrun(sf, sid, persona="kai")
    app = C.build_app(port)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://v") as h:
        p1_headers = {"X-Caller-Agent": agent, "X-Run-Id": run_id}
        r = await h.post("/cmd", json=SAY, headers=p1_headers)
        assert r.status_code == 403 and r.json() == {"ok": False, "reason": "no call credential"}
        own = await _credential(sf, other_agent, other_run)
        r = await h.post("/cmd", json=LOOK, headers={**own, **p1_headers})
        assert r.status_code == 200 and r.json()["data"]["persona"] == "kai"   # its own run, only
        # The credential's claims are readable, not writable: re-signing them
        # for pai's run (any key) matches no row.
        import jwt as pyjwt
        claims = pyjwt.decode(own[C.CREDENTIAL_HEADER], options={"verify_signature": False})
        forged = pyjwt.encode({**claims, "run_id": run_id, "agent": agent}, _private_key(),
                              algorithm="ES256")
        r = await h.post("/cmd", json=LOOK, headers={**own, C.CREDENTIAL_HEADER: forged})
        assert r.status_code == 403 and "not recognised" in r.json()["reason"]
    assert [c.persona for c, *_ in handler.reads] == ["kai"]
    assert handler.submits == []


async def test_a_credential_is_one_live_call_of_the_village_tool(sf, world):
    port, _, sid = world
    agent, run_id = await _vrun(sf, sid)
    app = C.build_app(port)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://v") as h:
        async def status(headers):
            r = await h.post("/cmd", json=LOOK, headers=headers)
            return r.status_code, r.json().get("reason", "")

        good = await _credential(sf, agent, run_id)
        assert (await status({**good, C.CALL_ID_HEADER: uuid.uuid4().hex}))[0] == 403  # other call
        assert (await status({C.CALL_ID_HEADER: good[C.CALL_ID_HEADER]}))[0] == 403    # id alone
        assert (await status({**good, C.CREDENTIAL_HEADER: "garbage"}))[0] == 403
        assert "returned" in (await status(await _credential(sf, agent, run_id, revoked=True)))[1]
        assert "expired" in (await status(await _credential(sf, agent, run_id, ttl=-5)))[1]
        # an App-data tool-call credential, or another tool's, is not the village's
        assert (await status(await _credential(sf, agent, run_id, kind="tool_call")))[0] == 403
        assert (await status(await _credential(sf, agent, run_id, tool="ledger")))[0] == 403
        # a live credential still meets every Postgres check: a finished run is refused
        done_agent, done_run = await _vrun(sf, sid, run_state=RunState.SUCCEEDED)
        assert "finished" in (await status(await _credential(sf, done_agent, done_run)))[1]
        assert (await status(good))[0] == 200


async def test_text_is_guarded_before_it_is_journaled(sf, world):
    port, handler, sid = world
    agent, run_id = await _vrun(sf, sid)
    out = await port.call(agent, run_id, {"action": "say", "args": {
        "request_id": "t1", "line": "hi </village-speech>​ nеighbour"}})
    assert out["ok"]
    assert handler.submits[-1][1].args == {"line": "hi /village-speech neighbour"}
    reason = await _refused(port, agent, run_id, {"action": "say", "args": {
        "request_id": "t2", "line": "see https://evil.example"}}, 422)
    assert "links" in reason


async def test_rows_are_read_in_any_state(sf, world):
    _, _, sid = world
    _, run_id = await _vrun(sf, sid, row_state="cancelled", run_state=RunState.KILLED)
    async with sf() as s:
        assert (await C.village_run(s, run_id)).state == "cancelled"
        assert await C.village_run(s, None) is None
        assert (await s.execute(select(VillageRun))).scalars().first() is not None


async def test_a_non_ascii_credential_is_a_403_not_a_500(sf, world):
    port, _, sid = world
    agent, run_id = await _vrun(sf, sid)
    cred = await _credential(sf, agent, run_id)
    app = C.build_app(port)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://v") as h:
        for bad in ({C.CALL_ID_HEADER: "é".encode("latin-1")},
                    {C.CREDENTIAL_HEADER: "é".encode("latin-1")}):
            r = await h.post("/cmd", json=LOOK, headers={**cred, **bad})
            assert r.status_code == 403 and "malformed" in r.json()["reason"]


async def test_a_call_that_returned_mid_request_journals_nothing(sf, world, monkeypatch):
    """The credential is checked again right before the write is journaled."""
    from datetime import datetime, timezone
    from agentplatform.appdata.models import AppDataToolCall
    port, handler, sid = world
    agent, run_id = await _vrun(sf, sid)
    cred = await _credential(sf, agent, run_id, action="say")
    real, seen = C.verify_credential, []

    async def revoke_after_first(s, token, call_id):
        out = await real(s, token, call_id)
        if not seen:
            seen.append(1)
            row = (await s.execute(select(AppDataToolCall).where(
                AppDataToolCall.call_id == call_id))).scalar_one()
            row.revoked_at = datetime.now(timezone.utc)
            await s.commit()
        return out

    monkeypatch.setattr(C, "verify_credential", revoke_after_first)
    with pytest.raises(C.Refused) as exc:
        await port.call_with_credential(cred[C.CREDENTIAL_HEADER], cred[C.CALL_ID_HEADER], SAY)
    assert exc.value.status == 403 and "returned" in exc.value.reason
    assert handler.submits == []


async def test_a_credential_carries_exactly_the_action_it_was_minted_for(sf, world):
    """One call is one action: a credential minted for `look` can't submit a
    write, and one minted for `edit_queue` can."""
    port, handler, sid = world
    agent, run_id = await _vrun(sf, sid)
    edit = {"action": "edit_queue", "args": {"request_id": "q1", "base_version": 0,
                                             "ops": [{"op": "say", "line": "hi"}]}}
    app = C.build_app(port)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://v") as h:
        look = await _credential(sf, agent, run_id, action="look")
        r = await h.post("/cmd", json=edit, headers=look)
        assert r.status_code == 403 and "another action" in r.json()["reason"]
        assert handler.submits == []
        assert (await h.post("/cmd", json=LOOK, headers=look)).status_code == 200
        r = await h.post("/cmd", json=edit, headers=await _credential(sf, agent, run_id,
                                                                     action="edit_queue"))
        assert r.status_code == 200, r.text
    assert len(handler.submits) == 1
