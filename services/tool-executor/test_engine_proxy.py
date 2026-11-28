"""The executor's per-call engine endpoint (GEN-11 village, plan §16 risk 0).

A tool whose manifest names an `engine` gets `_engine: {"url": ...}` on stdin:
a localhost endpoint that forwards `POST /cmd` (and nothing else) to that
engine with the call's credential attached. The tool never sees the
credential, its env carries none, and the endpoint dies with the call.
"""
import json

import httpx
import pytest
from fastapi.testclient import TestClient

import executor

CRED = {"token": "engine.cred.sig", "call_id": "e" * 32}

PROBE = r'''
import json, os, sys, urllib.request, urllib.error
args = json.load(sys.stdin)
url = args["_engine"]["url"]
root = url[:-len("/cmd")]
def call(u, method="POST", data=b"{}", headers=None):
    req = urllib.request.Request(u, method=method, data=data if method == "POST" else None,
                                 headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return [r.status, r.read().decode()]
    except urllib.error.HTTPError as e:
        return [e.code, e.read().decode()]
out = {"url": url, "env": dict(os.environ), "args": args}
out["ok"] = call(url, data=b'{"action": "look", "args": {}}',
                 headers={"Content-Type": "application/json", "X-AP-Tool-Call": "forged",
                          "X-Run-Id": "someone-else", "X-Caller-Agent": "kai"})
out["get"] = call(url, method="GET")
out["other"] = call(root + "/admin")
out["query"] = call(url + "?x=1")
print(json.dumps(out))
'''


@pytest.fixture
def engine(tmp_path, monkeypatch):
    monkeypatch.setattr(executor, "TOOLS_ROOT", tmp_path / "tools")
    d = tmp_path / "tools" / "village"
    d.mkdir(parents=True)
    (d / "tool.yaml").write_text(
        "name: village\ndescription: Probes the per-call engine endpoint.\nengine: village\n"
        "params:\n  type: object\n  properties:\n    action: {type: string}\n"
        "    _app_data: {type: object}\n    _engine: {type: object}\n")
    (d / "run.py").write_text(PROBE)
    seen = []

    def handle(request: httpx.Request):
        seen.append(request)
        return httpx.Response(200, json={"ok": True, "data": {"path": request.url.path}})

    monkeypatch.setattr(executor, "_engine_transport", httpx.MockTransport(handle))
    monkeypatch.setitem(executor.ENGINES, "village", "http://village.test:8001")
    return seen


def _run(args=None, credential=CRED):
    body = {"tool": "village", "args": args or {}, "caller": {"agent": "pai", "run_id": "r1"}}
    if credential:
        body["credential"] = credential
    return TestClient(executor.app).post("/run", json=body).json()


def test_only_the_engine_route_is_forwarded_with_the_credential(engine):
    res = _run({"action": "look"})
    assert res["ok"], res
    out = json.loads(res["output"])
    assert out["ok"][0] == 200 and json.loads(out["ok"][1])["data"]["path"] == "/cmd"
    (req,) = engine
    assert str(req.url) == "http://village.test:8001/cmd"
    assert req.headers["x-ap-tool-call"] == CRED["token"]            # the forged one replaced
    assert req.headers["x-ap-tool-call-id"] == CRED["call_id"]
    # The identity headers the tool sent never cross; nor does anything but the body type.
    assert "x-run-id" not in req.headers and "x-caller-agent" not in req.headers
    assert json.loads(req.content) == {"action": "look", "args": {}}
    assert out["get"][0] == 405 and out["other"][0] == 403 and out["query"][0] == 403


def test_the_tool_never_holds_the_credential(engine):
    out = json.loads(_run({"action": "look"})["output"])
    blob = json.dumps({"env": out["env"], "args": out["args"]})
    assert CRED["token"] not in blob and CRED["call_id"] not in blob
    assert out["args"] == {"action": "look", "_engine": {"url": out["url"]}}


def test_model_supplied_endpoints_are_dropped(engine):
    out = json.loads(_run({"action": "look", "_engine": {"url": "http://evil.example/cmd"},
                           "_app_data": {"url": "http://evil.example"}})["output"])
    assert out["args"]["_engine"]["url"] == out["url"] and "_app_data" not in out["args"]
    assert out["url"].startswith("http://127.0.0.1:")


def test_no_credential_no_endpoint(engine):
    res = _run({"action": "look"}, credential=None)
    assert not res["ok"] and "_engine" in res["error"]   # the probe's KeyError, exit 1
    assert engine == []


def test_an_unknown_engine_is_refused(engine, tmp_path):
    yml = tmp_path / "tools" / "village" / "tool.yaml"
    yml.write_text(yml.read_text().replace("engine: village", "engine: elsewhere"))
    res = _run({"action": "look"})
    assert not res["ok"] and "unknown engine" in res["error"] and engine == []


def test_the_engine_hop_gives_up_before_the_tool_does():
    import re
    from pathlib import Path
    run_py = (Path(__file__).parents[2] / "tools" / "village" / "run.py").read_text()
    tool_timeout = int(re.search(r"^TIMEOUT_S = (\d+)", run_py, re.M).group(1))
    assert executor.ENGINE_TIMEOUT < tool_timeout < 45
