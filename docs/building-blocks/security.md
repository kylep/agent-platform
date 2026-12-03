# Security

## API key roles

Settings can mint a bearer key for a script or external client. An admin can
change its role in Settings without changing the token; the new access applies
on the next request. Revoked keys cannot be edited.
Choose the narrowest role that covers the client's actions:

| Role | Access |
| --- | --- |
| `reader` | Read agents, runs, schedules, reports, and other platform data. No writes. |
| `operator` | Read and write operational data, start runs, and send Relay messages. Cannot manage settings or secrets. |
| `admin` | Full platform control, including agents, secrets, API keys, schedules, and merges. |

Agent **execution profiles** are a separate setting. In particular, `dev` is
the Workbench profile, not an API-key permission. The platform assigns its
internal `tools` and `relay` roles to agent runs from their grants; they are
not available for manually created keys. The `annotator` role is also used by
system agents and is not offered for new user keys. Existing keys keep their
role until changed or revoked.

App keys such as `app:running` are managed from each app's declaration, and
short-lived run keys are managed by the launcher. Settings lists active managed
keys separately without an edit control. An app that only writes reports may
legitimately use the internal `annotator` role; changing it to `operator`
would give that app permission to start runs. Change app permissions in its
`app.yaml` declaration instead of editing the key row.

**The one-sentence version:** agents never hold credentials or a shell —
everything an agent *does* goes through platform code that checks who is
asking, and everything it *knows* about you stays out of its reach.

## Why agents get no shell

An agent is a language model reading untrusted stuff — web pages, news,
chat messages. Anything it reads can try to talk it into misbehaving
(prompt injection). So the platform never gives a normal agent the three
things an attacker needs all at once: untrusted input, a credential worth
stealing, and a way to send data out. Shell and file tools (Bash, Read,
Write, Edit) are hard-denied for ordinary runs — on Claude with
`--disallowedTools`, on Codex by turning off its own shell
(`features.shell_tool = false`) and its `apply_patch` tool (a pinned copy
of the binary's bundled model catalog with `apply_patch_tool_type` nulled,
via `model_catalog_json`). **Dev runs** — agents with
`role: dev`, such as the seeded coder —
  which get a real shell on the [Workbench](workbench.md): a bigger pod on
  the `runner-dev` image, an *anonymous* clone of the public repository on a
  branch, the test toolchain, and **no git credential of any kind**. The pod
  cannot push. Its code leaves through one door, a publish the runner (not
  the model) makes to the API, which holds the GitHub App, checks every
  touched path against a deny list and the agent's grants, and pushes
  without force. What a dev pod holds is what every agent's pod holds — the
  run's own platform identity and session token, revoked when the run ends —
  so a prompt-injected dev agent can do what any agent can (speak as itself)
  plus propose code, as a PR a human reads. Skill and tool wizards use this
  same Workbench path with a platform-authored, path-scoped prompt.

(Unfamiliar component names — broker, executor, runner — are defined in the
[Glossary](glossary.md).)

## So how does an agent DO anything? MCP tools.

MCP (Model Context Protocol) is the standard way Claude Code calls tools that
live outside its own process, and it is the platform's answer here: instead of a shell, an agent gets a
menu of specific, named actions — `stocks`, `discord_chat`, `memory`,
`runs_read`, and so on. When the agent uses one, this happens:

1. **The call goes to the mcp-broker**, a small platform service that owns no
   credentials of its own. The agent's request carries proof of identity
   (below), never a password or API key.
2. **The broker checks who is calling** — it asks the platform API to
   verify the identity, then checks the agent's own definition (a database
   row an admin, or an agent holding `agents_grant`, controls) actually
   lists that tool. The tools that build or steer other agents are granted
   only by Kyle's session (below). Not declared = not allowed, no exceptions.
3. **The tool-executor runs the tool's code** — code a human reviewed and
   merged through a pull request. The model only ever picks the
   *arguments* (which ticker, which channel, what text). It can never
   supply code.
4. **Secrets appear only at the last moment.** If a tool needs a
   credential (say, the Discord bot token), the executor fetches it from
   Kubernetes for that one call and hands it only to that tool's
   subprocess. It is never placed in any agent's environment, so there is
   nothing in the agent's world to steal.
5. **Everything is written down.** Every tool call lands in an audit
   trail — who called, on whose behalf, which tool, allowed or denied,
   how long it took. Arguments are stored as a fingerprint (hash), never
   raw. Rate limits stop a runaway or manipulated agent from hammering a
   tool.

## How the agent proves who it is

There is no password in the pod. Each run's pod gets two things:

- a **workload identity token** issued by Kubernetes itself — it says
  "this really is agent X's pod", rotates automatically, and works
  nowhere except this platform;
- a **run token** signed by the platform — it says "this is run #N, doing
  work for this person, with exactly these tools", and it only works when
  presented by that same pod.

Steal either one and it's useless: the first is worthless off the pod,
and the second is locked to the first. Even editing an agent's config
mid-run changes nothing — the run's permissions were frozen when it
started.

## Who can change an agent

Agent definitions are rows, and two platform tools write them: `agents_edit`
(prose and config) and `agents_grant` (what an agent may do). An agent that
could grant itself more, or rewrite a stronger agent's prompt, could escalate
through either. So four tools — `apps`, `app_data`, `agents_edit` and
`agents_grant` — are **Kyle-only**:

- **Kyle's browser session or an explicitly trusted admin API key** can add or
  remove them, on any agent, at create or update. Trusted keys are configured
  by immutable key ID in private Helm values (`env.AP_TRUSTED_ADMIN_KEY_IDS`),
  never by a reusable display name. Other admin API keys, agent run tokens and
  workload identities cannot. This closes
  self-grant, grant-by-proxy (A grants B, B grants A back) and mutual grants.
- **An agent holding one is protected.** Only that human authority, or the agent
  itself through `agent_self`, may change its definition, delete it, or set
  its webhook secrets. Nobody with `agents_edit` can steer a builder.
- **No agent edits itself** through `agents_edit` or `agents_grant`.
  `agent_self` is the self path, and it can't touch grants.

Other grants (`secrets`, `role`, `can_invoke`, `push_path_globs`) can still
be handed to ordinary agents by an `agents_grant` holder; that is a known
gap. Details in [Agents](agents.md#kyle-only-tools-and-protected-agents).

## The other guardrails, briefly

- **Network walls:** the tool-executor is the single door out for
  **tools** — a tool's code reaches a third-party API from there, with its
  secret injected for that one call, never from an agent's pod. Agent pods
  themselves *can* reach any host on port 443 (the egress rule is scoped to
  the port, not to hosts — the Workbench's anonymous clone and `npm ci`
  depend on it), and narrowing that is a known, deferred gap. What keeps it
  safe is that there is nothing in the pod worth sending: no Anthropic key,
  no tool secret, no git token. Services only accept traffic from the
  specific services that need them.
- **Anthropic key:** never in agent pods — a proxy injects it
  per-request, so agents literally have nothing to leak.
- **Everything is reviewed or logged:** skills, tools, and secret
  *declarations* live in git behind the [change loop](changes.md). Agent
  *definitions* are database rows instead — edits apply immediately, but
  every one is attributed and append-only in the agent's change log (see
  [Agents](agents.md)). Secret *values* live only in Kubernetes.

The full engineering version — threat model, the five-layer identity
roadmap, and what's live vs planned — is `docs/security.md` in the
repository.
