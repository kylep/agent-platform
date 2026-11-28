"""P1 `village` tool action handlers (plan §7, U5).

Each handler takes an ActionContext (who is calling, in which run and role)
and the already-parsed args and returns a contract.CommandResult. Identity,
request_id idempotency and the journal belong to commands.py (U4); it calls
`dispatch()` after it has resolved the caller from the broker-verified
headers. Handlers never take an agent argument: the persona is ctx.persona.

Everything a handler touches outside this file goes through ActionPorts, so
commands.py (and tests) wire the real engine, store and planner_ops in.
Role and schema checks are repeated here as defence in depth.
"""
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Protocol

from . import contract as c
from .glossary import GLOSSARY
from .hands import ARG_HELP

FINAL_SLOT = "final"

# Wording for the plain-words `help` menu (one clause per action).
ACTION_HELP: dict[str, str] = {
    "help": "this menu",
    "look": "your character, to-do list, goals, habits and what is nearby",
    "wait": "planner only: sleep until something changes",
    "edit_queue": "change your to-do list with whole chunks of steps",
    "set_goals": "up to 3 goals and one public line",
    "set_habits": "when-then habits for you or one of your residents",
    "resident": "create, edit or retire one of your residents",
    "note": "keep a private note for your future self",
    "recall_notes": "search your own private notes",
    "mark": "mark a moment worth remembering: sentence, shared (up to 3 a session; ids in `look`)",
    "keepsake": "leave a small public mark on an object",
    "prompt": ("rewrite your whole 'how I play' section: section, kind permanent or trial, note, "
               "mark_id (applies when the session closes; Kyle can undo)"),
    "trial": "a trial in force this session: change_id, op keep (make it permanent) or renew (one more session)",
    "pull": "one public line about a place, object or character: target, toward 'toward' or 'away', line (up to 3)",
    "invite": "invite another character to a place: to, place, line (only they can accept)",
    "answer": "answer an invitation: invite_id, reply accept, decline or later",
    "consent": "let someone take your set-aside supplies",
    "propose_object": "propose a new object",
    "tomorrow": "final look-back only: write tomorrow's first ten minutes and an away note",
    "say": "say one short line aloud",
}


class ActionPorts(Protocol):
    """Seams into units this file does not own. Each is one small coroutine."""

    async def apply_world(self, action: str, args: dict[str, Any]) -> c.CommandResult:
        """Journal and apply a world-changing command for the caller (commands.py -> World.apply)."""

    async def look(self) -> dict[str, Any]:
        """Caller's own state: character, queue, goals, habits, nearby (view-limited),
        residents, wishes, today's block list. Built by the engine from the World."""

    async def queue_edit(self, base_version: int, ops: list[dict[str, Any]]) -> c.CommandResult:
        """planner_ops (U3): validate and apply edit_queue ops; data carries per-op refusals."""

    async def add_note(self, text: str, links: list[str]) -> str:
        """Append a private village_notes row for the caller; returns its id."""

    async def search_notes(self, q: str, limit: int) -> list[dict[str, Any]]:
        """The caller's own notes only, newest first; empty q lists the latest."""

    async def write_tomorrow(self, steps: list[dict[str, Any]], away_note: str | None) -> c.CommandResult:
        """Replace tomorrow's list (engine checks the ten-minute work budget) and emit tomorrow_written."""

    async def add_mark(self, sentence: str, shared: bool) -> c.CommandResult:
        """selfevo: a marked moment at the caller's tick and place (≤3 per session)."""

    async def propose_change(self, section: str, kind: str, note: str | None,
                             mark_id: str | None) -> c.CommandResult:
        """selfevo: a pending "how I play" change; supersedes an earlier pending one."""

    async def set_trial(self, change_id: str, op: str) -> c.CommandResult:
        """selfevo: keep or renew a trial that is in force this session."""


@dataclass
class ActionContext:
    session_id: str
    persona: str
    run_id: str
    role: str                          # "planner" | "reflection" (village_runs.role)
    ports: ActionPorts
    slot: str | None = None            # reflection slot name; "final" for the last one
    rules: dict[str, Any] = field(default_factory=lambda: c.merged_rules(None))


Handler = Callable[[ActionContext, dict[str, Any]], Awaitable[c.CommandResult]]
HANDLERS: dict[str, Handler] = {}

NOTE_RECALL_LIMIT = 10
LONG_POLL_ACTIONS = frozenset({"wait"})   # served by the planner long-poll (U3/U4), not dispatch()


def refused(reason: str, **data: Any) -> c.CommandResult:
    return c.CommandResult(state="refused", reason=reason, data=data)


def applied(**data: Any) -> c.CommandResult:
    return c.CommandResult(state="applied", data=data)


def handler(name: str) -> Callable[[Handler], Handler]:
    if name not in c.ACTION_ROLES:
        raise ValueError(f"unknown village action {name!r}")

    def register(fn: Handler) -> Handler:
        HANDLERS[name] = fn
        return fn
    return register


async def dispatch(ctx: ActionContext, action: str, args: dict[str, Any]) -> c.CommandResult:
    """Role, schema and slot checks, then the handler. Never raises for caller mistakes."""
    roles = c.ACTION_ROLES.get(action)
    if roles is None:
        return refused(f"unknown action {action!r}; known: {sorted(c.ACTION_ROLES)}")
    if ctx.role not in roles:
        return refused(f"{action} is not available to a {ctx.role} run")
    if action in c.FINAL_SLOT_ONLY and ctx.slot != FINAL_SLOT:
        return refused(f"{action} can only be used in the final look-back of the session")
    body = {k: v for k, v in args.items() if k != "action"}
    errors = c.check(c.ACTION_ARGS[action], body)
    if errors:
        return refused("; ".join(errors[:5]), errors=errors)
    fn = HANDLERS.get(action)
    if fn is None:
        return refused(f"{action} is not available yet")
    return await fn(ctx, body)


# --- both roles --------------------------------------------------------------

@handler("help")
async def _help(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    menu = {a: ACTION_HELP[a] for a in c.ACTIONS
            if ctx.role in c.ACTION_ROLES[a] and (a in HANDLERS or a in LONG_POLL_ACTIONS)
            and (a not in c.FINAL_SLOT_ONLY or ctx.slot == FINAL_SLOT)}
    # `steps`: what each queue step needs, so a planner writes args right first time.
    return applied(role=ctx.role, actions=menu, steps=dict(ARG_HELP), glossary=dict(GLOSSARY))


@handler("look")
async def _look(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    return applied(**await ctx.ports.look())


@handler("say")
async def _say(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    return await ctx.ports.apply_world("say", args)


# Social actions (§7): each is one journaled world command for the caller's own
# character; the world (social.py) checks names, places and invitation state.
@handler("invite")
async def _invite(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    if str(args.get("to", "")).strip().lower() == ctx.persona:
        return refused("you can't invite yourself")
    return await ctx.ports.apply_world("invite", args)


@handler("answer")
async def _answer(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    return await ctx.ports.apply_world("answer", args)


@handler("pull")
async def _pull(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    if str(args.get("toward", "")).strip().lower() not in ("toward", "away"):
        return refused("toward must be 'toward' (drawn to it) or 'away' (put off by it)")
    return await ctx.ports.apply_world("pull", args)


@handler("consent")
async def _consent(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    if str(args.get("to", "")).strip().lower() == ctx.persona:
        return refused("your set-aside supplies are already yours")
    return await ctx.ports.apply_world("consent", args)


@handler("keepsake")
async def _keepsake(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    return await ctx.ports.apply_world("keepsake", args)


@handler("edit_queue")
async def _edit_queue(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    return await ctx.ports.queue_edit(args["base_version"], args["ops"])


# --- reflection only ---------------------------------------------------------

@handler("set_goals")
async def _set_goals(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    return await ctx.ports.apply_world("set_goals", args)


@handler("set_habits")
async def _set_habits(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    # The World refuses a target that is neither the caller nor one of its residents.
    return await ctx.ports.apply_world("set_habits", args)


@handler("resident")
async def _resident(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    # The World refuses residents the caller doesn't own (residents.resident_action).
    return await ctx.ports.apply_world("resident", args)


@handler("note")
async def _note(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    note_id = await ctx.ports.add_note(args["text"], list(args.get("links", [])))
    return applied(note_id=note_id)


@handler("recall_notes")
async def _recall_notes(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    return applied(notes=await ctx.ports.search_notes(args.get("q", ""), NOTE_RECALL_LIMIT))


@handler("tomorrow")
async def _tomorrow(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    return await ctx.ports.write_tomorrow(args["steps"], args.get("away_note"))


# --- self-evolution (U8b, selfevo.py) -------------------------------------------

@handler("mark")
async def _mark(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    return await ctx.ports.add_mark(args["sentence"], bool(args.get("shared", False)))


@handler("prompt")
async def _prompt(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    cap = int(ctx.rules.get("play_section_max_chars") or c.LIMITS["section"])
    if len(args["section"]) > cap:
        return refused(f"the section is at most {cap} characters")
    return await ctx.ports.propose_change(args["section"], args["kind"], args.get("note"),
                                          args.get("mark_id"))


@handler("trial")
async def _trial(ctx: ActionContext, args: dict[str, Any]) -> c.CommandResult:
    return await ctx.ports.set_trial(args["change_id"], args["op"])
