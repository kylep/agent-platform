"""U8a social play (plan §5.2, §7, §12 P2): invitations and shared visits,
pulls, told news, consent/keepsake actions, private knowledge and reminders,
and peer queue visibility."""
import pytest
from sqlalchemy import select

from agentplatform.village import actions, glue, social
from agentplatform.village import contract as c
from agentplatform.village.contract import LIMITS, TICK_HZ, Command
from agentplatform.village.mapdata import LANDMARKS
from agentplatform.village.world import World

WAIT_TICKS = LIMITS["invite_wait_s"] * TICK_HZ


def world(**rules):
    w = World(rules={"players": ["pai", "kai", "olu"], **rules})
    glue.install_world(w)
    return w


def cmd(w, action, persona="pai", **args):
    return w.apply(Command("s1", "planner", action, args, persona=persona))


def ops(w, *ops_, persona="pai"):
    a = w.actors[persona]
    return cmd(w, "edit_queue", persona, base_version=a["queue_version"], ops=list(ops_))


def append(w, steps, persona="pai"):
    return ops(w, {"op": "append", "steps": steps}, persona=persona)


def run(w, ticks):
    out = []
    for _ in range(ticks):
        out += w.step()
    return out


def far(w, persona, xy=(2, 2)):
    w.actors[persona]["x"], w.actors[persona]["y"] = xy


def invites(w):
    return social.state(w)["invites"]


def sealed(w):
    """One tick (the social system seals private fields), then the private buffer."""
    w.step()
    return social.drain_private(w)


# --- invitations and shared visits ------------------------------------------------------

def test_no_visit_unless_chosen():
    w = world()
    res = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "Sit at the dock with me?"})
    assert res.state == "applied"
    evs = run(w, 40)
    assert [e for e in evs if e.kind == "visit_started"] == []
    assert all(s["op"] != "visit" for s in w.actors["kai"]["queue"])
    (inv,) = invites(w).values()
    assert inv["state"] == "open"
    # the invitee sees it in its own look; the inviter sees what it sent
    view = glue.EngineView(lambda: w)
    assert view.look("kai")["self"]["invitations"][0]["id"] == inv["id"]
    assert view.look("pai")["self"]["invited"][0]["to"] == "kai"


def test_decline_creates_no_visit_and_later_keeps_it_answerable():
    w = world()
    iid = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "dock?"}).data["ops"][0]["invite_id"]
    assert cmd(w, "answer", "kai", invite_id=iid, reply="later").state == "applied"
    assert invites(w)[iid]["state"] == "later"
    twice = cmd(w, "answer", "kai", invite_id=iid, reply="later")          # no "later" spam
    assert twice.state == "refused"
    assert cmd(w, "answer", "kai", invite_id=iid, reply="decline").state == "applied"
    run(w, 20)
    assert iid not in invites(w)                                           # finished: pruned
    assert all(s["op"] != "visit" for s in w.actors["kai"]["queue"])
    again = cmd(w, "answer", "kai", invite_id=iid, reply="accept")
    assert again.state == "refused"


def test_re_inviting_after_an_ending_waits_for_a_cooldown():
    w = world()
    iid = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "dock?"}).data["ops"][0]["invite_id"]
    cmd(w, "answer", "kai", invite_id=iid, reply="decline")
    run(w, 2)
    soon = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "please?"})
    assert soon.state == "refused" and "few minutes" in soon.data["ops"][0]["reason"]
    back = ops(w, {"op": "invite", "to": "pai", "place": "dock", "line": "me then?"}, persona="kai")
    assert back.state == "refused"                                         # the pair, either way
    run(w, social.INVITE_COOLDOWN_S * TICK_HZ)
    assert ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "now?"}).state == "applied"
    assert social.state(w)["cooldown"] == {}


def test_invitation_checks():
    w = world()
    assert ops(w, {"op": "invite", "to": "pai", "place": "dock", "line": "x"}).state == "refused"
    assert ops(w, {"op": "invite", "to": "nobody", "place": "dock", "line": "x"}).state == "refused"
    assert ops(w, {"op": "invite", "to": "kai", "place": "the moon", "line": "x"}).state == "refused"
    assert ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "x"}).state == "applied"
    dup = ops(w, {"op": "invite", "to": "kai", "place": "square", "line": "y"})
    assert dup.state == "refused" and "already have an invitation" in dup.data["ops"][0]["reason"]
    (iid,) = invites(w)
    assert cmd(w, "answer", "olu", invite_id=iid, reply="accept").state == "refused"   # not for olu
    assert cmd(w, "answer", "kai", invite_id="i99", reply="accept").state == "refused"


def test_accept_that_cannot_queue_the_visit_is_refused_and_the_invite_stays_open():
    w = world()
    iid = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "dock?"}).data["ops"][0]["invite_id"]
    w.closing["no_big"] = True
    kai = w.actors["kai"]
    from agentplatform.village import tasks
    kai["queue"] = [{"op": "rest", "id": f"f{i}", "state": "queued", "deps": [], "target": None}
                    for i in range(tasks.QUEUE_CAP)]                      # a full list
    res = cmd(w, "answer", "kai", invite_id=iid, reply="accept")
    assert res.state == "refused" and "stays open" in res.reason
    assert invites(w)[iid]["state"] == "open" and invites(w)[iid]["answered_at"] is None


def test_accepted_visit_meets_and_records_who_sat_together():
    w = world()
    iid = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "dock?"}).data["ops"][0]["invite_id"]
    append(w, [{"op": "visit", "target": "dock", "id": "pv"}])
    res = cmd(w, "answer", "kai", invite_id=iid, reply="accept")
    assert res.state == "applied" and res.data["visit_step"] == f"v{iid}"
    step = w.actors["kai"]["queue"][-1]
    x, y = LANDMARKS["dock"]
    assert step["op"] == "visit" and step["target"] == f"tile:{x},{y}"     # the resolved spot
    evs = run(w, 400)
    met = [e for e in evs if e.kind == "visit_started" and e.data.get("together")]
    assert len(met) == 1 and set(met[0].subjects) == {"pai", "kai"}
    assert iid not in invites(w)
    assert social.state(w)["visits"][0]["who"] == ["pai", "kai"]


def _wait_alone_at_dock(w, iid):
    """pai visits the dock for an accepted invitation kai never keeps; returns
    (tick pai arrived, tick its visit step finished)."""
    done_at = arrived = None
    for _ in range(WAIT_TICKS + 2000):
        for e in w.step():
            if e.kind == "visit_started" and e.actor == "pai" and arrived is None:
                arrived = w.tick
            if e.kind == "step_done" and e.data.get("step") == "pv":
                done_at = w.tick
        if done_at:
            return arrived, done_at
    raise AssertionError("pai never finished its visit")


def test_nobody_waits_past_60_seconds():
    w = world()
    iid = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "dock?"}).data["ops"][0]["invite_id"]
    cmd(w, "answer", "kai", invite_id=iid, reply="accept")
    ops(w, {"op": "remove", "step_id": f"v{iid}"}, persona="kai")      # kai changes its mind
    far(w, "kai")
    append(w, [{"op": "visit", "target": "dock", "id": "pv"}])
    arrived, done_at = _wait_alone_at_dock(w, iid)
    waited = done_at - arrived
    assert waited > 10 * TICK_HZ                      # it did wait, longer than a plain visit
    assert waited <= WAIT_TICKS + 2 * TICK_HZ         # ...but not past 60 s
    assert iid not in invites(w)                      # lapsed and pruned


def test_the_wait_clock_starts_from_someone_actually_at_the_place():
    w = world()
    iid = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "dock?"}).data["ops"][0]["invite_id"]
    cmd(w, "answer", "kai", invite_id=iid, reply="accept")
    ops(w, {"op": "remove", "step_id": f"v{iid}"}, persona="kai")
    far(w, "kai")
    inv = invites(w)[iid]
    w.actors["pai"]["x"], w.actors["pai"]["y"] = inv["x"], inv["y"]       # passing the dock early
    run(w, 1)
    assert "pai" in inv["arrived"]
    far(w, "pai", (40, 10))                                               # ...and leaving
    run(w, 1)
    assert inv["arrived"] == {}
    run(w, WAIT_TICKS)                                                    # time passes elsewhere
    assert invites(w)[iid]["state"] == "accepted"                         # not lapsed by the old pass
    append(w, [{"op": "visit", "target": "dock", "id": "pv"}])
    arrived, done_at = _wait_alone_at_dock(w, iid)
    assert done_at - arrived > 10 * TICK_HZ                               # a full wait from arrival


def test_a_wait_for_an_invitation_partner_gives_way_after_60_seconds():
    w = world()
    ops(w, {"op": "invite", "to": "kai", "place": "square", "line": "meet me?"})
    far(w, "kai", (60, 35))
    w.actors["kai"]["habits"] = []
    append(w, [{"op": "wait_for", "target": "kai", "id": "wk"}])
    run(w, 2)
    (step,) = w.actors["pai"]["queue"]
    assert step["state"] == "blocked"
    step["blocked_since"] = w.tick - WAIT_TICKS + 2      # (pai would otherwise walk over to kai)
    assert not [e for e in run(w, 1) if e.kind == "step_skipped"]
    evs = run(w, 2)
    skipped = [e for e in evs if e.kind == "step_skipped" and e.data.get("step") == "wk"]
    assert skipped and skipped[0].data["reason"] == "moving on"
    assert not [e for e in evs if e.kind == "step_failed" and e.data.get("step") == "wk"]


def test_visits_never_use_set_aside_supplies():
    w = world()
    run(w, 1)
    # Isolate from residents: they gather and regrow material on their own (T2),
    # which is not what this checks. They are seeded once, so they stay gone.
    for aid in [k for k, a in w.actors.items() if a["kind"] != "character"]:
        del w.actors[aid]
    pai = w.actors["pai"]
    pid = w.new_piece("wood", pai["x"], pai["y"], f"carry:{pai['id']}")
    spare = w.new_piece("reeds", pai["x"], pai["y"])
    assert ops(w, {"op": "set_aside", "material": "wood", "n": 1}).state == "applied"
    assert ops(w, {"op": "set_aside", "pieces": [spare]}).state == "applied"
    aside = {p: dict(w.pieces[p]) for p in (pid, spare)}
    before = w.material_counts()
    iid = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "dock?"}).data["ops"][0]["invite_id"]
    append(w, [{"op": "visit", "target": "dock", "id": "pv"}])
    cmd(w, "answer", "kai", invite_id=iid, reply="accept")
    evs = run(w, 400)
    assert [e for e in evs if e.kind == "visit_started" and e.data.get("together")]
    assert sorted(a for a in w.actors if w.actors[a]["kind"] != "character") == []
    assert w.pieces[pid]["aside"] == "pai" and pid in pai["carry"]
    assert w.pieces[spare] == aside[spare]                      # untouched where it lay
    assert not [e for e in evs if e.kind == "pickup"]           # nobody took anything
    assert w.material_counts() == before


def test_conflict_rule_gives_a_blocked_reason():
    w = world()
    pai, kai = w.actors["pai"], w.actors["kai"]
    pid = w.new_piece("wood", kai["x"], kai["y"])
    ops(w, {"op": "set_aside", "pieces": [pid]}, persona="kai")
    append(w, [{"op": "pickup", "target": pid, "id": "grab"}])
    run(w, 60)
    step = next(s for s in pai["queue"] if s["id"] == "grab")
    assert step["state"] == "blocked" and step["blocked_reason"] == "Kai set that aside"


# --- pulls ----------------------------------------------------------------------------------

PULL_TICKS = social.PULL_COOLDOWN_S * TICK_HZ


def test_a_changed_pull_keeps_its_history_and_at_most_three_are_active():
    w = world()
    assert cmd(w, "pull", target="dock", toward="toward", line="I like the dock at dusk.").state == "applied"
    run(w, PULL_TICKS)
    assert cmd(w, "pull", target="dock", toward="away", line="The dock is too busy now.").state == "applied"
    rec = social.state(w)["pulls"]["pai"]
    assert [p["line"] for p in rec["active"]] == ["The dock is too busy now."]
    assert [p["line"] for p in rec["history"]] == ["I like the dock at dusk."]
    for place in ("square", "workshop", "kai"):
        run(w, PULL_TICKS)
        assert ops(w, {"op": "pull", "target": place, "toward": "toward", "line": f"drawn to {place}"}
                   ).state == "applied"
    assert len(rec["active"]) == LIMITS["pulls_active"]
    assert [p["about"] for p in rec["active"]] == ["square", "workshop", "kai"]
    assert len(rec["history"]) == 2
    bad = cmd(w, "pull", target="dock", toward="sideways", line="x")
    assert bad.state == "refused"
    assert glue.EngineView(lambda: w).look("pai")["self"]["pulls"][0]["target"] == "square"


def test_pulls_are_rate_limited():
    w = world()
    assert cmd(w, "pull", target="dock", toward="toward", line="a").state == "applied"
    fast = cmd(w, "pull", target="dock", toward="toward", line="b")
    other = cmd(w, "pull", target="square", toward="toward", line="c")
    assert fast.state == other.state == "refused"
    assert len([e for e in w.drain_events() if e.kind == "pull_set"]) == 1


def test_pull_toward_a_character_addresses_them():
    w = world()
    w.apply(Command("s1", "planner", "pull", {"target": "kai", "toward": "toward", "line": "Kai is kind."},
                    persona="pai"))
    (ev,) = [e for e in w.drain_events() if e.kind == "pull_set"]
    assert ev.subjects == ["kai"]


# --- tell and private knowledge ---------------------------------------------------------------

def test_tell_creates_told_knowledge_only_for_listeners_in_view():
    w = world()
    far(w, "olu")
    ops(w, {"op": "tell", "line": "Careful with reed rope.", "claim": "reed rope snaps under a cart",
            "rule_key": "reed_rope"})
    desk = social.PrivateDesk()
    desk.open("s1")
    desk.observe(w, sealed(w))
    view = glue.EngineView(lambda: w, desk=desk)
    kai = view.private("kai")
    assert kai["knowledge"] == [{"kind": "told", "text": "reed rope snaps under a cart",
                                 "source": "agent:pai"}]
    assert view.private("kai")["knowledge"] == []           # delivered once
    assert view.private("olu")["knowledge"] == []           # out of view
    assert view.private("pai")["knowledge"] == []           # not the teller
    (row,) = desk.rows
    assert row["agent"] == "kai" and row["rule_key"] == "reed_rope" and row["source_agent"] == "pai"


def test_rule_outcomes_become_tried_and_saw_rows():
    w = world()
    far(w, "olu")
    w.emit("rule_outcome", "pai", ["o1"], "the rope snapped under the cart",
           {"rule_key": "reed_rope", "ok": False, "claim": "reed rope does not hold a loaded cart",
            "witnesses": w.in_view(w.actors["pai"])})
    rows = social.knowledge_rows(w, sealed(w))
    assert {(r["agent"], r["kind"]) for r in rows} == {("pai", "tried"), ("kai", "saw")}


def test_private_text_never_reaches_events_frames_or_the_public_view():
    w = world()
    desk = social.PrivateDesk()
    secret = "ZQX-private-note-token"
    desk.open("s1", [{"id": "n1", "agent": "pai", "text": secret, "links": ["square"]}])
    w.actors["pai"]["x"], w.actors["pai"]["y"] = LANDMARKS["square"]
    view = glue.EngineView(lambda: w, desk=desk)
    assert view.private("pai")["reminders"] == [secret]
    evs = run(w, 20)
    blob = repr([e.to_dict() for e in evs]) + repr(w.frame()) + repr(glue.public_view(w.to_snapshot()))
    assert secret not in blob and secret not in repr(w.to_snapshot())
    assert secret not in repr(view.look("kai")) and view.private("kai")["reminders"] == []


# --- reminders -------------------------------------------------------------------------------

def test_a_reminder_fires_at_most_once_per_session_and_never_delays_work():
    plain, with_notes = world(), world()
    desk = social.PrivateDesk()
    desk.open("s1", [{"id": "n1", "agent": "pai", "text": "the dock bench wobbled", "links": ["dock"]},
                     {"id": "n2", "agent": "pai", "text": "no links, never a reminder", "links": []}])
    view = glue.EngineView(lambda: with_notes, desk=desk)
    for w in (plain, with_notes):
        append(w, [{"op": "walk", "target": "dock", "id": "w1"}, {"op": "walk", "target": "square", "id": "w2"}])
    fired = []
    for _ in range(600):
        plain.step()
        with_notes.step()
        fired += view.private("pai")["reminders"]
    assert fired == ["the dock bench wobbled"]
    assert desk.shown == ["n1"]
    assert plain.state_hash() == with_notes.state_hash()      # the hands never noticed
    desk.open("s2", [{"id": "n1", "agent": "pai", "text": "the dock bench wobbled", "links": ["dock"]}])
    with_notes.actors["pai"]["x"], with_notes.actors["pai"]["y"] = LANDMARKS["dock"]
    assert view.private("pai")["reminders"] == ["the dock bench wobbled"]   # a new session


def test_at_most_two_reminders_per_wait():
    w = world()
    desk = social.PrivateDesk()
    desk.open("s1", [{"id": f"n{i}", "agent": "pai", "text": f"kai memory {i}", "links": ["kai"]}
                     for i in range(3)])
    view = glue.EngineView(lambda: w, desk=desk)
    assert len(view.private("pai")["reminders"]) == 2
    assert view.private("pai")["reminders"] == ["kai memory 2"]


async def test_desk_flushes_rows_and_load_skips_notes_already_shown(sf):
    from agentplatform.db import VillageKnowledge, VillageNote
    async with sf() as s:
        s.add_all([VillageNote(id="n1", agent="pai", session_id="s0", text="old", links=["dock"]),
                   VillageNote(id="n2", agent="pai", session_id="s0", text="newer", links=["dock"]),
                   VillageNote(id="n3", agent="pai", session_id="s0", text="unlinked", links=[]),
                   VillageNote(id="n4", agent="kai", session_id="s0", text="kai's", links=["dock"])])
        await s.commit()
    notes = await social.load_notes(sf, "s1", ["pai"])
    assert [n["id"] for n in notes] == ["n1", "n2"]             # a new note keeps the earlier one
    w = world()
    w.actors["pai"]["x"], w.actors["pai"]["y"] = LANDMARKS["dock"]
    desk = social.PrivateDesk()
    desk.open("s1", notes)
    assert desk.take("pai", w)["reminders"] == ["old", "newer"]
    w.actors["kai"]["x"], w.actors["kai"]["y"] = LANDMARKS["dock"]
    ops(w, {"op": "tell", "line": "hi", "claim": "clay must dry"})
    desk.observe(w, sealed(w))
    await desk.flush(sf)
    async with sf() as s:
        rows = list((await s.execute(select(VillageKnowledge))).scalars())
        shown = {n.id: n.shown_session_id for n in (await s.execute(select(VillageNote))).scalars()}
    assert {(r.agent, r.kind, r.text, r.source_agent) for r in rows} == {
        ("kai", "told", "clay must dry", "pai")}
    assert shown == {"n1": "s1", "n2": "s1", "n3": None, "n4": None}
    assert await social.load_notes(sf, "s1", ["pai"]) == []
    assert len(await social.load_notes(sf, "s2", ["pai"])) == 2


# --- peer queue visibility ------------------------------------------------------------------------

def test_peer_visibility_defaults_to_next3_in_view():
    assert c.DEFAULT_RULES["peer_queue_visibility"] == "next3_in_view"
    assert "next3_in_view" in c.RULE_CHOICES["peer_queue_visibility"]


@pytest.mark.parametrize("rule, shown", [("next3_in_view", 3), ("next1", 1), ("full", 5), ("none", None)])
def test_peer_steps_follow_the_rule_and_only_inside_the_view_circle(rule, shown):
    w = world(peer_queue_visibility=rule)
    w.actors["kai"]["habits"] = []
    append(w, [{"op": "rest", "id": f"r{i}"} for i in range(5)], persona="kai")
    view = glue.EngineView(lambda: w)
    (kai,) = [p for p in view.look("pai")["nearby"]["people"] if p["id"] == "kai"]
    if shown is None:
        assert "next" not in kai
    else:
        assert [s["op"] for s in kai["next"]] == ["rest"] * shown
    far(w, "kai")
    assert all(p["id"] != "kai" for p in view.look("pai")["nearby"]["people"])


# --- action handlers ----------------------------------------------------------------------------------

class FakePorts:
    def __init__(self):
        self.calls = []

    async def apply_world(self, action, args):
        self.calls.append((action, args))
        return c.CommandResult("accepted", data={"seq": len(self.calls)})


def ctx(ports, role="planner"):
    return actions.ActionContext(session_id="s1", persona="pai", run_id="r1", role=role, ports=ports)


@pytest.mark.parametrize("action, args", [
    ("invite", {"to": "kai", "place": "dock", "line": "come sit"}),
    ("answer", {"invite_id": "i1", "reply": "accept"}),
    ("pull", {"target": "dock", "toward": "toward", "line": "I like it here"}),
    ("consent", {"to": "kai", "scope": "once"}),
    ("keepsake", {"object_id": "o1", "sentence": "we finished this in the rain"}),
])
async def test_social_actions_journal_one_world_command(action, args):
    ports = FakePorts()
    res = await actions.dispatch(ctx(ports), action, {"request_id": "q1", **args})
    assert res.state == "accepted" and ports.calls[0][0] == action
    assert action in (await actions.dispatch(ctx(ports), "help", {})).data["actions"]


@pytest.mark.parametrize("action, args", [
    ("invite", {"to": "pai", "place": "dock", "line": "me?"}),
    ("pull", {"target": "dock", "toward": "north", "line": "x"}),
    ("consent", {"to": "pai", "scope": "once"}),
])
async def test_social_actions_refuse_obvious_mistakes_before_journaling(action, args):
    ports = FakePorts()
    res = await actions.dispatch(ctx(ports), action, {"request_id": "q1", **args})
    assert res.state == "refused" and ports.calls == []


def test_world_runs_the_consent_and_keepsake_actions():
    w = world()
    assert cmd(w, "consent", to="kai", scope="session").state == "applied"
    assert w.consents == [{"owner": "pai", "to": "kai", "scope": "session"}]
    assert cmd(w, "keepsake", object_id="o9", sentence="x").state == "refused"


def test_social_state_survives_a_snapshot():
    w = world()
    ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "dock?"})
    cmd(w, "pull", target="dock", toward="toward", line="nice")
    w2 = World.from_snapshot(w.to_snapshot())
    glue.install_world(w2)
    assert w2.state_hash() == w.state_hash()
    run(w, 30)
    run(w2, 30)
    assert w2.state_hash() == w.state_hash()


# --- host wiring ------------------------------------------------------------------------------------

async def test_a_new_linked_note_reminds_the_planner_inside_its_wait(sf, producer, seed_agent):
    from tests.test_village_e2e import _reflection_caller
    eng, village, run_id = await _reflection_caller(sf, producer, seed_agent)
    pai = eng.world.actors["pai"]
    note = {"action": "note", "args": {"request_id": "n1", "text": "I sat here with Kai once",
                                       "links": [f"tile:{pai['x']},{pai['y']}"]}}
    assert (await village.port.call("pai", run_id, note))["data"]["state"] == "accepted"
    from agentplatform.village.commands import Caller
    planner = Caller(run_id="p1", agent="village-planner", persona="pai", role="planner", slot=None,
                     session_id="t2", session_state="live")
    reply = await village.port.handler.read(planner, "wait", {"cursor": "0"})
    assert reply["reminders"] == ["I sat here with Kai once"]
    assert "I sat here with Kai once" not in repr(village.view.look("pai"))
    async with sf() as s:          # saved before the reply left: no tend() needed
        from agentplatform.db import VillageNote
        assert (await s.execute(select(VillageNote))).scalars().one().shown_session_id == "t2"
    # a resume (or a fresh engine process) never fires it again this session
    await village.resume()
    fresh = social.PrivateDesk()
    await social.open_desk(fresh, sf, "t2", ["pai"])
    for desk in (village.desk, fresh):
        assert desk.take("pai", eng.world)["reminders"] == []


# --- desk durability and caps --------------------------------------------------------------------------

def _tell(w, claim, persona="pai"):
    ops(w, {"op": "tell", "line": "listen", "claim": claim}, persona=persona)


def test_knowledge_is_deduped_capped_per_teller_and_paced_per_reply():
    w = world()
    far(w, "olu")
    desk = social.PrivateDesk()
    desk.open("s1")
    for i in range(social.TOLD_PER_TELLER + 10):
        _tell(w, f"claim {i}")
        _tell(w, f"claim {i}")                     # repeats add nothing
    desk.observe(w, sealed(w))
    assert len(desk.rows) == social.TOLD_PER_TELLER
    got = []
    while True:
        part = desk.take("kai", w)["knowledge"]
        if not part:
            break
        assert len(part) <= social.KNOWLEDGE_PER_REPLY
        got += part
    assert len(got) == social.TOLD_PER_TELLER


def test_knowledge_per_persona_cap_holds_across_tellers():
    w = world()
    desk = social.PrivateDesk()
    desk.open("s1")
    for i in range(social.KNOWLEDGE_PER_PERSONA + 20):     # saw rows have no teller cap
        desk.observe(w, [c.Event(0, "rule_outcome", "pai", [], f"outcome {i}",
                                 {"claim": f"c{i}", "witnesses": ["kai", "pai"]})])
    assert desk.gained["kai"] == social.KNOWLEDGE_PER_PERSONA
    assert sum(1 for r in desk.rows if r["agent"] == "kai") == social.KNOWLEDGE_PER_PERSONA


def test_reopening_the_same_session_keeps_unsaved_state():
    w = world()
    desk = social.PrivateDesk()
    note = {"id": "n1", "agent": "pai", "text": "here again", "links": ["kai"]}
    desk.open("s1", [note])
    _tell(w, "clay must dry", persona="kai")
    desk.observe(w, sealed(w))
    assert desk.take("pai", w)["reminders"] == ["here again"]
    desk.open("s1", [note])                       # resume before any flush
    assert desk.take("pai", w)["reminders"] == []
    assert desk.shown == ["n1"] and len(desk.rows) == 2
    desk.open("s2", [note])                       # a new session starts clean
    assert desk.rows == [] and desk.take("pai", w)["reminders"] == ["here again"]


async def test_dedupe_and_caps_survive_a_process_restart(sf):
    w = world()
    far(w, "olu")
    desk = social.PrivateDesk()
    await social.open_desk(desk, sf, "s1", ["pai", "kai", "olu"])
    _tell(w, "reed rope snaps")
    desk.observe(w, sealed(w))
    await desk.flush(sf)
    fresh = social.PrivateDesk()
    await social.open_desk(fresh, sf, "s1", ["pai", "kai", "olu"])
    _tell(w, "reed rope snaps")
    fresh.observe(w, sealed(w))
    assert fresh.rows == [] and fresh.gained == {"kai": 1} and fresh.told_by == {"pai": 1}


# --- the tell claim stays private ----------------------------------------------------------------------

def test_a_tell_claim_never_reaches_the_public_event_or_the_events_api():
    from agentplatform.api.village import event_out
    from agentplatform.db import VillageEvent
    w = world()
    secret = "ZQX-told-claim-token"
    ops(w, {"op": "tell", "line": "a word about rope", "claim": secret, "rule_key": "reed_rope"})
    evs = run(w, 3)
    (tell,) = [e for e in evs if e.kind == "tell"]
    assert tell.public_text == "a word about rope"
    assert set(tell.data) == {"line"}
    assert secret not in repr([e.to_dict() for e in evs]) + repr(w.to_snapshot())
    row = VillageEvent(seq=1, session_id="s1", tick=1, kind="tell", actor="pai",
                       data={"line": "x", "claim": secret, "witnesses": ["kai"]})
    assert secret not in repr(event_out(row)) and "witnesses" not in event_out(row)["data"]
    # ...yet the listener still learns it
    desk = social.PrivateDesk()
    desk.open("s1")
    ops(w, {"op": "tell", "line": "again", "claim": secret})
    desk.observe(w, sealed(w))
    assert [k["text"] for k in desk.take("kai", w)["knowledge"]] == [secret]


def test_rule_outcomes_are_sealed_too():
    w = world()
    w.emit("rule_outcome", "pai", [], "the rope snapped", {"rule_key": "reed_rope", "ok": False,
                                                           "claim": "hidden", "witnesses": ["kai"]})
    (ev,) = [e for e in run(w, 1) if e.kind == "rule_outcome"]
    assert "claim" not in ev.data and "witnesses" not in ev.data and ev.data["rule_key"] == "reed_rope"


# --- recovery yields the same knowledge as an uninterrupted run ------------------------------------------

async def _engine(sf, producer):
    from agentplatform.village import host
    from agentplatform.village.main import Engine, NullLock
    from tests.test_village_e2e import _no_codex, _no_quota
    from tests.test_village_store import T0, Now
    eng = Engine(sf, producer, lock=NullLock(), now=Now(T0), quota=_no_quota, codex_in_use=_no_codex)
    await eng.acquire_lock_once()
    await eng.boot()
    return eng, host.attach(eng, global_concurrency=8)


async def _told_rows(sf):
    from agentplatform.db import VillageKnowledge
    async with sf() as s:
        return sorted((r.agent, r.text) for r in (await s.execute(select(VillageKnowledge))).scalars())


async def test_a_tell_applied_but_not_flushed_before_a_crash_is_recovered_once(sf, producer):
    from agentplatform.db import VillageSession
    eng, village = await _engine(sf, producer)
    async with sf() as s:
        s.add(VillageSession(id="t9", day="2026-11-28", kind="test", state="scheduled",
                             length_min=30, quota_at_start={"override": True}))
        await s.commit()
    await eng.clock.poll()
    assert eng.live and set(eng.world.actors) >= {"pai", "kai"}
    w = eng.world           # (no direct edits: replay must see the same world)
    sid = eng.session_id

    async def tell(claim):
        await eng.journal.submit(sid, "planner", "edit_queue", {
            "base_version": w.actors["pai"]["queue_version"],
            "ops": [{"op": "tell", "line": "listen", "claim": claim}]}, persona="pai")
        for _ in range(3):
            eng.tick_once()
        await eng.writer.flush()          # events and apply ticks reached the DB; the desk did not

    await tell("saved before the crash")
    await village.desk.flush(sf)
    await tell("lost in the crash")
    assert {r["text"] for r in village.desk.rows} == {"lost in the crash"}    # derived, never flushed
    uninterrupted = sorted((who, text) for who in ("kai", "olu")
                           for text in ("saved before the crash", "lost in the crash"))
    assert await _told_rows(sf) == sorted(r for r in uninterrupted if "saved" in r[1])

    # crash: a new engine process boots from the snapshot + journal and resumes the session.
    # Replayed ticks (or, for the last command, the first live tick) refill the sealed
    # buffer; the desk dedupes against the rows already saved.
    eng2, village2 = await _engine(sf, producer)
    await village2.resume()
    for _ in range(3):
        eng2.tick_once()
    await village2.desk.flush(sf)
    assert await _told_rows(sf) == uninterrupted                              # recovered, not doubled
    for _ in range(5):
        eng2.tick_once()
    await village2.desk.flush(sf)
    assert await _told_rows(sf) == uninterrupted
