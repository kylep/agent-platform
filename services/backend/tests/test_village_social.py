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
    assert cmd(w, "answer", "kai", invite_id=iid, reply="decline").state == "applied"
    run(w, 20)
    assert invites(w)[iid]["state"] == "declined"
    assert all(s["op"] != "visit" for s in w.actors["kai"]["queue"])
    again = cmd(w, "answer", "kai", invite_id=iid, reply="accept")
    assert again.state == "refused" and "already declined" in again.reason


def test_invitation_checks():
    w = world()
    assert ops(w, {"op": "invite", "to": "pai", "place": "dock", "line": "x"}).state == "refused"
    assert ops(w, {"op": "invite", "to": "nobody", "place": "dock", "line": "x"}).state == "refused"
    assert ops(w, {"op": "invite", "to": "kai", "place": "the moon", "line": "x"}).state == "refused"
    assert ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "x"}).state == "applied"
    dup = ops(w, {"op": "invite", "to": "kai", "place": "square", "line": "y"})
    assert dup.state == "refused" and "already invited" in dup.data["ops"][0]["reason"]
    (iid,) = invites(w)
    assert cmd(w, "answer", "olu", invite_id=iid, reply="accept").state == "refused"   # not for olu
    assert cmd(w, "answer", "kai", invite_id="i99", reply="accept").state == "refused"


def test_accepted_visit_meets_and_records_who_sat_together():
    w = world()
    iid = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "dock?"}).data["ops"][0]["invite_id"]
    append(w, [{"op": "visit", "target": "dock", "id": "pv"}])
    res = cmd(w, "answer", "kai", invite_id=iid, reply="accept")
    assert res.state == "applied" and res.data["visit_step"] == f"v{iid}"
    assert w.actors["kai"]["queue"][-1]["op"] == "visit"
    evs = run(w, 400)
    met = [e for e in evs if e.kind == "visit_started" and e.data.get("together")]
    assert len(met) == 1 and set(met[0].subjects) == {"pai", "kai"}
    assert invites(w)[iid]["state"] == "met"
    assert social.state(w)["visits"][0]["who"] == ["pai", "kai"]


def test_nobody_waits_past_60_seconds():
    w = world()
    iid = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "dock?"}).data["ops"][0]["invite_id"]
    cmd(w, "answer", "kai", invite_id=iid, reply="accept")
    kai = w.actors["kai"]
    ops(w, {"op": "remove", "step_id": f"v{iid}"}, persona="kai")      # kai changes its mind
    far(w, "kai")
    append(w, [{"op": "visit", "target": "dock", "id": "pv"}])
    done_at = arrived = None
    for _ in range(WAIT_TICKS + 600):
        for e in w.step():
            if e.kind == "visit_started" and e.actor == "pai" and arrived is None:
                arrived = w.tick
            if e.kind == "step_done" and e.data.get("step") == "pv":
                done_at = w.tick
        if done_at:
            break
    assert arrived is not None and done_at is not None
    waited = done_at - arrived
    assert waited > 10 * TICK_HZ                      # it did wait, longer than a plain visit
    assert waited <= WAIT_TICKS + 2 * TICK_HZ         # ...but not past 60 s
    assert invites(w)[iid]["state"] == "lapsed"
    assert kai["queue"] == [] or all(s["op"] != "visit" for s in kai["queue"])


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
    pai = w.actors["pai"]
    pid = w.new_piece("wood", pai["x"], pai["y"], f"carry:{pai['id']}")
    assert ops(w, {"op": "set_aside", "material": "wood", "n": 1}).state == "applied"
    before = w.material_counts()
    iid = ops(w, {"op": "invite", "to": "kai", "place": "dock", "line": "dock?"}).data["ops"][0]["invite_id"]
    append(w, [{"op": "visit", "target": "dock", "id": "pv"}])
    cmd(w, "answer", "kai", invite_id=iid, reply="accept")
    run(w, 400)
    assert invites(w)[iid]["state"] == "met"
    assert w.pieces[pid]["aside"] == "pai" and pid in pai["carry"]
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

def test_a_changed_pull_keeps_its_history_and_at_most_three_are_active():
    w = world()
    assert cmd(w, "pull", target="dock", toward="toward", line="I like the dock at dusk.").state == "applied"
    assert cmd(w, "pull", target="dock", toward="away", line="The dock is too busy now.").state == "applied"
    rec = social.state(w)["pulls"]["pai"]
    assert [p["line"] for p in rec["active"]] == ["The dock is too busy now."]
    assert [p["line"] for p in rec["history"]] == ["I like the dock at dusk."]
    for place in ("square", "workshop", "kai"):
        assert ops(w, {"op": "pull", "target": place, "toward": "toward", "line": f"drawn to {place}"}
                   ).state == "applied"
    assert len(rec["active"]) == LIMITS["pulls_active"]
    assert [p["about"] for p in rec["active"]] == ["square", "workshop", "kai"]
    assert len(rec["history"]) == 2
    bad = cmd(w, "pull", target="dock", toward="sideways", line="x")
    assert bad.state == "refused"
    assert glue.EngineView(lambda: w).look("pai")["self"]["pulls"][0]["target"] == "square"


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
    desk.observe(w, w.drain_events())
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
    rows = social.knowledge_rows(w, w.drain_events())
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
    desk.observe(w, w.drain_events())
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
    reply = await village.hub.wait("pai", "0")
    assert reply["reminders"] == ["I sat here with Kai once"]
    assert "I sat here with Kai once" not in repr(village.view.look("pai"))
    await village.tend()
    async with sf() as s:
        from agentplatform.db import VillageNote
        assert (await s.execute(select(VillageNote))).scalars().one().shown_session_id == "t2"
