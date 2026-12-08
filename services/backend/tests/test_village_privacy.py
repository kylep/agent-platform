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
