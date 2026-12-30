"""No network, no key: query building, read-only guarantees and result shaping."""
import ast
import io
import json
import pathlib
import re
import urllib.error

import pytest
import yaml

import run

HERE = pathlib.Path(run.__file__).parent


@pytest.fixture
def nrql_calls(monkeypatch):
    """Answer account lookup and NRQL; record each NRQL query sent."""
    calls, results = [], []

    def fake(query, variables=None):
        if "storageAccountId" in query:
            return {"actor": {"accounts": [{"id": 1}, {"id": 2}],
                              "organization": {"storageAccountId": 2}}}
        calls.append(variables)
        return {"actor": {"account": {"nrql": {"results": results}}}}

    monkeypatch.setattr(run, "gql", fake)
    calls_and_results = type("Calls", (), {"sent": calls, "results": results})
    return calls_and_results


def test_every_document_is_a_constant_query():
    """The key can write, so nothing here may be a mutation or built at runtime."""
    tree = ast.parse((HERE / "run.py").read_text())
    calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call)
             and isinstance(n.func, ast.Name) and n.func.id == "gql"]
    assert len(calls) >= 6
    for call in calls:
        assert isinstance(call.args[0], ast.Constant), f"line {call.lineno} builds its document"
        assert re.match(r"\s*(query\b|\{)", call.args[0].value), f"line {call.lineno}"
        assert "mutation" not in call.args[0].value


def test_manifest_actions_match_the_code():
    manifest = yaml.safe_load((HERE / "tool.yaml").read_text())
    assert set(manifest["params"]["properties"]["action"]["enum"]) == set(run.ACTIONS)


def test_logs_query_quotes_every_filter():
    q = run.logs_query({"action": "logs", "contains": "it's", "level": "error, warning",
                        "hostname": "pai", "unit": "ssh.service", "since": "3 hours ago", "limit": 5})
    assert r"message LIKE '%it\'s%'" in q
    assert "level IN ('error', 'warning')" in q
    assert "hostname = 'pai' AND systemd_unit = 'ssh.service'" in q
    assert q.endswith("SINCE 3 hours ago LIMIT 5")


@pytest.mark.parametrize("bad", ["yesterday", "1 day ago LIMIT MAX", "1 day ago\nLIMIT 5"])
def test_since_is_validated(bad):
    with pytest.raises(SystemExit):
        run.logs_query({"action": "logs", "since": bad})


@pytest.mark.parametrize("bad", ["Log` SINCE 1 year ago", "", "a b"])
def test_event_type_is_validated(bad, nrql_calls):
    with pytest.raises(SystemExit):
        run.act({"action": "attributes", "event_type": bad})
    assert nrql_calls.sent == []


def test_nrql_uses_the_non_storage_account(nrql_calls):
    nrql_calls.results.append({"count": 3})
    out = run.act({"action": "nrql", "query": "SELECT count(*) FROM Log"})
    assert out == {"count": 1, "rows": [{"count": 3}]}
    assert nrql_calls.sent == [{"account": 1, "nrql": "SELECT count(*) FROM Log"}]


def test_ambiguous_account_is_an_error(monkeypatch):
    monkeypatch.setattr(run, "gql", lambda q, v=None: {"actor": {
        "accounts": [{"id": 1}, {"id": 2}], "organization": None}})
    with pytest.raises(SystemExit):
        run.account_id()


def test_logs_rows_get_readable_times(nrql_calls):
    nrql_calls.results.append({"timestamp": 0, "level": None, "message": "hi"})
    assert run.act({"action": "logs"})["rows"] == [
        {"timestamp": "1970-01-01T00:00:00Z", "message": "hi"}]


def test_fit_truncates_and_says_so():
    out = run.fit([{"m": "x" * 1000}] * 500)
    assert out["truncated"] and out["total_rows"] == 500 and out["count"] < 500
    assert len(json.dumps(out)) < run.MAX_BYTES + 200
    assert "truncated" not in run.fit([{"m": 1}])


def test_entities_follow_cursors_and_report_more(monkeypatch):
    pages = {None: (["a", "b"], "c"), "c": (["d"], None)}
    seen = []

    def fake(query, variables=None):
        seen.append(variables)
        names, cursor = pages[variables["cursor"]]
        return {"actor": {"entitySearch": {"results": {
            "entities": [{"name": n} for n in names], "nextCursor": cursor}}}}

    monkeypatch.setattr(run, "gql", fake)
    assert run.act({"action": "entities", "domain": "apm", "name": "o'b"})["count"] == 3
    assert seen[0]["q"] == r"name LIKE 'o\'b' AND domain = 'APM'"
    assert run.act({"action": "entities", "limit": 1})["truncated"]


def test_issues_omits_the_state_filter_for_all(monkeypatch):
    seen = []

    def fake(query, variables=None):
        if "storageAccountId" in query:
            return {"actor": {"accounts": [{"id": 1}], "organization": None}}
        seen.append(variables["filter"])
        return {"actor": {"account": {"aiIssues": {"issues": {"issues": [], "nextCursor": None}}}}}

    monkeypatch.setattr(run, "gql", fake)
    run.act({"action": "issues", "state": "all"})
    run.act({"action": "issues"})
    assert seen == [{}, {"states": ["CREATED", "ACTIVATED"]}]


class _Response(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def test_errors_reach_stderr_without_the_key(monkeypatch, capsys):
    monkeypatch.setenv("NEW_RELIC_API_KEY", "NRAK-SECRET")
    monkeypatch.setattr(run.urllib.request, "urlopen", lambda *a, **k: _Response(
        json.dumps({"errors": [{"message": "NRQL Syntax Error"}]}).encode()))
    with pytest.raises(SystemExit):
        run.gql("{ x }")

    def refuse(*a, **k):
        raise urllib.error.HTTPError("u", 401, "no", {}, io.BytesIO(b"bad key"))

    monkeypatch.setattr(run.urllib.request, "urlopen", refuse)
    with pytest.raises(SystemExit):
        run.gql("{ x }")
    err = capsys.readouterr().err
    assert "NRQL Syntax Error" in err and "HTTP 401" in err and "NRAK-SECRET" not in err


def test_missing_key_and_unknown_action(monkeypatch):
    monkeypatch.delenv("NEW_RELIC_API_KEY", raising=False)
    for args in ({"action": "nrql", "query": "x"}, {"action": "delete"}, {}):
        with pytest.raises(SystemExit):
            run.act(args)
