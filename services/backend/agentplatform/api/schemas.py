"""Response models for the REST API.

These exist so the OpenAPI spec carries response schemas, which is what lets the
SDK (`sdk/`) be *generated* from the spec with typed return values rather than
hand-maintained. FastAPI serializes each handler's return **through** its
`response_model`, so every field a handler returns MUST be declared here or it
is silently dropped from the response — the backend test-suite asserts on these
fields and is the guard against that.

Loose/dynamic payloads (raw transcript frames, upstream GitHub merge results)
are intentionally left unmodeled at the call site (return `dict`/`list`) — they
generate as untyped, which is honest for genuinely free-form data.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, model_validator

from agentplatform import agentdefs, webhooksecrets


# --- shared action results ---------------------------------------------------

class Ok(BaseModel):
    ok: bool = True


class OkId(Ok):
    id: str


class OkIdState(Ok):
    id: str
    state: str


class PruneResult(Ok):
    deleted: int


# --- agents (docs/design/15) --------------------------------------------------
# An agent definition is a row, and these are its shapes at the API edge. They
# mirror `agentdefs.DEF_FIELDS` field for field (a test pins that) instead of
# reusing `AgentDefModel`, because the edge needs two things the domain model
# must not have:
#
#   INPUTS reject unknown fields — a typo'd field has to 422, not silently
#   no-op on a full-replacement PUT;
#   OUTPUTS carry no validators — a QUARANTINED row (one that stopped
#   validating) must still render, because reading it is how you fix it.
#
# The nested entrypoint shapes are the exception: the input ones subclass the
# domain models so the cron/timezone validation is written once, while the
# output ones are plain mirrors for the same
# a-broken-row-must-still-be-readable reason.

class CronEntryIn(agentdefs.CronEntry):
    model_config = ConfigDict(extra="forbid")


class WebhookEntryIn(agentdefs.WebhookEntry):
    model_config = ConfigDict(extra="forbid")
    # DERIVED, and declared here only so it can be sent back. The editor works
    # read-modify-write: it GETs a definition (whose webhook entries carry
    # `secret_set`) and PUTs it whole, and `extra="forbid"` would 422 the
    # round trip. `AgentDefModel` — the domain model the stored value is built
    # from — does not have the field, so it is dropped on the way to the
    # column: what the UI echoes back can never become part of the definition.
    # Never an input in the real sense; the secret endpoints are the only way
    # to change what it reports.
    secret_set: bool = False


class EntrypointsIn(agentdefs.EntrypointsModel):
    model_config = ConfigDict(extra="forbid")
    crons: list[CronEntryIn] = []
    webhooks: list[WebhookEntryIn] = []


class AgentDefIn(BaseModel):
    """A complete agent definition on the wire. PUT replaces the whole
    definition, so an omitted field RESETS to the default shown here rather
    than keeping whatever the row had."""
    model_config = ConfigDict(extra="forbid")

    # The two read-only fields every GET carries (`AgentDefOut`) — the picture
    # and its face (docs/design/23) — are discarded here, before validation,
    # for `WebhookEntryIn.secret_set`'s reason: the editor and the `agents_edit`
    # tool PUT back what they GET, and `extra="forbid"` would 422 the round
    # trip. Discarded rather than declared, so they are not fields of the
    # input at all (a test pins `AgentDefIn` to DEF_FIELDS): the image route
    # is the only way to change the picture, and nothing echoed here can reach
    # the column or a snapshot.
    #
    # `version` is read-only too, but it is not thrown away: it is the change-
    # log version the caller read, so the update route can refuse a save made
    # from a copy that has since been superseded (a stale whole-definition PUT
    # silently dropped Olu's Sunday cron on 2026-12-03, OPS-73). A caller that
    # sends no version is not checked, for older clients.
    _base_version: int | None = PrivateAttr(default=None)

    @model_validator(mode="wrap")
    @classmethod
    def _drop_read_only(cls, data, handler):
        base = None
        if isinstance(data, dict):
            base = data.get("version")
            data = {k: v for k, v in data.items()
                    if k not in ("image_artifact_id", "face", "system_source", "system_revision", "version")}
        model = handler(data)
        model._base_version = base if isinstance(base, int) and not isinstance(base, bool) else None
        return model

    # Ignored on update: the path identifies the agent, so a payload can never
    # rename or retarget one.
    name: str = ""
    prompt: str = ""
    description: str = ""
    agent_type: str = "worker"
    runtime: str = "claude"
    model: str = ""
    backup_runtime: str | None = None
    backup_model: str = ""
    role: str = "operator"
    system: bool = False
    responds_to_all: bool = True
    can_invoke: bool = False
    accept_scheduled_tasks: bool = True
    concurrency: int = 1
    timeout_seconds: int = 1800
    result_topic: str = ""
    transcript_retention_days: int | None = None
    harness_tools: list[str] = []
    platform_tools: list[str] = []
    external_observer: bool = False
    discord_identity_id: str | None = None
    skills: list[str] = []
    secrets: list[str] = []
    entrypoints: EntrypointsIn = EntrypointsIn()
    enabled: bool = True
    # The Workbench (docs/design/24): the two path-policy grants, then the
    # two quota thresholds. Bounds live on `AgentDefModel`, which every write
    # goes through; here the shape only — strict, so `true` and "55" are 422
    # here rather than 1 and 55 there.
    push_path_globs: list[str] = []
    may_delete_tests: bool = False
    quota_5h_max_pct: int = Field(default=80, strict=True)
    quota_7d_max_pct: int = Field(default=50, strict=True)


class AgentCreateIn(AgentDefIn):
    """Create/import payload — same definition, but the name is the one thing
    that cannot be defaulted, plus the one knob that is about the write rather
    than about the agent."""
    name: str
    # The Relay default grant (docs/design/19), tri-state and deliberately NOT
    # part of the definition: None follows `settings.relay_default_grant`,
    # False is the explicit opt-out, True asks for the grant whatever the
    # setting says. A field rather than a sentinel value inside
    # `platform_tools`, because "do not give me the platform default" is not
    # something an empty list can say — an empty list is also what a caller
    # who simply wants no grants of their own sends. Absent from AgentDefIn:
    # a PUT already replaces `platform_tools` wholesale, so removing the grant
    # there is just sending the list without it.
    relay: bool | None = None
    # The Tickets default grant (docs/design/20), the same tri-state for the
    # same reason: an operator may want the messenger without the work tracker,
    # and one knob could not say so.
    tasks: bool | None = None
    tickets: bool | None = None
    # The Wiki default grant (docs/design/21), the third of the same shape.
    wiki: bool | None = None
    # The usage-reading default grant (docs/design/22), the fourth. Named for
    # the tool's last segment like its siblings (`agents._knob`), which is why
    # this one reads as a verb: the tool is `get_quota_usage`.
    get_quota_usage: bool | None = None
    # The artifacts default grant (docs/design/23), the fifth. `image_gen` has
    # no knob: it is granted on purpose, never by default.
    artifacts: bool | None = None
    agent_self: bool | None = None
    # Private, agent-namespaced memory is on by default. False opts out at
    # creation; a later PUT can remove the grant from platform_tools.
    memory: bool | None = None


class AgentImageIn(BaseModel):
    """`PUT /api/agents/{name}/image` (docs/design/23): the picture's artifact,
    or null to take it off. The key is required so an empty body is a 422 and
    not a silent clear."""
    model_config = ConfigDict(extra="forbid")
    artifact_id: str | None


class AgentDefOut(BaseModel):
    """An agent definition as the API returns it."""
    name: str
    prompt: str = ""
    description: str = ""
    agent_type: str = "worker"
    runtime: str = "claude"
    model: str = ""
    backup_runtime: str | None = None
    backup_model: str = ""
    role: str = "operator"
    system: bool = False
    responds_to_all: bool = True
    can_invoke: bool = False
    accept_scheduled_tasks: bool = True
    concurrency: int = 1
    timeout_seconds: int = 1800
    result_topic: str = ""
    transcript_retention_days: int | None = None
    harness_tools: list[str] = []
    platform_tools: list[str] = []
    external_observer: bool = False
    discord_identity_id: str | None = None
    skills: list[str] = []
    secrets: list[str] = []
    # The column verbatim, NOT a typed mirror. Tolerance on the way out is only
    # worth anything if it goes all the way down: a row whose entrypoints blob
    # has the wrong SHAPE (raw SQL, a foreign dump, a bad migration) would 500
    # the very GET you need to see the damage, and the editor's PUT — which
    # replaces the blob wholesale — is exactly the repair. The write side is
    # still strict: `AgentDefIn.entrypoints` is the validated shape.
    entrypoints: dict = {}
    enabled: bool = True
    push_path_globs: list[str] = []
    may_delete_tests: bool = False
    quota_5h_max_pct: int = 80
    quota_7d_max_pct: int = 50
    # The agent's picture (docs/design/23) and the face it makes: OUTSIDE the
    # definition (never in `AgentDefIn`, never in a snapshot), carried on every
    # read so the Agents pages need no second fetch. `face` is what every other
    # consumer of an agent's face gets — the same `faces_for`, so an agent
    # looks the same on its own page as it does in a room.
    system_source: str | None = None
    system_revision: str | None = None
    image_artifact_id: str | None = None
    face: RelayFace
    # The newest change-log version on a single-agent read or write; send it
    # back on PUT to have a save from a stale copy refused with 409. Listings
    # leave it null.
    version: int | None = None


class AgentSummary(AgentDefOut):
    """A listing row: the stored definition plus the readiness only the
    platform can derive — deliberately not columns, because they are computed
    from secrets and validation, not declared."""
    quarantined: bool = False
    error: str | None = None
    # Blocked — unmet required secret dependency (docs/design/10). Recoverable
    # by fixing the SECRET; quarantined is recoverable by fixing the agent.
    blocked: bool = False
    blocked_reason: str | None = None
    # Pre-rendered cron summary for the listing (the entrypoints carry the raw
    # expressions).
    schedule: str = ""


class AgentVersionRow(BaseModel):
    """One entry of the append-only change log, without its snapshot."""
    version: int
    changed_by: str
    changed_via: str
    created_at: str | None


class AgentVersionDetail(AgentVersionRow):
    # The whole definition as it stood — what a rollback re-applies.
    snapshot: dict


class AgentImportResult(BaseModel):
    name: str
    status: str          # created | updated | unchanged


class WebhookSecretIn(BaseModel):
    """Setting/rotating one webhook's shared secret (docs/design/16). Its own
    endpoint rather than a definition field, because the value must never take
    the definition's path through `agent_versions`. Write-only: no response
    model carries it back, and nothing reads it out again."""
    model_config = ConfigDict(extra="forbid")
    # Bounded at the edge rather than in the handler so the limits reach the
    # OpenAPI spec, and through it the generated SDK — a caller shouldn't have
    # to POST a bad secret to discover the range.
    secret: str = Field(min_length=webhooksecrets.MIN_SECRET_LENGTH,
                        max_length=webhooksecrets.MAX_SECRET_LENGTH)


class WebhookSecretState(Ok):
    """What a secret write reports: the path it touched and whether one is now
    set. Never the secret."""
    agent: str
    path: str
    secret_set: bool


class ModelOption(BaseModel):
    id: str
    label: str


class AgentModels(BaseModel):
    models: list[ModelOption]
    codex_models: list[ModelOption] = []


class PrRef(BaseModel):
    number: int
    url: str


class EditResult(BaseModel):
    tier: int
    branch: str | None
    sha: str | None
    changes: list[str]
    pr: PrRef | None


class EditDispatch(BaseModel):
    id: str
    state: str
    target_agent: str


# --- runs --------------------------------------------------------------------

class RunSummary(BaseModel):
    id: str
    agent: str
    state: str
    trigger: str
    created_at: str | None
    summary: str | None
    tags: list[str]
    # The ticket this run was summoned from (docs/design/20), so a run always
    # points back at what asked for it. Null for every other trigger.
    ticket_id: str | None = None
    task_id: str | None = None
    team_id: str | None = None
    project_id: str | None = None


class RunDetail(RunSummary):
    team_name: str | None = None
    project_name: str | None = None
    prompt: str
    exit_code: int | None
    error: str | None
    tokens_in: int
    tokens_out: int
    tool_calls: int
    secrets_granted: list[str]
    permission_denials: list[dict]
    # OPS-62: when the API first refused this run's credential while it was
    # live, and why. Null for a run that kept its authority to the end.
    authority_lost_at: str | None = None
    authority_lost_reason: str | None = None
    parent_run_id: str | None
    depth: int
    requested_by: str
    initiated_by: str | None = None
    runtime: str = ""
    fallback_used: bool = False
    fallback_reason: str | None = None
    requested_model: str = ""
    model: str = ""
    agent_version: int | None = None
    started_at: str | None
    finished_at: str | None


class RunAccepted(BaseModel):
    id: str
    state: str


# --- api keys ----------------------------------------------------------------

class ApiKeyView(BaseModel):
    id: str
    name: str
    role: str
    agent: str | None
    managed: bool = False
    prefix: str
    created_at: datetime | None
    revoked_at: datetime | None


class ApiKeyCreated(ApiKeyView):
    token: str


# --- apps --------------------------------------------------------------------

class AppView(BaseModel):
    name: str
    display_name: str
    description: str
    icon: str
    source_app: str | None = None
    ui: bool
    api: bool
    postgres: bool
    kafka_topics: list[str]
    redis: bool
    agent_key_role: str | None
    error: str | None
    # Deployment ap-app-<name> readiness; None = unknown (no k8s / not deployed)
    ready: bool | None
    ready_replicas: int


# --- audit -------------------------------------------------------------------

class SecretAccessView(BaseModel):
    id: str
    run_id: str
    agent: str
    secret: str
    granted_at: str | None


# --- conversations -----------------------------------------------------------

class Connector(BaseModel):
    name: str
    kind: str
    implemented: bool
    secrets: list[str]
    description: str


class ConversationView(BaseModel):
    id: str
    connector: str
    external_ref: str | None
    agent: str
    title: str
    status: str
    created_at: str | None
    updated_at: str | None


class ConversationTurn(BaseModel):
    run_id: str
    user_message: str | None
    result: str | None
    state: str
    sender: str = "unknown"
    created_at: str | None


class ConversationDetail(ConversationView):
    turns: list[ConversationTurn]


class MessageAccepted(BaseModel):
    run_id: str


# --- dlq ---------------------------------------------------------------------

class DlqEntry(BaseModel):
    id: str
    agent: str
    trigger: str
    error: str | None
    created_at: str | None
    finished_at: str | None


# --- health ------------------------------------------------------------------

class Backlog(BaseModel):
    queued: int
    active: int
    dlq: int


class KafkaHealth(BaseModel):
    reachable: bool
    topics: list[str]
    missing_topics: list[str]
    lag: int | None
    error: str | None
    backlog: Backlog


class ToolAuditView(BaseModel):
    id: str
    ts: str | None
    run_id: str | None
    agent: str
    initiated_by: str | None
    tool: str
    # The verb of a multi-action tool, when the broker named one. Nullable and
    # required, like `run_id` beside it: the route always answers the field, and
    # what varies is whether the call had a verb.
    action: str | None
    args_digest: str
    decision: str
    latency_ms: int
    result_bytes: int


class ToolDenialSample(BaseModel):
    ts: str | None
    agent: str
    run_id: str | None
    action: str | None
    decision: str


class ToolMetrics(BaseModel):
    tool: str
    calls: int
    denials: int
    errors: int
    avg_latency_ms: float
    recent_denials: list[ToolDenialSample] = Field(default_factory=list)
    # The tools that change what an agent is or may do (agents_edit,
    # agents_grant, agent_self): the newest calls of any outcome, so a reader
    # can tell who changed a definition and whether it was a read or a write.
    recent_calls: list[ToolDenialSample] = Field(default_factory=list)


# --- help --------------------------------------------------------------------

class HelpTopic(BaseModel):
    slug: str
    title: str


class HelpTopicDetail(HelpTopic):
    markdown: str     # the docs/building-blocks page, verbatim


class ToolHelp(BaseModel):
    name: str
    kind: str         # claude | platform
    category: str     # product grouping; does not confer authority
    description: str
    # Always denied outside Workbench runs (trifecta break) — checking it on a
    # standard agent does nothing.
    sensitive: bool
    # Friendlier label for pickers/Help when the harness-fixed id is awkward
    # (e.g. TodoWrite → "Todo"). The id in `name` is what manifests declare.
    display_name: str | None = None
    # Usable only by a `role: dev` run (docs/design/25): the runner filters it
    # out for everyone else, so a picker shows it with a note, not an error.
    dev_only: bool = False


# --- integrations ------------------------------------------------------------

class Integration(BaseModel):
    name: str
    kind: str
    secrets: list[str]
    configured: bool
    status: str
    detail: str


# --- jobs --------------------------------------------------------------------

class JobView(BaseModel):
    id: str
    name: str
    # Exactly one of these is set: a job either runs an agent or posts into a
    # Relay channel (docs/design/19). `agent` stays first and keeps its name —
    # every existing caller reads it, and a relay job simply has none.
    agent: str | None
    relay_channel: str | None = None
    cron: str
    timezone: str = ""          # IANA zone the cron is read in; empty = UTC
    prompt: str
    memory_query: str | None = None
    model: str = ""
    run_when: str = "always"
    enabled: bool
    last_fire: str | None
    next_fire: str | None
    skip_reason: str | None = None
    skipped_at: str | None = None
    failure_streak: int = 0


class JobRunAccepted(BaseModel):
    """What Run Now created: a run id for an agent job, a MESSAGE id for a relay
    job. One field because the caller's next move is the same either way — show
    the thing it just started — and `relay_channel` says which kind it is."""
    id: str
    agent: str | None
    relay_channel: str | None = None


# --- maintenance -------------------------------------------------------------

class Retention(BaseModel):
    default_days: int
    per_agent_days: dict[str, int]


# --- memory ------------------------------------------------------------------

class MemoryView(BaseModel):
    id: str
    agent: str
    key: str | None
    content: str
    revision: str
    tags: list[str]
    team_id: str | None = None
    project_id: str | None = None
    created_at: str | None
    updated_at: str | None


# --- metrics -----------------------------------------------------------------

class _Agg(BaseModel):
    total: int
    by_state: dict[str, int]
    active: int
    succeeded: int
    success_rate: float | None
    tokens_in: int
    tokens_out: int
    tokens_cache_read: int
    tokens_cache_creation: int
    tool_calls: int
    avg_duration_seconds: float | None
    max_duration_seconds: float | None
    last_run_at: str | None


class BackupStatus(BaseModel):
    newest: str | None = None
    newest_age_hours: float | None = None
    newest_bytes: int | None = None
    previous_bytes: int | None = None
    uploaded_count: int = 0
    local_dump_age_hours: float | None = None
    failed_leftovers: list[str] = []
    stale: bool
    shrunk: bool
    stale_after_hours: int


class MetricsOverview(_Agg):
    runs_24h: int
    runs_7d: int
    dlq: int
    window: int
    backups: BackupStatus | None = None


class AgentMetrics(_Agg):
    enabled: bool = False
    agent: str
    failure_streak: int
    last_failed_at: str | None = None


class RunDurationPoint(BaseModel):
    run_id: str
    agent: str
    state: str
    finished_at: str
    seconds: float


class ModelUsage(BaseModel):
    model: str
    runs: int
    tokens_in: int
    tokens_out: int
    tokens_cache_read: int
    tokens_cache_creation: int


class SessionBlob(BaseModel):
    session_id: str
    blob_b64: str


# --- pull requests -----------------------------------------------------------

class PullRequest(BaseModel):
    number: int
    title: str
    url: str
    branch: str
    author: str
    created_at: str
    # The Workbench's chips (docs/design/24): the ticket parsed from a
    # `coder/<key>` or `qa/<key>` head, the agent from the PR body's platform
    # header, and whether GitHub holds an auto-merge request for it (None when
    # the PR object did not say).
    ticket_key: str | None = None
    agent: str | None = None
    auto_merge: bool | None = None


class WorkbenchPr(BaseModel):
    number: int
    url: str


class WorkbenchOpenPr(BaseModel):
    """Another open platform PR, as facts only: no title or body text."""
    number: int
    branch: str
    agent: str | None = None
    ticket_keys: list[str] = []
    files: list[str] = []
    more_files: int = 0


class WorkbenchView(BaseModel):
    """`GET /api/runs/{id}/workbench` (docs/design/24): the facts the runner's
    prepare step is built from. Nothing here is free text."""
    branch: str
    base: str
    remote_url: str | None = None
    ticket_key: str | None = None
    existing: bool
    open_pr: WorkbenchPr | None = None
    # Every other open coder/* and qa/* PR, so a run can see work that is
    # already waiting for review before it starts.
    open_prs: list[WorkbenchOpenPr] = []
    # Served on the run's first call only (the runner's prepare step); the
    # publish must present it in `X-AP-Publish-Nonce`.
    publish_nonce: str | None = None


class PublishIn(BaseModel):
    """What `services/runner/workbench.py::finalize` POSTs. `verify` and
    `notes_md` are untrusted: the route hands them to the publish service,
    which shape-checks the one and strips the other."""
    bundle_b64: str
    head_sha: str
    base_sha: str
    verify: dict | None = None
    notes_md: str = ""


class PublishOut(BaseModel):
    branch: str
    pr: WorkbenchPr | None = None
    paths: list[str]
    tests_removed: list[str]
    ticket_state: str | None = None
    auto_merge: bool = False
    verify_ok: bool | None = None
    warnings: list[str] = []


class PullRequestFile(BaseModel):
    filename: str
    status: str
    additions: int
    deletions: int
    patch: str | None


class MergeResult(BaseModel):
    merged: bool
    sha: str | None


class ChangeImpactItem(BaseModel):
    file: str
    block: str | None      # "agent: news" … ; None = outside the building blocks
    area: str              # definition | manifest | entrypoints | SKILL.md | declaration | path
    status: str
    additions: int
    deletions: int
    notable: list[str]     # config-meaningful +/- diff lines


class ChangeImpact(BaseModel):
    items: list[ChangeImpactItem]
    warnings: list[str]


class PrSummary(BaseModel):
    state: str            # ready | pending
    summary: str | None
    sha: str


class SyncStatus(BaseModel):
    # The synced checkout's HEAD — what the cluster is actually running.
    sha: str | None


# --- reports -----------------------------------------------------------------

class ReportTypeView(BaseModel):
    name: str
    description: str
    icon: str
    generator: str
    cadence: str
    retention_days: int
    error: str | None
    count: int
    latest_date: str | None


class ReportMeta(BaseModel):
    id: str
    type: str
    date: str             # YYYY-MM-DD
    time: str             # HH-MM, or "" for daily reports
    title: str
    meta: dict
    run_id: str | None
    created_at: str | None
    updated_at: str | None


class ReportDetail(ReportMeta):
    html: str             # the sanitized body fragment


class ReportSaved(BaseModel):
    id: str
    type: str
    date: str
    time: str
    replaced: bool        # true when this save updated an existing identity


class ChartSvg(BaseModel):
    svg: str


# --- relay (docs/design/19) ---------------------------------------------------
# A participant is a namespaced string (`agent:news`, `user:admin`,
# `discord:<id>`), never a foreign key — see `relay.participant_of`.

class RelayFace(BaseModel):
    """An agent's avatar: its own `AgentDef.icon` when set, else the
    deterministic fallback so `news` looks the same in every client forever.
    `image_url` is the agent's picture (docs/design/23) — the thumb route of
    its `image_artifact_id` — which a client shows over the emoji when set.
    Optional so every producer of a face keeps working; `faces_for` fills it."""
    emoji: str
    hue: int
    image_url: str | None = None


class RelayReactionView(BaseModel):
    emoji: str
    count: int
    mine: bool


class RelayLastMessage(BaseModel):
    id: str
    author: str
    body: str            # truncated — the rail shows a preview, not the message
    created_at: str | None


class RelayBindingView(BaseModel):
    """A room on another network that mirrors this channel (docs/design/19).
    `external_ref` is that network's own id for it — a Discord channel or
    thread snowflake — and is unique per connector platform-wide."""
    id: str
    connector: str       # discord | slack | telegram
    identity_id: str | None = None
    external_ref: str
    external_kind: str
    parent_external_ref: str | None = None
    display_name: str = ""
    external_url: str = ""
    status: str = "active"
    config: dict


class ChatIdentityView(BaseModel):
    owner_agent: str | None = None
    # The account's own user id on the provider, as its connector reports it.
    provider_user_id: str | None = None
    ownership_generation: int = 0
    connected: bool = False
    access_expires_at: datetime | None = None
    id: str
    connector: str
    display_name: str
    status: str
    secret_refs: dict[str, dict[str, str]]
    configured: bool
    bound_routes: int


class RelayBindingRef(BaseModel):
    """The cross-channel listing a connector reads at startup: which of its
    rooms map to which channel. The connector is the query, so it is not
    repeated on every row."""
    channel_id: str
    identity_id: str | None = None
    external_ref: str
    external_kind: str
    parent_external_ref: str | None = None
    display_name: str = ""
    external_url: str = ""
    status: str = "active"
    config: dict


class RelayChannel(BaseModel):
    id: str
    kind: str            # dm | channel | group
    home: str            # relay | external
    reply_mode: str      # linear | threaded
    dispatch_mode: str   # facade | mentions | default | watchers
    default_agent: str | None
    name: str | None     # slug, channels only
    # The room's display name: `#general` for a channel, the group's name, the
    # pair for a dm. `name` is the slug and is null off channels, so this is
    # what a rail can always show.
    title: str | None
    topic: str
    open: bool
    archived_at: str | None
    # The legacy single-agent field: set on DMs so /api/conversations keeps
    # working over the same row, null on channels and groups.
    agent: str | None
    # Explicit membership rows. An open channel has none by design (everyone is
    # a member), which is why `open` travels alongside rather than being
    # inferred from an empty list.
    participants: list[str]
    # Ticket-prefix ownership is independent of the Project grouping.
    ticket_prefix: str | None
    team_id: str | None = None
    project_id: str | None = None
    last_message: RelayLastMessage | None
    message_count: int
    # Messages newer than the caller's own last message here; 0 when they have
    # never spoken, so a room nobody has read does not shout.
    unread: int


class RelayChannelDetail(RelayChannel):
    faces: dict[str, RelayFace]
    # The bridges this room is mirrored to, so one fetch tells a client the
    # room is two-sided.
    bindings: list[RelayBindingView] = []
    # participant string -> the name that participant goes by on its own
    # network, for the ones whose string is an id rather than a name
    # (`discord:415…`). Absent for agents and principals.
    display_names: dict[str, str] = {}


class RelayMessage(BaseModel):
    id: str
    channel_id: str
    author: str
    kind: str            # text | system | event
    body: str
    card: dict | None
    reply_to: str | None
    thread_root: str | None
    run_id: str | None
    hop: int
    mentions: list[str]
    source_binding_id: str | None = None
    external_message_id: str | None = None
    created_at: str | None
    edited_at: str | None
    face: RelayFace | None
    reactions: list[RelayReactionView] = []


class RelayPresence(BaseModel):
    agent: str
    state: str                  # idle | thinking | quarantined | disabled
    thinking_in: list[str]      # channel ids of its active runs
    face: RelayFace


class RelayBudget(BaseModel):
    channel_per_hour: int
    global_per_hour: int
    global_used_last_hour: int


class RelaySettings(BaseModel):
    """What the running platform is actually enforcing (docs/design/19).

    READ-ONLY, and here rather than behind a settings endpoint because these
    are environment settings: `Settings` is a pydantic-settings object read
    from AP_* at boot, with no runtime-mutation mechanism anywhere in the API
    to hang a toggle off. Reporting them beside the counters they govern at
    least means an operator reading "suppressed_24h: 40" can see the budget
    that suppressed them without going to read the Helm values."""
    default_grant: bool
    max_hops: int
    channel_per_hour: int
    global_per_hour: int
    cooldown_seconds: int
    context_messages: int


class RelayStats(BaseModel):
    messages_24h: int
    agent_messages_24h: int
    invocations_24h: int
    # Mentions that went UNANSWERED — the hop cap, the hourly budget, an agent
    # that is not in the room. Deliberately not every suppression: a coalesced
    # wake and a DM turn the facade owns are the guards working, and counting
    # them here is what makes a healthy room look like a broken one.
    suppressed_24h: int
    # Every suppression reason of the last day, zero-filled for the ones the
    # router knows about, so a reader can see WHY beside the headline.
    suppressed_by_reason: dict[str, int]
    budget: RelayBudget
    settings: RelaySettings


class RelayChannelIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: str = "channel"
    name: str | None = Field(default=None, max_length=64)
    topic: str = Field(default="", max_length=256)
    # Channels only, and only meaningful there: a dm/group is closed by
    # definition. None = the kind's default (open for a channel).
    open: bool | None = None
    # A room, not a mailing list: the cap is what stops one request writing
    # unbounded membership rows.
    participants: list[str] = Field(default=[], max_length=64)


class RelayChannelPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, max_length=64)
    topic: str | None = Field(default=None, max_length=256)
    archived: bool | None = None
    reply_mode: Literal["linear", "threaded"] | None = None
    # Making a channel a project (docs/design/20): 2-6 uppercase letters,
    # unique among channels, and only until the first ticket is filed under it.
    # Null is "unchanged" like every other field here — a project that has
    # issued keys cannot un-become one, because those keys are forever.
    ticket_prefix: str | None = Field(default=None, max_length=8)


class RelayMessageIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # No author field, deliberately: authorship comes from the token.
    body: str = Field(min_length=1, max_length=64000)
    reply_to: str | None = None


RELAY_NOTIFY_MAX = 2000


class RelayNotifyIn(BaseModel):
    """A system row from something that is not a participant (docs/design/25):
    an app key announcing what it recorded. `channel` is a name, `#name` or an
    id; the text is flattened to one line and mentions in it summon nobody."""
    model_config = ConfigDict(extra="forbid")
    channel: str = Field(min_length=1, max_length=200)
    text: str = Field(min_length=1, max_length=RELAY_NOTIFY_MAX)


class RelayReactionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # A glyph, not a string: the value is stored as given and echoed to every
    # viewer of the room, in the message payload and in the SSE frame, so what
    # this accepts is what a reaction pill eventually holds. Whitespace and
    # control characters are not glyphs, and `<`/`>`/`&` are refused here so no
    # client's rendering choice can turn a reaction into markup. The length is
    # in code points and one emoji is many of them — a skin-toned family of
    # four is eleven — so the cap is sixteen, which holds every compound
    # sequence a keyboard offers and still nothing anybody would call a word.
    emoji: str = Field(min_length=1, max_length=16,
                       pattern=r"^[^\s<>&\x00-\x1f\x7f]{1,16}$")


class RoomWatchersIn(BaseModel):
    """The room's complete, ordered watcher list (docs/design/41). Empty
    restores mention-only dispatch."""
    model_config = ConfigDict(extra="forbid")
    agents: list[str] = Field(default_factory=list, max_length=5)
    # Conversation settings (§11). Omitted = unchanged.
    conversation: bool | None = None
    turn_cap: int | None = Field(default=None, ge=1, le=5000)
    turns_per_hour: int | None = Field(default=None, ge=1, le=1000)


class RoomWatchersView(BaseModel):
    channel_id: str
    dispatch_mode: str
    agents: list[str]
    conversation: bool = False
    turn_cap: int = 500
    turns_per_hour: int = 12
    warnings: list[str] = []


class WatchTurnView(BaseModel):
    position: int
    pass_no: int = 0
    agent: str
    state: str
    outcome: str
    reason: str
    run_id: str | None
    delivery_id: str | None
    started_at: str | None
    finished_at: str | None


class WatchRoundView(BaseModel):
    round_id: str
    state: str
    anchor_message_id: str
    last_message_id: str
    created_at: str
    closed_at: str | None
    turns: list[WatchTurnView]


class RelayBindingIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    connector: str = Field(max_length=32)
    identity_id: str | None = Field(default=None, max_length=64)
    external_ref: str = Field(min_length=1, max_length=256)
    external_kind: str = Field(default="channel", max_length=24)
    parent_external_ref: str | None = Field(default=None, max_length=256)
    display_name: str = Field(default="", max_length=256)
    external_url: str = Field(default="", max_length=1024)
    # Connector-specific detail (a guild id, a webhook name). Opaque here: the
    # platform never interprets it, the bridge does.
    config: dict = {}


class RelayDmIn(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    # `with` is a keyword, so the wire name and the field name differ here.
    with_: str = Field(alias="with", min_length=3, max_length=128)


# --- tickets (docs/design/20) -------------------------------------------------
# A ticket is a row with a state AND a Relay thread, so these models are the
# row: the thread is read through Relay's own message endpoints. Participants
# are the same namespaced strings Relay uses, and a face is only ever resolved
# for an agent — a human participant may live outside this platform, so there
# is nothing to look its avatar up in.

class TicketView(BaseModel):
    id: str
    key: str                     # 'OPS-12', stable for the life of the ticket
    channel_id: str              # the project
    title: str
    body: str
    state: str                   # open|in_progress|blocked|review|done|cancelled
    priority: str                # p0|p1|p2|p3
    assignee: str | None
    reporter: str
    labels: list[str]
    parent_id: str | None
    due_at: str | None
    # The run that opened it (agents only) and the event card in the channel,
    # which is also the root of the ticket's thread.
    run_id: str | None
    root_message_id: str | None
    created_at: str | None
    updated_at: str | None
    # Distinct from updated_at: a comment is activity but not an edit, and
    # `stale` below is read off this one.
    last_activity_at: str | None
    closed_at: str | None
    # Attached by the API, not stored: the board draws faces without a second
    # call, and a card badges itself as stale without knowing the setting.
    assignee_face: RelayFace | None = None
    reporter_face: RelayFace | None = None
    stale: bool = False


class TicketEventView(BaseModel):
    id: str
    ticket_id: str
    actor: str
    kind: str                    # created|moved|assigned|edited|commented|reopened
    from_value: str | None
    to_value: str | None
    reason: str | None
    # The Relay message this change produced — the system row, or the comment.
    message_id: str | None
    run_id: str | None
    created_at: str | None
    actor_face: RelayFace | None = None


class TicketRunRef(BaseModel):
    """A run that was summoned from this ticket's thread."""
    id: str
    agent: str
    state: str
    trigger: str
    created_at: str | None


class TicketThinking(BaseModel):
    """The run working on this ticket right now, if there is one. Derived from
    the runs, never stored, exactly as Relay's presence is."""
    run_id: str
    agent: str


class TicketDetail(BaseModel):
    ticket: TicketView
    # The opening event plus the newest rest; older edits beyond the page are
    # counted here rather than shipped.
    events: list[TicketEventView]
    events_omitted: int = 0
    # The card in the channel: the client reads the discussion by asking Relay
    # for this thread, rather than having the messages duplicated here.
    root_message_id: str | None
    runs: list[TicketRunRef]
    thinking: TicketThinking | None


class TicketProject(BaseModel):
    """A Relay channel that has a prefix, with the two counts a project picker
    shows."""
    id: str
    name: str | None
    title: str | None
    prefix: str
    open: int
    in_progress: int


class TicketActorCount(BaseModel):
    """One row of the board's "Today" strip: who moved how much."""
    actor: str
    label: str                   # the actor as a room says it (`news`)
    count: int
    face: RelayFace | None = None


class TicketAgentBudget(BaseModel):
    agent: str
    used: int                    # tickets opened in the trailing hour
    left: int
    face: RelayFace | None = None


class TicketBudgetView(BaseModel):
    creates_per_hour: int
    stale_days: int
    # Only the agents that have actually opened something this hour, busiest
    # first: a list of every agent at zero would say nothing.
    agents: list[TicketAgentBudget] = []


class TicketStats(BaseModel):
    open: int
    in_progress: int
    blocked: int
    review: int
    done_24h: int
    moved_24h: list[TicketActorCount]
    # Both computed, never stored: in-progress work nobody has touched for
    # `stale_days`, and open work assigned to an agent that is disabled or gone.
    stale: int
    orphaned: int
    budget: TicketBudgetView


class TicketIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # A channel id or a `#name`. Not optional: a ticket without a project has
    # no key, no card and nowhere to be discussed.
    channel: str = Field(min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=256)
    body: str = Field(default="", max_length=16000)
    # No `reporter`: authorship comes from the token, and `extra="forbid"`
    # makes asking for one a 422 rather than a field quietly ignored.
    assignee: str | None = Field(default=None, max_length=128)
    priority: str = "p2"
    labels: list[str] = Field(default=[], max_length=32)
    parent: str | None = Field(default=None, max_length=64)   # a key or an id
    due_at: datetime | None = None
    # Whether an agent assignee is actually summoned. The ticket is assigned
    # either way (docs/design/20).
    notify: bool = True


class TicketPatch(BaseModel):
    """The editable fields. Every one is nullable AND defaulted, so "clear the
    due date" and "leave it alone" are told apart by which keys the caller
    actually sent (`model_fields_set`), not by the value."""
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, max_length=256)
    body: str | None = Field(default=None, max_length=16000)
    priority: str | None = None
    labels: list[str] | None = Field(default=None, max_length=32)
    parent: str | None = Field(default=None, max_length=64)
    due_at: datetime | None = None
    reason: str | None = Field(default=None, max_length=1000)


class TicketMoveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: str = Field(min_length=1, max_length=16)
    reason: str | None = Field(default=None, max_length=1000)


class TicketAssignIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Required but nullable: `null` is the unassign, and leaving the field out
    # is a request that says nothing.
    to: str | None = Field(max_length=128)
    reason: str | None = Field(default=None, max_length=1000)
    notify: bool = True


class TicketCommentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # No author field, deliberately: the same rule as a Relay message.
    body: str = Field(min_length=1, max_length=64000)


# --- wiki (docs/design/21) ----------------------------------------------------
# A page is a row plus the history that proves who said it. Authors are the same
# namespaced participant strings Relay uses, so a face is resolved for an agent
# and is null for anybody else. Nothing here is room-scoped: a page belongs to
# the platform, and `#wiki` is only where its diff cards are narrated.

class WikiPageView(BaseModel):
    id: str
    slug: str                    # the URL and the `[[link]]` target
    title: str
    body: str
    summary: str                 # the first paragraph, recomputed on every write
    tags: list[str]
    version: int
    created_by: str
    updated_by: str
    # The memory this page was promoted from, if it was (docs/design/21).
    source_memory_id: str | None
    # The page this one is filed under; None at the top level.
    parent_id: str | None = None
    created_at: str | None
    updated_at: str | None
    archived_at: str | None
    # Attached by the API, never stored — the same seam as a ticket's faces.
    updated_by_face: RelayFace | None = None


class WikiPageRef(BaseModel):
    """A page named from somewhere else: a backlink in the sidebar, a step in
    the breadcrumb, a child at the foot of the page."""
    slug: str
    title: str


class WikiCitation(BaseModel):
    """One room message that pointed at this page with a `[[slug]]`. Only ever
    from a room the reader may see: the page is the platform's, the conversation
    about it is still Relay's."""
    message_id: str
    channel_id: str
    author: str
    created_at: str | None


class WikiCitations(BaseModel):
    count: int
    # Whether the scan behind `count` hit its limit, which makes the count a
    # floor rather than a total ("cited in 200+ messages").
    count_capped: bool = False
    # The last three, newest first: a link back into the conversation, not a
    # second copy of it.
    last: list[WikiCitation] = []


class WikiPageDetail(BaseModel):
    page: WikiPageView
    backlinks: list[WikiPageRef]
    cited_in: WikiCitations
    # The pages above this one, top level first: the breadcrumb.
    ancestors: list[WikiPageRef] = []
    # The live pages filed directly under it, by title: what the page lists
    # at its foot.
    children: list[WikiPageRef] = []


class WikiVersionView(BaseModel):
    id: str
    page_id: str
    version: int
    title: str
    body: str                    # the FULL body: diffs are computed on read
    author: str
    run_id: str | None           # the run that wrote it (agents only)
    reason: str
    created_at: str | None
    author_face: RelayFace | None = None


class WikiHistoryRow(BaseModel):
    """One line of the history drawer. No body, deliberately: the drawer shows
    who, why and ±lines, and a page's whole text per row would make reading the
    history cost more than reading the page."""
    id: str
    version: int
    title: str
    author: str
    run_id: str | None
    reason: str
    created_at: str | None
    added: int
    removed: int
    author_face: RelayFace | None = None


class WikiDiffView(BaseModel):
    """One version and what it changed, against the version before it."""
    version: WikiVersionView
    diff: str
    added: int
    removed: int


class WikiWantedRow(BaseModel):
    """A red link: a slug pages point at that nobody has written yet."""
    slug: str
    linked_from: list[str]


class WikiAuthorCount(BaseModel):
    author: str
    count: int
    face: RelayFace | None = None


class WikiAgentBudget(BaseModel):
    agent: str
    used: int                    # versions written in the trailing hour
    left: int


class WikiBudgetView(BaseModel):
    limit: int
    # Only the agents that have actually written this hour, busiest first.
    agents: list[WikiAgentBudget] = []


class WikiStats(BaseModel):
    pages: int                   # live ones; archiving takes a page out
    edits_24h: list[WikiAuthorCount]
    wanted: int
    # Untouched for `wiki_stale_days` — computed every time, never stored, for
    # the same reason a ticket's staleness is: the setting can change.
    stale: int
    budget: WikiBudgetView


class WikiPageIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slug: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=120)
    body: str = Field(default="", max_length=65536)
    tags: list[str] = Field(default=[], max_length=20)
    reason: str = Field(default="", max_length=200)
    # The slug of the page to file this one under; absent is the top level.
    parent: str | None = Field(default=None, max_length=64)


class WikiWriteIn(BaseModel):
    """A full replacement of a page's body. `base_version` is REQUIRED and
    unset is a 422: a write that never says what it read is a writer claiming
    the page has not moved without having looked, and the loser of two of those
    silently erases the winner."""
    model_config = ConfigDict(extra="forbid")
    body: str = Field(max_length=65536)
    reason: str = Field(default="", max_length=200)
    title: str | None = Field(default=None, max_length=120)
    tags: list[str] | None = Field(default=None, max_length=20)
    base_version: int = Field(ge=1)
    # Absent leaves the page where it is filed; "" moves it to the top level.
    parent: str | None = Field(default=None, max_length=64)


class WikiAppendIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    body: str = Field(min_length=1, max_length=65536)
    reason: str = Field(default="", max_length=200)
    # Where a page this creates is filed (and an existing one re-filed).
    parent: str | None = Field(default=None, max_length=64)


class WikiMoveIn(BaseModel):
    """File a page under another one. `parent` is that page's slug, and ""
    is the top level — required either way, because a move that does not say
    where to is not a move."""
    model_config = ConfigDict(extra="forbid")
    parent: str = Field(max_length=64)
    reason: str = Field(default="", max_length=200)


class WikiRestoreIn(BaseModel):
    """Un-archive, or roll back. `version` absent is the un-archive; naming one
    is a roll-back, which is a new version rather than a rewritten history."""
    model_config = ConfigDict(extra="forbid")
    version: int | None = Field(default=None, ge=1)
    reason: str | None = Field(default=None, max_length=200)


class WikiPromoteIn(BaseModel):
    """The memory to harden into a page, named exactly one way.

    `key` exists because the caller that most wants to promote cannot use an
    id: an agent holds the key it remembered under, and its participant token
    is refused by `/api/memories` (a `READ_ROLES` door the wiki's is not), so
    trading a key for an id over HTTP is not a trade it can make. The key is
    therefore resolved server-side, in the caller's own namespace — which is
    also why a human, who has no namespace of their own, must say `agent`.
    """
    model_config = ConfigDict(extra="forbid")
    memory_id: str | None = Field(default=None, min_length=1, max_length=64)
    key: str | None = Field(default=None, min_length=1, max_length=128)
    # Whose memory `key` is. An agent caller's namespace is its own and naming
    # another is refused; a human has none to default to.
    agent: str | None = Field(default=None, min_length=1, max_length=128)
    # Both derived from the memory's key when they are not given.
    slug: str | None = Field(default=None, max_length=64)
    title: str | None = Field(default=None, max_length=120)

    @model_validator(mode="after")
    def _one_way_to_name_it(self):
        # Both is two answers to "which memory", and resolving the ambiguity by
        # preferring one would make the other argument silently do nothing.
        if bool(self.memory_id) == bool(self.key):
            raise ValueError("pass exactly one of memory_id or key")
        return self


# --- schedules ---------------------------------------------------------------

class CronPreview(BaseModel):
    """What a cron expression means and when it will next fire.

    A validation feed, not a request that can fail: an expression the operator
    is still typing is answered 200 with `error` set, because a 4xx per
    keystroke is noise in the console and in the network log. `english` and
    `next` are empty exactly when `error` is set.
    """
    english: str = ""
    # UTC instants, from the scheduler's own next_fire — the times that will
    # actually fire, not a second opinion about them.
    next: list[datetime] = []
    error: str | None = None


class ScheduleRow(BaseModel):
    agent: str
    cron: str
    enabled: bool
    last_fire: datetime | None
    next_fire: datetime | None


class ScheduleToggle(BaseModel):
    agent: str
    enabled: bool


# --- secrets -----------------------------------------------------------------

class SecretKeyField(BaseModel):
    name: str
    hint: str = ""


class SecretStatus(BaseModel):
    name: str
    status: str
    # Has a secrets/<name>/secret.yaml declaration (first-class); undeclared
    # rows are bare values the registry knows nothing about.
    declared: bool
    required: bool
    hint: str
    key: str
    probeable: bool
    # Every declared data key (name + where-to-get-it hint), so the value
    # editor can render one field per key and set a multi-key secret in one go.
    # Empty for undeclared/bare secrets (the editor falls back to a single box).
    keys: list[SecretKeyField] = []


class SecretVerify(BaseModel):
    name: str
    status: str
    code: int | None
    detail: str


class SecretDeclaration(BaseModel):
    name: str
    raw: str              # secret.yaml as written (comments preserved)
    error: str | None


# --- skills ------------------------------------------------------------------

class SkillView(BaseModel):
    name: str
    description: str
    icon: str
    secrets: list[str]
    origin: str = "legacy"
    error: str | None
    used_by: list[str]


class SkillDetail(SkillView):
    body: str
    raw: str    # full SKILL.md (frontmatter + body) — what the editor edits


class WhoAmI(BaseModel):
    """Verified caller identity for the MCP broker's grant checks."""
    principal: str
    role: str
    agent: str | None      # set for agent-scoped API keys
    run_id: str | None     # set for per-run keys
    # Root principal from the run JWT's frozen claims (design/13 C/D).
    initiated_by: str | None = None
    # The mcp__platform__* tools the caller's agent definition declares
    # (None for non-agent callers, e.g. the admin session).
    tools: list[str] | None
    # A dream run (docs/design/44): `tools` is narrowed to memory.
    dream: bool = False
    rapid: bool = False
    rapid_ui_slug: str | None = None


# --- quota (docs/design/22) ---------------------------------------------------

class QuotaWindow(BaseModel):
    """One rate-limit window. `utilization` is a FRACTION whichever form the
    header arrived in (`quota.parse_utilization`), so a bar never has to guess
    whether 22 means a fifth or everything."""
    utilization: float | None
    resets_at: str | None


class QuotaReading(BaseModel):
    five_hour: QuotaWindow
    seven_day: QuotaWindow
    status: str | None
    observed_at: str | None
    source: str | None
    stale: bool
    age_seconds: int | None
    probe: str | None = None


class Quota(QuotaReading):
    """The snapshot, as `quota_store.serialize` produces it — the one shape the
    REST body, the SSE frame and the `quota.events` payload share."""
    # Whether the observation can still be believed: no row at all, or a window
    # that has reset since it was taken.
    # Which probe step answered, on the refresh route only: `count_tokens` when
    # the free step carried the headers, `message` when it took a real
    # completion, null when the call was answered from the cache. Anthropic's
    # behaviour here was not observable before implementation, so the platform
    # records what actually happened rather than asserting it.
    codex: QuotaReading | None = None


class QuotaOk(BaseModel):
    """The reading turned into a decision (docs/design/24): whether the caller
    may start expensive work now. `ok` is the field a model decides on; the
    percentages and the thresholds beside it are what it was decided from, so
    a "no" can be explained without re-reading the snapshot. The thresholds
    are the caller's own row when the caller is an agent and the column
    defaults when it is a person."""
    ok: bool
    provider: str = "claude"
    # Whole percents, rounded half-up as `quota._percent` does, and null when
    # the platform has no reading for that window — in which case `ok` is
    # false and `reason` says so.
    five_hour_pct: int | None
    seven_day_pct: int | None
    five_hour_max_pct: int
    seven_day_max_pct: int
    # The reading could not be refreshed and is a description of a window
    # that has already turned over: `ok` was still computed from it, and this
    # is how much to trust it.
    stale: bool
    # One sentence: "ok", "no reading yet", or which window is over its limit.
    reason: str


# What one report may carry. The body is capped in the route before it is
# parsed at all; these bound the SHAPE inside that body, so a well-formed 64 KiB
# document cannot still arrive as ten thousand one-byte headers.
QUOTA_MAX_HEADERS = 128
QUOTA_MAX_HEADER_CHARS = 512


class QuotaObserveIn(BaseModel):
    """What the claude-proxy reports (docs/design/22): the response headers it
    just relayed, verbatim. Extra keys are tolerated — the proxy is a shell
    script's worth of nginx/njs and the contract has to survive it growing a
    field — and a body carrying no usage header at all is ignored, not an
    error, because most responses say nothing about usage.

    The bounds are here rather than left to the store because this is the one
    door on the platform that a session cannot open and an API key cannot
    open: whatever reaches it has already been trusted on a shared secret, so
    the shape is the only thing left to check."""
    headers: dict[str, Any] = Field(default_factory=dict)
    # The HTTP status the proxy saw with those headers. Diagnostic only — no
    # typed column, nothing branches on it — but it is kept in the snapshot's
    # `raw` as `http_status`, because a 0.99 reading off a 429 and the same
    # reading off a 200 mean different things to whoever reads the row.
    status: int | None = None
    # When Anthropic answered. Parsed, and only used when it parses: a report
    # that queued behind something must not look newer than it is, and a
    # garbage timestamp must not make the snapshot look older than it is. A
    # time in the future is clamped rather than believed (`parse_observed_at`)
    # — it would otherwise outrank every later observation for good.
    observed_at: str | None = None

    @model_validator(mode="after")
    def _bounded(self):
        if len(self.headers) > QUOTA_MAX_HEADERS:
            raise ValueError(f"at most {QUOTA_MAX_HEADERS} headers")
        for key, value in self.headers.items():
            if len(key) > QUOTA_MAX_HEADER_CHARS or len(str(value)) > QUOTA_MAX_HEADER_CHARS:
                raise ValueError(
                    f"header names and values are at most {QUOTA_MAX_HEADER_CHARS} characters")
        return self


class QuotaIgnored(BaseModel):
    """The answer to a report that said nothing about usage.

    Most responses the proxy relays carry no usage header at all, so this is
    the COMMON outcome, not an error — writing those would overwrite a real
    snapshot with nulls. It is a 200 with a body rather than a 204 because the
    proxy is njs, whose `ngx.fetch` never settles its promise on a bodyless
    204: the request would hang until nginx timed it out, once per relayed
    Anthropic call. It deliberately carries no snapshot — the hot path must not
    cost a database read to say "nothing to record"."""
    ignored: bool = True


# --- custom tools (docs/design/12) -------------------------------------------

class ToolView(BaseModel):
    name: str
    description: str
    category: str
    secrets: list[str]        # secret block names the executor injects per-call
    database: bool            # owns a provisioned tool_<name> pg schema
    has_requirements: bool    # pip deps baked into the executor image by CI
    timeout_seconds: int
    error: str | None
    used_by: list[str]


class ToolDetail(ToolView):
    params: dict              # JSON Schema for the tool's arguments
    files: dict[str, str]     # tool.yaml / run.py / requirements.txt / test_run.py


# --- setup -------------------------------------------------------------------

class SetupState(BaseModel):
    needs_admin: bool
    secrets: list[SecretStatus]


# --- human accounts (docs/design/40) -----------------------------------------

class GroupRef(BaseModel):
    id: str
    name: str


class MeOut(BaseModel):
    id: str
    username: str
    role: str
    kind: Literal["system", "state"]
    group: GroupRef | None
    created_at: datetime | None


class UserOut(BaseModel):
    """One account in the admin's list. Never carries the password hash."""
    id: str
    username: str
    kind: Literal["system", "state"]
    group: GroupRef | None
    created_at: datetime | None


class GroupOut(BaseModel):
    id: str
    name: str
    created_at: datetime
    member_count: int


class RegistrationState(BaseModel):
    open: bool


__all__ = [n for n in dir() if n[0].isupper()]


# --- Rapid-chat (docs/design/45) ---------------------------------------------

class RapidChatAreaIn(BaseModel):
    """A launcher-supplied area; `seed` starts it `drafted` so it is critiqued,
    not re-derived."""
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=120)
    seed: str | None = Field(default=None, max_length=6000)


class RapidChatSinkIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["wiki", "relay", "artifact", "ui_designer"] = "wiki"
    slug: str = Field(min_length=1, max_length=64)
    mode: Literal["replace", "append"] = "replace"


    @model_validator(mode="after")
    def ui_replace_only(self):
        if self.kind == "ui_designer" and self.mode != "replace":
            raise ValueError("ui_designer sink supports replace mode only")
        return self


class RapidChatLimitsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    claude_5h_max_pct: int = Field(default=95, ge=0, le=100)
    claude_7d_max_pct: int = Field(default=40, ge=0, le=100)
    codex_7d_max_pct: int = Field(default=40, ge=0, le=100)


class RapidChatIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=128)
    goal: str = Field(min_length=1, max_length=20000)
    participants: list[str] = Field(min_length=1, max_length=5)
    areas: list[str | RapidChatAreaIn] = Field(default=[], max_length=12)
    sink: RapidChatSinkIn
    duration_minutes: int = Field(default=60, ge=5, le=240)
    max_turns: int = Field(default=200, ge=1, le=500)
    turn_timeout_seconds: int = Field(default=240, ge=60, le=900)
    limits: RapidChatLimitsIn = Field(default_factory=RapidChatLimitsIn)


class RapidChatView(BaseModel):
    id: str
    title: str
    goal: str
    created_by: str
    initiated_by: str | None = None
    created_at: str
    participants: list[str]
    sink: dict[str, Any]
    areas: list[dict[str, Any]]
    integrated_pass: int
    duration_minutes: int
    max_turns: int
    turn_timeout_seconds: int
    limits: dict[str, Any]
    state: str
    end_reason: str | None = None
    started_at: str | None = None
    ended_at: str | None = None
    turns_total: int
    last_quota: dict[str, Any] | None = None
    output_ref: dict[str, Any] | None = None
    summary: str | None = None
    last_error: str | None = None
    turn_counts: dict[str, int] = {}


class RapidChatTurnView(BaseModel):
    id: str
    chat_id: str
    seq: int
    agent: str
    area_key: str | None = None
    pass_no: int
    role: str
    run_id: str | None = None
    state: str
    outcome: str | None = None
    prompt: str
    result: str | None = None
    parsed: dict[str, Any] | None = None
    started_at: str
    finished_at: str | None = None
    reason: str | None = None


# --- UI Designer (docs/design/46 §6) -----------------------------------------

class UiDocSummary(BaseModel):
    id: str
    slug: str
    title: str
    description: str = ""
    owner: str
    version: int
    doc_sha256: str
    node_count: int
    expanded_count: int
    bytes: int
    created_at: str | None = None
    updated_at: str | None = None
    deleted_at: str | None = None


class UiDocList(BaseModel):
    docs: list[UiDocSummary]
    # Pass as `before` for the next page; None at the end.
    next_before: str | None = None


class UiDocCreateIn(BaseModel):
    slug: str
    title: str = ""
    description: str = Field(default="", max_length=2000)
    doc: dict[str, Any] | None = None
    reason: str = ""
    request_id: str | None = Field(default=None, max_length=128)

    template_id: str | None = Field(default=None, pattern=r"^[a-z0-9][a-z0-9-]{0,63}$")
    template_revision: int | None = Field(default=None, ge=1, strict=True)

    @model_validator(mode="after")
    def _template_selection(self):
        if self.template_id is not None:
            if self.doc is not None:
                raise ValueError("choose a template or an explicit document")
            if self.template_revision is None or not self.request_id:
                raise ValueError("template creates require an explicit template_revision and request_id")
        elif self.template_revision is not None:
            raise ValueError("template_revision requires template_id")
        return self


class UiDocPlaceIn(BaseModel):
    artifact_id: str = Field(pattern=r"^[0-9a-f]{32}$")


class UiDocPlaceOut(BaseModel):
    sha256: str
    bytes: int
    mime: str


class UiDocEditIn(BaseModel):
    ops: list[dict[str, Any]]
    expected_version: int
    reason: str = ""
    request_id: str | None = Field(default=None, max_length=128)
    # Node ids (a page id renders the page) to picture after the write, at most
    # 4; `true` is the first page. Refused for an agent key without a run.
    snapshot: list[str | None] | bool | None = None
    mode: str | None = None
    scale: float = 1
    annotate: bool = False


class UiDocRestoreIn(BaseModel):
    version: int
    expected_version: int
    reason: str = ""
    request_id: str | None = Field(default=None, max_length=128)


class UiDocSnapshot(BaseModel):
    node: str | None = None
    format: str
    mime: str
    width: int
    height: int
    data: str                    # base64
    cached: bool = False
    boxes: dict[str, Any] | None = None


class UiDocWriteOut(BaseModel):
    ok: bool = True
    slug: str
    version: int
    text: str = ""
    warnings: list[dict[str, Any]] = []
    # A repeat of a request_id: nothing applied again; no pictures come back.
    replayed: bool = False
    folded: bool = False
    snapshots: list[UiDocSnapshot] = []
    # Exact literal inverse for dependent geometry changes; replayed with the receipt.
    undo_ops: list[dict[str, Any]] | None = None


class UiDocGetOut(UiDocSummary):
    at_version: int
    state: str | None = None     # `open` | `closed`, for a named version
    node: str | None = None
    doc: Any
    truncated: bool = False
    notes: list[str] = []
    # Where the cut stopped: `get node=<parent> after=<id>`.
    cursor: dict[str, str] | None = None
    resolved: Any = None


class UiDocOutline(BaseModel):
    slug: str
    version: int
    text: str
    next_after: str | None = None
    layout: str                  # `resolved` | `authored` (no renderer answered)


class UiVersionRow(BaseModel):
    range: str
    first_version: int
    version: int
    author: str
    run_id: str | None = None
    label: str | None = None
    open: bool
    created_at: str | None = None
    last_write_at: str | None = None
    reasons: list[str] = []


class UiVersionList(BaseModel):
    slug: str
    version: int
    versions: list[UiVersionRow]
    next_before: int | None = None


class UiDocDeleteOut(BaseModel):
    ok: bool = True
    hard: bool = False
    assets_removed: int = 0
    bytes_freed: int = 0


class UiDocPruneIn(BaseModel):
    older_than_days: int = Field(ge=0)
    keep_last: int = Field(default=20, ge=1)


class UiDocPruneOut(BaseModel):
    removed_rows: int
    assets_removed: int
    bytes_freed: int


class UiAssetGcOut(BaseModel):
    assets_removed: int
    bytes_freed: int


class UiPlatformImplementation(BaseModel):
    status: Literal["exact", "detached"]
    component: str
    import_path: str
    revision: int
    variant: str | None = None
    props: dict[str, Any]
    snippet: str | None = None
    fixture: dict[str, Any]
    limitations: list[str]
    story_id: str | None = None


class UiDocInspectOut(BaseModel):
    slug: str
    version: int
    id: str
    type: str | None = None
    title: str | None = None
    # The node's resolved box and its direct children's (`x y w h`, document space).
    geometry: Any = None
    # mode (or `default`) -> resolved fill/color/stroke/radius/opacity/shadow/style.
    modes: dict[str, dict[str, Any]] = {}
    tokens: list[str] = []
    text: str | None = None
    component: str | None = None
    component_set: dict[str, Any] | None = None
    implementation: UiPlatformImplementation | None = None
    authored: Any = None
    warnings: list[dict[str, Any]] = []


class UiCommentNotification(BaseModel):
    agent: str = Field(max_length=128)
    status: Literal["queued", "run_created", "skipped"]
    reason: str | None = Field(default=None, max_length=500)
    run_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")


class UiCommentIn(BaseModel):
    expected_document_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    body: str = Field(max_length=8192)
    node_id: str | None = Field(default=None, max_length=48)
    x: float | None = None
    y: float | None = None
    parent_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    request_id: str | None = Field(default=None, max_length=128)


class UiComment(BaseModel):
    notifications: list[UiCommentNotification] = Field(default_factory=list)
    id: str
    node_id: str | None = None
    x: float | None = None
    y: float | None = None
    parent_id: str | None = None
    author: str
    run_id: str | None = None
    body: str
    resolved_by: str | None = None
    resolved_at: str | None = None
    created_at: str | None = None


class UiCommentList(BaseModel):
    document_id: str | None = None
    slug: str
    comments: list[UiComment]
    # Pass as `before` for the next page of older comments; None at the end.
    next_before: str | None = None


class UiCommentOut(BaseModel):
    document_id: str | None = None
    notifications: list[UiCommentNotification] = Field(default_factory=list)
    ok: bool = True
    slug: str
    id: str | None = None
    comment: UiComment | None = None
    replayed: bool = False
    resolved: bool | None = None


class UiDocDiffOut(BaseModel):
    slug: str
    version: int
    from_version: int
    to_version: int
    # One entry per accepted write after `from_version` up to `to_version`:
    # {version, ops, reason, at}, ops as applied.
    chunks: list[dict[str, Any]]
    text: str
    truncated: bool = False


class UiDocLabelIn(BaseModel):
    label: str | None = Field(default=None, max_length=64)
    version: int | None = Field(default=None, ge=1)


class UiDocLabelOut(BaseModel):
    ok: bool = True
    slug: str
    version: int
    label: str | None = None


class UiDocExportIn(BaseModel):
    format: Literal["png", "svg", "pdf", "html"] = "png"
    node: str | None = None
    scale: float = 1
    mode: str | None = None
    name: str | None = Field(default=None, max_length=120)
    version: int | None = Field(default=None, ge=1)


class UiDocExportOut(BaseModel):
    ok: bool = True
    slug: str
    version: int
    artifact_id: str
    name: str
    mime: str
    width: int
    height: int
    size: int
    url: str                     # `/artifacts/<id>`, where Kyle opens it
    card: str                    # `[[artifact:<id>]]`, works in any message
    card_posted: bool = False
    warnings: list[str] = Field(default_factory=list)


class UiVisualDiffIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    from_version: int = Field(ge=1, strict=True)
    to_version: int = Field(ge=1, strict=True)
    node: str | None = Field(default=None, max_length=96)
    mode: str | None = Field(default=None, max_length=16)
    scale: float = Field(default=1, strict=True)
    tolerance: int = Field(default=0, ge=0, le=255, strict=True)


class UiVisualDiffRegion(BaseModel):
    x: float
    y: float
    w: float
    h: float
    node_ids: list[str]


class UiVisualDiffOut(BaseModel):
    slug: str
    from_version: int
    to_version: int
    mime: Literal["image/png"]
    image: str
    base_image: str
    width: int
    height: int
    box: list[float]
    changed_pixels: int
    total_pixels: int
    regions: list[UiVisualDiffRegion]
    node_ids: list[str]
    truncated: bool
    warnings: list[str] = Field(default_factory=list)


class UiLintFinding(BaseModel):
    code: str
    severity: Literal["error", "warning", "info"]
    node_id: str | None = None
    mode: str | None = None
    message: str
    suggestion: str
    approximate: bool


class UiLintOut(BaseModel):
    slug: str
    version: int
    rules_version: str
    findings: list[UiLintFinding]
    total: int
    by_severity: dict[str, int]
    next_cursor: str | None = None
    truncated: bool = False


class UiLibrarySpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    source_version: int = Field(ge=1, strict=True)
    namespace: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,15}$")
    components: list[str] = Field(default_factory=list, max_length=200)
    component_sets: list[str] = Field(default_factory=list, max_length=50)
    tokens: list[str] = Field(default_factory=list, max_length=512)


class UiLibraryImportIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_version: int = Field(ge=1, strict=True)
    request_id: str = Field(min_length=1, max_length=128)
    library: UiLibrarySpec


class UiLibraryPreviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_version: int = Field(ge=1, strict=True)


class UiLibraryApplyIn(UiLibraryPreviewIn):
    expected_version: int = Field(ge=1, strict=True)
    request_id: str = Field(min_length=1, max_length=128)


class UiLibrarySummary(BaseModel):
    library_id: str
    namespace: str
    source_id: str
    source_slug: str
    source_version: int
    counts: dict[str, int]


class UiLibraryListOut(BaseModel):
    slug: str
    version: int
    libraries: list[UiLibrarySummary]


class UiLibraryConflict(BaseModel):
    kind: str
    id: str
    message: str


class UiLibraryPreviewOut(BaseModel):
    slug: str
    version: int
    library_id: str
    source_version: int
    counts: dict[str, int]
    added: list[str]
    updated: list[str]
    removed: list[str]
    conflicts: list[UiLibraryConflict]
    truncated: bool = False


class UiLibraryWriteOut(UiDocWriteOut):
    library_id: str


class UiPlatformComponentVariant(BaseModel):
    id: str
    label: str
    props: dict[str, Any]
    width: float
    height: float
    selection: dict[str, str]
    fixture: dict[str, Any]


class UiPlatformComponentProperty(BaseModel):
    name: str
    type: str
    default: Any
    prop: str


class UiPlatformComponent(BaseModel):
    name: str
    description: str
    import_path: str
    variants: list[UiPlatformComponentVariant]
    properties: list[UiPlatformComponentProperty]
    limitations: list[str]
    story_id: str | None = None
    category: str | None = None


class UiPlatformComponentIndex(BaseModel):
    name: str
    category: str | None = None
    description: str
    import_path: str
    variants: list[str]
    properties: list[str]
    default_width: float | str | None = None
    default_height: float | str | None = None


class UiPlatformComponentLibraryOut(BaseModel):
    id: Literal["agent-platform"]
    revision: int
    components: list[UiPlatformComponent] | list[UiPlatformComponentIndex]


class UiDesignerReferenceOut(BaseModel):
    text: str


class UiTemplateSummary(BaseModel):
    id: str
    revision: int
    title: str
    description: str
    width: int
    height: int
    tags: list[str]
    preview_node: str


class UiTemplatesOut(BaseModel):
    templates: list[UiTemplateSummary]


class UiPlacedAsset(BaseModel):
    sha256: str
    mime: str
    width: int | None = None
    height: int | None = None


class UiPlacedAssetsOut(BaseModel):
    slug: str
    version: int
    assets: list[UiPlacedAsset]
    next_cursor: str | None = None


class UiIconSource(BaseModel):
    name: str
    version: str
    commit: str
    license: str


class UiIconSummary(BaseModel):
    id: str
    name: str
    tags: list[str]
    categories: list[str]


class UiIconsOut(BaseModel):
    revision: int
    source: UiIconSource
    icons: list[UiIconSummary]
    total: int
    next_cursor: str | None = None


class UiIconPath(BaseModel):
    d: str
    fill: bool


class UiIconOut(UiIconSummary):
    revision: int
    source: UiIconSource
    view_box: list[float]
    d: str
    paths: list[UiIconPath]


class UiMotionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int = Field(ge=1, strict=True)
    from_node: str = Field(min_length=1, max_length=512)
    to_node: str = Field(min_length=1, max_length=512)
    mode: str | None = Field(default=None, max_length=16)
    duration_ms: int = Field(default=800, ge=200, le=5000, strict=True)
    easing: Literal["linear", "ease-in", "ease-out", "ease-in-out"] = "ease-in-out"
    fps: Literal[12, 24] = 24
    max_edge: int = Field(default=720, ge=64, le=720, strict=True)


class UiMotionExportIn(UiMotionIn):
    format: Literal["mp4", "gif"] = "mp4"
    request_id: str = Field(min_length=1, max_length=128)


class UiMotionPose(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    x: float = Field(ge=-1000000, le=1000000)
    y: float = Field(ge=-1000000, le=1000000)
    w: float = Field(ge=0, le=720)
    h: float = Field(ge=0, le=720)
    rotate: float = Field(ge=-1000000, le=1000000)
    opacity: float = Field(ge=0, le=1)
    asset: str


class UiMotionLayer(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    id: str
    from_: UiMotionPose | None = Field(alias="from")
    to: UiMotionPose | None


class UiMotionPreviewOut(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    renderer_version: str
    motion_version: Literal["motion-1"]
    mode: str | None = None
    width: int = Field(ge=1, le=720)
    height: int = Field(ge=1, le=720)
    box: list[float]
    duration_ms: int = Field(ge=200, le=5000)
    fps: Literal[12, 24]
    frames: int = Field(ge=2, le=120)
    easing: Literal["linear", "ease-in", "ease-out", "ease-in-out"]
    from_image: str
    to_image: str
    assets: dict[str, str]
    layers: list[UiMotionLayer] = Field(max_length=64)
    warnings: list[str] = Field(default_factory=list, max_length=32)


class UiMotionExportOut(BaseModel):
    ok: bool = True
    slug: str
    version: int
    document_id: str
    artifact_id: str
    name: str
    mime: str
    width: int
    height: int
    size: int
    url: str
    frames: int
    duration_ms: int
    warnings: list[str] = Field(default_factory=list)
    replayed: bool = False


class UiFontRef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    family: str = Field(min_length=1, max_length=128)
    weight: int = Field(ge=100, le=900, strict=True)
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class UiFontInfo(UiFontRef):
    license: Literal["OFL-1.1"]
    license_text: str = Field(min_length=1, max_length=8192)
    glyphs: int = Field(ge=1, le=20000)
    units_per_em: int = Field(ge=16, le=16384)
    copyright: str = Field(default="", max_length=2048)
    license_url: str = Field(default="", max_length=1024)
    font_format: Literal["ttf", "otf"]


class UiFontsOut(BaseModel):
    slug: str
    version: int
    fonts: list[UiFontInfo] = Field(max_length=8)


class UiFontUploadIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    data_base64: str = Field(min_length=1, max_length=1398104)
    expected_version: int = Field(ge=1, strict=True)
    request_id: str = Field(min_length=1, max_length=128)


class UiFontWriteOut(UiDocWriteOut):
    fonts: list[UiFontRef] = Field(max_length=8)


class UiAccessOut(BaseModel):
    document_id: str
    owner: str
    visibility: Literal["workspace", "restricted"]
    readers: list[str]
    editors: list[str]
    access_version: int
    can_read: bool
    can_write: bool
    can_manage_sharing: bool
    replayed: bool = False


class UiAccessIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_access_version: int = Field(ge=0, strict=True)
    request_id: str = Field(min_length=1, max_length=128)
    visibility: Literal["workspace", "restricted"]
    readers: list[str] = Field(default_factory=list, max_length=64)
    editors: list[str] = Field(default_factory=list, max_length=64)


class UiSharingPrincipal(BaseModel):
    principal: str
    label: str
    kind: Literal["user", "agent"]


class UiSharingTeam(BaseModel):
    principal: str
    id: str
    name: str
    slug: str


class UiSharingChoices(BaseModel):
    principals: list[UiSharingPrincipal]
    teams: list[UiSharingTeam]
    truncated: bool


class UiPresenceCursor(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    x: float = Field(ge=-100000, le=100000, strict=True)
    y: float = Field(ge=-100000, le=100000, strict=True)


class UiPresenceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    document_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    version: int = Field(ge=1, strict=True)
    page_id: str = Field(min_length=1, max_length=48)
    state: Literal["viewing", "editing"]
    node_id: str | None = Field(default=None, min_length=1, max_length=512)
    cursor: UiPresenceCursor | None = None


class UiPresenceSession(BaseModel):
    participant: str
    label: str
    client_session: str = Field(pattern=r"^[0-9a-f]{32}$")
    state: Literal["viewing", "editing"]
    version: int
    page_id: str
    node_id: str | None = None
    cursor: UiPresenceCursor | None = None
    sequence: int
    expires_at: str


class UiPresenceOut(BaseModel):
    document_id: str
    server_now: str
    sessions: list[UiPresenceSession] = Field(max_length=32)
