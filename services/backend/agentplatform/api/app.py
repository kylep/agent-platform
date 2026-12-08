import asyncio
import json
import logging
from contextlib import asynccontextmanager
from datetime import timedelta
from pathlib import Path
from time import monotonic

from fastapi import FastAPI
from sqlalchemy import delete
from starlette.background import BackgroundTasks
from agentplatform.agents import AgentStore
from agentplatform.api import agent_self as agent_self_api
from agentplatform.api import agents as agents_api
from agentplatform.api import apikeys as apikeys_api
from agentplatform.api import app_data as app_data_api
from agentplatform.api import app_data_scan as app_data_scan_api
from agentplatform.api import app_data_intents as app_data_intents_api
from agentplatform.api import apps as apps_api
from agentplatform.api import artifacts as artifacts_api
from agentplatform.api import artifacts_feed as artifacts_feed_api
from agentplatform.api import audit as audit_api
from agentplatform.api import accounts as accounts_api
from agentplatform.api import auth
from agentplatform.api import local_persona as local_persona_api
from agentplatform.api import backups as backups_api
from agentplatform.api import conversations as conversations_api
from agentplatform.api import codex_proxy as codex_proxy_api
from agentplatform.api import chat_identities as chat_identities_api
from agentplatform.api import cron as cron_api
from agentplatform.api import dlq as dlq_api
from agentplatform.api import health as health_api
from agentplatform.api import health_incidents as health_incidents_api
from agentplatform.api import external_chat as external_chat_api
from agentplatform.api import help as help_api
from agentplatform.api import integrations as integrations_api
from agentplatform.api import live_invocations as live_invocations_api
from agentplatform.api import live_snapshots as live_snapshots_api
from agentplatform.api import live_views as live_views_api
from agentplatform.api import maintenance as maintenance_api
from agentplatform.api import memory as memory_api
from agentplatform.api import dreaming as dreaming_api
from agentplatform.api import metrics as metrics_api
from agentplatform.api import pulls as pulls_api
from agentplatform.api import quota as quota_api
from agentplatform.api import rapid_chats as rapid_chats_api
from agentplatform.api import relay as relay_api
from agentplatform.api import reports as reports_api
from agentplatform.api import scopes as scopes_api
from agentplatform.api import jobs as jobs_api
from agentplatform.api import notify as notify_api
from agentplatform.api import schedules as schedules_api
from agentplatform.api import webhooks as webhooks_api
from agentplatform.api import runs as runs_api
from agentplatform.api import secrets as secrets_api
from agentplatform.api import skills as skills_api
from agentplatform.api import tickets as tickets_api
from agentplatform.api import tasks as tasks_api
from agentplatform.api import tool_calls as tool_calls_api
from agentplatform.api import tools as tools_api
from agentplatform.api import tail as tail_api
from agentplatform.api import ui_designer as ui_designer_api
from agentplatform.api import village as village_api
from agentplatform.api import wiki as wiki_api
from agentplatform.api import workbench_feed as workbench_feed_api
from agentplatform import quota_store
from agentplatform.db import LiveReadObservation, make_engine, make_session_factory, init_db, utcnow
from agentplatform.qaprincipal import ensure_qa_principal
from agentplatform.relay_feed import RelayFeed
from agentplatform.secrets import InMemorySecretStore


def kafka_consumer_factory(settings):
    """Production consumer_factory: wraps AIOKafkaConsumer on the run
    transcript/events topics with a fresh consumer group per socket."""

    async def factory():
        import uuid
        from aiokafka import AIOKafkaConsumer
        from agentplatform.events import TOPIC_RUN_EVENTS, TOPIC_RUN_TRANSCRIPT

        from agentplatform.events import unwrap
        c = AIOKafkaConsumer(
            TOPIC_RUN_TRANSCRIPT,
            TOPIC_RUN_EVENTS,
            bootstrap_servers=settings.kafka_bootstrap,
            group_id=f"tail-{uuid.uuid4().hex}",
            auto_offset_reset="latest",
        )
        await c.start()
        try:
            async for msg in c:
                # Unwrap the envelope → the UI receives the domain frame/data.
                _, data = unwrap(msg.value)
                yield (msg.key.decode() if msg.key else "", data)
        finally:
            await c.stop()


    return factory


def relay_feed_consumer_factory(settings):
    """Production factory for Relay's live feed: `relay.messages` for the room
    and `run.events` for presence. A fresh consumer group per pod, reading from
    `latest`, because this is a live feed and not a ledger — a pod that was down
    has nothing to catch up on, since a reconnecting UI names the last message
    it holds and the gap is replayed from postgres.

    A FACTORY, and passed in rather than built from settings, for the same
    reason `consumer_factory` is: `kafka_bootstrap` always has a value, so
    anything keyed off it alone would have every test that enters the lifespan
    dialling a broker that is not there."""

    def factory():
        import socket
        import uuid
        from aiokafka import AIOKafkaConsumer
        from agentplatform.events import TOPIC_RELAY_MESSAGES, TOPIC_RUN_EVENTS

        return AIOKafkaConsumer(
            TOPIC_RELAY_MESSAGES, TOPIC_RUN_EVENTS,
            bootstrap_servers=settings.kafka_bootstrap,
            group_id=f"api-sse-{socket.gethostname() or uuid.uuid4().hex[:8]}",
            auto_offset_reset="latest",
        )

    return factory


def village_frames_consumer_factory(settings):
    """Production factory for the village live map: `village.frames`, a fresh
    group per pod from `latest` (only the newest frame per session is kept)."""

    def factory():
        import socket
        import uuid
        from aiokafka import AIOKafkaConsumer
        from agentplatform.events import TOPIC_VILLAGE_FRAMES

        return AIOKafkaConsumer(
            TOPIC_VILLAGE_FRAMES,
            bootstrap_servers=settings.kafka_bootstrap,
            group_id=f"api-village-frames-{socket.gethostname() or uuid.uuid4().hex[:8]}",
            auto_offset_reset="latest",
        )

    return factory


def tickets_feed_consumer_factory(settings):
    """Production factory for the ticket board's live feed: `tickets.events`,
    a fresh group per pod from `latest`. Its own consumer rather than another
    topic on Relay's, because the two feeds fan out to different subscribers
    and a board falling behind must not cost a room its messages."""

    def factory():
        import socket
        import uuid
        from aiokafka import AIOKafkaConsumer
        from agentplatform.events import TOPIC_TICKETS_EVENTS

        return AIOKafkaConsumer(
            TOPIC_TICKETS_EVENTS,
            bootstrap_servers=settings.kafka_bootstrap,
            group_id=f"api-tickets-{socket.gethostname() or uuid.uuid4().hex[:8]}",
            auto_offset_reset="latest",
        )

    return factory


def wiki_events_consumer_factory(settings):
    """Production factory for the wiki's live feed: `wiki.events`, a fresh group
    per pod from `latest`. Its own consumer for the reason the board has its
    own — three feeds fan out to three sets of subscribers, and one falling
    behind must not cost the others their events."""

    def factory():
        import socket
        import uuid
        from aiokafka import AIOKafkaConsumer
        from agentplatform.events import TOPIC_WIKI_EVENTS

        return AIOKafkaConsumer(
            TOPIC_WIKI_EVENTS,
            bootstrap_servers=settings.kafka_bootstrap,
            group_id=f"api-wiki-{socket.gethostname() or uuid.uuid4().hex[:8]}",
            auto_offset_reset="latest",
        )

    return factory


def quota_events_consumer_factory(settings):
    """Production factory for the usage sidebar's live feed: `quota.events`, a
    fresh group per pod from `latest`. Its own consumer for the reason the wiki
    has its own — a feed falling behind must cost only its own subscribers."""

    def factory():
        import socket
        import uuid
        from aiokafka import AIOKafkaConsumer
        from agentplatform.events import TOPIC_QUOTA_EVENTS

        return AIOKafkaConsumer(
            TOPIC_QUOTA_EVENTS,
            bootstrap_servers=settings.kafka_bootstrap,
            group_id=f"api-quota-{socket.gethostname() or uuid.uuid4().hex[:8]}",
            auto_offset_reset="latest",
        )

    return factory


def artifacts_events_consumer_factory(settings):
    """Production factory for the Studio's live strip: `artifacts.events`, a
    fresh group per pod from `latest`. Its own consumer for the reason the
    others have theirs — a feed falling behind must cost only its own
    subscribers."""

    def factory():
        import socket
        import uuid
        from aiokafka import AIOKafkaConsumer
        from agentplatform.events import TOPIC_ARTIFACTS_EVENTS

        return AIOKafkaConsumer(
            TOPIC_ARTIFACTS_EVENTS,
            bootstrap_servers=settings.kafka_bootstrap,
            group_id=f"api-artifacts-{socket.gethostname() or uuid.uuid4().hex[:8]}",
            auto_offset_reset="latest",
        )

    return factory


def ui_designer_events_consumer_factory(settings):
    """Production factory for the designer's live refresh: `ui_designer.events`,
    a fresh group per pod from `latest`, the artifacts feed's shape."""

    def factory():
        import socket
        import uuid
        from aiokafka import AIOKafkaConsumer
        from agentplatform.events import TOPIC_UI_DESIGNER_EVENTS

        return AIOKafkaConsumer(
            TOPIC_UI_DESIGNER_EVENTS,
            bootstrap_servers=settings.kafka_bootstrap,
            group_id=f"api-ui-designer-{socket.gethostname() or uuid.uuid4().hex[:8]}",
            auto_offset_reset="latest",
        )

    return factory


def workbench_events_consumer_factory(settings):
    """Production factory for the Changes page's live rows: `workbench.events`,
    a fresh group per pod from `latest`. Its own consumer for the reason the
    others have theirs — a feed falling behind must cost only its own
    subscribers."""

    def factory():
        import socket
        import uuid
        from aiokafka import AIOKafkaConsumer
        from agentplatform.events import TOPIC_WORKBENCH_EVENTS

        return AIOKafkaConsumer(
            TOPIC_WORKBENCH_EVENTS,
            bootstrap_servers=settings.kafka_bootstrap,
            group_id=f"api-workbench-{socket.gethostname() or uuid.uuid4().hex[:8]}",
            auto_offset_reset="latest",
        )

    return factory


def create_app(settings, session_factory, producer, secret_store=None, agent_store=None,
                consumer_factory=None, feed_consumer_factory=None,
                ticket_feed_consumer_factory=None,
                wiki_feed_consumer_factory=None,
                quota_feed_consumer_factory=None,
                artifacts_feed_consumer_factory=None,
                workbench_feed_consumer_factory=None,
                ui_designer_feed_consumer_factory=None,
                village_frames_consumer_factory=None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        st = app.state
        if st.session_factory is None:
            engine = make_engine(settings.db_url)
            await init_db(engine, settings.relay_default_grant,
                          settings.tickets_default_grant,
                          settings.wiki_default_grant,
                          quota_grant=settings.quota_default_grant,
                  artifacts_grant=settings.artifacts_default_grant,
                  memory_grant=settings.memory_default_grant,
                  self_grant=settings.self_default_grant,
                  tasks_grant=settings.tasks_default_grant)
            if settings.memory_semantic_enabled:
                from agentplatform.semantic_memory import require_storage
                await require_storage(engine)
            st.session_factory = make_session_factory(engine)
            # After init_db, and here rather than in it: the `qa` row's
            # password lives in the secret store, which only the API holds
            # (docs/design/25). A test that hands create_app a session factory
            # seeds the row itself, the way it seeds the admin.
            await ensure_qa_principal(st.session_factory, st.secret_store)
        # Migrate legacy app identities into DB-owned collections without
        # changing the domain service that still supplies their data/UI.
        from agentplatform.app_collections import import_legacy_apps
        await import_legacy_apps(st.session_factory, st.app_registry)
        # Restored databases start paused. Reconcile approved App bindings
        # against this code's tool catalog before Kyle inspects and resumes.
        from agentplatform import maintenance_mode
        from agentplatform.appdata import restore as app_restore
        async with st.session_factory() as s:
            if await maintenance_mode.is_paused(s):
                st.restore_report = await app_restore.report(s, st.tool_registry)
                logging.getLogger("api").warning(
                    "restore mode: %s disabled App bindings; automation remains paused",
                    st.restore_report["disabled_count"])
        # The feed only needs a session for presence (a run event names a run,
        # not a room), so it is handed the factory here, once it is real.
        st.feed.session_factory = st.session_factory
        st.ticket_feed.session_factory = st.session_factory
        st.wiki_feed.session_factory = st.session_factory
        st.quota_feed.session_factory = st.session_factory
        st.artifacts_feed.session_factory = st.session_factory
        st.workbench_feed.session_factory = st.session_factory
        st.ui_designer_feed.session_factory = st.session_factory
        # Agent definitions are rows (docs/design/15): prime the cache once the
        # session factory exists, so the first request reads real agents rather
        # than an empty store waiting on its TTL refresh.
        if st.agent_store.session_factory is None:
            st.agent_store.session_factory = st.session_factory
        try:
            await st.agent_store.reload()
        except Exception:
            logging.getLogger("api").warning(
                "initial agent definition load failed; the store will retry",
                exc_info=True)
        # Kafka being down must not take the API down: runs are recorded in
        # postgres first and the dispatcher sweep drains them once Kafka
        # returns, so the producer connects in the background with retries.
        start_task = None
        if st.producer is not None:
            async def _start_with_retry():
                while True:
                    try:
                        await st.producer.start()
                        return
                    except asyncio.CancelledError:
                        raise
                    except Exception:
                        logging.getLogger("api").warning(
                            "kafka producer start failed; retrying in 5s")
                        await asyncio.sleep(5)

            start_task = asyncio.create_task(_start_with_retry())
        # The live feeds are best-effort in exactly the same way: Relay's SSE
        # endpoint works off the local fan-out alone (this pod's own posts), and
        # the consumer only adds what the OTHER writers — another pod, the
        # recorder, a bridge — put on the bus. The ticket board is fed by its
        # consumer alone, so it goes quiet rather than wrong when Kafka is down.
        async def _feed_forever(name, feed, factory):
            while True:
                consumer = factory()
                try:
                    await consumer.start()
                    await feed.run(consumer, st.producer)
                except asyncio.CancelledError:
                    raise
                except Exception:
                    logging.getLogger("api").warning(
                        "%s feed consumer failed; retrying", name, exc_info=True)
                finally:
                    try:
                        await consumer.stop()
                    except Exception:
                        pass
                # Paced whichever way the loop ended — a broker that is
                # refusing connections and a consumer that closed cleanly
                # under us both have to wait, or this is a hot loop.
                await asyncio.sleep(5)

        feed_tasks = [asyncio.create_task(_feed_forever(name, feed, factory))
                      for name, feed, factory in
                      (("relay", st.feed, st.feed_consumer_factory),
                       ("tickets", st.ticket_feed, st.ticket_feed_consumer_factory),
                       ("wiki", st.wiki_feed, st.wiki_feed_consumer_factory),
                       ("quota", st.quota_feed, st.quota_feed_consumer_factory),
                       ("artifacts", st.artifacts_feed,
                        st.artifacts_feed_consumer_factory),
                       ("workbench", st.workbench_feed,
                        st.workbench_feed_consumer_factory),
                       ("ui_designer", st.ui_designer_feed,
                        st.ui_designer_feed_consumer_factory),
                       ("village_frames", st.village_frames,
                        st.village_frames_consumer_factory))
                      if factory is not None]
        try:
            yield
        finally:
            for task in feed_tasks:
                task.cancel()
            if start_task is not None:
                start_task.cancel()
            # The store's TTL refresh is scheduled, not awaited, so shutdown can
            # land on top of one mid-query. Cancel it before the producer stops
            # and the engine goes: an ordered teardown, not a destroyed task.
            await st.agent_store.aclose()
            # The quota probe's client is made on first use and would otherwise
            # outlive the app with its connection pool open.
            if getattr(st, "quota_client", None) is not None:
                try:
                    await st.quota_client.aclose()
                except Exception:
                    pass
            for client in st.live_app_clients.values():
                await client.aclose()
            if st.producer is not None:
                try:
                    await st.producer.stop()
                except Exception:
                    pass

    # operationId = the endpoint function name (e.g. `list_agents`) instead of
    # FastAPI's default `list_agents_api_agents_get`. This is the SDK's method
    # name: the client is generated from this spec, so clean, stable operationIds
    # give a clean generated API. Endpoint function names are unique across the
    # app (asserted by tests/test_openapi.py).
    app = FastAPI(title="agent-platform", version="0.1.0", lifespan=lifespan,
                  generate_unique_id_function=lambda route: route.name)
    st = app.state
    st.settings, st.session_factory, st.producer = settings, session_factory, producer
    st.live_read_last_prune = 0.0

    @app.middleware("http")
    async def fence_local_personas(request, call_next):
        from fastapi import HTTPException
        from starlette.responses import JSONResponse
        from sqlalchemy import select
        from agentplatform.db import Conversation, RelayMessage
        header = request.headers.get('authorization', '')
        try:
            if request.url.path.startswith('/api/local-persona/') and request.method == 'POST':
                data = bytearray()
                async for chunk in request.stream():
                    data.extend(chunk)
                    if len(data) > 524288:
                        raise HTTPException(413, 'persona request exceeds 512 KiB')
                request._body = bytes(data)
            if header.startswith(('Bearer lps_', 'Bearer lpe_', 'Bearer lpr_')):
                if not request.url.path.startswith('/api/local-persona/'):
                    # Even a future route without an auth dependency is closed.
                    if not header.startswith('Bearer lps_'):
                        raise HTTPException(403)
                    from agentplatform.local_persona import authenticate
                    await authenticate(request, header[7:])
            if request.method not in ('GET', 'HEAD', 'OPTIONS'):
                # Recordings have one writer: the ingest protocol. This also
                # prevents existing human lifecycle/binding endpoints mutating
                # a recording into a dispatchable or publicly readable room.
                import re
                match = re.fullmatch(r'/api/relay/channels/([a-f0-9]{32})(?:/.*)?', request.url.path)
                message = re.fullmatch(r'/api/relay/messages/([a-f0-9]{32})(?:/.*)?', request.url.path)
                if match or message:
                    async with st.session_factory() as s:
                        channel_id = match[1] if match else await s.scalar(select(
                            RelayMessage.channel_id).where(RelayMessage.id == message[1]))
                        conv = await s.get(Conversation, channel_id) if channel_id else None
                        if conv and conv.home == 'local_persona':
                            raise HTTPException(403, 'Local session recordings are read-only')
        except HTTPException as exc:
            return JSONResponse({'detail': exc.detail}, status_code=exc.status_code)
        return await call_next(request)

    async def record_live_read(view_id: str, status: int, duration_ms: int):
        """Persist metadata only, after the response is sent to the viewer."""
        try:
            async with st.session_factory() as session:
                session.add(LiveReadObservation(view_id=view_id, status=status,
                                                duration_ms=duration_ms))
                now = monotonic()
                if now - st.live_read_last_prune >= 3600:
                    await session.execute(delete(LiveReadObservation).where(
                        LiveReadObservation.created_at < utcnow() - timedelta(days=30)))
                    st.live_read_last_prune = now
                await session.commit()
        except Exception:
            logging.getLogger(__name__).exception("could not record Live View read")

    @app.middleware("http")
    async def observe_live_reads(request, call_next):
        path = request.url.path.split("/")
        if (request.method != "GET" or len(path) != 6
                or path[1:3] != ["api", "live-views"]
                or path[4] != "data" or len(path[3]) != 32):
            return await call_next(request)
        started = monotonic()
        try:
            response = await call_next(request)
        except Exception:
            await record_live_read(path[3], 500,
                                   max(0, round((monotonic() - started) * 1000)))
            raise
        tasks = BackgroundTasks()
        if response.background is not None:
            tasks.add_task(response.background)
        tasks.add_task(record_live_read, path[3], response.status_code,
                       max(0, round((monotonic() - started) * 1000)))
        response.background = tasks
        return response
    st.consumer_factory = consumer_factory
    st.feed_consumer_factory = feed_consumer_factory
    st.ticket_feed_consumer_factory = ticket_feed_consumer_factory
    st.wiki_feed_consumer_factory = wiki_feed_consumer_factory
    st.quota_feed_consumer_factory = quota_feed_consumer_factory
    st.artifacts_feed_consumer_factory = artifacts_feed_consumer_factory
    st.workbench_feed_consumer_factory = workbench_feed_consumer_factory
    st.ui_designer_feed_consumer_factory = ui_designer_feed_consumer_factory
    st.village_frames_consumer_factory = village_frames_consumer_factory
    secret_store = secret_store or InMemorySecretStore()
    agent_store = agent_store or AgentStore(session_factory)
    st.secret_store, st.agent_store = secret_store, agent_store
    # Created here rather than in the lifespan: a test (and the SDK generator)
    # drives the app without one, and an endpoint that publishes into a feed
    # that does not exist yet would fail on the first post.
    st.feed = RelayFeed(session_factory)
    st.ticket_feed = tickets_api.ticket_feed(session_factory)
    st.wiki_feed = wiki_api.wiki_feed(session_factory)
    st.quota_feed = quota_store.quota_feed(session_factory)
    st.artifacts_feed = artifacts_feed_api.artifacts_feed(session_factory)
    st.workbench_feed = workbench_feed_api.workbench_feed(session_factory)
    st.ui_designer_feed = ui_designer_api.ui_designer_feed(session_factory)
    st.village_frames = village_api.VillageFrames()
    # The quota probe's HTTP client and its coalescing lock are made on
    # first use (api/quota.py). Named here because this is the seam a test
    # replaces with a MockTransport so the suite never dials Anthropic.
    st.quota_client = None
    # Live page reads share upstream connections across requests. The lock
    # prevents a burst of first reads from creating a client per request.
    st.live_app_clients = {}
    st.live_app_clients_lock = asyncio.Lock()
    from agentplatform.skills import SkillStore
    st.skill_store = SkillStore(Path(settings.skills_root))
    from agentplatform.secretregistry import SecretRegistry
    st.secret_registry = SecretRegistry(Path(settings.secrets_root))
    from agentplatform.reportregistry import ReportTypeRegistry
    st.report_registry = ReportTypeRegistry(Path(settings.reports_root))
    from agentplatform.appregistry import AppRegistry
    st.app_registry = AppRegistry(Path(settings.apps_root))
    from agentplatform.toolregistry import ToolRegistry
    st.tool_registry = ToolRegistry(Path(settings.tools_root))

    app.include_router(local_persona_api.router)
    app.include_router(auth.router)
    app.include_router(accounts_api.router)
    app.include_router(backups_api.router)
    app.include_router(apps_api.router)
    app.include_router(app_data_api.router)
    app.include_router(app_data_scan_api.router)
    app.include_router(app_data_intents_api.router)
    app.include_router(apikeys_api.router)
    # The feed first: `/api/artifacts/events` is a literal path under a router
    # whose `/api/artifacts/{artifact_id}` would otherwise claim it.
    app.include_router(artifacts_feed_api.router)
    app.include_router(artifacts_api.router)
    app.include_router(audit_api.router)
    app.include_router(conversations_api.router)
    app.include_router(codex_proxy_api.router)
    app.include_router(chat_identities_api.router)
    app.include_router(external_chat_api.router)
    app.include_router(health_incidents_api.router)
    app.include_router(cron_api.router)
    app.include_router(dlq_api.router)
    app.include_router(health_api.router)
    app.include_router(help_api.router)
    app.include_router(integrations_api.router)
    app.include_router(live_invocations_api.router)
    app.include_router(live_snapshots_api.router)
    app.include_router(live_views_api.router)
    app.include_router(maintenance_api.router)
    app.include_router(memory_api.router)
    app.include_router(dreaming_api.router)
    app.include_router(metrics_api.router)
    app.include_router(pulls_api.router)
    app.include_router(quota_api.router)
    # No auth dependency anywhere on this one: the shared secret IS the
    # credential (docs/design/22), because nginx presents nothing else.
    app.include_router(quota_api.internal_router)
    app.include_router(rapid_chats_api.router)
    app.include_router(relay_api.router)
    app.include_router(reports_api.router)
    app.include_router(scopes_api.router)
    app.include_router(schedules_api.router)
    app.include_router(jobs_api.router)
    app.include_router(notify_api.router)
    app.include_router(webhooks_api.router)
    app.include_router(secrets_api.router)
    app.include_router(agent_self_api.router)
    app.include_router(agents_api.router)
    app.include_router(runs_api.router)
    app.include_router(skills_api.router)
    app.include_router(tickets_api.router)
    app.include_router(tasks_api.router)
    app.include_router(tool_calls_api.router)
    app.include_router(tools_api.router)
    app.include_router(tail_api.router)
    app.include_router(ui_designer_api.router)
    app.include_router(village_api.router)
    app.include_router(wiki_api.router)
    app.include_router(workbench_feed_api.router)
    return app
