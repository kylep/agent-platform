"""U10 (plan §9 Replay / Since last time / Today so far, §12 P3): the day recap
and the replay are built by code from public event rows, snapshots and
shared marks only. No model calls, nothing private."""
from agentplatform.db import VillageEvent, VillageMark, VillageSession, VillageSnapshot
from agentplatform.village import recap as R
from agentplatform.village.world import new_world

SECRET = "UNSHARED-MARK-5521"
NOTE = "TRIAL-NOTE-8812"


def _ev(seq, tick, kind, actor=None, text=None, data=None, subjects=(), superseded=False):
    return {"seq": seq, "tick": tick, "kind": kind, "actor": actor, "subjects": list(subjects),
            "public_text": text, "data": data or {}, "superseded": superseded}


def _obj(oid, kind="footbridge", x=10, y=12, caption="the footbridge", ready=True):
    return {"id": oid, "kind": kind, "caption": caption, "x": x, "y": y, "ready": ready,
            "owner": "pai", "slots": [{"piece": "p1"}, {"piece": None}]}


def _states(open_objs=(), close_objs=()):
    w = new_world({"players": ["pai", "kai"]})
    before = w.to_snapshot()
    before["objects"] = {o["id"]: o for o in open_objs}
    after = w.to_snapshot()
    after["tick"] = 900
    after["objects"] = {o["id"]: o for o in close_objs}
    return before, after


def test_the_strip_uses_only_saved_non_superseded_build_move_dismantle_events():
    before, after = _states(open_objs=[_obj("o2", "handcart", 4, 4, "the cart"),
                                       _obj("o3", "drying_rack", 8, 8, "the rack")],
                            close_objs=[_obj("o1"), _obj("o2", "handcart", 20, 6, "the cart")])
    events = [
        _ev(1, 10, "object_first_ready", "pai", "the footbridge is ready", {"object": "o1"}),
        _ev(2, 12, "object_first_ready", "kai", "ghost is ready", {"object": "o9"},
            superseded=True),
        _ev(3, 20, "object_moved", "kai", "Kai moved the cart to the dock", {"object": "o2"}),
        _ev(4, 30, "object_dismantled", "pai", "Pai took apart the rack", {"object": "o3"}),
        _ev(5, 31, "say", "pai", "Hello."),
        # built, then taken apart in the same session: not in the saved state as built
        _ev(6, 40, "object_first_ready", "kai", "the dock is ready", {"object": "o5"}),
    ]
    strip = R.since_last_time(events, before, after)
    assert strip["empty"] is None
    items = strip["items"]
    assert [(i["kind"], i["object"]) for i in items] == [
        ("object_first_ready", "o1"), ("object_moved", "o2"), ("object_dismantled", "o3")]
    built, moved, gone = items
    assert built["before"] is None and built["after"]["x"] == 10
    assert built["sentence"] == "the footbridge is ready"
    assert moved["before"]["x"] == 4 and moved["after"]["x"] == 20
    assert gone["before"]["kind"] == "drying_rack" and gone["after"] is None


def test_the_strip_has_at_most_three_items():
    objs = [_obj(f"o{i}") for i in range(5)]
    before, after = _states(close_objs=objs)
    events = [_ev(i, i, "object_first_ready", "pai", f"o{i} ready", {"object": f"o{i}"})
              for i in range(5)]
    assert len(R.since_last_time(events, before, after)["items"]) == R.STRIP_MAX == 3


def test_an_empty_strip_says_the_exact_sentence():
    before, after = _states()
    strip = R.since_last_time([_ev(1, 1, "say", "pai", "hi")], before, after)
    assert strip == {"items": [], "empty": "Nothing new was built last session."}


def test_today_so_far_is_up_to_three_big_events_in_order():
    events = [
        _ev(1, 5, "guess_resolved", "kai", "Kai's hunch: reed rope holds"),
        _ev(2, 9, "object_first_use", "mo", "Mo used the bench for the first time", {"object": "o1"}),
        _ev(3, 12, "object_first_ready", "pai", "the bench is ready", {"object": "o1"}),
        _ev(4, 15, "wish_granted", "mo", "Mo's wish came true: the bench", {"object": "o1"}),
        _ev(5, 16, "say", "pai", "Done!"),
    ]
    today = R.today_so_far(events)
    # the three biggest kinds win, then they read in the order they happened
    assert [t["kind"] for t in today] == ["object_first_use", "object_first_ready", "wish_granted"]
    assert today[1]["caption"] == "the bench is ready" and today[1]["tick"] == 12


def test_replay_captions_equal_today_so_far():
    before, after = _states(close_objs=[_obj("o1")])
    events = [_ev(1, 0, "session_opened", None, "the session began"),
              _ev(2, 100, "object_first_ready", "pai", "the footbridge is ready", {"object": "o1"}),
              _ev(3, 200, "wish_granted", "mo", "Mo's wish came true", {"object": "o1"}),
              _ev(4, 900, "session_closed", None, "the session ended")]
    rep = R.build_replay(_session(), events, [_snap(0, "open", before), _snap(900, "close", after)], [])
    assert [p["caption"] for p in rep["plan"]["pauses"]] == [t["caption"] for t in rep["recap"]["today"]]
    assert [p["tick"] for p in rep["plan"]["pauses"]] == [100, 200]
    assert rep["plan"]["seconds"] == R.REPLAY_S and rep["plan"]["pause_s"] == R.PAUSE_S
    assert rep["new_objects"] == ["o1"]
    assert rep["frames"][0]["tick"] == 0 and rep["frames"][-1]["tick"] == 900


def test_a_shared_moment_opens_the_right_tick_with_its_sentence_unchanged():
    sentence = "The  bridge held, and Kai laughed — first time today!"
    marks = [_mark("pai", 420, sentence, shared=True), _mark("pai", 600, "later one", shared=True),
             _mark("kai", 300, SECRET, shared=False)]
    moments = R.moments(marks)
    assert moments == [{"agent": "pai", "tick": 420, "x": 3, "y": 4, "sentence": sentence,
                        "from_tick": 400, "to_tick": 440}]


def test_an_unshared_mark_never_appears():
    before, after = _states()
    marks = [_mark("kai", 300, SECRET, shared=False)]
    rep = R.build_replay(_session(), [], [_snap(0, "open", before), _snap(900, "close", after)], marks)
    assert SECRET not in repr(rep)
    assert rep["moments"] == []


def test_a_quiet_day_gives_a_short_replay_with_nothing_added():
    before, after = _states()
    events = [_ev(1, 0, "session_opened", None, "the session began"),
              _ev(2, 50, "say", "pai", "Nice weather."),
              _ev(3, 900, "session_closed", None, "the session ended")]
    rep = R.build_replay(_session(), events, [_snap(0, "open", before), _snap(900, "close", after)], [])
    assert rep["recap"]["quiet"] is True
    assert rep["plan"]["seconds"] == R.QUIET_REPLAY_S < R.REPLAY_S
    assert rep["plan"]["pauses"] == [] and rep["moments"] == [] and rep["new_objects"] == []
    assert rep["recap"]["today"] == [] and rep["recap"]["since_last_time"]["items"] == []
    assert rep["recap"]["headline"] == R.QUIET_HEADLINE


def test_highlights_cover_building_wishes_visits_invitations_moments_and_changes_state_only():
    before, after = _states(close_objs=[_obj("o1")])
    events = [
        _ev(1, 10, "object_first_ready", "pai", "the footbridge is ready", {"object": "o1"}),
        _ev(2, 20, "wish_granted", "mo", "Mo's wish came true", {"object": "o1"}),
        _ev(3, 30, "invite", "pai", "Pai invites Kai: tea at the dock?", {"to": "kai", "line": "x"}),
        _ev(4, 31, "invite_answered", "kai", "Kai accepted Pai's invitation", {"reply": "accept"}),
        _ev(5, 60, "visit_started", "pai", "Pai and Kai meet at the dock",
            {"together": True, "x": 5, "y": 6}, subjects=("pai", "kai")),
        _ev(6, 70, "moment_marked", "kai", "Kai: what a view", {"shared": True}),
        _ev(7, 80, "prompt_change_applied", "olu", "Olu starts a trial of a new way to play",
            {"change_id": "c1", "state": "applied", "kind": "trial", "note": NOTE}),
        _ev(8, 81, "piece_placed", "pai", "Pai fitted wood into the footbridge", {"object": "o1"}),
    ]
    marks = [_mark("kai", 70, "what a view", shared=True)]
    rc = R.build_recap(_session(), events, before, after, marks)
    h = rc["highlights"]
    assert h["built"] == [{"actor": "pai", "object": "o1", "what": "the footbridge", "tick": 10}]
    assert [w["text"] for w in h["wishes"]] == ["Mo's wish came true"]
    assert [v["text"] for v in h["visits"]] == ["Pai and Kai meet at the dock"]
    assert [i["text"] for i in h["invitations"]] == ["Pai invites Kai: tea at the dock?",
                                                     "Kai accepted Pai's invitation"]
    assert h["moments"] == [{"agent": "kai", "sentence": "what a view", "tick": 70}]
    assert h["prompt_changes"] == [{"agent": "olu", "state": "applied", "kind": "trial", "tick": 80}]
    assert h["by_character"]["pai"] == {"built": 1, "placed": 1, "said": 0}
    assert NOTE not in repr(rc)
    assert rc["quiet"] is False
    assert "Pai built the footbridge" in rc["headline"]


def test_replay_events_are_public_story_rows_only():
    before, after = _states()
    events = [_ev(1, 1, "heartbeat", None, None, {"state_hash": "h"}),
              _ev(2, 2, "say", "pai", "Hi.", {"line": "Hi.", "note": NOTE}),
              _ev(3, 3, "tell", "kai", "Reeds hold.", {"claim": NOTE, "x": 1}),
              _ev(4, 4, "say", "pai", "gone", superseded=True)]
    rep = R.build_replay(_session(), events, [_snap(0, "open", before), _snap(900, "close", after)], [])
    assert [e["seq"] for e in rep["events"]] == [2, 3]
    assert NOTE not in repr(rep)
    assert rep["events"][1]["data"] == {"x": 1}


def test_frames_are_public_view_only():
    before, after = _states()
    after["actors"]["pai"]["section"] = SECRET
    after["actors"]["pai"]["goals"] = [SECRET]
    rep = R.build_replay(_session(), [], [_snap(0, "open", before), _snap(900, "close", after),
                                          _snap(5, "periodic", {"secret": SECRET})], [])
    assert SECRET not in repr(rep)
    assert {c["id"] for c in rep["frames"][-1]["characters"]} == {"pai", "kai"}


def test_frames_are_sampled_but_keep_both_ends():
    before, _ = _states()
    snaps = [_snap(t, "periodic", {**before, "tick": t}) for t in range(0, 2000, 4)]
    rep = R.build_replay(_session(), [], snaps, [])
    ticks = [f["tick"] for f in rep["frames"]]
    assert len(ticks) <= R.FRAMES_MAX and ticks[0] == 0 and ticks[-1] == 1996
    assert ticks == sorted(ticks)


def test_the_replay_plays_pickups_drops_and_slots_without_captions():
    before, after = _states()
    events = [_ev(1, 1, "pickup", "pai", "Pai picked up wood",
                  {"material": "wood", "from": "tree1", "piece": "p1", "note": NOTE}),
              _ev(2, 2, "drop", "pai", "Pai put down 1 piece(s)",
                  {"pieces": ["p1"], "materials": ["wood"], "x": 3, "y": 4, "claim": NOTE}),
              _ev(3, 3, "piece_placed", "pai", "Pai fitted wood into the bench",
                  {"object": "o1", "slot": 2, "material": "wood"}),
              _ev(4, 4, "say", "pai", "Hi.", {"from": NOTE, "piece": NOTE, "slot": NOTE})]
    rep = R.build_replay(_session(), events, [_snap(0, "open", before), _snap(900, "close", after)], [])
    pick, drop, placed, say = rep["events"]
    assert pick["data"] == {"material": "wood", "from": "tree1", "piece": "p1"}
    assert drop["data"] == {"pieces": ["p1"], "materials": ["wood"], "x": 3, "y": 4}
    assert pick["public_text"] is None and drop["public_text"] is None
    assert placed["data"] == {"object": "o1", "slot": 2, "material": "wood"}
    assert placed["public_text"] == "Pai fitted wood into the bench"
    assert say["data"] == {} and NOTE not in repr(rep)


def test_replay_frames_carry_loads_and_full_objects():
    before, after = _states(close_objs=[{**_obj("o1"), "slots": [{"m": "wood", "piece": "p1"}]}])
    after["pieces"] = {"p2": {"id": "p2", "m": "stone", "loc": "carry:pai"}}
    after["actors"]["pai"]["carry"] = ["p2"]
    slim = {"frame": {"characters": [{"id": "pai", "x": 1, "y": 1}], "objects": [{"id": "o1"}]}}
    rep = R.build_replay(_session(), [], [_snap(0, "open", before), _snap(5, "replay", slim),
                                          _snap(900, "close", after)], [])
    pai = next(c for c in rep["frames"][-1]["characters"] if c["id"] == "pai")
    assert pai["carry"] == ["stone"] and pai["cart"] is False
    assert rep["frames"][-1]["objects"][0]["slots"] == [{"m": "wood", "filled": True}]
    assert "carry" not in rep["frames"][1]["characters"][0]       # saved before the field existed


def test_steps_sites_and_flags_replay_with_ids_and_places_only():
    before, after = _states()
    events = [_ev(1, 1, "step_started", "pai", f"Pai: {NOTE}",
                  {"step": NOTE, "op": "place", "habit": False, "target": "o12"}, subjects=[NOTE]),
              _ev(2, 2, "step_done", "pai", NOTE, {"op": "walk", "target": "dock", "reason": NOTE}),
              _ev(3, 3, "step_started", "kai", NOTE, {"op": NOTE, "target": NOTE}),
              _ev(4, 4, "project_started", "kai", "Kai plans: A tiny mill",
                  {"project": "j1", "object": "o13", "function": "look", "size": 2, "x": 5, "y": 6,
                   "kind": "ornament", "slots": ["wood", "reeds"], "note": NOTE}),
              _ev(5, 5, "guess_resolved", "olu", "Olu's flag was right", {"ok": True, "guess": NOTE, "claim": NOTE})]
    rep = R.build_replay(_session(), events, [_snap(0, "open", before), _snap(900, "close", after)], [])
    start, done, odd, site, flag = rep["events"]
    assert start["data"] == {"op": "place", "target": "o12"} and start["subjects"] == []
    assert done["data"] == {"op": "walk", "target": "dock"} and done["public_text"] is None
    assert odd["data"] == {"op": None, "target": None}
    assert site["data"] == {"object": "o13", "kind": "ornament", "x": 5, "y": 6, "project": "j1", "size": 2,
                            "slots": ["wood", "reeds"]}
    assert flag["data"] == {"ok": True}
    assert NOTE not in repr(rep)


def test_replay_frames_carry_what_lies_on_the_ground():
    before, after = _states()
    after["pieces"] = {"p1": {"id": "p1", "m": "stone", "loc": "tile:4,5", "wet": True, "aside": "pai",
                              "special": "the blue driftglass", "note": NOTE},
                       "p2": {"id": "p2", "m": "wood", "loc": "carry:pai"}}
    after["paths"] = [[9, 9]]
    after["sources"]["tree1"]["amount"] = 1
    old = {"frame": {"characters": [], "objects": []}}
    rep = R.build_replay(_session(), [], [_snap(0, "open", before), _snap(5, "replay", old),
                                          _snap(900, "close", after)], [])
    last = rep["frames"][-1]
    assert last["loose"] == [{"id": "p1", "m": "stone", "x": 4, "y": 5, "special": "the blue driftglass"}]
    assert last["paths"] == [[9, 9]] and last["pond"] == {"level": 1} and last["sources"]["tree1"] == 1
    assert rep["frames"][1]["loose"] is None and rep["frames"][1]["pond"] is None    # saved before the fields
    assert {s["id"] for s in rep["sources"]} == set(last["sources"]) and NOTE not in repr(rep)


# --- the routes -------------------------------------------------------------------------

async def _seed(sf):
    before, after = _states(close_objs=[_obj("o1")])
    async with sf() as s:
        s.add(VillageSession(id="d1", day="2026-12-01", kind="daily", state="closed",
                             length_min=60, tick_start=0, tick_end=900))
        s.add(VillageSession(id="d2", day="2026-12-02", kind="daily", state="rest", length_min=0,
                             end_reason="Rest day: this week's AI budget is 85% used"))
        s.add(VillageSession(id="d3", day="2026-12-03", kind="test", state="live", length_min=8))
        s.add(VillageSnapshot(session_id="d1", tick=0, state_hash="a", state=before, kind="open"))
        s.add(VillageSnapshot(session_id="d1", tick=900, state_hash="b", state=after, kind="close"))
        for e in [_ev(1, 0, "session_opened", None, "the session began"),
                  _ev(2, 100, "object_first_ready", "pai", "the footbridge is ready",
                      {"object": "o1"}),
                  _ev(3, 120, "moment_marked", "pai", "Pai: it holds", {"shared": True}),
                  _ev(4, 900, "session_closed", None, "the session ended")]:
            s.add(VillageEvent(session_id="d1", epoch="e", tick=e["tick"], kind=e["kind"],
                               actor=e["actor"], public_text=e["public_text"], data=e["data"]))
        s.add(VillageMark(agent="pai", session_id="d1", tick=120, x=3, y=4, sentence="it holds",
                          shared=True))
        s.add(VillageMark(agent="kai", session_id="d1", tick=130, x=3, y=4, sentence=SECRET,
                          shared=False))
        await s.commit()


async def test_days_lists_past_sessions_with_their_recap(admin_client, sf):
    await _seed(sf)
    r = await admin_client.get("/api/village/days")
    assert r.status_code == 200, r.text
    days = r.json()["days"]
    assert [d["session"]["id"] for d in days] == ["d2", "d1"]
    rest, closed = days
    assert rest["recap"] is None and rest["session"]["end_reason"].startswith("Rest day")
    assert closed["recap"]["today"][0]["caption"] == "the footbridge is ready"
    assert closed["recap"]["highlights"]["moments"][0]["sentence"] == "it holds"
    assert SECRET not in r.text


async def test_replay_route_by_id_by_day_and_latest(admin_client, sf):
    await _seed(sf)
    for ref in ("d1", "2026-12-01", "latest"):
        r = await admin_client.get(f"/api/village/replay/{ref}")
        assert r.status_code == 200, (ref, r.text)
        body = r.json()
        assert body["session"]["id"] == "d1"
        assert body["moments"][0]["sentence"] == "it holds" and body["moments"][0]["tick"] == 120
        assert [f["tick"] for f in body["frames"]] == [0, 900]
        assert SECRET not in r.text
    assert (await admin_client.get("/api/village/replay/nope")).status_code == 404
    assert (await admin_client.get("/api/village/replay/d3")).status_code == 409


async def test_recap_route_gives_current_and_last_closed(admin_client, sf):
    await _seed(sf)
    body = (await admin_client.get("/api/village/recap")).json()
    assert body["current"]["session_id"] == "d3"
    assert body["last_closed"]["session_id"] == "d1"
    assert body["last_closed"]["since_last_time"]["items"][0]["object"] == "o1"


async def test_recap_routes_require_admin(client):
    for path in ("/api/village/days", "/api/village/replay/latest", "/api/village/recap"):
        assert (await client.get(path)).status_code == 401, path


# --- fixtures ---------------------------------------------------------------------------

def _session():
    return {"id": "s1", "day": "2026-12-01", "kind": "daily", "state": "closed"}


def _snap(tick, kind, state):
    return {"tick": tick, "kind": kind, "state": state}


def _mark(agent, tick, sentence, *, shared):
    return {"agent": agent, "tick": tick, "x": 3, "y": 4, "sentence": sentence, "shared": shared}


# --- repair round 1 ---------------------------------------------------------------------

async def test_live_since_last_time_uses_the_newest_snapshot(admin_client, sf):
    before, after = _states(close_objs=[_obj("o1")])
    async with sf() as s:
        s.add(VillageSession(id="L", day="2026-12-04", kind="daily", state="live"))
        s.add(VillageSnapshot(session_id="L", tick=0, state_hash="a", state=before, kind="open"))
        s.add(VillageSnapshot(session_id="L", tick=400, state_hash="b", state=after,
                              kind="periodic"))
        s.add(VillageEvent(session_id="L", epoch="e", tick=300, kind="object_first_ready",
                           actor="pai", public_text="the footbridge is ready", data={"object": "o1"}))
        await s.commit()
    cur = (await admin_client.get("/api/village/recap")).json()["current"]
    assert [i["object"] for i in cur["since_last_time"]["items"]] == ["o1"]


async def test_the_days_list_keeps_the_recap_it_builds(admin_client, sf):
    await _seed(sf)
    first = (await admin_client.get("/api/village/days")).json()["days"][1]["recap"]
    async with sf() as s:
        row = await s.get(VillageSession, "d1")
        assert row.recap == first
        row.recap = {**first, "headline": "kept"}
        await s.commit()
    again = (await admin_client.get("/api/village/days")).json()["days"][1]["recap"]
    assert again["headline"] == "kept"


async def test_save_recap_at_close_writes_the_column(sf):
    await _seed(sf)
    await R.save_recap(sf, "d1")
    await R.save_recap(sf, "d3")              # still live: nothing saved
    async with sf() as s:
        assert (await s.get(VillageSession, "d1")).recap["today"][0]["caption"] == \
            "the footbridge is ready"
        assert (await s.get(VillageSession, "d3")).recap is None


async def test_latest_skips_test_sessions_unless_asked(admin_client, sf):
    await _seed(sf)
    async with sf() as s:
        s.add(VillageSession(id="t9", day="2026-12-05", kind="test", state="closed", length_min=8))
        await s.commit()
    assert (await admin_client.get("/api/village/replay/latest")).json()["session"]["id"] == "d1"
    assert (await admin_client.get("/api/village/replay/latest?include_test=true")
            ).json()["session"]["id"] == "t9"
    rc = (await admin_client.get("/api/village/recap")).json()
    assert rc["last_closed"]["session_id"] == "d1"
    assert (await admin_client.get("/api/village/recap?include_test=true")
            ).json()["last_closed"]["session_id"] == "t9"


async def test_latest_falls_back_to_a_test_session(admin_client, sf):
    async with sf() as s:
        s.add(VillageSession(id="t1", day="2026-12-05", kind="test", state="closed", length_min=8))
        await s.commit()
    assert (await admin_client.get("/api/village/replay/latest")).json()["session"]["id"] == "t1"


async def test_a_date_shaped_ref_that_is_not_a_date_is_not_found(admin_client, sf):
    await _seed(sf)
    assert (await admin_client.get("/api/village/replay/2026-13-45")).status_code == 404


def test_highlight_lists_are_capped_but_counted():
    events = [_ev(i, i, "invite", "pai", f"invite {i}") for i in range(30)]
    h = R.highlights(events, [])
    assert len(h["invitations"]) == R.HIGHLIGHT_MAX and h["counts"]["invitations"] == 30


async def test_the_replay_keeps_the_start_and_thins_only_frequent_kinds(sf):
    async with sf() as s:
        s.add(VillageSession(id="b", day="2026-12-06", kind="daily", state="closed"))
        s.add(VillageEvent(session_id="b", epoch="e", tick=0, kind="session_opened",
                           public_text="the session began"))
        for i in range(1, R.THIN_MAX * 3):
            s.add(VillageEvent(session_id="b", epoch="e", tick=i, kind="say", actor="pai",
                               public_text=f"line {i}"))
        s.add(VillageEvent(session_id="b", epoch="e", tick=5000, kind="object_first_ready",
                           actor="pai", public_text="done", data={"object": "o1"}))
        await s.commit()
        rows = await R.load_story(s, "b")
    kinds = [r.kind for r in rows]
    assert kinds[0] == "session_opened" and "object_first_ready" in kinds
    assert R.THIN_MAX // 2 <= kinds.count("say") <= R.THIN_MAX


def test_frames_far_apart_mark_the_motion_approximate():
    before, after = _states()
    far = R.build_replay(_session(), [], [_snap(0, "open", before), _snap(14400, "close", after)], [])
    assert far["approximate"] is True and far["max_gap_s"] == 3600
    near = R.build_replay(_session(), [], [_snap(t, "periodic", before) for t in range(0, 2400, 240)], [])
    assert near["approximate"] is False


async def test_old_closed_sessions_keep_one_replay_frame_a_minute(sf):
    from datetime import timedelta
    from agentplatform.village.store import VillagePruner
    from .test_village_pruner import NOW
    before, _ = _states()
    old = NOW - timedelta(days=3)
    async with sf() as s:
        s.add(VillageSession(id="c", day="2026-11-24", kind="daily", state="closed"))
        for t in range(0, 2400, 20):                  # every 5 s for 10 minutes
            s.add(VillageSnapshot(session_id="c", tick=t, state_hash="h", kind="periodic",
                                  state={**before, "tick": t}, created_at=old))
            s.add(VillageSnapshot(session_id="x", tick=t, state_hash="h", kind="periodic",
                                  state={}, created_at=old))     # no closed session: all go
        s.add(VillageSnapshot(session_id="c", tick=9999, state_hash="h", kind="replay",
                              state={"frame": {}}, created_at=NOW - timedelta(days=91)))
        await s.commit()
    out = await VillagePruner(sf, now=lambda: NOW).prune_once()
    assert out["replay_frames"] == 10
    async with sf() as s:
        snaps = await R.load_snapshots(s, "c")
        assert not await R.load_snapshots(s, "x")
    assert [x["tick"] for x in snaps] == list(range(0, 2400, 240))
    assert {x["kind"] for x in snaps} == {"replay"} and "actors" not in snaps[0]["state"]
    rep = R.build_replay(_session(), [], snaps, [])
    assert {c["id"] for c in rep["frames"][0]["characters"]} == {"pai", "kai"}
    assert rep["approximate"] is False


# --- P3 review repairs --------------------------------------------------------------------

async def test_thinning_is_per_kind_so_interleaved_kinds_both_survive(sf):
    async with sf() as s:
        s.add(VillageSession(id="i", day="2026-12-07", kind="daily", state="closed"))
        for i in range(R.THIN_MAX * 4):           # say, chatter, say, chatter...
            kind = "say" if i % 2 == 0 else "chatter"
            s.add(VillageEvent(session_id="i", epoch="e", tick=i, kind=kind, actor="pai",
                               public_text=f"{kind} {i}"))
        await s.commit()
        rows = await R.load_story(s, "i")
    kinds = [r.kind for r in rows]
    assert kinds.count("say") == R.THIN_MAX and kinds.count("chatter") == R.THIN_MAX
    assert rows[0].tick == 0                       # the start is kept


async def test_a_quiet_kind_is_kept_whole_and_the_step_is_an_integer_on_postgres(sf):
    """`/` is true division: Postgres kept 3 of 65 lines on 2026-12-31. SQLite's `%`
    casts to int and hid it, so the Postgres SQL is checked too."""
    from sqlalchemy.dialects import postgresql
    seen = []
    async with sf() as s:
        s.add(VillageSession(id="q", day="2026-12-31", kind="daily", state="closed"))
        for i in range(65):
            s.add(VillageEvent(session_id="q", epoch="e", tick=i, kind="say", actor="pai", public_text=f"line {i}"))
        await s.commit()
        real = s.execute

        async def execute(stmt, *a, **kw):
            seen.append(str(stmt.compile(dialect=postgresql.dialect())))
            return await real(stmt, *a, **kw)
        s.execute = execute
        rows = await R.load_story(s, "q")
    assert len(rows) == 65
    (sql,) = [x for x in seen if "row_number" in x]
    assert "NUMERIC" not in sql.upper()


async def test_the_replay_counts_come_from_the_saved_recap(admin_client, sf):
    await _seed(sf)
    async with sf() as s:
        for i in range(R.THIN_MAX * 3):
            s.add(VillageEvent(session_id="d1", epoch="e", tick=200 + i, kind="say", actor="pai",
                               public_text=f"line {i}"))
        await s.commit()
    body = (await admin_client.get("/api/village/replay/d1")).json()
    assert body["recap"]["highlights"]["by_character"]["pai"]["said"] == R.THIN_MAX * 3
    assert sum(e["kind"] == "say" for e in body["events"]) <= R.THIN_MAX


def test_unchanged_objects_are_carried_forward_between_thinned_frames():
    before, after = _states(close_objs=[_obj("o1")])
    full = R.replay_frame(after, 300)
    lean = {k: v for k, v in R.replay_frame(after, 600).items() if k != "objects"}
    rep = R.build_replay(_session(), [], [_snap(0, "open", before),
                                          _snap(300, "replay", {"frame": full}),
                                          _snap(600, "replay", {"frame": lean})], [])
    assert [o["id"] for o in rep["frames"][2]["objects"]] == ["o1"]


async def test_old_ends_keep_only_their_frame_once_the_recap_is_saved(sf):
    from datetime import timedelta
    from agentplatform.village.store import VillagePruner
    from .test_village_pruner import NOW
    before, after = _states(close_objs=[_obj("o1")])
    old = NOW - timedelta(days=100)
    async with sf() as s:
        s.add(VillageSession(id="o", day="2026-08-01", kind="daily", state="closed"))
        s.add(VillageSession(id="n", day="2026-08-02", kind="daily", state="closed"))
        s.add(VillageSnapshot(session_id="o", tick=0, state_hash="a", state=before, kind="open",
                              created_at=old))
        s.add(VillageSnapshot(session_id="o", tick=900, state_hash="b", state=after, kind="close",
                              created_at=old))
        s.add(VillageSnapshot(session_id="n", tick=1900, state_hash="c", state=after, kind="close",
                              created_at=old + timedelta(days=1)))     # the newest close: boot's
        s.add(VillageEvent(session_id="o", epoch="e", tick=100, kind="object_first_ready",
                           actor="pai", public_text="the footbridge is ready", data={"object": "o1"},
                           created_at=old))
        await s.commit()
    out = await VillagePruner(sf, now=lambda: NOW).prune_once()
    assert out["recaps"] == 2 and out["slimmed"] == 2 and out["events"] == 1
    async with sf() as s:
        o = await R.load_snapshots(s, "o")
        n = await R.load_snapshots(s, "n")
        saved = (await s.get(VillageSession, "o")).recap
    assert all("frame" in x["state"] and "actors" not in x["state"] for x in o)
    assert "actors" in n[0]["state"]
    assert saved["since_last_time"]["items"][0]["object"] == "o1"   # built before the events went
    rep = R.build_replay(_session(), [], o, [], saved=saved)
    assert rep["new_objects"] == ["o1"] and rep["recap"] == saved


async def test_events_stay_while_a_closed_sessions_recap_is_missing(sf, monkeypatch):
    from datetime import timedelta
    from agentplatform.village.store import VillagePruner
    from .test_village_pruner import NOW

    async def boom(*_a, **_k):
        raise RuntimeError("no recap")
    monkeypatch.setattr(R, "recap_for", boom)
    async with sf() as s:
        s.add(VillageSession(id="u", day="2026-08-01", kind="daily", state="closed"))
        s.add(VillageEvent(session_id="u", epoch="e", tick=1, kind="say", actor="pai",
                           public_text="hi", created_at=NOW - timedelta(days=100)))
        await s.commit()
    out = await VillagePruner(sf, now=lambda: NOW).prune_once()
    assert out["recaps"] == 0 and out["events"] == 0


def test_a_build_is_credited_to_its_owner_not_to_whoever_fitted_the_last_piece():
    events = [_ev(1, 1, "object_first_ready", "pai", "A tiny well is ready", {"object": "o1", "owner": "kai"}),
              _ev(2, 2, "object_first_ready", "olu", "A lantern tower is ready", {"object": "o2", "owner": None})]
    h = R.highlights(events, [])
    assert [b["actor"] for b in h["built"]] == ["kai", None]
    assert h["by_character"] == {"kai": {"built": 1, "placed": 0, "said": 0}}
    assert R.headline(h, {"kai": "Kai"}).startswith("Kai built") and "Everyone built" in R.headline(h, {})
