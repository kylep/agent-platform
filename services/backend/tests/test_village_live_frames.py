"""The live map follows the engine's `village.frames`, not the once-a-minute
snapshot (GEN-11 §9: blocked within 10 s). Frames are scrubbed like the
snapshot and a stale one never replaces a newer one."""
import asyncio
from types import SimpleNamespace

from agentplatform.api import village as village_api
from agentplatform.db import VillageSession, VillageSnapshot
from agentplatform.events import TOPIC_VILLAGE_FRAMES

from .test_relay_sse import sse  # noqa: F401

TOKEN = "PRIVATE-FRAME-TOKEN-4410"


def _frame(tick: int, x: int, blocked=None):
    return {"session_id": "s1", "tick": tick, "characters": [
        {"id": "pai", "x": x, "y": 9, "now": "carrying stone", "blocked_reason": blocked,
         "thinking": False, "notes": TOKEN,
         "steps": [{"op": "place", "target": "bench", "state": "blocked", "how_i_play": TOKEN}]}],
        "residents": [{"id": "r1", "x": 2, "y": 2, "owner": "pai", "memory": TOKEN}]}


async def _seed(sf):
    async with sf() as s:
        s.add(VillageSession(id="s1", day="2026-12-08", kind="test", state="live"))
        s.add(VillageSnapshot(session_id="s1", tick=40, state_hash="h", state={
            "tick": 40, "characters": {"pai": {"x": 3, "y": 4, "now": "walking"}},
            "residents": [{"id": "r1", "x": 1, "y": 1}]}))
        await s.commit()


def _app(client):
    return client._transport.app


async def _feed(client, data):
    msg = SimpleNamespace(topic=TOPIC_VILLAGE_FRAMES)
    await _app(client).state.village_frames._on_message(msg, data)


async def test_frames_are_scrubbed_and_never_go_backwards(admin_client):
    await _feed(admin_client, _frame(60, 9, "waiting for rope"))
    await _feed(admin_client, _frame(50, 1))            # late, older: ignored
    got = _app(admin_client).state.village_frames.get("s1")
    assert got["tick"] == 60 and got["characters"][0]["x"] == 9
    assert got["characters"][0]["blocked_reason"] == "waiting for rope"
    assert TOKEN not in repr(got)


async def test_state_returns_the_live_frame_over_a_stale_snapshot(admin_client, sf):
    await _seed(sf)
    await _feed(admin_client, _frame(60, 9, "waiting for rope"))
    r = await admin_client.get("/api/village/state")
    snap = r.json()["snapshot"]
    assert snap["frame_tick"] == 60 and snap["tick"] == 40
    (pai,) = snap["state"]["characters"]
    assert (pai["x"], pai["y"], pai["blocked_reason"]) == (9, 9, "waiting for rope")
    assert snap["state"]["residents"][0]["x"] == 2
    assert TOKEN not in r.text


async def test_a_move_between_snapshots_reaches_the_stream(admin_client, sf, monkeypatch):
    monkeypatch.setattr(village_api, "STREAM_POLL_S", 0.05)
    monkeypatch.setattr(village_api, "FRAME_EVERY_S", 0.1)
    await _seed(sf)
    await _feed(admin_client, _frame(60, 9))
    async with sse(admin_client, "/api/village/stream?after=0") as (resp, stream):
        assert resp["status"] == 200
        frames = []
        while len(frames) < 1:
            event, data, _ = await stream.event()
            if event == "frame":
                frames.append(data)
        # the engine moves Pai again; no snapshot is written in between
        await _feed(admin_client, _frame(64, 12))
        while len(frames) < 2:
            event, data, _ = await stream.event()
            if event == "frame":
                frames.append(data)
    assert frames[0]["tick"] == 60 and frames[0]["characters"][0]["x"] == 9
    assert frames[1]["tick"] == 64 and frames[1]["characters"][0]["x"] == 12
    assert frames[0]["session_id"] == "s1" and TOKEN not in repr(frames)


def test_engine_frame_is_public_and_splits_residents():
    from agentplatform.village.world import new_world
    w = new_world({"players": ["pai", "kai"]})
    w.actors["pai"]["section"] = TOKEN
    w.actors["pai"]["goals"] = [TOKEN]
    f = w.frame()
    assert set(f) == {"characters", "residents"}
    assert {c["id"] for c in f["characters"]} == {"pai", "kai"}
    for c in f["characters"]:
        assert set(c) == set(village_api.FRAME_CHAR_KEYS)
    assert TOKEN not in repr(f)
    assert village_api.public_frame(f) == {k: f[k] for k in ("characters", "residents")}


def test_frames_carry_loads_and_what_residents_do():
    from agentplatform.village.glue import install_world
    from agentplatform.village.world import new_world
    w = new_world({"players": ["pai"]})
    install_world(w)
    for _ in range(4):
        w.step()                                   # the starter residents join
    pai, tessa = w.actors["pai"], w.actors["tessa"]
    w.new_piece("wood", 1, 1, loc="carry:pai")
    w.new_piece("rope", 1, 1, loc="carry:pai")
    pai["cart"], tessa["caption"] = "o1", "minding the stone pile"
    f = village_api.public_frame(w.frame())
    (c,) = f["characters"]
    assert c["carry"] == ["wood", "rope"] and c["cart"] is True
    r = next(r for r in f["residents"] if r["id"] == "tessa")
    assert (r["now"], r["role"], r["carry"], r["cart"]) == ("minding the stone pile",
                                                            "stone_hauler", [], False)


def test_carry_is_only_ever_material_names():
    raw = {"characters": [{"id": "pai", "carry": ["wood", TOKEN, {"m": TOKEN}, None]}],
           "residents": [{"id": "r1", "carry": TOKEN}, {"id": "r2"}]}
    f = village_api.public_frame(raw)
    assert f["characters"][0]["carry"] == ["wood"]
    assert f["residents"] == [{"id": "r1", "carry": []}, {"id": "r2"}]     # an older engine's frame


def test_a_stream_gets_every_frame_once_and_a_slow_one_skips_ahead():
    frames = village_api.VillageFrames()
    for t in range(2, 42, 2):
        frames.put("s1", t, _frame(t, 1))
    assert [f["tick"] for f in frames.since("s1", None)] == [40]
    assert [f["tick"] for f in frames.since("s1", 34)] == [36, 38, 40]
    assert len(frames.since("s1", 2)) == village_api.VillageFrames.RECENT
    assert frames.since("s1", 40) == [] and frames.since("other", None) == []
    for i in range(village_api.VillageFrames.KEEP):
        frames.put(f"n{i}", 2, _frame(2, 1))
    assert "s1" not in frames.recent and "s1" not in frames.latest


async def test_every_engine_frame_is_sent_without_waiting_for_postgres(admin_client, sf, monkeypatch):
    monkeypatch.setattr(village_api, "STREAM_POLL_S", 60.0)     # one poll, then memory only
    monkeypatch.setattr(village_api, "FRAME_CHECK_S", 0.01)
    await _seed(sf)
    await _feed(admin_client, _frame(60, 9))
    ticks = []
    async with sse(admin_client, "/api/village/stream?after=0") as (_, stream):
        while len(ticks) < 4:
            event, data, _ = await asyncio.wait_for(stream.event(), 5)
            if event != "frame":
                continue
            ticks.append(data["tick"])
            if len(ticks) == 1:
                for t in (62, 64, 66):
                    await _feed(admin_client, _frame(t, t))
    assert ticks == [60, 62, 64, 66]
