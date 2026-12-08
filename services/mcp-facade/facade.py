"""External MCP facade — the platform's own REST API as MCP tools (design/17).

An MCP server GENERATED from the platform's OpenAPI document, so it cannot
drift from the API: the same spec that generates `sdk/` generates this tool
surface. External clients (Claude Code on a laptop) reach it at `pai:8090/mcp`
through the ap-web nginx proxy.

The surface is CURATED into three tiers (curation 2026-08-24; see
.superpowers/sdd/2026-08-24-facade-curation/scope.md):

- **KEEP** — the day-to-day management surface (observe/operate runs,
  conversations, jobs, schedules, agents, pending changes, memory, metrics,
  health, reports, registries, apps, help, the relay rooms — read a channel,
  post in it, react, DM, search, presence/stats — the ticket board: file,
  read, edit, move, assign, comment, stats — and the wiki: read, search, write, move,
  append, history, restore, promote, wanted — the usage snapshot and its
  gate — and the artifacts: list, read, save, edit, delete, generate, the
  model registry and the stats, plus encrypted backup listing, Job control and
  one-time Tasks — schedule, read, edit, cancel, their run log and the usage
  report (which still require admin authority in the API, or a Task-granted
  agent run), and memory's history and restore, persona commitments and
  dreams (design 44), memory guards (ENG-13), rapid-chats (design 45) and the UI
  Designer's text routes (design 46: list, create, get, outline, edit, history,
  restore, component library, reference). Always tools. 211 of them, plus one hand-written
  tool, `snapshot_ui_document` (design 46 §6: the `render` route as MCP image
  content), for 212 in all.
- **GATE** — authorized-but-sharp: the credential/secret plane, backup
  credential configuration, admin audit
  reads, destructive/bulk ops, the relay channel lifecycle (creating, renaming
  and archiving rooms), a system row into a room one is not in, and
  archiving a wiki page, and the Task schedule grants (which agent may
  schedule which), a room's watcher list and watch-turn log, and the UI Designer's
  delete, prune, asset GC and Figma imports, and the village rules PUT and
  prompt-change undo. Offered
  ONLY when `AP_MCP_ADMIN_TOOLS` is truthy (`admin_tools_enabled()`). 60 of
  them. The
  role ladder authorizes every call regardless — the flag controls the MENU,
  not the kitchen.
- **EXCLUDE** — UI form-feeders, private-key import inspection, reviewer digests the client can compute,
  git-edit conveniences redundant with having the repo, and system-agent
  endpoints. Never tools. 21 curated-out, plus 111 session/internal/streaming/
  byte-serving/connector/run-only operations below — 403 graded operations in all.

It is deliberately NOT the mcp-broker. The broker authenticates in-cluster run
identities and scopes tools to an agent's grants (design/13, design/15). This
facade checks each bearer with the platform API before discovery or calls. It
holds no credential of its own: the caller's `Authorization: Bearer ap_…`
header is forwarded on each upstream call, so the platform's role ladder and
object checks remain authoritative and attribution still names the caller.

The spec is fetched from ap-api at startup, never baked into the image, so a
redeployed API refreshes the tool surface on this service's next restart (see
docs/deployment.md).
"""
import base64
import binascii
import json
import logging
import os
import re
import time
from typing import Annotated

import httpx
from fastmcp import FastMCP
from fastmcp.server.dependencies import get_http_request
from fastmcp.server.middleware import Middleware as McpMiddleware
from fastmcp.server.providers.openapi import MCPType, RouteMap
from fastmcp.tools.base import ToolResult
from mcp.types import ImageContent, TextContent
from pydantic import Field
from starlette.datastructures import Headers
from starlette.middleware import Middleware
from starlette.responses import Response

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("mcp-facade")

_API = os.environ.get("AP_API_URL", "http://agent-platform-api:8000").rstrip("/")
_UPSTREAM_TIMEOUT = float(os.environ.get("AP_UPSTREAM_TIMEOUT", "60"))
# POST /api/artifacts/generate is synchronous: the backend runs a Codex image
# generation that blocks up to CODEX_IMAGE_TIMEOUT_SECONDS (390s) and saves the
# artifact before it returns. The shared client's 60s read timeout would abort
# that call as a ReadTimeout even though the generation succeeded, so the caller
# sees a timeout despite a saved artifact and may retry a paid generation
# (ENG-6). Only this route gets the long read timeout; every other route keeps
# the fast default so a genuinely hung upstream still fails quickly.
_GENERATE_TIMEOUT = float(os.environ.get("AP_GENERATE_TIMEOUT", "420"))
_LONG_TIMEOUT_ROUTES = frozenset({("POST", "/api/artifacts/generate")})
_SPEC_RETRY_SECONDS = float(os.environ.get("AP_SPEC_RETRY_SECONDS", "5"))
_ALLOWED_HOSTS = [h for h in os.environ.get(
    "AP_ALLOWED_HOSTS", "agent-platform-mcp-facade").split(",") if h.strip()]

# Route rules are (methods, pattern) pairs: `methods` is a tuple of HTTP verbs
# or "*" (all), and `pattern` is an anchored regex matched with re.search
# against the OpenAPI path — so `/api/setup-state` survives `/api/setup` being
# excluded, and `{param}` braces are escaped. Every pattern is pinned by a test
# against the real spec (a stale one fails). Method-scoping lets e.g. DELETE
# `/api/agents/{name}` gate while GET/PUT on the same path stay KEEP.

# Never tools (design/17): session auth (browser/cookie flows), run-scoped
# internals (session-token-only, useful only to the owning runner), and webhook
# ingress (for external services holding a webhook secret, design/16).
EXCLUDED_PATHS = (
    ("*", r"^/api/login$"),
    ("*", r"^/api/logout$"),
    # The admin's own password (docs/design/40) answers only the admin's
    # browser session: no API key or MCP client may rotate it.
    ("*", r"^/api/change-password$"),
    ("*", r"^/api/setup$"),
    # Human accounts (docs/design/40): registration, the caller's own profile and
    # people/group/registration management answer a browser session only.
    ("*", r"^/api/register$"),
    ("*", r"^/api/me(?:/|$)"),
    ("*", r"^/api/users(?:/|$)"),
    ("*", r"^/api/groups(?:/|$)"),
    ("*", r"^/api/settings/registration$"),
    ("*", r"^/api/runs/\{run_id\}/session$"),
    ("*", r"^/api/runs/\{run_id\}/agentdef$"),
    # Self-management and model fallback require the owning active run's key;
    # an external MCP API key cannot call them. Agents use their brokered tools.
    ("*", r"^/api/agent-self(?:/|$)"),
    ("*", r"^/api/memory-hybrid$"),
    # Commitments and dream review/delete (design 44) answer only the owning
    # run's key; the admin views of them are ordinary tools.
    ("*", r"^/api/commitments$"),
    (("POST",), r"^/api/commitments/\{commitment_id\}/\{action\}$"),
    ("*", r"^/api/memory-(?:review|delete)$"),
    ("*", r"^/api/runs/\{run_id\}/model-fallback$"),
    # The persona chat scan and its ack (design/25) answer only `persona()`: a
    # key bound to an enabled persona agent's CURRENT run. An external MCP key
    # carries no run, so both 403 for every facade caller — and an ack advances
    # the persona's scan cursor, which no outside client should be able to do.
    ("*", r"^/api/external-chat/scan(?:/ack)?$"),
    ("*", r"^/api/webhooks/\{path\}$"),
    # Relay's event stream (design/19): a `text/event-stream` that by design
    # never ends. As a tool it would be a call that never returns, which is the
    # one shape MCP has no way to represent.
    ("*", r"^/api/relay/channels/\{channel_id\}/events$"),
    # The ticket board's live feed (design/20) is the same never-ending shape.
    ("*", r"^/api/tickets/events$"),
    # And the wiki's (design/21).
    ("*", r"^/api/wiki/events$"),
    # And the usage sidebar's (design/22).
    ("*", r"^/api/quota/events$"),
    # And the Studio's (design/23).
    ("*", r"^/api/artifacts/events$"),
    # And the Workbench's (design/24), plus its two run-scoped routes: a dev
    # run's own session token is the only caller they answer, and an MCP
    # client holds no run.
    ("*", r"^/api/workbench/events$"),
    ("*", r"^/api/runs/\{run_id\}/workbench$"),
    ("*", r"^/api/runs/\{run_id\}/publish$"),
    # The UI Designer's picture and byte routes (design/46 §6): render PNGs, the
    # server SVG, the resolved tree and asset bytes are never GENERATED tools,
    # since a generated tool would hand back raw bytes or base64 as text.
    # Pictures reach a facade caller as MCP image content instead: the
    # hand-written `snapshot_ui_document` tool (over `render`) and the
    # `edit_ui_document` receipt rewrite (`UiDesignerPictures`). `place` copies
    # an image artifact into a document, and an admin bearer must not become a
    # way to show an artifact to every holder of the tool.
    (("GET",),  r"^/api/ui-designer/docs/\{slug\}/(?:render|svg|resolved)$"),
    # Visual diff carries two PNG payloads; the broker emits ImageContent.
    (("POST",), r"^/api/ui-designer/docs/\{slug\}/visual-diff$"),
    (("POST",), r"^/api/ui-designer/docs/\{slug\}/motion/preview$"),
    (("POST",), r"^/api/ui-designer/docs/\{slug\}/fonts$"),
    ("*", r"^/api/ui-designer/docs/\{slug\}/presence(?:/\{client_session\}|/events)?$"),
    (("GET",),  r"^/api/ui-designer/assets/\{sha256\}$"),
    (("GET",),  r"^/api/ui-designer/events$"),
    (("POST",), r"^/api/ui-designer/docs/\{slug\}/place$"),
    # An artifact's two byte routes (design/23): a PNG has no place in an MCP
    # text result, and a client that wants the bytes has both URLs from the
    # metadata the artifact tools do return. Agents see a picture through the
    # broker's `artifacts` tool, which attaches it as an image block.
    ("*", r"^/api/artifacts/\{artifact_id\}/content$"),
    ("*", r"^/api/artifacts/\{artifact_id\}/thumb$"),
    ("*", r"^/api/artifacts/\{artifact_id\}/resource$"),
    # Encrypted backup bytes are an MCP Resource, not a giant Tool response.
    (("GET",), r"^/api/backups/file/\{name\}$"),
    # Multipart + a private recovery identity belongs to the human-controlled
    # browser/CLI path. Never put the private identity in an LLM Tool argument.
    (("POST",), r"^/api/backups/import/inspect$"),
    # The trusted UI's short-lived action handshake is browser-session only;
    # generated MCP Tools cannot carry that session and must not advertise it.
    ("*", r"^/api/live-views/\{view_id\}/intents$"),
    ("*", r"^/api/live-views/\{view_id\}/calls$"),
    # Resource bytes have a dedicated MCP Resource template below.
    ("*", r"^/api/live-snapshots/\{snapshot_id\}/resource$"),
    # The internal plane (design/22's `POST /api/internal/quota`): these routes
    # authenticate on a shared secret this service does not hold and must never
    # forward, and their callers are infrastructure, not MCP clients. A prefix
    # rather than one path, so a second internal endpoint is excluded the day
    # it is written rather than the day someone notices.
    ("*", r"^/api/internal/"),
    # The external-chat connector plane (design/25): every `/connector/…` route
    # authenticates through `connector()`, which accepts ONLY an in-cluster
    # ServiceAccount JWT (TokenReview), never a `Bearer ap_…` API key. An MCP
    # client holds a key, not a projected SA token, so it literally cannot
    # authenticate to any of them — the same "callers are infrastructure, not
    # MCP clients" rationale as `^/api/internal/`. A prefix, so a future
    # connector route is excluded the day it is written. The persona-owned
    # `/api/external-chat/{identities,endpoints,messages,send,deliveries/…}`
    # routes authenticate as an ordinary agent run and stay KEEP.
    ("*", r"^/api/external-chat/connector/"),
    # State Apps (design/39). The agent routes answer only an agent RUN whose
    # grant holds `apps` or `app_data` ("no run, no App access"): an MCP key
    # carries no run, so every one 403s for every facade caller, admin keys
    # included. Agents reach them through the broker's `apps` and `app_data`
    # tools. A prefix, so R1b's batch and proposal routes are excluded the day
    # they are written.
    ("*", r"^/api/app-data/agent/"),
    # Kyle's read routes answer only his browser SESSION, not an API key of any
    # role, so they are session-auth routes like /api/login — neither KEEP nor
    # GATE, because no bearer the facade forwards can ever be answered.
    (("GET",), r"^/api/app-data/apps(?:/|$)"),
    # Kyle's App data quota readout and setter: his browser session only, the
    # same door as the read routes above.
    ("*", r"^/api/app-data/quotas/"),
)

# Curated out (curation 2026-08-24): UI plumbing, reviewer digests the client
# can compute itself, git-edit conveniences redundant with the repo, and
# system-agent endpoints. Never tools regardless of the admin flag.
CURATED_OUT = (
    (("GET",),   r"^/api/setup-state$"),
    (("GET",),   r"^/api/connectors$"),
    (("PATCH",), r"^/api/conversations/\{conversation_id\}$"),   # rename_conversation
    (("GET",),   r"^/api/tags$"),
    (("POST",),  r"^/api/runs/\{run_id\}/annotate$"),
    (("PATCH",), r"^/api/memories/\{memory_id\}$"),              # edit_memory
    (("GET",),   r"^/api/metrics/durations$"),
    (("GET",),   r"^/api/maintenance/retention$"),
    (("GET",),   r"^/api/report-types$"),
    (("POST",),  r"^/api/reports$"),                             # save_report (GET list survives)
    (("POST",),  r"^/api/report-kit/chart$"),
    (("GET",),   r"^/api/pull-requests/\{number\}/impact$"),
    (("GET",),   r"^/api/pull-requests/\{number\}/summary$"),
    (("POST",),  r"^/api/tools/\{name\}/quick-edit$"),
    (("POST",),  r"^/api/tools/new$"),
    (("POST",),  r"^/api/skills/\{name\}/quick-edit$"),
    (("POST",),  r"^/api/skills/new$"),
    # Relay's cross-channel binding list (design/19): it exists for the
    # connectors, which read it over HTTP with their own token on a timer. As a
    # tool it would answer a question no MCP client asks.
    (("GET",),   r"^/api/relay/bindings$"),
    # The connector and broker consult this internal transport state directly;
    # listing it as an external MCP action has no useful caller workflow.
    (("GET",),   r"^/api/chat-identities/\{identity_id\}/transport$"),
    # The deliberate usage probe (design/22). Agents reach it through the
    # `quota` tool, which is where the per-agent metering lives; offering the
    # raw route as well would be a second, unmetered way to spend the probe.
    # `GET /api/quota` stays a tool — reading the snapshot costs nothing.
    (("POST",),  r"^/api/quota/refresh$"),
    # The health worker's incident report (design/25): `POST /api/health/incidents`
    # 403s for every caller but the `health-monitor` system agent (it checks the
    # run's agent name and its incident grant). It is a single-system-agent
    # endpoint, exactly the "system-agent endpoints" category curated out here.
    (("POST",),  r"^/api/health/incidents$"),
)

# Sharp/admin tools: OFFERED only when AP_MCP_ADMIN_TOOLS is truthy. The role
# ladder still authorizes every call either way — this controls the menu, not
# the kitchen. The `^/api/secrets` and `^/api/audit/` prefixes have no `$` on
# purpose: each covers its whole domain and nothing else starts with it (the
# stale-pattern test keeps that honest).
GATED_ADMIN = (
    (("PUT",),    r"^/api/village/config$"),          # rewrites live game rules
    (("POST",),   r"^/api/village/changes/\{change_id\}/undo$"),  # rewrites a persona prompt section
    (("GET",), r"^/api/runs/\{run_id\}/startup-context$"),
    ("*",         r"^/api/backups/connection$"),
    (("POST",),   r"^/api/backups/connection/verify$"),
    (("GET",),    r"^/api/live-actions/observation$"),
    (("GET",),    r"^/api/live-reads/observation$"),
    (("GET",),    r"^/api/chat-identities$"),
    (("POST",),   r"^/api/chat-identities$"),
    (("PATCH", "DELETE"), r"^/api/chat-identities/\{identity_id\}$"),
    (("POST",), r"^/api/chat-identities/\{identity_id\}/verify$"),
    ("*",         r"^/api/live-operation-grants"),
    (("POST",),   r"^/api/app-collections$"),
    (("PATCH",),  r"^/api/app-collections/\{name\}$"),
    (("POST",),   r"^/api/live-views$"),
    (("PUT",),    r"^/api/live-views/\{view_id\}/draft$"),
    (("POST",),   r"^/api/live-views/\{view_id\}/publish$"),
    (("POST",),   r"^/api/live-views/\{view_id\}/rollback/\{version\}$"),
    ("*",         r"^/api/api-keys$"),                            # list + mint
    (("DELETE",), r"^/api/api-keys/\{key_id\}$"),                 # revoke
    ("*",         r"^/api/secrets"),   # list/put/verify/declare/declaration/quick-edit
    ("*",         r"^/api/agents/\{name\}/webhooks/\{path\}/secret$"),
    (("GET",),    r"^/api/integrations$"),
    ("*",         r"^/api/audit/"),                               # secret-access + tools
    (("DELETE",), r"^/api/agents/\{name\}$"),                     # delete_agent (GET/PUT survive)
    (("POST",),   r"^/api/agents/\{name\}/rollback/\{version\}$"),
    (("POST",),   r"^/api/agents/import$"),
    (("POST",),   r"^/api/maintenance/prune-transcripts$"),
    (("POST",),   r"^/api/dlq/\{run_id\}/discard$"),
    (("DELETE",), r"^/api/reports/\{report_id\}$"),
    # Relay's channel lifecycle (design/19): the rooms of the place are named
    # and retired by the operator, not by whoever holds a key — reading and
    # posting in them stays KEEP.
    (("POST",),   r"^/api/relay/channels$"),                     # create_relay_channel
    (("PATCH", "DELETE"), r"^/api/relay/channels/\{channel_id\}$"),  # rename/archive (GET survives)
    # Binding a room to Discord decides who can read it, which is the same
    # class of decision as naming or retiring one (the GET stays KEEP: "is this
    # room bridged?" is worth answering).
    (("POST",),   r"^/api/relay/channels/\{channel_id\}/bindings$"),
    (("DELETE",), r"^/api/relay/channels/\{channel_id\}/bindings/\{binding_id\}$"),
    # A system row into any room from a key that is a member of none (design/25:
    # the tcms app announcing a run). Speaking in the platform's own voice, in a
    # room the caller was never let into, is an operator's tool, not a menu
    # item; an app reaches it by key, not through here.
    (("POST",),   r"^/api/relay/notify$"),                      # relay_notify
    # Archiving a wiki page (design/21) takes it out of search, the links and
    # the prompt block — the one wiki operation that removes rather than adds a
    # version. Restoring one stays KEEP so a mistake is reversible without the
    # flag; every other write is an ordinary edit the history records.
    (("DELETE",), r"^/api/wiki/pages/\{slug\}$"),
    # Task schedule grants (`require_admin`): which agent may schedule Tasks
    # on which other agent. That is authority configuration — the same class
    # as `^/api/live-operation-grants` — so list/add/remove all gate. The Tasks
    # themselves (and the admin-only usage report) stay KEEP.
    ("*",         r"^/api/tasks/grants"),
    # Room watchers (design/41, all `require_admin`): the watcher list decides
    # which agents an unaddressed post in a room can wake — the same class of
    # decision as binding the room — and the watch-turn log is an admin audit
    # read of why each watcher answered or declined. An agent key gets 403.
    (("GET", "PUT"), r"^/api/relay/channels/\{channel_id\}/watchers$"),
    # UI Designer reclaim (design/46 §10): a delete (soft, or hard on Kyle's
    # session only), a version prune and asset GC remove what a document holds.
    # The text routes (list, create, get, outline, edit, history, restore) stay KEEP.
    (("DELETE",), r"^/api/ui-designer/docs/\{slug\}$"),
    (("POST",),   r"^/api/ui-designer/docs/\{slug\}/prune$"),
    (("POST",),   r"^/api/ui-designer/assets/gc$"),
    (("POST",),   r"^/api/ui-designer/imports$"),
    (("GET",),    r"^/api/ui-designer/imports/\{import_id\}$"),
    (("GET",),    r"^/api/relay/channels/\{channel_id\}/watch-turns$"),
)

# operationId -> MCP tool name. Keys are route function names (api/app.py sets
# generate_unique_id_function=lambda route: route.name). Only the genuinely
# ambiguous get renamed; entries for gated tools apply when the flag exposes
# them. Every key is pinned to a real operationId by a test.
MCP_NAMES = {
    "overview":      "metrics_overview",           # GET /api/metrics/overview
    "by_model":      "metrics_by_model",           # GET /api/metrics/models
    "per_agent":     "metrics_by_agent",           # GET /api/metrics/agents
    "metrics_tools": "metrics_by_tool",            # GET /api/metrics/tools
    "notify":        "notify_channel",             # POST /api/notify — Discord channel post
    "post_message":  "post_conversation_message",  # POST /api/conversations/{id}/messages
    "set_enabled":   "set_schedule_enabled",       # POST /api/schedules/{agent}/{action}
    "secret_access": "audit_secret_access",        # GET /api/audit/secret-access (gated)
    "integrations":  "list_integrations",          # GET /api/integrations (gated)
}

_TRUTHY = ("1", "true", "yes", "on")


def admin_tools_enabled() -> bool:
    """Whether the sharp/admin tier is OFFERED (default off — a fresh facade
    serves the 137-tool KEEP surface). Offering-only: the API's role ladder
    authorizes every call regardless of this flag."""
    return os.environ.get("AP_MCP_ADMIN_TOOLS", "").strip().lower() in _TRUTHY


def route_maps(admin_tools: bool) -> list[RouteMap]:
    """The EXCLUDE rules for one build: always the design-17 exclusions and the
    curated-out set; the gated-admin set too unless the flag is on."""
    rules = EXCLUDED_PATHS + CURATED_OUT + (() if admin_tools else GATED_ADMIN)
    return [RouteMap(methods=(m if m == "*" else list(m)),
                     pattern=p, mcp_type=MCPType.EXCLUDE)
            for m, p in rules]


def current_request():
    """The HTTP request being served, or None outside a request (a seam: the
    tests drive `caller_auth_headers` without a live ASGI context)."""
    try:
        return get_http_request()
    except Exception:
        return None


def caller_auth_headers(request) -> dict:
    """The caller's Authorization, forwarded verbatim — and nothing invented
    when there is none, so an anonymous caller gets the API's own 401 rather
    than this service's authority."""
    if request is None:
        return {}
    value = request.headers.get("authorization")
    return {"Authorization": value} if value else {}


# The ONLY caller header that reaches the platform API. fastmcp copies the
# incoming MCP request's headers onto the upstream request minus a denylist of
# its own — a denylist that strips `authorization` (hence this hook) but NOT
# `cookie`, and the API's authenticate() tries the session cookie BEFORE the
# bearer. A reader-scoped key plus a stray browser `ap_session` cookie would
# therefore have been admin on every tool. So this is an ALLOWLIST: the
# bearer is forwarded, everything else the caller sent is deleted, and only the
# transport headers httpx/the body need survive.
FORWARDED_HEADERS = frozenset({"authorization"})
TRANSPORT_HEADERS = frozenset({
    "host", "accept", "accept-encoding", "connection", "user-agent",
    "content-type", "content-length", "mcp-protocol-version",
})


async def forward_caller_auth(request: httpx.Request) -> None:
    """httpx request hook: strip the request down to transport headers, then
    stamp THIS call with THIS caller's bearer. The hook runs after fastmcp has
    copied the caller's headers on, so the deletions stick. The client is
    shared across callers, so the bearer is set per request and removed when
    the current caller has none — never carried over."""
    for name in list(request.headers.keys()):
        if name.lower() not in TRANSPORT_HEADERS | FORWARDED_HEADERS:
            del request.headers[name]
    headers = caller_auth_headers(current_request())
    if "Authorization" in headers:
        request.headers["Authorization"] = headers["Authorization"]
    else:
        request.headers.pop("Authorization", None)
    extend_timeout_for_long_routes(request)


def extend_timeout_for_long_routes(request: httpx.Request) -> None:
    """Let a known slow route wait past the shared client's default timeout.

    The client sets `request.extensions["timeout"]` (from its default) before
    this request hook runs, so bumping the read/write/pool phases here reaches
    the transport. Only routes in `_LONG_TIMEOUT_ROUTES` are extended, and only
    upward — a route already granted longer keeps it — so every other call still
    fails fast at the default and connect stays quick either way."""
    if (request.method, request.url.path) not in _LONG_TIMEOUT_ROUTES:
        return
    timeout = dict(request.extensions.get("timeout") or {})
    for phase in ("read", "write", "pool"):
        current = timeout.get(phase)
        if current is None or current < _GENERATE_TIMEOUT:
            timeout[phase] = _GENERATE_TIMEOUT
    request.extensions = {**request.extensions, "timeout": timeout}


def make_client(base_url: str = _API) -> httpx.AsyncClient:
    """The upstream client. It carries no credential of its own; every request
    is stamped by the hook with the caller's."""
    return httpx.AsyncClient(base_url=base_url, timeout=_UPSTREAM_TIMEOUT,
                             event_hooks={"request": [forward_caller_auth]})


def fetch_spec(base_url: str = _API, sleep=time.sleep) -> dict:
    """The API's OpenAPI document, retried until the API answers — this pod
    routinely starts before ap-api is ready, and a facade with no spec has no
    reason to serve."""
    while True:
        try:
            r = httpx.get(f"{base_url}/openapi.json", timeout=10)
            r.raise_for_status()
            return r.json()
        except Exception as e:
            log.warning("openapi fetch from %s failed (%s); retrying in %ss",
                        base_url, e, _SPEC_RETRY_SECONDS)
            sleep(_SPEC_RETRY_SECONDS)


# --- UI Designer pictures (design/46 §6) ------------------------------------------
# A facade caller (Claude Code or Codex on a laptop, a human API key) sees a
# rendered document as MCP image content, never as base64 in the text. The API
# owns every rule: document access, the run-less-agent refusal, the byte ladder
# and the pixel budget. This service only reshapes the answer.
_UI_SLUG_RE = re.compile(r"[a-z0-9][a-z0-9_-]{0,79}")
_UI_IMAGES_MAX = 4
_UI_RENDER_TIMEOUT = 45.0
_UI_EDIT_TOOL = "edit_ui_document"


def _ui_error_text(response: httpx.Response) -> str:
    """An API refusal as one line: the stable code and message when present."""
    try:
        detail = response.json().get("detail")
    except (ValueError, AttributeError):
        detail = None
    if isinstance(detail, dict) and detail.get("code"):
        return f"{response.status_code} {detail['code']} {detail.get('message', '')}".rstrip()
    return f"{response.status_code} {detail if detail is not None else response.text[:200]}"


def edit_receipt_with_pictures(result: ToolResult) -> ToolResult:
    """`edit_ui_document`'s receipt with each snapshot's base64 lifted out of
    the JSON into an `ImageContent` block. The structured receipt keeps its
    schema shape (`data` becomes a pointer at the image block). A receipt
    without snapshots is returned untouched."""
    receipt = result.structured_content
    snaps = receipt.get("snapshots") if isinstance(receipt, dict) else None
    if not snaps:
        return result
    rows, pictures = [], []
    for row in snaps:
        row = dict(row)
        try:
            data = base64.b64decode(row.get("data") or "", validate=True)
        except (binascii.Error, ValueError, TypeError):
            data = b""
        if data:
            n = len(pictures) // 2 + 1
            row["data"] = f"(image {n}, attached as image content)"
            pictures.append(TextContent(type="text", text=(
                f"image {n}: snapshot {row.get('node') or 'page'} "
                f"{row.get('width')}x{row.get('height')}")))
            pictures.append(ImageContent(type="image", data=base64.b64encode(data).decode(),
                                         mimeType=row.get("mime") or "image/png"))
        else:
            row["data"] = ""
        rows.append(row)
    receipt = {**receipt, "snapshots": rows}
    text = TextContent(type="text", text=json.dumps(receipt, separators=(",", ":")))
    return ToolResult(content=[text, *pictures], structured_content=receipt, meta=result.meta)


class UiDesignerPictures(McpMiddleware):
    """Rewrites `edit_ui_document`'s receipt so its snapshots arrive as images."""

    async def on_call_tool(self, context, call_next):
        result = await call_next(context)
        if getattr(context.message, "name", None) != _UI_EDIT_TOOL:
            return result
        return edit_receipt_with_pictures(result)


def build(spec: dict, client: httpx.AsyncClient | None = None,
          admin_tools: bool | None = None) -> FastMCP:
    """The MCP server for one spec: the KEEP surface, plus the GATE tier when
    `admin_tools` (None ⇒ read `AP_MCP_ADMIN_TOOLS`), minus the curated/design-17
    exclusions. Ambiguous names are clarified via MCP_NAMES. The one Resource
    template exposes private snapshots only after the API checks the caller."""
    if admin_tools is None:
        admin_tools = admin_tools_enabled()
    api_client = client or make_client()
    mcp = FastMCP.from_openapi(spec, client=api_client,
                               name="agent-platform",
                               route_maps=route_maps(admin_tools),
                               mcp_names=MCP_NAMES)
    mcp.add_middleware(UiDesignerPictures())

    @mcp.tool(name="snapshot_ui_document")
    async def snapshot_ui_document(
        slug: Annotated[str, Field(description="The document's slug.")],
        nodes: Annotated[list[str] | None, Field(
            description="Up to 4 node ids to picture (a page id renders the page); "
                        "omit for the first page.", max_length=_UI_IMAGES_MAX)] = None,
        mode: Annotated[str | None, Field(description="A theme mode, e.g. dark.")] = None,
        scale: Annotated[float, Field(description="0.5, 1, 2 or 3.")] = 1,
        annotate: Annotated[bool, Field(description="Draw node ids on the picture.")] = False,
        version: Annotated[int | None, Field(ge=1, description="A past version; omit for current.")] = None,
        max_edge: Annotated[int | None, Field(ge=64, le=1568, description=(
            "Maximum image edge in pixels. Use 384 for small previews; default 1568."
        ))] = None,
    ) -> ToolResult:
        """Render a UI Designer document (or up to 4 of its nodes) WITHOUT editing
        it, and return the pictures as image content. Needs read access to the
        document. Personal keys have no hourly pixel cap. Image size limits apply.
        Pass `snapshot=[...]` to `edit_ui_document` for pictures of an edit."""
        if not _UI_SLUG_RE.fullmatch(slug):
            raise ValueError("invalid slug")
        targets: list[str | None] = list(nodes) if nodes else [None]
        if len(targets) > _UI_IMAGES_MAX:
            raise ValueError(f"nodes is at most {_UI_IMAGES_MAX} ids")
        lines = [f"snapshot {slug}" + (f" v{version}" if version else "")]
        pictures: list = []
        for target in targets:
            params = {k: v for k, v in (("node", target), ("mode", mode), ("scale", scale),
                                        ("annotate", "true" if annotate else None),
                                        ("version", version), ("max_edge", max_edge)) if v is not None}
            label = target or "page"
            try:
                response = await api_client.get(
                    f"/api/ui-designer/docs/{slug}/render", params=params,
                    headers=caller_auth_headers(current_request()),
                    timeout=httpx.Timeout(_UI_RENDER_TIMEOUT))
            except httpx.RequestError as exc:
                lines.append(f"{label}: render request failed ({type(exc).__name__})")
                continue
            mime = (response.headers.get("content-type") or "").split(";")[0].strip()
            if response.status_code >= 400 or not mime.startswith("image/"):
                lines.append(f"{label}: error {_ui_error_text(response)}")
                continue
            pictures.append(TextContent(type="text", text=f"snapshot {label}" + (f" {mode}" if mode else "")))
            pictures.append(ImageContent(type="image", data=base64.b64encode(response.content).decode(),
                                         mimeType=mime))
        text = TextContent(type="text", text="\n".join(lines))
        if not pictures:
            return ToolResult(content=[text], is_error=True)
        return ToolResult(content=[text, *pictures])

    @mcp.resource("ap://snapshot/{snapshot_id}", mime_type="text/markdown")
    async def live_snapshot(snapshot_id: str) -> str:
        """Read an owner-scoped Live App snapshot by its opaque URI."""
        if not re.fullmatch(r"[0-9a-f]{32}", snapshot_id):
            raise ValueError("invalid snapshot id")
        response = await api_client.get(
            f"/api/live-snapshots/{snapshot_id}/resource",
            headers=caller_auth_headers(current_request()))
        response.raise_for_status()
        return response.text

    @mcp.resource("ap://artifact/{artifact_id}", mime_type="application/octet-stream")
    async def artifact_bytes(artifact_id: str) -> bytes:
        """Read an owner-scoped image or file; the API rechecks ownership."""
        if not re.fullmatch(r"[0-9a-f]{32}", artifact_id):
            raise ValueError("invalid artifact id")
        response = await api_client.get(
            f"/api/artifacts/{artifact_id}/resource",
            headers=caller_auth_headers(current_request()))
        response.raise_for_status()
        return response.content

    @mcp.resource("ap://backup/{name}", mime_type="application/octet-stream")
    async def backup_bytes(name: str) -> bytes:
        """Download an encrypted recovery file; API requires human admin auth."""
        if not re.fullmatch(r"ap-recovery-\d{8}T\d{6}Z\.tar\.age", name):
            raise ValueError("invalid backup name")
        response = await api_client.get(
            f"/api/backups/file/{name}",
            headers=caller_auth_headers(current_request()),
            timeout=httpx.Timeout(600.0))
        response.raise_for_status()
        return response.content

    return mcp


class RequireAuthorization:
    """Validate the caller with the API before even disclosing Tool metadata.

    The facade and API use the same opaque platform keys. Only the API can
    resolve revocation and role changes, so a local presence check or cached
    allow decision would leave discovery open after revocation. Every request
    gets a fresh, bearer-only whoami check; Tool/Resource calls still undergo
    their own authorization in the API handler.
    """

    def __init__(self, app, auth_client: httpx.AsyncClient | None = None):
        self.app = app
        self.auth_client = auth_client or httpx.AsyncClient(
            base_url=_API, timeout=5, follow_redirects=False)

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            bearer = Headers(scope=scope).get("authorization", "")
            if (bearer.startswith("Bearer ") and len(bearer) > len("Bearer ")
                    and not bearer.startswith(("Bearer lps_", "Bearer lpe_", "Bearer lpr_"))):
                try:
                    verified = await self.auth_client.get(
                        "/api/whoami", headers={"Authorization": bearer})
                except httpx.HTTPError:
                    await Response(status_code=503)(scope, receive, send)
                    return
                if verified.status_code == 200:
                    await self.app(scope, receive, send)
                    return
            # Detail-free: invalid and absent keys reveal no Tool metadata.
            await Response(status_code=401,
                           headers={"WWW-Authenticate": "Bearer"})(scope, receive, send)
            return
        await self.app(scope, receive, send)


MIDDLEWARE = [Middleware(RequireAuthorization)]


if __name__ == "__main__":
    mcp = build(fetch_spec())
    mcp.run(transport="http", host=os.environ.get("AP_BIND_HOST", "0.0.0.0"),
            port=8000, path="/mcp", middleware=MIDDLEWARE,
            # DNS-rebinding protection, off by default in fastmcp. nginx does
            # not rewrite Host, so what arrives is the upstream Service name
            # (`agent-platform-mcp-facade:8000`; the port is normalized away).
            # fastmcp always allows localhost/127.0.0.1 on top of this, which
            # is what an in-pod probe or a local run uses. A browser-based MCP
            # client is not a supported caller: with allowed_hosts explicit,
            # any cross-origin `Origin` is refused.
            host_origin_protection=True, allowed_hosts=_ALLOWED_HOSTS)
