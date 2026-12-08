"""The core tools the security watch could not see (discord, runs, metrics,
health_incident, query_app) now write audit rows with caller and action."""
import asyncio
import json

import pytest
from test_relay_tool import broker, caller  # noqa: F401


@pytest.fixture
def published(monkeypatch):
    rows = []
    class Producer:
        async def send_and_wait(self, topic, data, **kw):
            rows.append(json.loads(data)['data'])
    monkeypatch.setattr(broker, '_KAFKA', 'test')
    monkeypatch.setattr(broker, '_audit_producer', Producer())
    async def call(*a, **k):
        return '{"ok": true}'
    monkeypatch.setattr(broker, '_call', call)
    return rows


@pytest.mark.parametrize('tool,kwargs,action', [
    ('metrics', {'scope': 'tools'}, 'tools'),
    ('runs_read', {'action': 'get', 'run_id': 'r9'}, 'get'),
    ('runs_write', {'run_id': 'r9', 'summary': 's'}, None),
    ('health_incident', {'incident_key': 'dlq', 'title': 't'}, None),
    ('query_app', {'app': 'news', 'path': 'help'}, 'news'),
])
def test_core_tool_call_is_audited_with_caller_and_action(published, tool, kwargs, action):
    fn = getattr(broker, tool)
    fn = getattr(fn, 'fn', fn)
    asyncio.run(fn(**kwargs))
    row = published[-1]
    assert row['tool'] == tool and row['agent'] == 'news' and row['run_id'] == 'r1'
    assert row['decision'] == 'allow' and row['action'] == action
