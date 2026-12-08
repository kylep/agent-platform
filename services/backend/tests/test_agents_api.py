"""The agents API (docs/design/15): definitions are rows, edited directly.

Covers the whole write surface — CRUD, the change log, rollback, import — plus
the two authorization rules that replaced "protected by PR review": the
field-level grant guard (`agents_edit` cannot escalate) and attribution from
the verified principal.
"""
from sqlalchemy import select

from agentplatform.apikeys import generate_token, hash_token, token_prefix
from agentplatform.db import AgentDef, AgentVersion, ApiKey

AGENTS_EDIT = "mcp__platform__agents_edit"
AGENTS_GRANT = "mcp__platform__agents_grant"


def a_def(name: str, **over) -> dict:
    """A COMPLETE definition payload — what the UI PUTs. The endpoints replace
    the whole definition, so tests spell out every field and override what they
    are actually about. The prompt matches what `seed_agent` writes, so
    `a_def(x)` against a seeded agent changes only what the test overrides."""
    d = {"name": name, "prompt": f"# {name}\nYou are {name}.", "description": "",
         "model": "", "role": "operator", "system": False, "can_invoke": False,
         "concurrency": 1, "timeout_seconds": 1800, "result_topic": "",
         "transcript_retention_days": None, "harness_tools": [],
         "platform_tools": [], "skills": [], "secrets": [],
         "entrypoints": {"crons": [], "webhooks": [], "topics": [], "timezone": ""},
         "enabled": True, "push_path_globs": [], "may_delete_tests": False,
         "quota_5h_max_pct": 80, "quota_7d_max_pct": 50}
    d.update(over)
    return d


async def bearer(sf, agent: str | None, *, role: str = "tools",
                 name: str | None = None) -> dict[str, str]:
    """An API key bound to `agent` — the shape an agent's own token has, so the
    grant lookup resolves through the same path the tool executor will use."""
    token = generate_token()
    async with sf() as s:
        s.add(ApiKey(name=name or f"{role}:{agent}", role=role, agent=agent,
                     key_hash=hash_token(token), prefix=token_prefix(token)))
        await s.commit()
    return {"Authorization": f"Bearer {token}"}


async def versions_of(sf, agent: str) -> list[AgentVersion]:
    async with sf() as s:
        return list((await s.execute(
            select(AgentVersion).where(AgentVersion.agent == agent)
            .order_by(AgentVersion.version))).scalars().all())


# --- the edge shapes mirror the definition -----------------------------------

def test_wire_models_cover_every_definition_field():
    """The API's input/output models spell the definition out by hand (they
    need strictness on the way in and tolerance on the way out), so nothing but
    a test stops a new column from being silently unwritable and unreadable."""
    from agentplatform.agentdefs import DEF_FIELDS
    from agentplatform.api.schemas import AgentDefIn, AgentDefOut, AgentSummary
    assert set(AgentDefIn.model_fields) == set(DEF_FIELDS)
    # The picture rides OUT with the definition but is not part of it (design/23):
    # unversioned like `icon`, it has its own route and never enters a snapshot.
    # `version` is the change-log version read, echoed back to fence stale PUTs.
    assert set(AgentDefOut.model_fields) - set(DEF_FIELDS) == {"image_artifact_id", "face", "system_source", "system_revision", "version"}
    assert set(AgentSummary.model_fields) - set(DEF_FIELDS) == {
        "image_artifact_id", "face", "system_source", "system_revision", "version",
        "quarantined", "error", "blocked", "blocked_reason", "schedule"}


def test_the_grant_split_covers_the_definition():
    """Every mutable field belongs to exactly one authority — a field in
    neither half would be writable by anyone who can write at all."""
    from agentplatform.agentdefs import DEF_FIELDS
    from agentplatform.api.agents import EDIT_FIELDS, GRANT_FIELDS
    assert set(GRANT_FIELDS) | set(EDIT_FIELDS) == set(DEF_FIELDS) - {"name"}
    assert not set(GRANT_FIELDS) & set(EDIT_FIELDS)


# --- read --------------------------------------------------------------------

async def test_model_catalogs_are_grouped_by_runtime(admin_client):
    response = await admin_client.get("/api/agent-models")
    assert response.status_code == 200
    catalogs = response.json()
    assert "claude-sonnet-5" in {model["id"] for model in catalogs["models"]}
    assert {model["id"] for model in catalogs["codex_models"]} == {
        "gpt-6.1-sol", "gpt-6-astra", "gpt-6.1-terra", "gpt-6-luna", "gpt-6-sol",
        "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5"}


async def test_list_carries_the_full_definition_and_readiness(admin_client, seed_agent,
                                                              agent_store):
    await seed_agent("worker", description="does work", skills=["git"],
                     platform_tools=["mcp__platform__runs_read"],
                     entrypoints={"crons": [{"schedule": "0 9 * * *", "prompt": ""}],
                                  "webhooks": [], "topics": [], "timezone": ""})
    await agent_store.reload()
    rows = {a["name"]: a for a in (await admin_client.get("/api/agents")).json()}
    w = rows["worker"]
    assert w["description"] == "does work" and w["skills"] == ["git"]
    assert w["platform_tools"] == ["mcp__platform__runs_read"]
    assert w["prompt"].endswith("You are worker.") and w["enabled"] is True
    # Readiness is server-derived and rides alongside the definition — the UI
    # reads these off the listing, so they must survive the DB-first rewrite.
    assert w["quarantined"] is False and w["error"] is None
    assert set(w) >= {"blocked", "blocked_reason"}
    assert w["schedule"] == "0 9 * * *"


async def test_list_still_renders_a_quarantined_row(admin_client, sf, agent_store):
    """A row that no longer validates must stay READABLE — the listing is where
    you go to fix it. The definition models at the edge therefore carry no
    validators of their own."""
    async with sf() as s:
        s.add(AgentDef(name="broken", role="superuser"))
        await s.commit()
    await agent_store.reload()
    rows = {a["name"]: a for a in (await admin_client.get("/api/agents")).json()}
    assert rows["broken"]["quarantined"] is True and rows["broken"]["error"]
    assert rows["broken"]["role"] == "superuser"
    detail = await admin_client.get("/api/agents/broken")
    assert detail.status_code == 200 and detail.json()["role"] == "superuser"


async def test_a_shape_broken_entrypoints_row_still_renders(admin_client, sf, agent_store):
    """The same rule one level down. `entrypoints` is a JSON blob, so a bad
    WRITE is not the only way it goes wrong — a hand-run UPDATE, a restore from
    a foreign dump, or a future migration can leave a row whose blob is not the
    four-key shape at all. If the response model validated it, the GET that
    shows you the damage would 500 and the only repair left would be more raw
    SQL. So `AgentDefOut.entrypoints` is a plain dict: whatever is in the
    column comes back verbatim, and the editor can overwrite it."""
    async with sf() as s:
        s.add(AgentDef(name="warped", entrypoints={"crons": "0 9 * * *",
                                                   "webhooks": [{"path": 7}],
                                                   "surprise": True}))
        await s.commit()
    await agent_store.reload()
    detail = await admin_client.get("/api/agents/warped")
    assert detail.status_code == 200
    assert detail.json()["entrypoints"] == {"crons": "0 9 * * *",
                                            "webhooks": [{"path": 7}],
                                            "surprise": True}
    rows = {a["name"]: a for a in (await admin_client.get("/api/agents")).json()}
    assert rows["warped"]["quarantined"] is True
    assert rows["warped"]["entrypoints"]["surprise"] is True
    # And the repair works: a well-formed PUT replaces the blob wholesale.
    fixed = await admin_client.put("/api/agents/warped", json=a_def(
        "warped", prompt="", entrypoints={"crons": [{"schedule": "0 9 * * *",
                                                     "prompt": ""}],
                                          "webhooks": [], "topics": [],
                                          "timezone": ""}))
    assert fixed.status_code == 200
    assert fixed.json()["entrypoints"]["crons"] == [{"schedule": "0 9 * * *",
                                                     "prompt": "", "model": ""}]


async def test_get_returns_the_definition(admin_client):
    r = await admin_client.get("/api/agents/hello-world")
    assert r.status_code == 200
    body = r.json()
    assert body["name"] == "hello-world" and body["description"] == "test"
    assert body["prompt"].endswith("You are hello-world.")
    assert body["platform_tools"] == [] and body["enabled"] is True
    assert (await admin_client.get("/api/agents/ghost")).status_code == 404


async def test_reader_may_read_but_not_write(client, sf):
    h = await bearer(sf, None, role="reader", name="ro")
    assert (await client.get("/api/agents", headers=h)).status_code == 200
    assert (await client.post("/api/agents", json=a_def("x"), headers=h)).status_code == 403
    assert (await client.delete("/api/agents/hello-world", headers=h)).status_code == 403


# --- create ------------------------------------------------------------------

async def test_create_writes_a_row_and_version_one(admin_client, sf):
    r = await admin_client.post("/api/agents", json=a_def(
        "newbie", description="a new one", skills=["git"], harness_tools=["WebFetch"],
        secrets=["github-token"]))
    assert r.status_code == 201, r.text
    assert r.json()["name"] == "newbie" and r.json()["skills"] == ["git"]
    async with sf() as s:
        row = await s.get(AgentDef, "newbie")
    assert row.description == "a new one" and row.harness_tools == ["WebFetch"]
    log = await versions_of(sf, "newbie")
    assert [v.version for v in log] == [1]
    assert log[0].changed_by == "admin" and log[0].changed_via == "admin"
    assert log[0].snapshot["skills"] == ["git"]


async def test_create_rejects_duplicate_bad_name_and_unknown_grants(admin_client):
    assert (await admin_client.post("/api/agents",
                                    json=a_def("hello-world"))).status_code == 409
    assert (await admin_client.post("/api/agents",
                                    json=a_def("Bad Name"))).status_code == 422
    for bad in ({"skills": ["ghost"]}, {"secrets": ["nope"]},
                {"platform_tools": ["mcp__platform__not_a_tool"]},
                {"harness_tools": ["Nope"]}):
        r = await admin_client.post("/api/agents", json=a_def("a-1", **bad))
        assert r.status_code == 422, f"{bad} → {r.status_code}"


async def test_create_rejects_an_unknown_field(admin_client):
    """A typo'd field must fail loudly, not silently do nothing."""
    r = await admin_client.post("/api/agents", json=a_def("typo", **{"promt": "oops"}))
    assert r.status_code == 422


async def test_create_accepts_a_registry_tool_and_rejects_a_bad_cron(admin_client):
    r = await admin_client.post("/api/agents", json=a_def(
        "quant", platform_tools=["mcp__platform__stocks"]))
    assert r.status_code == 201, r.text
    r = await admin_client.post("/api/agents", json=a_def(
        "cronky", entrypoints={"crons": [{"schedule": "not-a-cron", "prompt": ""}],
                               "webhooks": [], "topics": [], "timezone": ""}))
    assert r.status_code == 422


# --- update ------------------------------------------------------------------

async def test_put_replaces_the_definition_and_appends_a_version(admin_client, sf):
    r = await admin_client.put("/api/agents/hello-world", json=a_def(
        "hello-world", description="rewritten", prompt="You are new.",
        concurrency=4, harness_tools=["Grep"]))
    assert r.status_code == 200, r.text
    assert r.json()["description"] == "rewritten" and r.json()["concurrency"] == 4
    async with sf() as s:
        row = await s.get(AgentDef, "hello-world")
    assert row.prompt == "You are new." and row.harness_tools == ["Grep"]
    log = await versions_of(sf, "hello-world")
    assert [v.version for v in log] == [1]
    assert log[0].snapshot["description"] == "rewritten"


async def test_put_omitting_a_field_resets_it(admin_client, seed_agent, agent_store, sf):
    """PUT is a full replacement, not a patch: what the caller does not send is
    reset to the field's default, so the stored row always equals the payload."""
    await seed_agent("verbose", description="chatty", concurrency=7)
    await agent_store.reload()
    body = a_def("verbose")
    body.pop("concurrency")
    assert (await admin_client.put("/api/agents/verbose", json=body)).status_code == 200
    async with sf() as s:
        assert (await s.get(AgentDef, "verbose")).concurrency == 1


async def test_put_ignores_the_name_in_the_body(admin_client, sf):
    r = await admin_client.put("/api/agents/hello-world",
                               json=a_def("somebody-else", description="renamed?"))
    assert r.status_code == 200 and r.json()["name"] == "hello-world"
    async with sf() as s:
        assert await s.get(AgentDef, "somebody-else") is None
        assert (await s.get(AgentDef, "hello-world")).description == "renamed?"


async def test_put_that_changes_nothing_logs_nothing(admin_client, sf):
    current = (await admin_client.get("/api/agents/hello-world")).json()
    assert (await admin_client.put("/api/agents/hello-world", json=current)).status_code == 200
    assert await versions_of(sf, "hello-world") == []


async def test_put_from_a_stale_read_is_refused(admin_client, sf):
    """OPS-73: an admin save built from an old copy replaced the whole
    definition and silently dropped a cron added since. A PUT that echoes the
    version it read is refused once that version is no longer current."""
    stale = (await admin_client.get("/api/agents/hello-world")).json()
    assert stale["version"] == 0
    newer = {**stale, "description": "a newer edit"}
    r = await admin_client.put("/api/agents/hello-world", json=newer)
    assert r.status_code == 200 and r.json()["version"] == 1
    r = await admin_client.put("/api/agents/hello-world", json={**stale, "prompt": "clobber"})
    assert r.status_code == 409 and "changed since version 0" in r.json()["detail"]
    async with sf() as s:
        row = await s.get(AgentDef, "hello-world")
    assert row.description == "a newer edit" and row.prompt != "clobber"
    # The fresh read carries the current version and saves normally.
    fresh = (await admin_client.get("/api/agents/hello-world")).json()
    r = await admin_client.put("/api/agents/hello-world", json={**fresh, "prompt": "ok"})
    assert r.status_code == 200 and r.json()["version"] == 2


async def test_put_without_a_version_is_not_fenced(admin_client):
    assert (await admin_client.put("/api/agents/hello-world",
                                   json=a_def("hello-world", description="one"))).status_code == 200
    assert (await admin_client.put("/api/agents/hello-world",
                                   json=a_def("hello-world", description="two"))).status_code == 200


async def test_put_unknown_agent_404(admin_client):
    assert (await admin_client.put("/api/agents/ghost",
                                   json=a_def("ghost"))).status_code == 404


async def test_put_rejects_unknown_grants(admin_client):
    r = await admin_client.put("/api/agents/hello-world",
                               json=a_def("hello-world", skills=["ghost"]))
    assert r.status_code == 422 and "ghost" in r.json()["detail"]


# --- delete ------------------------------------------------------------------

async def test_delete_removes_the_row_and_files_a_tombstone(admin_client, sf, seed_agent,
                                                            agent_store):
    await seed_agent("temp")
    await agent_store.reload()
    await admin_client.put("/api/agents/temp", json=a_def("temp", description="v2"))
    assert (await admin_client.delete("/api/agents/temp")).status_code == 200
    async with sf() as s:
        assert await s.get(AgentDef, "temp") is None
    # The change log is append-only: it outlives the definition, and deleting
    # is a write, so it logs one — a tombstone carrying the last living
    # definition, enough to say who removed the agent and to recreate it.
    log = await versions_of(sf, "temp")
    assert [(v.version, v.changed_via) for v in log] == [(1, "admin"), (2, "delete:admin")]
    assert log[1].changed_by == "admin"
    assert log[1].snapshot["description"] == "v2"
    assert (await admin_client.delete("/api/agents/temp")).status_code == 404


async def test_the_tombstone_renders_in_the_versions_listing(admin_client, seed_agent,
                                                             agent_store):
    await seed_agent("temp")
    await agent_store.reload()
    await admin_client.delete("/api/agents/temp")
    rows = (await admin_client.get("/api/agents/temp/versions")).json()
    assert [r["changed_via"] for r in rows] == ["delete:admin"]
    assert rows[0]["changed_by"] == "admin" and rows[0]["version"] == 1
    # …and the snapshot is still fetchable, so a deleted agent is recoverable.
    snap = (await admin_client.get("/api/agents/temp/versions/1")).json()["snapshot"]
    assert snap["name"] == "temp"


async def test_a_tool_deletion_is_attributed_to_the_tool(client, sf, seed_agent,
                                                         agent_store):
    await seed_agent("editor", platform_tools=[AGENTS_EDIT])
    await seed_agent("doomed")
    await agent_store.reload()
    h = await bearer(sf, "editor")
    assert (await client.delete("/api/agents/doomed", headers=h)).status_code == 200
    log = await versions_of(sf, "doomed")
    assert log[-1].changed_via == "delete:tool:agents_edit"
    assert log[-1].changed_by.endswith("editor")


async def test_delete_refuses_a_system_agent(admin_client, seed_agent, agent_store, sf):
    await seed_agent("run-summarizer", system=True)
    await agent_store.reload()
    r = await admin_client.delete("/api/agents/run-summarizer")
    assert r.status_code == 409
    async with sf() as s:
        assert await s.get(AgentDef, "run-summarizer") is not None


# --- change log + rollback ---------------------------------------------------

async def test_versions_list_omits_snapshots(admin_client):
    await admin_client.put("/api/agents/hello-world", json=a_def("hello-world", description="v2"))
    rows = (await admin_client.get("/api/agents/hello-world/versions")).json()
    assert len(rows) == 1
    v = rows[0]
    assert set(v) == {"version", "changed_by", "changed_via", "created_at"}
    assert v["changed_by"] == "admin" and v["changed_via"] == "admin"


async def test_version_detail_carries_the_snapshot(admin_client):
    await admin_client.put("/api/agents/hello-world", json=a_def("hello-world", description="v2"))
    r = await admin_client.get("/api/agents/hello-world/versions/1")
    assert r.status_code == 200
    body = r.json()
    assert body["version"] == 1 and body["changed_via"] == "admin"
    assert body["snapshot"]["description"] == "v2"
    assert (await admin_client.get("/api/agents/hello-world/versions/9")).status_code == 404


async def test_rollback_reapplies_a_snapshot_as_a_new_version(admin_client, sf):
    await admin_client.put("/api/agents/hello-world",
                           json=a_def("hello-world", description="v1", skills=["git"]))
    await admin_client.put("/api/agents/hello-world",
                           json=a_def("hello-world", description="v2"))
    r = await admin_client.post("/api/agents/hello-world/rollback/1")
    assert r.status_code == 200, r.text
    assert r.json()["description"] == "v1" and r.json()["skills"] == ["git"]
    async with sf() as s:
        assert (await s.get(AgentDef, "hello-world")).description == "v1"
    log = await versions_of(sf, "hello-world")
    assert [(v.version, v.changed_via) for v in log] == [
        (1, "admin"), (2, "admin"), (3, "rollback")]
    assert log[2].snapshot["description"] == "v1"
    assert (await admin_client.post("/api/agents/hello-world/rollback/9")).status_code == 404


async def test_rollback_is_admin_only(client, sf, seed_agent, agent_store):
    await seed_agent("editor", platform_tools=[AGENTS_EDIT, AGENTS_GRANT])
    await agent_store.reload()
    h = await bearer(sf, "editor")
    assert (await client.post("/api/agents/hello-world/rollback/1",
                              headers=h)).status_code == 403


# --- import ------------------------------------------------------------------

async def test_import_creates_updates_and_is_idempotent(admin_client, sf):
    payload = [a_def("hello-world", description="imported"), a_def("fresh")]
    r = await admin_client.post("/api/agents/import", json=payload)
    assert r.status_code == 200, r.text
    assert r.json() == [{"name": "hello-world", "status": "updated"},
                        {"name": "fresh", "status": "created"}]
    # Second run of the SAME payload changes nothing and logs nothing.
    r = await admin_client.post("/api/agents/import", json=payload)
    assert r.json() == [{"name": "hello-world", "status": "unchanged"},
                        {"name": "fresh", "status": "unchanged"}]
    assert [(v.version, v.changed_via)
            for v in await versions_of(sf, "hello-world")] == [(1, "import")]
    assert [(v.version, v.changed_via)
            for v in await versions_of(sf, "fresh")] == [(1, "import")]


async def test_import_rejects_a_bad_definition_without_writing_anything(admin_client, sf):
    r = await admin_client.post("/api/agents/import",
                                json=[a_def("good"), a_def("bad", skills=["ghost"])])
    assert r.status_code == 422
    async with sf() as s:
        assert await s.get(AgentDef, "good") is None      # all-or-nothing


async def test_import_is_admin_only(client, sf, seed_agent, agent_store):
    await seed_agent("editor", platform_tools=[AGENTS_EDIT, AGENTS_GRANT])
    await agent_store.reload()
    h = await bearer(sf, "editor")
    r = await client.post("/api/agents/import", json=[a_def("x")], headers=h)
    assert r.status_code == 403


# --- webhook path cross-agent uniqueness -------------------------------------
# api/webhooks.py:27 routes an inbound POST to the first alphabetical declarer
# of a path — two agents declaring the same path silently collide, with the
# second one just never firing. These pin the validation-on-write fix for that.

async def test_a_webhook_path_another_agent_already_declared_422s_on_update(
        admin_client, sf):
    r = await admin_client.post("/api/agents", json=a_def(
        "alerts", entrypoints={"crons": [], "webhooks": [{"path": "wake-up"}],
                               "topics": [], "timezone": ""}))
    assert r.status_code == 201, r.text
    r = await admin_client.put("/api/agents/hello-world", json=a_def(
        "hello-world", entrypoints={"crons": [], "webhooks": [{"path": "wake-up"}],
                                    "topics": [], "timezone": ""}))
    assert r.status_code == 422
    assert "wake-up" in r.json()["detail"]
    assert "alerts" in r.json()["detail"] and "hello-world" in r.json()["detail"]
    # rejected — the first declarer's row is untouched
    got = (await admin_client.get("/api/agents/hello-world")).json()
    assert not got["entrypoints"].get("webhooks")


async def test_an_agent_may_redeclare_its_own_webhook_path(admin_client, sf):
    r = await admin_client.post("/api/agents", json=a_def(
        "alerts", entrypoints={"crons": [], "webhooks": [{"path": "wake-up"}],
                               "topics": [], "timezone": ""}))
    assert r.status_code == 201, r.text
    # same agent, same path, plus an unrelated change — not a conflict with itself
    r = await admin_client.put("/api/agents/alerts", json=a_def(
        "alerts", description="now with a description",
        entrypoints={"crons": [], "webhooks": [{"path": "wake-up"}],
                    "topics": [], "timezone": ""}))
    assert r.status_code == 200, r.text
    assert r.json()["description"] == "now with a description"


async def test_import_of_conflict_free_webhooks_still_passes(admin_client, sf):
    payload = [
        a_def("newsy", entrypoints={"crons": [], "webhooks": [{"path": "news-in"}],
                                    "topics": [], "timezone": ""}),
        a_def("sporty", entrypoints={"crons": [], "webhooks": [{"path": "sport-in"}],
                                     "topics": [], "timezone": ""}),
    ]
    r = await admin_client.post("/api/agents/import", json=payload)
    assert r.status_code == 200, r.text
    assert r.json() == [{"name": "newsy", "status": "created"},
                        {"name": "sporty", "status": "created"}]
    # re-running the same conflict-free payload stays a no-op
    again = await admin_client.post("/api/agents/import", json=payload)
    assert again.json() == [{"name": "newsy", "status": "unchanged"},
                            {"name": "sporty", "status": "unchanged"}]


async def test_import_rejects_two_definitions_declaring_the_same_webhook_path(
        admin_client, sf):
    payload = [
        a_def("newsy", entrypoints={"crons": [], "webhooks": [{"path": "shared"}],
                                    "topics": [], "timezone": ""}),
        a_def("sporty", entrypoints={"crons": [], "webhooks": [{"path": "shared"}],
                                     "topics": [], "timezone": ""}),
    ]
    r = await admin_client.post("/api/agents/import", json=payload)
    assert r.status_code == 422
    assert "shared" in r.json()["detail"]
    async with sf() as s:
        assert await s.get(AgentDef, "newsy") is None      # all-or-nothing


# --- RBAC: agents_edit vs agents_grant ---------------------------------------

async def test_an_agent_with_neither_tool_cannot_write(client, sf, seed_agent, agent_store):
    await seed_agent("plain")
    await agent_store.reload()
    h = await bearer(sf, "plain")
    r = await client.put("/api/agents/hello-world",
                         json=a_def("hello-world", description="mine now"), headers=h)
    assert r.status_code == 403


async def test_agents_edit_may_change_prose_but_not_grants(client, sf, seed_agent,
                                                           agent_store):
    """The escalation boundary: `agents_edit` writes what an agent IS, never
    what it may DO."""
    await seed_agent("editor", platform_tools=[AGENTS_EDIT])
    await agent_store.reload()
    h = await bearer(sf, "editor")
    r = await client.put("/api/agents/hello-world",
                         json=a_def("hello-world", description="edited by a tool"),
                         headers=h)
    assert r.status_code == 200, r.text
    log = await versions_of(sf, "hello-world")
    assert log[-1].changed_via == "tool:agents_edit"
    assert log[-1].changed_by == "sa:editor" or log[-1].changed_by.endswith("editor")

    r = await client.put("/api/agents/hello-world",
                         json=a_def("hello-world", description="edited by a tool",
                                    skills=["git"]), headers=h)
    assert r.status_code == 403 and "skills" in r.json()["detail"]
    async with sf() as s:
        assert (await s.get(AgentDef, "hello-world")).skills == []
    # can_invoke is a grant too: it is what makes the launcher mint an
    # operator-scoped run token, i.e. permission to start other agents.
    r = await client.put("/api/agents/hello-world",
                         json=a_def("hello-world", description="edited by a tool",
                                    can_invoke=True), headers=h)
    assert r.status_code == 403 and "can_invoke" in r.json()["detail"]


async def test_agents_grant_may_change_grants_but_not_prose(client, sf, seed_agent,
                                                            agent_store):
    await seed_agent("granter", platform_tools=[AGENTS_GRANT])
    await agent_store.reload()
    h = await bearer(sf, "granter")
    r = await client.put("/api/agents/hello-world",
                         json=a_def("hello-world", description="test", skills=["git"]),
                         headers=h)
    assert r.status_code == 200, r.text
    log = await versions_of(sf, "hello-world")
    assert log[-1].changed_via == "tool:agents_grant"

    r = await client.put("/api/agents/hello-world",
                         json=a_def("hello-world", description="reworded",
                                    skills=["git"]), headers=h)
    assert r.status_code == 403 and "description" in r.json()["detail"]


async def test_a_mixed_change_needs_both_tools(client, sf, seed_agent, agent_store):
    await seed_agent("editor", platform_tools=[AGENTS_EDIT])
    await seed_agent("both", platform_tools=[AGENTS_EDIT, AGENTS_GRANT])
    await agent_store.reload()
    mixed = a_def("hello-world", description="new words", skills=["git"])
    assert (await client.put("/api/agents/hello-world", json=mixed,
                             headers=await bearer(sf, "editor"))).status_code == 403
    r = await client.put("/api/agents/hello-world", json=mixed,
                         headers=await bearer(sf, "both"))
    assert r.status_code == 200, r.text
    # A change touching grants is attributed to the escalation-capable tool.
    assert (await versions_of(sf, "hello-world"))[-1].changed_via == "tool:agents_grant"


async def test_agents_edit_may_not_promote_an_agent_to_dev(client, sf, seed_agent,
                                                           agent_store):
    """Workbench access is a grant because it enables the development toolchain
    and publishing path; an editorial-only caller may not assign it."""
    await seed_agent("editor", platform_tools=[AGENTS_EDIT])
    await seed_agent("granter", platform_tools=[AGENTS_GRANT])
    await agent_store.reload()
    promote = a_def("hello-world", description="test", role="dev")

    r = await client.put("/api/agents/hello-world", json=promote,
                         headers=await bearer(sf, "editor"))
    assert r.status_code == 403 and "role" in r.json()["detail"]
    async with sf() as s:
        assert (await s.get(AgentDef, "hello-world")).role == "operator"

    r = await client.put("/api/agents/hello-world", json=promote,
                         headers=await bearer(sf, "granter"))
    assert r.status_code == 200, r.text
    async with sf() as s:
        assert (await s.get(AgentDef, "hello-world")).role == "dev"
    assert (await versions_of(sf, "hello-world"))[-1].changed_via == "tool:agents_grant"


async def test_agents_edit_may_still_create_an_ordinary_agent(client, sf, seed_agent,
                                                              agent_store):
    """`role` being a grant must not make every create a grant: the DEFAULT
    role is not something the caller handed anyone."""
    await seed_agent("editor", platform_tools=[AGENTS_EDIT])
    await agent_store.reload()
    h = await bearer(sf, "editor")
    assert (await client.post("/api/agents", json=a_def("ordinary"),
                              headers=h)).status_code == 201
    r = await client.post("/api/agents", json=a_def("privileged", role="dev"),
                          headers=h)
    assert r.status_code == 403 and "role" in r.json()["detail"]


async def test_retired_coder_profile_is_rejected(admin_client):
    r = await admin_client.post("/api/agents", json=a_def("old-editor", role="coder"))
    assert r.status_code == 422


async def test_an_agent_may_not_flip_the_system_flag(client, sf, seed_agent, agent_store):
    """`system` protects an agent from deletion and gets it platform
    credentials injected — it is not something a tool may hand itself."""
    await seed_agent("both", platform_tools=[AGENTS_EDIT, AGENTS_GRANT])
    await agent_store.reload()
    h = await bearer(sf, "both")
    r = await client.put("/api/agents/hello-world",
                         json=a_def("hello-world", description="test", system=True),
                         headers=h)
    assert r.status_code in (403, 422) and "system" in r.json()["detail"].lower()


async def test_an_admin_may_flip_the_system_flag(admin_client):
    r = await admin_client.put("/api/agents/hello-world",
                               json=a_def("hello-world", description="test", system=True))
    assert r.status_code == 422 and "defined" in r.json()["detail"]


async def test_creating_an_agent_with_grants_needs_agents_grant(client, sf, seed_agent,
                                                                agent_store):
    """Otherwise `agents_edit` escalates by the side door: mint a new agent
    already holding the keys."""
    await seed_agent("editor", platform_tools=[AGENTS_EDIT])
    await agent_store.reload()
    h = await bearer(sf, "editor")
    r = await client.post("/api/agents",
                          json=a_def("puppet", platform_tools=["mcp__platform__runs_read"]),
                          headers=h)
    assert r.status_code == 403 and "platform_tools" in r.json()["detail"]
    r = await client.post("/api/agents", json=a_def("plainpuppet"), headers=h)
    assert r.status_code == 201, r.text


async def test_a_frozen_run_token_cannot_be_widened_mid_run(client, sf, seed_agent,
                                                            agent_store, monkeypatch):
    """design/13 C: the grant set froze at launch. Adding `agents_grant` to the
    row mid-run must not widen the run that is already using its token."""
    from agentplatform.api import agents as agents_api
    await seed_agent("frozen", platform_tools=[AGENTS_EDIT, AGENTS_GRANT])
    await agent_store.reload()
    h = await bearer(sf, "frozen")
    # Stand in for a run JWT that froze only agents_edit at launch.
    original = agents_api.authenticate

    async def _frozen(request):
        ident = await original(request)
        if ident is not None:
            request.state.frozen_tools = [AGENTS_EDIT]
        return ident

    monkeypatch.setattr(agents_api, "authenticate", _frozen)
    r = await client.put("/api/agents/hello-world",
                         json=a_def("hello-world", description="test", skills=["git"]),
                         headers=h)
    assert r.status_code == 403


# --- lost write races are conflicts, not crashes -----------------------------

def test_conflict_detail_tells_the_two_races_apart():
    """`next_version` is a read-then-write and creates race on the primary key;
    both surface as an IntegrityError, and the caller deserves to know which
    one it lost. Constraint wording differs by backend, so both dialects are
    pinned here."""
    from sqlalchemy.exc import IntegrityError
    from agentplatform.api.agents import _conflict_detail
    dup = "an agent with that name already exists"

    def err(text):
        return IntegrityError("stmt", {}, Exception(text))

    assert _conflict_detail(err("UNIQUE constraint failed: agent_defs.name"), dup) == dup
    assert _conflict_detail(err('duplicate key value violates unique constraint '
                                '"agent_defs_pkey"'), dup) == dup
    for versions in ("UNIQUE constraint failed: agent_versions.agent, "
                     "agent_versions.version",
                     'duplicate key value violates unique constraint '
                     '"uq_agent_versions_agent_version"'):
        assert _conflict_detail(err(versions), dup) == "conflicting concurrent write, retry"
    # No duplicate meaning offered (update/rollback/import) → always generic.
    assert _conflict_detail(err("UNIQUE constraint failed: agent_defs.name"),
                            None) == "conflicting concurrent write, retry"


async def test_a_version_number_collision_is_a_409(admin_client, monkeypatch):
    """Two writers that both computed version N: the loser gets a retryable
    conflict, not a 500."""
    from agentplatform.api import agents as agents_api
    await admin_client.put("/api/agents/hello-world",
                           json=a_def("hello-world", description="v1"))

    async def _stuck_at_one(session, agent):
        return 1                      # the number the other writer just took

    monkeypatch.setattr(agents_api, "next_version", _stuck_at_one)
    r = await admin_client.put("/api/agents/hello-world",
                               json=a_def("hello-world", description="v2"))
    assert r.status_code == 409 and r.json()["detail"] == ("conflicting concurrent "
                                                           "write, retry")
    # …and the losing write did not half-land.
    assert (await admin_client.get("/api/agents/hello-world")).json()["description"] == "v1"


async def test_a_create_that_loses_the_name_race_is_a_409(admin_client, sf, monkeypatch):
    """The existence pre-check is not a lock: another writer can insert the
    same name in the window before our own insert, and the loser sees the
    constraint, not a 500. Staged by raising what that insert raises — a real
    interleave is not reachable from one test coroutine against one sqlite
    connection."""
    from sqlalchemy.exc import IntegrityError
    from agentplatform.api import agents as agents_api

    async def _lost_the_race(session, row, **kw):
        raise IntegrityError("INSERT INTO agent_defs", {},
                             Exception("UNIQUE constraint failed: agent_defs.name"))

    monkeypatch.setattr(agents_api, "_log_version", _lost_the_race)
    r = await admin_client.post("/api/agents", json=a_def("twin"))
    assert r.status_code == 409
    assert r.json()["detail"] == "an agent with that name already exists"
    async with sf() as s:
        assert await s.get(AgentDef, "twin") is None      # nothing half-landed


# --- the `enabled` switch is enforced ----------------------------------------

async def test_a_disabled_agent_refuses_runs_and_conversations(admin_client, sf,
                                                               seed_agent, agent_store):
    await seed_agent("napping", enabled=False)
    await agent_store.reload()
    r = await admin_client.post("/api/runs", json={"agent": "napping", "prompt": "hi"})
    assert r.status_code == 409 and "disabled" in r.json()["detail"]
    r = await admin_client.post("/api/conversations",
                                json={"connector": "web", "agent": "napping"})
    assert r.status_code == 409 and "disabled" in r.json()["detail"]


async def test_a_disabled_agent_refuses_run_now_and_webhooks(admin_client, sf,
                                                             seed_agent, agent_store):
    """Every API entry point that starts a run honours the switch — otherwise
    "disabled" means "disabled unless you know another door"."""
    await seed_agent("napping", enabled=False,
                     entrypoints={"crons": [], "topics": [], "timezone": "",
                                  "webhooks": [{"path": "wake-up"}]})
    await agent_store.reload()
    job = (await admin_client.post("/api/jobs", json={
        "name": "nap job", "agent": "napping", "cron": "0 9 * * *",
        "prompt": "go"})).json()
    r = await admin_client.post(f"/api/jobs/{job['id']}/run")
    assert r.status_code == 409 and "disabled" in r.json()["detail"]
    r = await admin_client.post("/api/webhooks/wake-up", json={"x": 1})
    assert r.status_code == 409 and "disabled" in r.json()["detail"]


async def test_an_enabled_agent_still_takes_run_now_and_webhooks(admin_client, sf,
                                                                 seed_agent, agent_store):
    """The negative half: the new refusals must not have broken the paths."""
    await seed_agent("awake", entrypoints={"crons": [], "topics": [], "timezone": "",
                                           "webhooks": [{"path": "ping"}]})
    await agent_store.reload()
    job = (await admin_client.post("/api/jobs", json={
        "name": "awake job", "agent": "awake", "cron": "0 9 * * *",
        "prompt": "go"})).json()
    assert (await admin_client.post(f"/api/jobs/{job['id']}/run")).status_code == 200
    assert (await admin_client.post("/api/webhooks/ping", json={})).status_code == 202


async def test_disabling_an_agent_stops_its_in_flight_conversation(admin_client, sf,
                                                                   agent_store):
    conv = (await admin_client.post("/api/conversations",
                                    json={"connector": "web", "agent": "hello-world"})).json()
    body = (await admin_client.get("/api/agents/hello-world")).json()
    body["enabled"] = False
    assert (await admin_client.put("/api/agents/hello-world", json=body)).status_code == 200
    await agent_store.reload()
    r = await admin_client.post(f"/api/conversations/{conv['id']}/messages",
                                json={"text": "still there?"})
    assert r.status_code == 409 and "disabled" in r.json()["detail"]


# --- the participant default grants (docs/design/19, 20, 21) ------------------
# "Default-granted" is implemented as ROWS: a created agent is born holding
# `mcp__platform__relay`, `mcp__platform__tickets`, `mcp__platform__wiki`,
# `mcp__platform__get_quota_usage` and `mcp__platform__artifacts` while the
# platform settings say so, and an admin can take any of them away afterwards
# like any other grant. A setting each, so "a messenger but no work tracker" is
# expressible.

RELAY = "mcp__platform__relay"
TICKETS = "mcp__platform__tickets"
WIKI = "mcp__platform__wiki"
QUOTA = "mcp__platform__get_quota_usage"
ARTIFACTS = "mcp__platform__artifacts"
MEMORY = "mcp__platform__memory"
SELF = "mcp__platform__agent_self"


async def tools_of(sf, agent: str) -> list[str]:
    async with sf() as s:
        return (await s.get(AgentDef, agent)).platform_tools


async def test_create_grants_the_participant_tools_by_default(admin_client, sf):
    r = await admin_client.post("/api/agents", json=a_def("newbie"))
    assert r.status_code == 201, r.text
    assert r.json()["platform_tools"] == [RELAY, TICKETS, WIKI, QUOTA, ARTIFACTS, MEMORY]
    assert await tools_of(sf, "newbie") == [RELAY, TICKETS, WIKI, QUOTA, ARTIFACTS, MEMORY]
    # The change log records the definition that actually landed, grants and all.
    assert (await versions_of(sf, "newbie"))[0].snapshot["platform_tools"] == [
        RELAY, TICKETS, WIKI, QUOTA, ARTIFACTS, MEMORY]


async def test_create_grants_agent_self_by_default_to_personas_only(admin_client, sf):
    r = await admin_client.post("/api/agents", json=a_def("muse", agent_type="persona"))
    assert r.status_code == 201, r.text
    assert SELF in await tools_of(sf, "muse")
    r = await admin_client.post("/api/agents", json=a_def("grunt", agent_type="worker"))
    assert r.status_code == 201, r.text
    assert SELF not in await tools_of(sf, "grunt")


async def test_create_appends_the_default_to_the_grants_asked_for(admin_client, sf):
    r = await admin_client.post("/api/agents", json=a_def(
        "quant", platform_tools=["mcp__platform__stocks"]))
    assert r.status_code == 201, r.text
    assert await tools_of(sf, "quant") == ["mcp__platform__stocks", RELAY, TICKETS,
                                           WIKI, QUOTA, ARTIFACTS, MEMORY]


async def test_create_may_opt_out_of_a_participant_grant(admin_client, sf):
    """`relay: false` is the explicit opt-out — a field, not a magic string —
    and it opts out of that grant alone."""
    r = await admin_client.post("/api/agents", json={**a_def("quiet"), "relay": False})
    assert r.status_code == 201, r.text
    assert await tools_of(sf, "quiet") == [TICKETS, WIKI, QUOTA, ARTIFACTS, MEMORY]
    r = await admin_client.post("/api/agents", json={**a_def("mum"), "relay": False,
                                                     "tickets": False, "wiki": False,
                                                     "get_quota_usage": False,
                                                     "artifacts": False,
                                                     "memory": False, "agent_self": False})
    assert r.status_code == 201, r.text
    assert await tools_of(sf, "mum") == []


async def test_the_relay_default_can_be_turned_off_platform_wide(admin_client, sf):
    admin_client._transport.app.state.settings.relay_default_grant = False
    assert (await admin_client.post("/api/agents", json=a_def("mute"))).status_code == 201
    assert await tools_of(sf, "mute") == [TICKETS, WIKI, QUOTA, ARTIFACTS, MEMORY]
    # ...and an explicit `relay: true` still asks for it.
    assert (await admin_client.post("/api/agents",
                                    json={**a_def("loud"), "relay": True})).status_code == 201
    assert await tools_of(sf, "loud") == [RELAY, TICKETS, WIKI, QUOTA, ARTIFACTS, MEMORY]


async def test_memory_default_can_be_opted_out_or_disabled_platform_wide(admin_client, sf):
    r = await admin_client.post("/api/agents", json={**a_def("forgetful"), "memory": False, "agent_self": False})
    assert r.status_code == 201, r.text
    assert MEMORY not in await tools_of(sf, "forgetful")
    admin_client._transport.app.state.settings.memory_default_grant = False
    r = await admin_client.post("/api/agents", json=a_def("no-default"))
    assert r.status_code == 201, r.text
    assert MEMORY not in await tools_of(sf, "no-default")
    r = await admin_client.post("/api/agents", json={**a_def("explicit"), "memory": True})
    assert r.status_code == 201, r.text
    assert MEMORY in await tools_of(sf, "explicit")


async def test_the_relay_default_is_not_the_caller_escalating(client, sf, seed_agent,
                                                              agent_store):
    """A platform default must not read as a grant the CALLER handed out: an
    `agents_edit`-only agent may still create an ordinary agent, and the
    resulting row holds the default without the write being attributed to the
    escalation-capable tool."""
    await seed_agent("editor", platform_tools=[AGENTS_EDIT])
    await agent_store.reload()
    h = await bearer(sf, "editor")
    r = await client.post("/api/agents", json=a_def("ordinary"), headers=h)
    assert r.status_code == 201, r.text
    assert await tools_of(sf, "ordinary") == [RELAY, TICKETS, WIKI, QUOTA, ARTIFACTS, MEMORY]
    assert (await versions_of(sf, "ordinary"))[0].changed_via == "tool:agents_edit"


async def test_asking_for_relay_explicitly_is_still_a_grant(client, sf, seed_agent,
                                                            agent_store):
    """The tri-state's `true` is the caller ASKING, so it goes through the
    grant authorization the same as listing the tool in `platform_tools`."""
    await seed_agent("editor", platform_tools=[AGENTS_EDIT])
    await agent_store.reload()
    h = await bearer(sf, "editor")
    r = await client.post("/api/agents", json={**a_def("puppet"), "relay": True},
                          headers=h)
    assert r.status_code == 403 and "platform_tools" in r.json()["detail"]


async def test_import_grants_the_participant_tools_and_stays_idempotent(admin_client, sf):
    payload = [a_def("fresh"), {**a_def("quiet"), "relay": False, "tickets": False,
                                "wiki": False, "get_quota_usage": False,
                                "artifacts": False, "memory": False, "agent_self": False}]
    r = await admin_client.post("/api/agents/import", json=payload)
    assert r.json() == [{"name": "fresh", "status": "created"},
                        {"name": "quiet", "status": "created"}]
    assert await tools_of(sf, "fresh") == [RELAY, TICKETS, WIKI, QUOTA, ARTIFACTS, MEMORY]
    assert await tools_of(sf, "quiet") == []
    # Re-running the same payload must still be the no-op the endpoint promises.
    r = await admin_client.post("/api/agents/import", json=payload)
    assert r.json() == [{"name": "fresh", "status": "unchanged"},
                        {"name": "quiet", "status": "unchanged"}]
    assert [v.version for v in await versions_of(sf, "fresh")] == [1]


# --- the agent's picture (docs/design/23) --------------------------------------
# `image_artifact_id` is `icon`'s sibling: unversioned, its own route, read by
# every face consumer through `faces_for`. What is held down here is that it
# stays OUTSIDE the definition — a rollback must not undress an agent — and
# the three callers who may set it.

async def _image(client, **fields) -> dict:
    from .test_artifact_store import png_bytes
    from .test_artifacts_api import upload
    return await upload(client, png_bytes(8, 8), **fields)


async def _run_headers(sf, seed_agent, agent_store, name: str,
                       grants=("mcp__platform__artifacts",)) -> dict:
    """A per-run token for a seeded agent — the shape `_run_of` resolves —
    holding the artifacts grant, as the agents that pick a picture do."""
    from .test_relay_api import _agent_token, _seed
    from .test_wiki_api import _run_id
    await _seed(seed_agent, agent_store, name, platform_tools=list(grants))
    return await _agent_token(sf, name, run_id=await _run_id(sf, name))


async def test_set_and_clear_the_image(admin_client, sf, producer):
    art = await _image(admin_client)
    r = await admin_client.put("/api/agents/hello-world/image", json={"artifact_id": art["id"]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["image_artifact_id"] == art["id"]
    assert body["face"]["image_url"] == f"/api/artifacts/{art['id']}/thumb"
    assert body["face"]["emoji"] and isinstance(body["face"]["hue"], int)
    async with sf() as s:
        assert (await s.get(AgentDef, "hello-world")).image_artifact_id == art["id"]
    # Every read carries it, so the Agents page needs no second fetch.
    got = (await admin_client.get("/api/agents/hello-world")).json()
    assert got["image_artifact_id"] == art["id"]
    assert got["face"]["image_url"] == f"/api/artifacts/{art['id']}/thumb"
    listed = {a["name"]: a for a in (await admin_client.get("/api/agents")).json()}
    assert listed["hello-world"]["image_artifact_id"] == art["id"]
    assert listed["hello-world"]["face"]["image_url"] == f"/api/artifacts/{art['id']}/thumb"

    r = await admin_client.put("/api/agents/hello-world/image", json={"artifact_id": None})
    assert r.status_code == 200, r.text
    assert r.json()["image_artifact_id"] is None and r.json()["face"]["image_url"] is None
    async with sf() as s:
        assert (await s.get(AgentDef, "hello-world")).image_artifact_id is None

    evs = [e["data"] for e in producer.envelopes
           if e["type"] == "artifacts.event" and e["data"]["event"] == "agent_image"]
    assert [(e["agent"], e["artifact"] and e["artifact"]["id"]) for e in evs] == [
        ("hello-world", art["id"]), ("hello-world", None)]
    # The picture is not a definition change: nothing lands in the change log.
    assert await versions_of(sf, "hello-world") == []


async def test_the_image_must_be_a_live_image(admin_client):
    doc = await _image(admin_client)
    r = await admin_client.post("/api/artifacts", json={"name": "n.txt", "text": "x"})
    assert r.status_code == 201
    r = await admin_client.put("/api/agents/hello-world/image",
                               json={"artifact_id": r.json()["id"]})
    assert r.status_code == 422, r.text
    gone = await _image(admin_client)
    assert (await admin_client.delete(f"/api/artifacts/{gone['id']}")).status_code == 200
    r = await admin_client.put("/api/agents/hello-world/image", json={"artifact_id": gone["id"]})
    assert r.status_code == 404, r.text
    r = await admin_client.put("/api/agents/hello-world/image", json={"artifact_id": "nope"})
    assert r.status_code == 404, r.text
    r = await admin_client.put("/api/agents/ghost/image", json={"artifact_id": doc["id"]})
    assert r.status_code == 404, r.text
    r = await admin_client.put("/api/agents/hello-world/image", json={})
    assert r.status_code == 422, r.text


async def test_document_scoped_image_cannot_become_a_global_agent_portrait(admin_client, sf):
    from agentplatform.db import Artifact
    art = await _image(admin_client)
    async with sf() as session:
        row = await session.get(Artifact, art['id'])
        row.ui_provenance = True
        row.ui_document_id = 'a' * 32
        await session.commit()
    response = await admin_client.put('/api/agents/hello-world/image',
        json={'artifact_id': art['id']})
    assert response.status_code == 404
    async with sf() as session:
        assert (await session.get(AgentDef, 'hello-world')).image_artifact_id is None


async def test_the_image_is_set_by_admin_editor_or_the_agent_itself(
        admin_client, token_client, sf, seed_agent, agent_store):
    from .test_relay_api import _human_token
    art = await _image(admin_client)
    body = {"artifact_id": art["id"]}
    # A different agent's run: 403. Its own run: 200. An editor: 200.
    other = await _run_headers(sf, seed_agent, agent_store, "news")
    r = await token_client.put("/api/agents/hello-world/image", json=body, headers=other)
    assert r.status_code == 403, r.text
    itself = await _run_headers(sf, seed_agent, agent_store, "hello-world")
    r = await token_client.put("/api/agents/hello-world/image", json=body, headers=itself)
    assert r.status_code == 200, r.text
    assert r.json()["image_artifact_id"] == art["id"]
    editor = await _run_headers(sf, seed_agent, agent_store, "ops", grants=(AGENTS_EDIT,))
    r = await token_client.put("/api/agents/hello-world/image", json={"artifact_id": None},
                               headers=editor)
    assert r.status_code == 200 and r.json()["image_artifact_id"] is None
    # Its own run, but no artifact grant: the picture lives behind the
    # artifacts door, and choosing one is a use of it.
    ungranted = await _run_headers(sf, seed_agent, agent_store, "hello-world",
                                   grants=("mcp__platform__relay",))
    r = await token_client.put("/api/agents/hello-world/image", json=body, headers=ungranted)
    assert r.status_code == 403, r.text
    # An agent token without a run cannot claim to be the agent.
    no_run = await bearer(sf, "hello-world", role="relay")
    r = await token_client.put("/api/agents/hello-world/image", json=body, headers=no_run)
    assert r.status_code == 403, r.text
    # A human below admin: 403; nobody: 401.
    reader = await _human_token(sf, "kyle", "operator")
    r = await token_client.put("/api/agents/hello-world/image", json=body, headers=reader)
    assert r.status_code == 403, r.text
    assert (await token_client.put("/api/agents/hello-world/image",
                                   json=body)).status_code == 401


async def test_a_rollback_keeps_the_image_and_no_snapshot_carries_it(admin_client, sf):
    await admin_client.put("/api/agents/hello-world",
                           json=a_def("hello-world", description="v1"))
    art = await _image(admin_client)
    r = await admin_client.put("/api/agents/hello-world/image", json={"artifact_id": art["id"]})
    assert r.status_code == 200, r.text
    await admin_client.put("/api/agents/hello-world",
                           json=a_def("hello-world", description="v2"))
    r = await admin_client.post("/api/agents/hello-world/rollback/1")
    assert r.status_code == 200, r.text
    assert r.json()["description"] == "v1"
    assert r.json()["image_artifact_id"] == art["id"]
    async with sf() as s:
        assert (await s.get(AgentDef, "hello-world")).image_artifact_id == art["id"]
    for v in await versions_of(sf, "hello-world"):
        assert "image_artifact_id" not in v.snapshot and "face" not in v.snapshot


async def test_a_definition_put_echoes_the_picture_but_cannot_move_it(admin_client, sf):
    """The editor and the `agents_edit` tool PUT back what they GET, so the
    read-only fields must be tolerated on the way in — and must be ONLY
    tolerated: the image route is the one way to change the picture."""
    art = await _image(admin_client)
    await admin_client.put("/api/agents/hello-world/image", json={"artifact_id": art["id"]})
    current = (await admin_client.get("/api/agents/hello-world")).json()
    r = await admin_client.put("/api/agents/hello-world", json=current)
    assert r.status_code == 200, r.text
    assert await versions_of(sf, "hello-world") == []
    r = await admin_client.put("/api/agents/hello-world", json={
        **current, "description": "renamed", "image_artifact_id": "f" * 32,
        "face": {"emoji": "🦊", "hue": 1, "image_url": "/nope"}})
    assert r.status_code == 200, r.text
    assert r.json()["description"] == "renamed"
    assert r.json()["image_artifact_id"] == art["id"]
    assert r.json()["face"]["image_url"] == f"/api/artifacts/{art['id']}/thumb"
    async with sf() as s:
        assert (await s.get(AgentDef, "hello-world")).image_artifact_id == art["id"]
    (v,) = await versions_of(sf, "hello-world")
    assert "image_artifact_id" not in v.snapshot and "face" not in v.snapshot


async def test_deleting_the_artifact_undresses_the_agent(admin_client, sf, seed_agent,
                                                          agent_store, producer):
    """A face must never point at a thumb that 404s: the store's soft delete
    clears every agent wearing the artifact and says so, once per agent."""
    from agentplatform.relay_store import faces_for
    await seed_agent("news")
    await agent_store.reload()
    art = await _image(admin_client)
    for name in ("hello-world", "news"):
        r = await admin_client.put(f"/api/agents/{name}/image", json={"artifact_id": art["id"]})
        assert r.status_code == 200, r.text
    other = await _image(admin_client)
    before = len(producer.envelopes)
    assert (await admin_client.delete(f"/api/artifacts/{art['id']}")).status_code == 200
    for name in ("hello-world", "news"):
        assert (await admin_client.get(f"/api/agents/{name}")).json()["image_artifact_id"] is None
    async with sf() as s:
        faces = await faces_for(s, {"hello-world", "news"})
    assert {f["image_url"] for f in faces.values()} == {None}
    clears = [e["data"] for e in producer.envelopes[before:]
              if e["type"] == "artifacts.event" and e["data"]["event"] == "agent_image"]
    assert sorted((c["agent"], c["artifact"]) for c in clears) == [
        ("hello-world", None), ("news", None)]
    # An unrelated artifact's deletion clears nobody.
    r = await admin_client.put("/api/agents/news/image", json={"artifact_id": other["id"]})
    third = await _image(admin_client)
    before = len(producer.envelopes)
    assert (await admin_client.delete(f"/api/artifacts/{third['id']}")).status_code == 200
    assert (await admin_client.get("/api/agents/news")).json()["image_artifact_id"] == other["id"]
    assert not [e for e in producer.envelopes[before:] if e["data"].get("event") == "agent_image"]


# --- the Workbench fields (docs/design/24) ------------------------------------

async def test_the_path_policy_is_a_grant(client, sf, seed_agent, agent_store):
    """Where an agent may LAND without review, and whether it may delete a
    test, are what it may DO — `agents_edit` cannot widen either; the quota
    thresholds are how it behaves, so the same token may set those."""
    await seed_agent("editor", platform_tools=[AGENTS_EDIT])
    await agent_store.reload()
    h = await bearer(sf, "editor")
    for field, value in (("push_path_globs", ["services/backend/tests/**"]),
                         ("may_delete_tests", True)):
        r = await client.put("/api/agents/hello-world",
                             json=a_def("hello-world", **{field: value}), headers=h)
        assert r.status_code == 403 and field in r.json()["detail"], field
    r = await client.put("/api/agents/hello-world",
                         json=a_def("hello-world", quota_5h_max_pct=60,
                                    quota_7d_max_pct=30), headers=h)
    assert r.status_code == 200, r.text
    assert (r.json()["quota_5h_max_pct"], r.json()["quota_7d_max_pct"]) == (60, 30)
    async with sf() as s:
        row = await s.get(AgentDef, "hello-world")
        assert row.push_path_globs == [] and row.may_delete_tests is False


async def test_the_admin_sets_the_path_policy(admin_client, seed_agent):
    r = await admin_client.put("/api/agents/hello-world", json=a_def(
        "hello-world", role="dev", push_path_globs=["services/backend/tests/**"],
        may_delete_tests=True))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["role"] == "dev"
    assert body["push_path_globs"] == ["services/backend/tests/**"]
    assert body["may_delete_tests"] is True
    r = await admin_client.get("/api/agents/hello-world")
    assert r.json()["push_path_globs"] == ["services/backend/tests/**"]


async def test_a_glob_that_escapes_the_checkout_is_refused(admin_client, seed_agent):
    for bad in (["../x"], ["/abs"], ["a/../b"]):
        r = await admin_client.put("/api/agents/hello-world",
                                   json=a_def("hello-world", push_path_globs=bad))
        assert r.status_code == 422, (bad, r.text)
    for bad in ({"quota_5h_max_pct": 101}, {"quota_7d_max_pct": -1},
                {"quota_5h_max_pct": True}, {"quota_7d_max_pct": "55"}):
        r = await admin_client.put("/api/agents/hello-world",
                                   json=a_def("hello-world", **bad))
        assert r.status_code == 422, (bad, r.text)
