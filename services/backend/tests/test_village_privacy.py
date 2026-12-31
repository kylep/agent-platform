"""U9 (plan §10.3, §10.5, §12 P2): private text stays private, end to end.

One unique token goes into Pai's private note, a knowledge row, a pending
"how I play" change and an unshared marked moment. A whole simulated session runs (planner ops, a
look-back, close). The token never appears in an event's public text or
data, a Kafka frame or event, the spectator API, its SSE stream, or anything
Kai's planner or look-back reads, nor the recap, past-days and replay
payloads (U10), which are built from these same event rows and snapshots.
"""
import asyncio
import json
import uuid

from sqlalchemy import select, update

from agentplatform.db import (VillageEvent, VillageKnowledge, VillageMark,
                              VillagePromptChange, VillageSession)
from agentplatform.village import reflection as R
from agentplatform.village import runs

from .test_relay_sse import sse  # noqa: F401
from .test_village_injection import _set_run, two_players
from .test_village_store import T0


async def test_private_text_never_leaves_its_owner(sf, producer, seed_agent, admin_client):
    token = f"PRIV{uuid.uuid4().hex[:12]}"
    eng, village, planners, mono = await two_players(sf, producer, seed_agent)
    port = village.port
    seen_by_kai: list[str] = []

    # --- planners play; Kai's planner is watching throughout ---------------------------
    first = (await port.call("village-planner", planners["pai"],
                             {"action": "wait", "args": {"cursor": "0"}}))["data"]
    kai_wait = (await port.call("village-planner", planners["kai"],
                                {"action": "wait", "args": {"cursor": "0"}}))["data"]
    seen_by_kai.append(json.dumps(kai_wait))
    edit = await port.call("village-planner", planners["pai"], {"action": "edit_queue", "args": {
        "request_id": "e1", "base_version": first["queue_version"],
        "ops": [{"op": "append", "steps": [{"op": "walk", "target": "square", "id": "w1"},
                                           {"op": "say", "say": "Morning.", "id": "s1"}]}]}})
    assert edit["data"]["state"] == "accepted"

    # --- Pai's look-back writes the token privately three ways --------------------------
    look_back = await runs.launch_reflection(
        sf, producer, session_id="inj", persona="pai", slot="r1", timeout_s=480,
        prompt="look back", memory_query="village: pai")
    await _set_run(sf, look_back)
    note = await port.call("pai", look_back, {"action": "note", "args": {
        "request_id": "n1", "text": f"remember {token} for later"}})
    assert note["data"]["state"] == "accepted"
    async with sf() as s:
        s.add(VillageKnowledge(agent="pai", kind="tried", text=f"tried {token}",
                               session_id="inj"))
        s.add(VillagePromptChange(agent="pai", session_id="inj", section_after=f"play {token}",
                                  state="pending"))
        s.add(VillageMark(agent="pai", session_id="inj", tick=5, x=0, y=0,
                          sentence=f"unshared {token}", shared=False))
        await s.commit()
    # Not vacuous: the owner can read it back.
    mine = (await port.call("pai", look_back, {"action": "recall_notes",
                                               "args": {"q": token}}))["data"]
    assert any(token in n["text"] for n in mine["notes"])

    for _ in range(30):
        eng.tick_once()
    await asyncio.sleep(0)
    mono[0] += 60
    kai_wait = (await port.call("village-planner", planners["kai"], {
        "action": "wait", "args": {"cursor": kai_wait["cursor"]}}))["data"]
    seen_by_kai.append(json.dumps(kai_wait))
    seen_by_kai.append(R.build_prompt("kai", village.reflection_brief("kai"),
                                      players=["pai", "kai"]))
    seen_by_kai.append(await village.planner_prompt("kai", 2))

    # --- close ---------------------------------------------------------------------------
    async with sf() as s:
        await s.execute(update(VillageSession).where(VillageSession.id == "inj")
                        .values(planned_end=T0))
        await s.commit()
    await eng.clock.poll()
    eng.tick_once()
    await eng.close_session()
    async with sf() as s:
        closed = await s.get(VillageSession, "inj")
        assert closed.state == "closed"
        assert closed.recap is not None           # saved at close (U10)
        saved_recap = json.dumps(closed.recap)
        events = list((await s.execute(select(VillageEvent))).scalars())
    assert len(events) > 3

    # --- nothing public carries it --------------------------------------------------------
    public = [json.dumps({"text": e.public_text, "data": e.data, "subjects": e.subjects},
                         default=str) for e in events]
    public.append(json.dumps(producer.published, default=str))      # Kafka events + frames
    public.append(saved_recap)
    for path in ("/api/village/state", "/api/village/events?session_id=inj",
                 "/api/village/sessions", "/api/village/admin", "/api/village/config",
                 "/api/village/recap", "/api/village/days", "/api/village/replay/inj",
                 "/api/village/replay/latest"):
        r = await admin_client.get(path)
        assert r.status_code == 200, (path, r.text)
        public.append(r.text)
    async with sse(admin_client, "/api/village/stream?after=0&session_id=inj") as (resp, stream):
        assert resp["status"] == 200
        for _ in range(3):
            public.append(json.dumps(await asyncio.wait_for(stream.event(), 5), default=str))

    leaks = [p[:200] for p in public if token in p]
    assert leaks == []
    assert [s[:200] for s in seen_by_kai if token in s] == []


def test_the_spectator_fields_are_an_exact_allowlist():
    """Every key a spectator can see is listed here, so a new one is a decision."""
    from agentplatform.api import village as api
    from agentplatform.village.glue import install_world
    from agentplatform.village.world import new_world
    token = "PRIV-SPECTATOR-3307"
    w = new_world({"players": ["pai"]})
    install_world(w)
    for _ in range(4):
        w.step()
    a = w.actors["pai"]
    a.update(section=token, goals=[token], habits=[{"say": token}], tomorrow={"away_note": token})
    w.actors["tessa"].update(look=token, habits=[{"say": token}])
    ok, _, made = w.start_project(a, {"materials": ["wood"], "function": "grow", "size": 2,
                                      "caption": "a bed"})
    assert ok
    o = w.objects[made["object_id"]]
    w.new_piece("wood", 0, 0, loc=f"slot:{o['id']}:0")
    loose = w.new_piece("clay", 5, 6)
    w.pieces[loose].update(aside="pai", secret=token)
    w.new_piece("reeds", 0, 0, loc=f"rack:{o['id']}")
    w.new_piece("stone", 0, 0, loc="carry:pai")
    o["rack"]["done_at"] = 400
    o.update(wear=10, cracked=True, carried_by="pai", history=[token], built_decor=[token],
             keepsakes=[{"by": "pai", "sentence": token}], secret=token,
             decor=["facing:east", "colour:red", f"name:{token}"],
             crop={"ripe_at": 2000, "announced": False, "secret": token})
    w.build_path(9, 9)
    w._set_overlays([[30, 6]], w.path_list)
    w.tools["saw"]["broken"] = True
    w.ext["secret"] = token
    st = api._public_state(w.to_snapshot())
    assert token not in repr(st)

    assert set(st) == {"tick", "map", "characters", "residents", "objects", "projects", "sources",
                       "weather", "show", "places", "loose", "paths", "bridge", "pond", "broken_tools"}
    (obj,) = st["objects"]
    assert obj == {"id": o["id"], "kind": "garden_bed", "name": "a bed", "x": o["x"], "y": o["y"],
                   "ready": False, "owner": "pai", "filled": 1, "size": 2,
                   "centrepiece": False, "special": None,
                   "slots": [{"m": "wood", "filled": True}, {"m": "wood", "filled": False}],
                   "wear": 10, "cracked": True, "broken": True,
                   "decor": {"facing": "east", "colour": "red"},
                   "crop": {"ripe_at": 2000, "planted_at": 80},
                   "rack": {"load": 1, "done_at": 400}, "moving": True}
    assert st["loose"] == [{"id": loose, "m": "clay", "x": 5, "y": 6, "wet": True, "aside": "pai",
                            "special": None}]
    assert st["paths"] == [[9, 9]] and st["bridge"] == [[30, 6]]
    assert st["pond"] == {"level": 1} and st["broken_tools"] == ["saw"]
    keys = {"id", "name", "kind", "x", "y", "now", "say", "steps", "blocked_reason", "planner",
            "thinking", "owner", "wish", "role", "carry", "cart"}
    assert all(set(c) == keys for c in st["characters"] + st["residents"])
    assert st["characters"][0]["carry"] == ["stone"]
    assert next(r["role"] for r in st["residents"] if r["id"] == "tessa") == "stone_hauler"
    assert api._scrub(st) == st                       # no new name collides with PRIVATE_KEYS


def test_an_old_snapshot_without_the_new_fields_still_reads():
    from agentplatform.api import village as api
    st = api._public_state({"tick": 1, "actors": {"pai": {"id": "pai", "kind": "character",
                                                           "x": 1, "y": 2}},
                            "objects": {"o1": {"id": "o1", "x": 1, "y": 1,
                                               "slots": [{"piece": "p1"}]}}})
    assert st["characters"][0]["carry"] == [] and st["characters"][0]["cart"] is False
    (obj,) = st["objects"]
    assert obj["slots"] == [{"m": None, "filled": True}] and obj["wear"] == 0
    assert obj["crop"] is None and obj["rack"] is None and obj["broken"] is False
    assert obj["decor"] == {"facing": None, "colour": None}
    assert st["loose"] == [] and st["paths"] == [] and st["bridge"] == []
    assert st["pond"] is None and st["broken_tools"] == []
