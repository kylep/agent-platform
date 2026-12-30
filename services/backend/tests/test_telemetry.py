import json
from datetime import timedelta

import httpx
import pytest

from agentplatform import telemetry as t
from agentplatform.db import Run, RunModelUsage, RunState, SecretMeta, ToolAudit, utcnow
from agentplatform.events import (
    TOPIC_DEAD_LETTER, TOPIC_QUOTA_EVENTS, TOPIC_RUN_EVENTS, TOPIC_TICKETS_EVENTS,
    TOPIC_TOOL_AUDIT)

SECRET = "the user said something private"


class Sink:
    def __init__(self):
        self.sent, self.traces = [], []

    async def events(self, events):
        self.sent += events
        return True

    async def trace(self, trace):
        self.traces.append(trace)
        return True

    def of(self, kind):
        return [e for e in self.sent if e["eventType"] == kind]


@pytest.fixture
def sink():
    return Sink()


@pytest.fixture
def tel(sf, sink):
    return t.Telemetry(sf, sink, settle_seconds=0)


async def seed(sf, **kw):
    now = utcnow()
    fields = {
        "agent": "pai", "trigger": "relay", "requested_by": SECRET, "prompt": SECRET,
        "user_message": SECRET, "result": SECRET, "summary": SECRET, "tags": [SECRET],
        "state": RunState.SUCCEEDED, "model": "claude-opus-5-6", "runtime": "claude",
        "created_at": now - timedelta(seconds=60), "started_at": now - timedelta(seconds=50),
        "finished_at": now, "tokens_in": 10, "tokens_out": 5, **kw}
    async with sf() as s:
        run = Run(**fields)
        s.add(run)
        await s.flush()
        s.add(ToolAudit(run_id=run.id, agent="pai", tool="memory", action="search",
                        decision="allow", latency_ms=250, result_bytes=9, memory_query=SECRET))
        s.add(ToolAudit(run_id=run.id, agent="pai", tool="linear", decision=f"error:{SECRET}"))
        s.add(RunModelUsage(run_id=run.id, model="claude-opus-5-6", agent="pai", tokens_out=5))
        await s.commit()
        return run.id


def spans_of(trace):
    return trace["resourceSpans"][0]["scopeSpans"][0]["spans"]


async def test_finished_run_is_exported_without_any_content(sf, sink, tel):
    rid = await seed(sf, state=RunState.FAILED, error=f"{SECRET}: timed out",
                     permission_denials=[{"tool_input": SECRET}])
    await tel.handle(TOPIC_RUN_EVENTS, {"type": "run.state"},
                     {"run_id": rid, "state": "failed", "detail": SECRET})

    [run] = sink.of("AgentRun")
    assert (run["agent"], run["state"], run["failure_kind"]) == ("pai", "failed", "timeout")
    assert (run["queue_seconds"], run["run_seconds"], run["permission_denials"]) == (10, 50, 1)
    assert sink.of("AgentModelUsage")[0]["tokens_out"] == 5
    spans = spans_of(sink.traces[0])
    assert [s["name"] for s in spans] == ["run pai", "queued", "memory.search", "linear"]
    assert [s["status"]["code"] for s in spans] == [2, 1, 1, 2]
    assert "private" not in json.dumps([sink.sent, sink.traces])


async def test_a_chain_of_agents_shares_one_trace(sf, sink, tel):
    root = await seed(sf)
    child = await seed(sf, agent="kai", parent_run_id=root, depth=1)
    grandchild = await seed(sf, agent="olu", parent_run_id=child, depth=2)
    for rid in (root, child, grandchild):
        assert await tel.export_run(rid)
    tops = [spans_of(tr)[0] for tr in sink.traces]
    assert {s["traceId"] for s in tops} == {root}
    assert [s.get("parentSpanId") for s in tops] == [None, root[:16], child[:16]]


async def test_active_and_unknown_runs_are_not_exported(sf, sink, tel):
    rid = await seed(sf, state=RunState.RUNNING, finished_at=None)
    assert not await tel.export_run(rid)
    assert not await tel.export_run("f" * 32)
    await tel.handle(TOPIC_RUN_EVENTS, {"type": "run.state"}, {"run_id": rid, "state": "running"})
    assert not sink.of("AgentRun") and not sink.traces


async def test_other_events_keep_only_labels(sink, tel):
    await tel.handle(TOPIC_TICKETS_EVENTS, {"type": "ticket.event"},
                     {"action": "created", "title": SECRET, "agent": "pai", "reason": SECRET})
    await tel.handle(TOPIC_DEAD_LETTER, {"type": "dead.letter"},
                     {"source_topic": "run.events", "raw": {"x": SECRET}, "error": SECRET})
    await tel.handle(TOPIC_TOOL_AUDIT, {}, {"agent": "pai", "tool": "relay", "action": "post",
                                            "decision": f"deny:{SECRET}", "memory_query": SECRET})
    await tel.handle(TOPIC_QUOTA_EVENTS, {}, {"provider": "claude", "status": "ok", "stale": False,
                                              "five_hour": {"utilization": 0.4}, "seven_day": None})
    ticket, dead = sink.of("AgentPlatformEvent")
    assert (ticket["action"], ticket["reason"]) == ("created", "other")
    assert dead["source_topic"] == "run.events"
    [call] = sink.of("AgentToolCall")
    assert (call["outcome"], call["reason"]) == ("deny", "other")
    assert sink.of("AgentQuota")[0]["five_hour_utilization"] == 0.4
    assert "private" not in json.dumps(sink.sent)


async def test_backfill_and_gauges(sf, sink, tel):
    await seed(sf)
    await seed(sf, finished_at=utcnow() - timedelta(days=9))
    await seed(sf, state=RunState.QUEUED, finished_at=None)
    assert await tel.backfill(24) == 1
    gauge = await tel.gauges()
    assert gauge["runs_queued"] == 1 and gauge["oldest_queued_seconds"] >= 59


@pytest.mark.parametrize("statuses,sent,attempts", [
    ([503, 429, 202], True, 3), ([403], False, 1), ([500] * 9, False, 5)])
async def test_sink_retries_only_what_can_recover(statuses, sent, attempts, caplog):
    seen = []

    def respond(request):
        seen.append(request)
        return httpx.Response(statuses[len(seen) - 1])

    sink = t.NewRelic("KEY", "1", httpx.AsyncClient(transport=httpx.MockTransport(respond)), 0)
    assert await sink.events([{"eventType": "x"}]) is sent
    assert len(seen) == attempts and "KEY" not in caplog.text


async def test_credentials_report_name_and_status_only(sf, tel):
    async with sf() as s:
        s.add_all([SecretMeta(name="linear-api-key", status="valid"), SecretMeta(name="x y", status="invalid")])
        await s.commit()
    rows = {e["name"]: e for e in await tel.credentials()}
    assert rows["linear-api-key"]["status"] == "valid" and rows["other"]["status"] == "invalid"
    assert set(rows["linear-api-key"]) == {"eventType", "timestamp", "name", "status"}


async def test_kafka_lag_skips_per_pod_groups(monkeypatch):
    import types

    import aiokafka
    import aiokafka.admin
    offset = lambda n: types.SimpleNamespace(offset=n)

    class Admin:
        def __init__(self, **kw): pass
        async def start(self): pass
        async def close(self): pass
        async def list_consumer_groups(self):
            return [("dispatcher", ""), ("api-sse-ap-api-1", ""), ("idle", "")]
        async def list_consumer_group_offsets(self, group):
            return {"t0": offset(5), "t1": offset(-1), "t2": offset(9)} if group == "dispatcher" else {}

    class Consumer:
        def __init__(self, **kw): pass
        async def start(self): pass
        async def stop(self): pass
        async def end_offsets(self, tps):
            return {"t0": 12, "t2": 9}

    monkeypatch.setattr(aiokafka.admin, "AIOKafkaAdminClient", Admin)
    monkeypatch.setattr(aiokafka, "AIOKafkaConsumer", Consumer)
    assert {e["consumer_group"]: e["lag"] for e in await t.kafka_lag("x")} == {"dispatcher": 7, "idle": 0}
