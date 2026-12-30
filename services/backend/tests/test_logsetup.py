import logging

import pytest

from agentplatform.logsetup import QuietAccess, Repeats


def record(msg, *args, name="aiokafka.conn", level=logging.ERROR):
    return logging.LogRecord(name, level, __file__, 1, msg, args, None)


@pytest.mark.parametrize("path,status,kept", [
    ("/api/external-chat/connector/deliveries", 200, False),
    ("/api/external-chat/connector/deliveries", 500, True),
    ("/api/external-chat/connector/snapshot", 401, True),
    ("/api/runs", 200, True),
])
def test_access_log_drops_only_successful_polls(path, status, kept):
    line = record('%s - "%s %s HTTP/%s" %d', "10.0.0.1:1", "GET", path, "1.1", status, name="uvicorn.access")
    assert QuietAccess().filter(line) is kept


def test_access_filter_keeps_lines_it_does_not_understand():
    assert QuietAccess().filter(record("started", name="uvicorn.access"))


def test_repeats_are_held_back_then_counted():
    now = [0.0]
    f = Repeats(interval=30, clock=lambda: now[0])
    assert f.filter(record("node %s down", 0))
    assert not any(f.filter(record("node %s down", n)) for n in range(5))
    assert f.filter(record("something else"))
    now[0] = 31
    line = record("node %s down", 7)
    assert f.filter(line)
    assert line.getMessage() == "node 7 down (5 similar lines held back)"


async def test_indexer_loops_and_ends_when_a_pass_fails(monkeypatch, capsys):
    from agentplatform import semantic_memory as sm
    passes = iter([2, 0, RuntimeError("down")])

    async def reconcile(sf, settings):
        result = next(passes)
        if isinstance(result, Exception):
            raise result
        return result

    monkeypatch.setattr(sm, "reconcile", reconcile)
    monkeypatch.setattr(sm, "INDEX_EVERY_SECONDS", 0)
    with pytest.raises(RuntimeError):
        await sm.index_forever(None, None)
    assert capsys.readouterr().out == '{"indexed": 2}\n'
