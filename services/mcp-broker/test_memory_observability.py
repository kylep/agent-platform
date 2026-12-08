"""Exercise both memory transports and the actual audit publisher allowlist."""
import asyncio
import json
import time
import httpx
import pytest
from test_relay_tool import broker, caller  # noqa: F401

# The autouse `caller` fixture stubs _whoami; the attribution tests need the real one.
_REAL_WHOAMI = broker._whoami


@pytest.mark.parametrize('mode,count', [('hybrid', 2), ('lexical', 0)])
def test_memory_reads_record_query_and_hit_count_but_not_results(monkeypatch, mode, count):
    published=[]
    class Producer:
        async def send_and_wait(self, topic, data, **kw):
            published.append(json.loads(data)['data'])
    monkeypatch.setattr(broker, '_KAFKA', 'test')
    monkeypatch.setattr(broker, '_audit_producer', Producer())
    monkeypatch.setattr(broker, '_rate_ok', lambda *a: True)
    async def identity(): return {'agent':'one', 'run_id':'verified-run', 'tools':['mcp__platform__memory']}
    monkeypatch.setattr(broker, '_whoami', identity)
    rows=[{'id':'source-id','updated_at':'2026-10-19T00:00:00Z','content':'PRIVATE_RESULT_CONTENT'}]*count
    output=json.dumps({'memories':rows} if mode=='hybrid' else rows)
    async def request(*a,**k):return httpx.Response(200,text=output,request=httpx.Request('POST','http://api'))
    monkeypatch.setattr(broker,'_request',request)
    class Client:
        def __init__(self,**kw):pass
        async def __aenter__(self):return self
        async def __aexit__(self,*a):pass
        async def post(self,*a,**kw):return httpx.Response(200,json={'ok':True,'output':output})
    monkeypatch.setattr(broker.httpx,'AsyncClient',Client)
    tool=broker.CustomTool(name='memory',description='Memory telemetry test',parameters={'type':'object'})
    asyncio.run(tool.run({'action':'read','mode':mode,'q':'query needle','content':'NEVER_CAPTURE_CONTENT'}))
    data=published[-1]
    assert data['agent']=='one' and data['run_id']=='verified-run'
    assert data['action']=='read' and data['memory_mode']==mode
    assert data['memory_query']=='query needle' and data['memory_result_count']==count
    assert data['memory_details']['sources']==[{'id':'source-id','updated_at':'2026-10-19T00:00:00Z'}]*count
    assert not data['memory_query_truncated']
    assert 'PRIVATE_RESULT_CONTENT' not in json.dumps(data) and 'NEVER_CAPTURE_CONTENT' not in json.dumps(data)


def test_query_bounded_save_content_excluded_and_unknown_count_is_null(monkeypatch):
    rows=[]
    class Producer:
        async def send_and_wait(self,topic,data,**kw):rows.append(json.loads(data)['data'])
    monkeypatch.setattr(broker,'_KAFKA','test')
    monkeypatch.setattr(broker,'_audit_producer',Producer())
    async def probe():
        await broker._audit('one','run','','memory',{'action':'read','q':'🦊'*1100},'error:tool',time.monotonic())
        await broker._audit('one','run','','memory',{'action':'save','content':'PRIVATE_SAVE'},'allow',time.monotonic())
        await broker._audit('','','','memory',{'action':'read','q':'UNVERIFIED'},'deny:unauthenticated',time.monotonic())
    asyncio.run(probe())
    assert len(rows[0]['memory_query'])==1000 and rows[0]['memory_query_truncated']
    assert rows[0]['memory_result_count'] is None
    assert 'memory_query' not in rows[1] and 'PRIVATE_SAVE' not in json.dumps(rows)
    assert 'memory_query' not in rows[2] and 'UNVERIFIED' not in json.dumps(rows)
    assert broker._memory_count('not json') is None
    assert broker._memory_count('{"error":"failure"}') is None


def test_joinable_metadata_is_bounded_and_allowlisted():
    output=json.dumps({'memories':[], 'sources':[{'id':str(i),'source_hash':'revision','content':'PRIVATE'} for i in range(25)],
                       'retrieval':{'state':'degraded','reason':'source_changed','policy':'rank-v2','generation':'model-v1','unexpected':'PRIVATE'}})
    details=broker._memory_details(output)
    assert len(details['sources'])==20 and details['sources_truncated']
    assert details['retrieval']=={'state':'degraded','reason':'source_changed','policy':'rank-v2','generation':'model-v1'}
    assert 'PRIVATE' not in json.dumps(details)


def test_hybrid_read_without_action_applies_read_default(monkeypatch):
    monkeypatch.setattr(broker, '_rate_ok', lambda *a: True)
    async def identity(): return {'agent':'one', 'run_id':'r', 'tools':['mcp__platform__memory']}
    monkeypatch.setattr(broker, '_whoami', identity)
    audits=[]
    async def audit(*a, **k): audits.append(a[5])
    monkeypatch.setattr(broker, '_audit', audit)
    calls=[]
    async def request(method, path, **k):
        calls.append(path)
        return httpx.Response(200, text=json.dumps({'memories':[]}), request=httpx.Request('POST','http://api'))
    monkeypatch.setattr(broker, '_request', request)
    tool=broker.CustomTool(name='memory',description='m',parameters={'type':'object'})
    asyncio.run(tool.run({'mode':'hybrid','q':'needle'}))
    assert calls == ['/api/memory-hybrid'] and 'deny:hybrid-read-only' not in audits


def test_refused_run_credential_is_attributed_to_its_run(monkeypatch):
    # OPS-62 ask b: the API names the run a lapsed credential belonged to in
    # its 401; the denial is audited against that run, still without the query.
    rows=[]
    class Producer:
        async def send_and_wait(self,topic,data,**kw):rows.append(json.loads(data)['data'])
    monkeypatch.setattr(broker,'_KAFKA','test')
    monkeypatch.setattr(broker,'_audit_producer',Producer())
    monkeypatch.setattr(broker,'_whoami',_REAL_WHOAMI)
    monkeypatch.setattr(broker,'_caller_headers',lambda:{'Authorization':'Bearer ap_lapsed'})
    detail={'error':'run_authority_lost','agent':'kai','run_id':'r'*32,'reason':'generation_changed'}
    class Client:
        def __init__(self,**kw):pass
        async def __aenter__(self):return self
        async def __aexit__(self,*a):pass
        async def get(self,*a,**kw):return httpx.Response(401,json={'detail':detail},request=httpx.Request('GET','http://api'))
    monkeypatch.setattr(broker.httpx,'AsyncClient',Client)
    tool=broker.CustomTool(name='memory',description='Memory attribution test',parameters={'type':'object'})
    out=asyncio.run(tool.run({'action':'read','q':'LAPSED_QUERY'}))
    assert 'unauthenticated' in str(out.content)
    assert rows[-1]['agent']=='kai' and rows[-1]['run_id']=='r'*32
    assert rows[-1]['decision']=='deny:unauthenticated'
    assert 'LAPSED_QUERY' not in json.dumps(rows)


def test_plain_401_stays_anonymous(monkeypatch):
    rows=[]
    class Producer:
        async def send_and_wait(self,topic,data,**kw):rows.append(json.loads(data)['data'])
    monkeypatch.setattr(broker,'_KAFKA','test')
    monkeypatch.setattr(broker,'_audit_producer',Producer())
    monkeypatch.setattr(broker,'_whoami',_REAL_WHOAMI)
    monkeypatch.setattr(broker,'_caller_headers',lambda:{'Authorization':'Bearer ap_bogus'})
    class Client:
        def __init__(self,**kw):pass
        async def __aenter__(self):return self
        async def __aexit__(self,*a):pass
        async def get(self,*a,**kw):return httpx.Response(401,json={'detail':'Unauthorized'},request=httpx.Request('GET','http://api'))
    monkeypatch.setattr(broker.httpx,'AsyncClient',Client)
    tool=broker.CustomTool(name='memory',description='Memory attribution test',parameters={'type':'object'})
    asyncio.run(tool.run({'action':'read','q':'x'}))
    assert rows[-1]['agent']=='' and rows[-1]['run_id'] is None
