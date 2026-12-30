from functools import lru_cache
from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    startup_memory_pilot_agents: str = ""
    memory_semantic_enabled: bool = False
    memory_semantic_agents: str = ""
    memory_embedding_url: str = "http://ap-memory-embedding:11434"
    memory_embedding_timeout_seconds: float = 3.0
    memory_index_embedding_timeout_seconds: float = 30.0
    local_persona_enabled: bool = False
    # Nightly dreaming (docs/design/44 B). Off by default: enabling seeds one
    # `dream:<agent>` Scheduled Job per eligible agent, staggered from the
    # base time, which Kyle can then retime or disable like any job.
    dream_enabled: bool = False
    dream_hour: int = 3
    dream_minute: int = 0
    dream_stagger_minutes: int = 15
    dream_timezone: str = "America/Toronto"
    dream_exclude: str = ""
    # Memory version history retention (docs/design/44 C).
    memory_history_days: int = 30
    model_config = SettingsConfigDict(env_prefix="AP_")
    db_url: str = "sqlite+aiosqlite:///:memory:"
    kafka_bootstrap: str = "localhost:9092"
    k8s_namespace: str = "agent-platform"
    # The encrypted backup PVC is mounted read-only in the API. The scheduled
    # Job is its writer; API/MCP/browser may list and download its files.
    backup_output_dir: str = "/backups"
    backup_cronjob_name: str = "ap-cloud-backup"
    runner_image: str = "agent-platform-runner:dev"
    # The Workbench (docs/design/24): a `role: dev` run gets a bigger pod on
    # this second image — Python 3.12 with every test dependency, Node 22 and
    # Playwright's Chromium — instead of the lean one every other agent runs.
    runner_dev_image: str = "agent-platform-runner-dev:dev"
    # The dev run's budgets. `dev_max_turns` is claude's --max-turns;
    # `dev_verify_timeout_seconds` is the wall clock the runner gives
    # `bin/ap-verify` after the model's turn has ended (a timeout is recorded
    # as such, never hidden). The two size limits cap the pod's writable
    # scratch: a clone with node_modules on the workspace emptyDir, and the
    # in-memory /dev/shm Chromium needs (the default 64Mi makes it crash).
    dev_max_turns: int = 200
    dev_verify_timeout_seconds: int = 2400
    dev_workspace_size_limit: str = "8Gi"
    dev_shm_size_limit: str = "1Gi"
    # Cap on the git bundle a dev run may POST to publish: the whole change
    # travels through the API before a byte reaches GitHub, so this bounds
    # what one run can make the API hold.
    publish_max_bytes: int = 16 * 1024 * 1024
    # In-cluster web URL a dev pod's browser targets (docs/design/25). The
    # chart derives it from the release name and calls it AP_WEB_URL — the
    # runner-side name that pairs with AP_API_URL — hence the alias here.
    web_internal_url: str = Field(
        "http://ap-web:8090",
        validation_alias=AliasChoices("web_internal_url", "AP_WEB_URL"))
    # The synced git checkout itself (docs/design/10's building blocks live in
    # subdirectories of it). Agents used to be one of them and gave this
    # setting its old name, `agents_root`; definitions are rows now
    # (docs/design/15), and what is left needing the checkout is the docs the
    # Help pages serve and the sha /api/sync-status reports.
    checkout_root: str = "."
    skills_root: str = "./skills"
    secrets_root: str = "./secrets"
    reports_root: str = "./reports"
    apps_root: str = "./apps"
    tools_root: str = "./tools"
    # SPIRE mTLS (docs/design/13 B). When enabled, run pods that talk to the
    # MCP broker get a ghostunnel-client native sidecar carrying the pod's
    # SVID, and AP_MCP_URL points at its localhost listener instead of the
    # broker service. Flipping this off (helm --set spire.enabled=false) is
    # the break-glass: everything reverts to plain in-cluster HTTP + netpol.
    spire_enabled: bool = False
    ghostunnel_image: str = "docker.io/ghostunnel/ghostunnel:v1.11.2"
    spiffe_trust_domain: str = "pai"
    spiffe_workload_socket: str = "unix:///spiffe-workload-api/spire-agent.sock"
    # The broker's ServiceAccount (release-name prefixed) — what run-pod
    # tunnels pin as the expected server identity.
    dispatcher_token_file: str = "/var/run/ap-identity/token"
    dispatcher_service_account: str = "ap-dispatcher"
    broker_service_account: str = "ap-mcp-broker"
    # Read-only connector identity. The Discord bridge presents a projected,
    # audience-bound ServiceAccount token to fetch its endpoint bindings; it
    # never needs a long-lived platform API key.
    connector_service_account: str = "ap-connector-discord"
    # The tool-executor's ServiceAccount: the one workload a tool-call
    # credential is bound to (`cnf`, docs/design/39). The broker's account
    # above is the only caller that may mint or revoke one.
    tool_executor_service_account: str = "ap-tool-executor"
    tool_executor_views_service_account: str = "ap-tool-executor-views"
    tool_executor_views_url: str = "http://agent-platform-tool-executor-views:8000"
    mcp_broker_mtls_target: str = "agent-platform-mcp-broker:8443"
    agents_volume_claim: str = "agent-definitions"
    session_secret: str = "dev-insecure"
    # Browser sign-ins (docs/design/40): how long a session lives before its
    # holder signs in again, and whether the cookie is marked Secure. Secure
    # stays off while the console is served over plain http://pai:8090, or the
    # browser would never send the cookie back.
    session_max_age_days: int = 30
    session_cookie_secure: bool = False
    # Explicit key IDs whose admin role may exercise the same agent-definition
    # authority as Kyle's browser session. Names are not identifiers: an admin
    # can create another key with the same display name.
    trusted_admin_key_ids: str = ""
    global_concurrency: int = 3
    run_timeout_seconds: int = 1800
    # GC finished run Jobs + pods this long after they finish (k8s TTL
    # controller). Run history lives in postgres, so pods are disposable.
    run_ttl_seconds: int = 3600
    # Loop guard for agent-invokes-agent: a run whose depth would exceed this
    # is rejected. depth 0 = human/schedule/webhook; each nested invoke +1.
    max_run_chain_depth: int = 5
    # Pre-flight credential gate: once the Claude token is known-bad (a run hit
    # a 401), the dispatcher rejects further runs up front instead of launching
    # doomed pods. To detect recovery it lets ONE run through this often (a
    # circuit-breaker half-open probe), so a fixed token self-heals. <= 0
    # disables the gate (runs always dispatch).
    credential_recheck_seconds: int = 300
    # Secret-validation heartbeat (docs/design/10): the dispatcher re-runs each
    # verifiable secret's probe/script this often and records the status, so
    # `valid` can't go stale-green. <= 0 disables the heartbeat.
    secret_verify_interval_seconds: int = 600
    # Deterministic health checks (health_checker.py): DLQ, failure streaks,
    # Kafka, tool denials and backups, evaluated in the dispatcher with no model
    # call. AP_HEALTH_CHECKER_ENABLED=false turns the loop off.
    health_checker_enabled: bool = True
    health_checker_interval_seconds: int = 300
    # Default transcript retention: prune run_transcript_events older than this
    # many days (Run metadata/summary is kept). Per-agent manifest override wins;
    # <= 0 disables pruning (keep forever).
    transcript_retention_days: int = 30
    # Max size of a stored Claude session blob (docs/design/14). A PUT above
    # this clears the blob instead of keeping it: a stale/oversized session is
    # worse than a clean reset to the text-replay fallback. The cap also bounds
    # cost: a daily check-in finds the prompt cache cold, so it pays to write the
    # whole session again. #wiki had reached 7.4 MB, about 910k tokens a day.
    session_blob_max_bytes: int = 2_000_000
    # A conversation turn's reply text and its terminal state arrive on separate
    # Kafka topics. If a finished turn still has no published reply this long
    # after finishing, the recorder's sweep publishes with what it has, so a lost
    # frame can't leave a thread waiting forever. <= 0 disables the sweep.
    reply_reconcile_seconds: int = 60
    # Repository target for Workbench publishing and reviewed config edits.
    # git_remote_url is what the platform clones and
    # pushes to (a local bare repo in tests, the real repo over HTTPS in prod);
    # github_repo ("owner/name") is used for the PR API. Empty disables them.
    git_remote_url: str = ""
    github_repo: str = ""
    default_branch: str = "main"
    # In-cluster API base URL injected into system-agent runs so they can call
    # the platform (e.g. the run summarizer annotating runs).
    api_internal_url: str = "http://agent-platform-api:8000"
    # Auth-injecting egress proxy for the Claude API (docs/design/09). When set,
    # runner pods get ANTHROPIC_BASE_URL=<this url> and a placeholder credential
    # instead of the claude-credentials secret mount — the real subscription
    # token lives only in the claude-proxy pod, which injects the Authorization
    # header on the way out. Empty = legacy direct mount.
    claude_proxy_url: str = ""
    # Auth-injecting egress broker for Codex. When set, Codex runners carry no
    # auth.json; their custom provider sends a placeholder bearer here.
    codex_proxy_url: str = ""
    # MCP broker service URL injected into token-bearing runs (the runner points
    # claude at it so agents get brokered API tools instead of a shell).
    mcp_broker_url: str = "http://agent-platform-mcp-broker:8000/mcp"
    # Relay loop guards (docs/design/19). A run triggered by a message at hop h
    # posts its reply at h+1; an agent-authored message at this hop can summon
    # nobody, which is where a two-agent ping-pong stops. A human mention starts
    # a fresh chain at hop 0, so a person can always continue a paused thread.
    relay_max_hops: int = 4
    # Spend caps on mention-triggered runs, counted from relay_invocations so
    # they survive a restart. Over budget the router suppresses and says so once
    # per channel per hour, rather than once per suppressed message.
    relay_channel_invocations_per_hour: int = 30
    relay_global_invocations_per_hour: int = 120
    # An agent mentioned by another agent within this long of its own last reply
    # in that channel gets a coalesced wake instead of a second run: three
    # mentions during one reply become one follow-up, never three.
    relay_agent_cooldown_seconds: int = 20
    # Room watchers (docs/design/41). Watch turns are capped per room per hour,
    # separately from the mention caps above. A watcher whose connector never
    # reports the post is skipped after `observation_seconds`; a turn whose
    # delivery is still unresolved after `delivery_seconds` is closed as
    # delivery_failed so the next watcher is not held hostage.
    relay_watch_turns_per_room_hour: int = 12
    relay_watch_observation_seconds: int = 60
    relay_watch_delivery_seconds: int = 120
    relay_watch_reconcile_seconds: int = 15
    # How many recent channel messages a mention run is shown as context.
    relay_context_messages: int = 30
    # Rendered history budget, separate from the complete current summons.
    relay_context_chars: int = Field(default=48000, ge=0, le=256000)
    # Whether agent creation grants mcp__platform__relay. The grant is a real
    # row either way, so an admin can remove it per agent like any other.
    relay_default_grant: bool = True
    self_default_grant: bool = True
    # Tickets (docs/design/20). Opening a ticket is cheap and permanent, so an
    # agent stuck in a retry loop can bury the board in noise no human asked
    # for: creation gets its own hourly cap per agent, counted from the ticket
    # rows. Moves, comments and assignments are NOT capped — they are how work
    # gets finished, and an assignment is already a Relay mention paying the
    # relay budget.
    tickets_agent_creates_per_hour: int = 20
    # `POST /api/relay/notify` (docs/design/25): a system row from a key that
    # is a member of no room. Per principal per hour, counted from the rows it
    # wrote, so an app stuck re-announcing cannot bury a room.
    relay_notify_per_hour: int = 60
    # "in progress and nobody has touched it in this long" — the board's stale
    # badge and the stats. Days, because a ticket is a unit of work and not of
    # execution: an agent can legitimately be mid-ticket overnight.
    tickets_stale_days: int = 3
    # Whether agent creation grants mcp__platform__tickets, same bargain as
    # relay_default_grant: on by default because an agent that cannot file what
    # it found leaves the finding in a transcript nobody reads.
    tasks_default_grant: bool = True
    tickets_default_grant: bool = True
    # How many messages of a ticket's thread a summoned run is shown. Larger
    # than relay_context_messages: the thread IS the ticket's history, and a
    # hand-off that starts halfway through it repeats work already done.
    tickets_thread_context_messages: int = 40
    # Wiki (docs/design/21). A page is permanent and shared, so a looping agent
    # can rewrite the platform's own knowledge faster than anyone reads it:
    # writes get an hourly cap per agent, counted from wiki_versions. Humans are
    # not metered — a person editing 40 pages in an hour is a working afternoon.
    wiki_agent_writes_per_hour: int = 30
    # How many matching pages the `<wiki>` prompt block offers a run. Small on
    # purpose: the block is summaries and slugs pointing at the wiki tool, not
    # the wiki itself, and every page here is context every run pays for.
    wiki_prompt_pages: int = 5
    # Whether agent creation grants mcp__platform__wiki, same bargain as
    # relay_default_grant: knowledge nobody can write down stays in a transcript.
    wiki_default_grant: bool = True
    # Whether agent creation grants mcp__platform__get_quota_usage
    # (docs/design/22). On for the same reason the others are: an agent that
    # cannot see how much of the shared allowance is left spends it as if it
    # were infinite.
    quota_default_grant: bool = True
    # "nobody has touched this page in this long" — the gardener's stale list
    # and the stats. Long, because a page that is still true needs no edits;
    # stale means unreviewed, not wrong.
    wiki_stale_days: int = 30
    # Hard cap on a page body, in bytes. Every version stores the FULL body, so
    # this is what makes the history affordable — and a page past this size is
    # one nobody reads anyway, it wants splitting and a [[link]].
    wiki_max_body_bytes: int = 65536
    # Quota (docs/design/22). The shared secret the claude-proxy presents on
    # `POST /api/internal/quota` — the ONE credential that door accepts, since
    # nginx calls it with no session and no API key. Empty means the endpoint
    # refuses everybody (503): an API that cannot tell the proxy from anyone
    # else must not take usage reports from either.
    internal_secret: str = ""
    # The platform-wide floor between probes. A refresh arriving inside this
    # window of a fresh, non-stale snapshot is answered from the cache, so the
    # quota tool costs at most one probe per interval however many agents are
    # asking — the guard is the rate, not the caller's role.
    quota_refresh_min_seconds: int = 15
    # What the probe asks about. The cheapest current model, because the answer
    # is a header and the completion is thrown away.
    quota_probe_model: str = "claude-haiku-5-5"
    quota_probe_timeout_seconds: float = 20
    # Artifacts (docs/design/23). The bytes live in postgres, so both caps are
    # about the database and not the disk: one artifact is bounded the way a
    # session blob is (8 MiB), and the whole store is bounded because a looping
    # agent saving screenshots would otherwise grow the platform's own database
    # until the backup CronJob is the first thing to notice. A write past the
    # total is a 507 with a message the Studio shows.
    artifacts_max_bytes: int = 8 * 1024 * 1024
    artifacts_total_max_bytes: int = 2 * 1024 ** 3
    # An App-owned artifact (docs/design/39, "Artifact fields"): a dataset or
    # a snapshot a tool keeps in a record, so bigger than a screenshot. Its
    # bytes count against the App's quota, not the total above.
    app_artifacts_max_bytes: int = 64 * 1024 * 1024
    # A delete is `deleted_at` so a card naming a gone artifact still says
    # "deleted"; the dispatcher hard-deletes rows (and their bytes) this long
    # after, in the retention loop that prunes transcripts.
    artifacts_prune_days: int = 30
    # UI Designer (docs/design/46 §2.1, §3.2, §10). Empty renderer URL = no
    # renderer: render/svg/resolved and `snapshot` answer UD-RENDER-FAILED.
    ui_designer_renderer_url: str = ""
    ui_designer_renderer_timeout_s: float = 20
    # A soft-deleted document is hard-deleted by the dispatcher this long after.
    ui_designer_prune_days: int = 30
    ui_designer_render_cache_mb: int = 256
    # Per agent, rolling hour. The pixel budget is derived: writes x 4 images
    # x 1.25 MP = 600 MP. Humans are not metered.
    ui_designer_writes_per_hour: int = 120
    ui_designer_pixels_per_hour_mp: float = 600
    ui_designer_cards_per_hour: int = 30
    ui_designer_max_images_per_request: int = 4
    ui_designer_max_megapixels_per_request: float = 10
    # Past this the edit still commits; the receipt says "snapshot timed out".
    ui_designer_snapshot_deadline_s: float = 15
    # Every text answer is cut here with a pointer (Codex's default MCP output
    # limit is the binding one, ~8k tokens).
    ui_designer_text_cap_bytes: int = 32 * 1024
    # A JSON request body is refused above this before anything parses it.
    ui_designer_max_body_bytes: int = 2 * 1024 * 1024
    # Agent snapshots are re-encoded down to this (the downscale ladder).
    ui_designer_snapshot_max_bytes: int = 1024 * 1024
    # Storage caps sized from the ~170 MiB backup budget (§10).
    ui_designer_max_total_bytes: int = 48 * 1024 * 1024
    ui_designer_max_version_bytes_per_doc: int = 12 * 1024 * 1024
    # Whether agent creation grants mcp__platform__artifacts. On for the
    # reason relay's is: an agent that cannot keep a file describes it instead.
    artifacts_default_grant: bool = True
    # New agents can remember across runs in their own namespace. The create
    # payload's `memory: false` and a later grant edit are explicit opt-outs.
    memory_default_grant: bool = True
    # Image generation (docs/design/23). Every generation goes through
    # `POST /api/artifacts/generate`, which runs the internal `image_gen` tool
    # on the executor — the one service that holds provider keys.
    executor_url: str = "http://agent-platform-tool-executor:8000"
    # An image costs real money, so a looping agent is a bill and not just
    # noise: generations get an hourly cap per agent, counted from the
    # artifact rows. Humans are not metered — a person iterating in the Studio
    # is the point of the Studio.
    image_gen_agent_per_hour: int = 10
    # The whole platform's daily spend, from `meta.cost_usd` (the registry's
    # estimate), for everyone: past it the route answers 402 and `#art` says
    # so once a day. The day turns at midnight in `local_timezone`.
    image_gen_daily_usd: float = 5.0
    # The platform's wall clock: the zone the seeded jobs fire in, and the one
    # "today" is measured in wherever the platform counts a day. Not the
    # scheduler's per-job field — that is each job's own.
    local_timezone: str = "America/Toronto"
    # Agent-built App quotas (docs/design/39, "Storage", "Tool views";
    # appdata/quotas.py). These are the defaults a new App and a new owner
    # get; Kyle raises one App or owner with `set_quota`, which is how the
    # migrated Apps get their measured sizes (stockmarket ~2M records and
    # 1 GiB, TCMS ~1.5M and 600 MiB). Every limit fails closed.
    # Per App: storage is records plus bytes (each record's JSON doc, and
    # App-owned artifact bytes once those land); writes are records created
    # or changed per hour; scans are rows read by tool-view scans per hour.
    app_data_app_max_records: int = 250_000
    app_data_app_max_bytes: int = 256 * 1024 ** 2
    app_data_app_writes_per_hour: int = 200_000
    app_data_app_scan_rows_per_hour: int = 20_000_000
    app_data_app_max_concurrent_scans: int = 2
    app_data_app_max_open_drafts: int = 100
    app_data_app_max_open_proposals: int = 5
    # Per owner (an agent, or Kyle), summed over every App it owns, retired
    # ones included: a retired App's records still take space.
    app_data_owner_max_records: int = 5_000_000
    app_data_owner_max_bytes: int = 4 * 1024 ** 3
    app_data_owner_writes_per_hour: int = 1_000_000
    app_data_owner_scan_rows_per_hour: int = 60_000_000
    app_data_owner_max_apps: int = 20
    app_data_owner_max_open_proposals: int = 20
    # One scan execution, whatever the hourly budgets have left.
    app_data_scan_max_rows: int = 1_000_000
    app_data_view_cache_max_bytes: int = 64 * 1024 * 1024
    app_data_scan_max_seconds: float = 60
    # Idempotent builder receipts are kept this long, then pruned.
    app_data_build_ops_retention_days: int = 90
    # (The news pipeline settings are gone: news presentation lives in the news
    # APP now — the recorder just honors each manifest's `result_topic`.)

@lru_cache
def get_settings() -> Settings:
    return Settings()
