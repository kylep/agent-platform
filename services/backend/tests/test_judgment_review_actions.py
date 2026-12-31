"""Kyle's Judgment review over the real routes, and every door that must stay shut.

`test_judgment_migration` covers the cascade itself. This file is the seam: an
admin browser session does each review action through a confirmed page intent,
and nothing else (an API key, a run, a reader, a plain record call, a stale,
altered or repeated confirmation) writes a Judgment record.
"""
import asyncio
import importlib.util
from datetime import timedelta

import httpx
import pytest
from argon2 import PasswordHasher
from sqlalchemy import select

from agentplatform import runjwt
from agentplatform.api.app import create_app
from agentplatform.appdata import intents
from agentplatform.appdata.models import (
    AppDataDefinition,
    AppDataPageIntent,
    AppDataPageReceipt,
    AppDataRecord,
)
from agentplatform.config import Settings
from agentplatform.db import Principal, Run, RunState, utcnow

from .conftest import REPO_APPS, REPO_REPORTS, REPO_ROOT, REPO_SECRETS, REPO_SKILLS
from .test_api_app_data import agent
from .test_judgment_migration import _seed_review, snapshot
from .test_relay_api import _key
from .test_tool_call_credentials import BROKER, EXECUTOR

APP = "a" * 32
BELIEF, PREDICTION, FEEDBACK = "b" * 32, "p" * 32, "f" * 32
RECORDS = "/api/app-data/agent/records"
# Every reviewed action: page, template, target and a valid input.
ACTIONS = [
    ("belief", "confirm_belief", BELIEF, {}),
    ("belief", "correct_belief", BELIEF, {"claim": "Kyle's own words"}),
    ("belief", "reject_belief", BELIEF, {"reason": "Not true"}),
    ("belief", "delete_belief", BELIEF, {}),
    ("review", "confirm_feedback", FEEDBACK, {"kyle_words": "what I said"}),
    ("review", "delete_feedback", FEEDBACK, {}),
    ("prediction", "add_feedback", PREDICTION, {"kyle_words": "I chose b",
                                                "outcome": "contradicted"}),
    ("prediction", "delete_prediction", PREDICTION, {}),
]
each_action = pytest.mark.parametrize("page,template,target,values", ACTIONS,
                                      ids=[a[1] for a in ACTIONS])


async def _intent(client, page, template, target, values=None, headers=None):
    return await client.post(f"/api/app-data/apps/{APP}/pages/{page}/intents", headers=headers,
                             json={"template": template, "record_id": target,
                                   "values": values or {}})


async def _confirm(client, page, template, target, values=None):
    r = await _intent(client, page, template, target, values)
    assert r.status_code == 201, r.text
    return r.json()


async def _dispatch(client, intent, headers=None, digest=None):
    return await client.post(f"/api/app-data/page-intents/{intent['intent_id']}/dispatch",
                             headers=headers, json={"digest": digest or intent["digest"]})


async def _state(sf):
    """Every record with its version and content: what a refusal must not move."""
    async with sf() as s:
        rows = (await s.execute(select(AppDataRecord))).scalars().all()
        return sorted((r.collection, r.id, r.current_version, str(sorted(r.doc.items())))
                      for r in rows)


# --- an admin browser can do each action --------------------------------------------------

@pytest.mark.parametrize("page,actions", [
    ("review", {"delete_prediction": [], "confirm_feedback": ["kyle_words"],
                "delete_feedback": []}),
    ("belief", {"confirm_belief": [], "correct_belief": ["claim", "scope", "reason"],
                "reject_belief": ["reason"], "delete_belief": []}),
    ("prediction", {"add_feedback": ["kyle_words", "outcome", "shared_as"],
                    "delete_prediction": []}),
])
async def test_each_page_offers_its_typed_actions(admin_client, sf, page, actions):
    await _seed_review(sf)
    r = await admin_client.get(f"/api/app-data/apps/{APP}/pages/{page}")
    assert r.status_code == 200, r.text
    offered = {a["name"]: a for a in r.json()["definition"]["actions"]}
    assert {n: [f["name"] for f in a["editable_fields"]] for n, a in offered.items()} == actions
    assert {n for n, a in offered.items() if a["destructive"]} == {
        n for n in actions if n.startswith("delete_")}
    if page == "prediction":
        # Typed by feedback, the record this writes, not by its target.
        outcome = offered["add_feedback"]["editable_fields"][1]
        assert outcome["type"] == "enum" and "contradicted" in outcome["values"]


@each_action
async def test_kyle_does_each_action_once_and_a_repeat_replays(admin_client, sf, page, template,
                                                              target, values):
    await _seed_review(sf)
    before = await _state(sf)
    intent = await _confirm(admin_client, page, template, target, values)
    assert (intent["confirmation"]["delete_plan"] is not None) == template.startswith("delete_")
    assert await _state(sf) == before, "a confirmation alone writes nothing"
    first = await _dispatch(admin_client, intent)
    assert first.status_code == 200, first.text
    after = await _state(sf)
    assert after != before
    again = await _dispatch(admin_client, intent)
    assert again.status_code == 200 and again.json() == {**first.json(), "replayed": True}
    assert await _state(sf) == after
    async with sf() as s:
        assert len((await s.execute(select(AppDataPageReceipt))).scalars().all()) == 1


async def test_delete_preview_names_exactly_what_the_cascade_removes(admin_client, sf):
    source = snapshot()
    source["belief_versions"][1]["feedback_id"] = FEEDBACK
    await _seed_review(sf, source)
    before = {(c, i) for c, i, _, _ in await _state(sf)}
    intent = await _confirm(admin_client, "belief", "delete_belief", BELIEF)
    plan = intent["confirmation"]["delete_plan"]
    assert (await _dispatch(admin_client, intent)).status_code == 200
    after = {(c, i) for c, i, _, _ in await _state(sf)}
    assert before - after == {(c, i) for c, ids in plan["deletes"].items() for i in ids}
    assert ("beliefs", BELIEF) in before - after and ("predictions", PREDICTION) in after


async def test_confirmation_names_but_never_quotes_kais_private_reading(admin_client, sf):
    source = snapshot()
    source["feedback"][0]["interpretation"] = "KAI-ONLY"
    await _seed_review(sf, source)
    r = await _intent(admin_client, "review", "confirm_feedback", FEEDBACK)
    assert r.status_code == 201 and "KAI-ONLY" not in r.text
    assert r.json()["confirmation"]["restricted"] == ["interpretation"]
    assert (await _dispatch(admin_client, r.json())).status_code == 200
    async with sf() as s:
        row = await s.get(AppDataRecord, (APP, "feedback", FEEDBACK))
        assert row.doc["interpretation"] == "KAI-ONLY"


# --- who may not --------------------------------------------------------------------------

@each_action
async def test_only_kyles_browser_session_reviews(admin_client, token_client, sf, seed_agent,
                                                  agent_store, page, template, target, values):
    await _seed_review(sf)
    intent = await _confirm(admin_client, page, template, target, values)
    before = await _state(sf)
    callers = [({}, 401)] + [(h, 403) for h in (
        await _key(sf, name="ops", role="admin"), await _key(sf, name="viewer", role="reader"),
        await agent(sf, seed_agent, agent_store, name="kai"))]
    async with sf() as s:
        s.add(Principal(name="qa", role="reader", password_hash=PasswordHasher().hash("pw")))
        await s.commit()
    for headers, status in callers:
        assert (await _intent(token_client, page, template, target, values,
                              headers)).status_code == status
        assert (await _dispatch(token_client, intent, headers)).status_code == status
    assert (await token_client.post("/api/login", json={
        "principal": "qa", "password": "pw"})).status_code == 200
    assert (await _intent(token_client, page, template, target, values)).status_code == 403
    assert (await _dispatch(token_client, intent)).status_code == 403
    assert await _state(sf) == before


async def test_direct_app_data_writes_are_refused(admin_client, token_client, sf, seed_agent,
                                                  agent_store):
    await _seed_review(sf)
    before = await _state(sf)
    kai = await agent(sf, seed_agent, agent_store, name="kai")
    admin_key = await _key(sf, name="ops", role="admin")
    new = {"number": 9, "claim": "x", "provenance": "inference", "confidence": "low",
           "status": "active"}
    fields = {"collection": "beliefs", "id": BELIEF}
    calls = [
        ("create", {"collection": "beliefs", "values": new}),
        ("update", {**fields, "values": {"claim": "x"}, "expected_version": 3}),
        ("transaction", {"operations": [
            {"op": "update", **fields, "values": {"claim": "x"}, "expected_version": 3}]}),
        ("transaction", {"operations": [
            {"op": "create", "collection": "feedback", "values": {
                "kyle_words": "x", "outcome": "supported",
                "confirmed_at": "2026-10-01T00:00:00Z"}}]}),
    ]
    for i, (verb, body) in enumerate(calls):
        body = {"app": APP, "request_id": f"direct-{i}", **body}
        r = await token_client.post(f"{RECORDS}/{verb}", headers=kai, json=body)
        assert r.status_code == 403 and "AD-TOOL-ONLY" in r.text, (verb, r.text)
        # Neither an admin key nor Kyle's own session has a generic write route.
        assert (await token_client.post(f"{RECORDS}/{verb}", headers=admin_key,
                                        json=body)).status_code == 403
        assert (await admin_client.post(f"{RECORDS}/{verb}", json=body)).status_code == 403
    for i, (collection, rid) in enumerate((("beliefs", BELIEF), ("feedback", FEEDBACK),
                                           ("predictions", PREDICTION))):
        body = {"app": APP, "request_id": f"delete-{i}", "collection": collection, "id": rid}
        for client, headers in ((token_client, kai), (token_client, admin_key),
                                (admin_client, None)):
            assert (await client.post(f"{RECORDS}/delete", headers=headers,
                                      json=body)).status_code == 403
    r = await token_client.post(f"{RECORDS}/staging/open", headers=kai,
                                json={"app": APP, "collections": ["beliefs"]})
    assert r.status_code == 403
    assert await _state(sf) == before


# --- what a confirmation refuses ----------------------------------------------------------

@pytest.mark.parametrize("page,template,target,values,status", [
    ("belief", "correct_belief", BELIEF, {"claim": "x", "provenance": "observed"}, 422),
    ("belief", "correct_belief", BELIEF, {}, 422),
    ("belief", "correct_belief", BELIEF, {"claim": 7}, 422),
    ("belief", "correct_belief", BELIEF, {"claim": "x" * 1001}, 422),
    ("belief", "confirm_belief", BELIEF, {"claim": "x"}, 422),
    ("belief", "reject_belief", BELIEF, {"reason": "  "}, 422),
    ("belief", "delete_belief", BELIEF, {"reason": "x"}, 422),
    ("belief", "confirm_belief", None, {}, 422),
    ("belief", "confirm_belief", "0" * 32, {}, 404),
    ("belief", "delete_belief", "0" * 32, {}, 404),
    # A record of another collection is not this action's target.
    ("belief", "delete_belief", PREDICTION, {}, 404),
    # A template another page binds is not on this one.
    ("belief", "delete_prediction", PREDICTION, {}, 404),
    ("prediction", "add_feedback", PREDICTION, {"kyle_words": "x"}, 422),
    ("prediction", "add_feedback", PREDICTION, {"kyle_words": " ", "outcome": "mixed"}, 422),
    ("prediction", "add_feedback", PREDICTION, {"kyle_words": "x", "outcome": "great"}, 422),
    ("prediction", "add_feedback", PREDICTION,
     {"kyle_words": "x", "outcome": "mixed", "interpretation": "x"}, 422),
    ("review", "confirm_feedback", FEEDBACK, {"outcome": "supported"}, 422),
])
async def test_invalid_review_input_mints_no_intent(admin_client, sf, page, template, target,
                                                    values, status):
    await _seed_review(sf)
    r = await _intent(admin_client, page, template, target, values)
    assert r.status_code == status, r.text
    async with sf() as s:
        assert (await s.execute(select(AppDataPageIntent))).first() is None


@pytest.mark.parametrize("change", [
    {"operation": "judgment_forge_belief"},
    {"collection": "feedback"},
    {"editable_fields": ["claim"]},
])
async def test_a_page_cannot_admit_an_unreviewed_action(admin_client, sf, change):
    """Even a definition that reached the store unvalidated runs nothing."""
    await _seed_review(sf)
    async with sf() as s:
        row = (await s.execute(select(AppDataDefinition).where(
            AppDataDefinition.kind == "page", AppDataDefinition.name == "belief"))).scalar_one()
        actions = [{**a, **change} if a["name"] == "confirm_belief" else a
                   for a in row.body["actions"]]
        row.body = {**row.body, "actions": actions}
        await s.commit()
    before = await _state(sf)
    r = await _intent(admin_client, "belief", "confirm_belief", BELIEF)
    assert r.status_code >= 400, r.text
    assert await _state(sf) == before


# --- stale, altered, expired and withdrawn confirmations ------------------------------------

@each_action
async def test_a_moved_target_needs_a_fresh_confirmation(admin_client, sf, page, template,
                                                         target, values):
    await _seed_review(sf)
    intent = await _confirm(admin_client, page, template, target, values)
    async with sf() as s:
        row = (await s.execute(select(AppDataRecord).where(
            AppDataRecord.id == target))).scalar_one()
        row.current_version += 1
        await s.commit()
    before = await _state(sf)
    r = await _dispatch(admin_client, intent)
    assert r.status_code == 409 and "confirm again" in r.text, r.text
    assert await _state(sf) == before


async def test_two_confirmations_of_one_version_apply_once(admin_client, sf):
    await _seed_review(sf)
    correct = await _confirm(admin_client, "belief", "correct_belief", BELIEF, {"claim": "one"})
    reject = await _confirm(admin_client, "belief", "reject_belief", BELIEF, {"reason": "two"})
    assert (await _dispatch(admin_client, correct)).status_code == 200
    after = await _state(sf)
    assert (await _dispatch(admin_client, reject)).status_code == 409
    assert await _state(sf) == after


@each_action
async def test_an_altered_or_expired_intent_writes_nothing(admin_client, sf, page, template,
                                                           target, values):
    await _seed_review(sf)
    before = await _state(sf)
    intent = await _confirm(admin_client, page, template, target, values)
    assert (await _dispatch(admin_client, intent, digest="0" * 64)).status_code == 409
    async with sf() as s:
        frozen = await s.get(AppDataPageIntent, intent["intent_id"])
        frozen.values = {**frozen.values, "claim": "swapped"}
        await s.commit()
    assert (await _dispatch(admin_client, intent)).status_code == 409
    intent = await _confirm(admin_client, page, template, target, values)
    async with sf() as s:
        frozen = await s.get(AppDataPageIntent, intent["intent_id"])
        frozen.expires_at = utcnow() - timedelta(seconds=1)
        await s.commit()
    assert (await _dispatch(admin_client, intent)).status_code == 409
    assert await _state(sf) == before


async def test_a_delete_that_wins_the_lock_withdraws_a_waiting_dispatch(admin_client, sf,
                                                                        monkeypatch):
    await _seed_review(sf)
    correct = await _confirm(admin_client, "belief", "correct_belief", BELIEF, {"claim": "x"})
    delete = await _confirm(admin_client, "belief", "delete_belief", BELIEF)
    real, waiting = intents.rec.write_lock, []

    def write_lock(*args, **kwargs):
        # The correction has read its intent and is about to take the lock.
        class Lock:
            async def __aenter__(self):
                if not waiting:
                    waiting.append(True)
                    assert (await _dispatch(admin_client, delete)).status_code == 200
                self.inner = real(*args, **kwargs)
                return await self.inner.__aenter__()

            async def __aexit__(self, *exc):
                return await self.inner.__aexit__(*exc)
        return Lock()

    monkeypatch.setattr(intents.rec, "write_lock", write_lock)
    r = await _dispatch(admin_client, correct)
    assert r.status_code == 409 and "confirm again" in r.text, r.text
    async with sf() as s:
        assert await s.get(AppDataRecord, (APP, "beliefs", BELIEF)) is None


# --- Kai's tool -----------------------------------------------------------------------------

KAI_SA = "kai.sa.token"


@pytest.fixture
async def kai_tool(sf, producer, secret_store, agent_store, seed_agent, monkeypatch, tmp_path):
    """The repo's own tool code and manifest, on a credential minted for Kai's
    run. Only the executor's loopback proxy is replaced, by the ASGI app."""
    await _seed_review(sf)
    await seed_agent("kai", description="kai", platform_tools=["mcp__platform__judgment"])
    await agent_store.reload()
    keys = runjwt.generate_keypair()
    await secret_store.set(runjwt.SECRET_NAME, keys)
    async with sf() as s:
        s.add(Run(id="kai-run", agent="kai", trigger="manual", requested_by="t", prompt="x",
                  state=RunState.RUNNING))
        await s.commit()
    (tmp_path / "checkout").mkdir()
    app = create_app(Settings(
        checkout_root=str(tmp_path / "checkout"), secrets_root=str(REPO_SECRETS),
        skills_root=str(REPO_SKILLS), reports_root=str(REPO_REPORTS), apps_root=str(REPO_APPS),
        tools_root=str(REPO_ROOT / "tools")), sf, producer, secret_store=secret_store,
        agent_store=agent_store)
    accounts = {BROKER: "ap-mcp-broker", EXECUTOR: "ap-tool-executor", KAI_SA: "agent-kai"}

    async def validate(token):
        return f"system:serviceaccount:ap:{accounts[token]}" if token in accounts else None
    app.state.sa_validator = validate
    run_token = runjwt.mint(keys["private_key"], run_id="kai-run", agent="kai",
                            initiated_by="kyle", tools=["mcp__platform__judgment"],
                            sa_name="agent-kai", timeout_seconds=300)
    spec = importlib.util.spec_from_file_location(
        "judgment_state_tool", REPO_ROOT / "tools" / "judgment" / "state.py")
    state = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(state)
    monkeypatch.setenv("TOOL_CALLER_AGENT", "kai")
    monkeypatch.setenv("TOOL_RUN_ID", "kai-run")
    loop = asyncio.get_running_loop()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                 base_url="http://t") as c:
        r = await c.post("/api/tool-calls", headers={"Authorization": f"Bearer {BROKER}"}, json={
            "caller": {"authorization": f"Bearer {KAI_SA}", "run_token": run_token},
            "tool": "judgment", "action": "belief"})
        assert r.status_code == 200, r.text
        headers = {"Authorization": f"Bearer {EXECUTOR}",
                   "X-AP-Tool-Call": r.json()["credential"],
                   "X-AP-Tool-Call-Id": r.json()["call_id"]}

        def call(base, action, **body):
            r = asyncio.run_coroutine_threadsafe(c.post(
                f"{RECORDS}/{action}", headers=headers, json={"app": "judgment", **body}),
                loop).result(30)
            if r.status_code >= 400:
                raise state.JudgmentError(r.json()["detail"]["message"])
            return r.json()
        monkeypatch.setattr(state, "_call", call)

        async def run(**args):
            return await asyncio.to_thread(state.run, {
                **args, "_app_data": {"url": "http://127.0.0.1:1/api/app-data"}})
        run.client, run.headers, run.error = c, headers, state.JudgmentError
        yield run


async def _versions(sf, belief):
    async with sf() as s:
        head = await s.get(AppDataRecord, (APP, "beliefs", belief))
        rows = (await s.execute(select(AppDataRecord).where(
            AppDataRecord.collection == "belief_versions"))).scalars().all()
        return head, {r.doc["number"]: r for r in rows if r.doc["belief"] == belief}


async def test_kais_tool_still_writes_the_belief_and_its_version_together(kai_tool, sf):
    made = await kai_tool(action="belief", claim="Kyle likes tests", provenance="inference",
                          confidence="low", request_id="new-belief")
    again = await kai_tool(action="belief", claim="Kyle likes tests", provenance="inference",
                           confidence="low", request_id="new-belief")
    assert again["id"] == made["id"]
    await kai_tool(action="belief", id=made["id"], expected_version=1, claim="Mostly",
                   provenance="observed", reason="seen twice")
    head, versions = await _versions(sf, made["id"])
    assert sorted(versions) == [1, 2] and head.doc["number"] == 2
    assert versions[1].doc["claim"] == "Kyle likes tests"
    assert versions[2].doc["claim"] == head.doc["claim"] == "Mostly"
    assert (head.author, head.via) == ("agent:kai", "tool:judgment")
    with pytest.raises(kai_tool.error, match="at version 2"):
        await kai_tool(action="belief", id=made["id"], expected_version=1, claim="stale",
                       provenance="observed", reason="stale")


async def test_kais_tool_cannot_act_as_kyle(kai_tool, sf):
    before = await _state(sf)
    with pytest.raises(ValueError):
        await kai_tool(action="belief", claim="x", provenance="kyle_confirmed",
                       confidence="low")
    with pytest.raises(kai_tool.error, match="only he may change its status"):
        await kai_tool(action="belief", id=BELIEF, expected_version=3, status="rejected",
                       reason="I disagree")
    # The credential itself, past the tool's own checks.
    post, h = kai_tool.client.post, kai_tool.headers
    r = await post(f"{RECORDS}/create", headers=h, json={
        "app": APP, "request_id": "forge", "collection": "beliefs", "values": {
            "number": 1, "claim": "x", "provenance": "kyle_confirmed", "confidence": "low",
            "status": "active"}})
    assert r.status_code == 403 and "AD-RULE-WRITER" in r.text, r.text
    r = await post(f"{RECORDS}/delete", headers=h, json={
        "app": APP, "request_id": "gone", "collection": "beliefs", "id": BELIEF})
    assert r.status_code == 403
    assert (await _intent(kai_tool.client, "belief", "confirm_belief", BELIEF,
                          headers=h)).status_code == 403
    assert await _state(sf) == before
