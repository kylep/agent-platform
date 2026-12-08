"""Spectator settings (GEN-11 §9 Settings, U11): kept server side per viewer,
sound off until turned on, unknown keys and out-of-range values refused."""
from agentplatform.api import village as village_api


async def test_defaults_have_sound_off(admin_client):
    r = await admin_client.get("/api/village/settings")
    assert r.status_code == 200
    body = r.json()["settings"]
    assert body["sound"] is False and body["intro_card"] is True
    assert set(body) == set(village_api.ViewerSettings.model_fields)


async def test_settings_round_trip_and_are_kept(admin_client):
    want = {**village_api.ViewerSettings().model_dump(), "sound": True, "volume": 25,
            "sound_speech": False, "intro_card": False}
    r = await admin_client.put("/api/village/settings", json=want)
    assert r.status_code == 200 and r.json()["settings"] == want
    assert (await admin_client.get("/api/village/settings")).json()["settings"] == want
    # a partial write changes only the keys it sends
    r = await admin_client.put("/api/village/settings", json={"volume": 80})
    assert r.status_code == 200 and r.json()["settings"] == {**want, "volume": 80}
    assert (await admin_client.get("/api/village/settings")).json()["settings"] == {**want, "volume": 80}


async def test_first_write_is_partial_over_defaults(admin_client):
    r = await admin_client.put("/api/village/settings", json={"sound": True})
    assert r.status_code == 200
    body = r.json()["settings"]
    assert body == {**village_api.ViewerSettings().model_dump(), "sound": True}


async def test_bad_settings_are_refused(admin_client):
    assert (await admin_client.put("/api/village/settings", json={"nope": 1})).status_code == 422
    assert (await admin_client.put("/api/village/settings", json={"volume": 101})).status_code == 422


async def test_settings_require_admin(client):
    assert (await client.get("/api/village/settings")).status_code == 401


async def test_state_carries_the_static_terrain(admin_client):
    body = (await admin_client.get("/api/village/state")).json()
    assert len(body["terrain"]) == 40 and all(len(row) == 64 for row in body["terrain"])
    assert "P" in "".join(body["terrain"])   # the pond
    light = (await admin_client.get("/api/village/state?terrain=false")).json()
    assert light["terrain"] is None
