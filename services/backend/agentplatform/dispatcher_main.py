import asyncio
import base64
import logging
from types import SimpleNamespace

from kubernetes import client as k8s
from kubernetes import config as k8s_config
from kubernetes.client.rest import ApiException

from agentplatform import logsetup
from agentplatform.agents import AgentStore
from agentplatform.appprovisioner import AppProvisioner, ToolProvisioner
from agentplatform.appregistry import AppRegistry
from agentplatform.toolregistry import ToolRegistry
from agentplatform.config import get_settings
from agentplatform.db import init_db, make_engine, make_session_factory
from agentplatform.dispatcher import Dispatcher
from agentplatform.events import Producer
from agentplatform.githubapp import GitHubApp
from agentplatform.health_checker import HealthChecker
from agentplatform.conversation_ingest import ConversationIngestor
from agentplatform.ingest import Ingestor, ToolAuditIngestor
from agentplatform.joblauncher import JobWatcher, K8sJobLauncher
from agentplatform.github import GitHubClient
from agentplatform.pruning import (AppDataPruner, ArtifactPruner, LiveDataPruner, ReportPruner,
                                   SessionPruner, UiDesignerAssetSweeper, UiDesignerPruner,
                                   TranscriptPruner, sweep_orphaned_keys_forever)
from agentplatform.mergedtickets import MergedTicketCloser
from agentplatform.prsummarizer import PrSummarizer
from agentplatform import rapid_chat
from agentplatform.relay_router import RelayRouter
from agentplatform.reportregistry import ReportTypeRegistry
from agentplatform.scheduler import Scheduler
from agentplatform.appdata.materialized import refresh_due
from agentplatform.appdata.news_ingest import NewsStateIngestor
from agentplatform.secretregistry import SecretRegistry
from agentplatform.secrets import K8sSecretStore
from agentplatform.skills import SkillStore
from agentplatform.verifierloop import SecretVerifier

log = logging.getLogger("dispatcher_main")


def _load_k8s_config() -> None:
    try:
        k8s_config.load_incluster_config()
    except k8s_config.ConfigException:
        k8s_config.load_kube_config()


def _load_github_app(core, namespace: str) -> GitHubApp | None:
    """Load the App used by the dispatcher-side pending-change summarizer."""
    try:
        sec = core.read_namespaced_secret("github-app", namespace)
    except ApiException as e:
        if e.status == 404:
            return None
        raise
    d = {k: base64.b64decode(v).decode() for k, v in (sec.data or {}).items()}
    if not (d.get("app_id") and d.get("install_id") and d.get("private_key")):
        return None
    return GitHubApp(d["app_id"], d["install_id"], d["private_key"])


async def main() -> None:
    logsetup.configure()
    settings = get_settings()

    _load_k8s_config()
    batch = k8s.BatchV1Api()
    core = k8s.CoreV1Api()
    github_app = _load_github_app(core, settings.k8s_namespace)
    engine = make_engine(settings.db_url)
    await init_db(engine, settings.relay_default_grant,
                  settings.tickets_default_grant, settings.wiki_default_grant,
                  quota_grant=settings.quota_default_grant,
                  artifacts_grant=settings.artifacts_default_grant,
                  memory_grant=settings.memory_default_grant,
                  self_grant=settings.self_default_grant,
                  tasks_grant=settings.tasks_default_grant)
    if settings.memory_semantic_enabled:
        from agentplatform.semantic_memory import require_storage
        await require_storage(engine)
    session_factory = make_session_factory(engine)

    producer = Producer(settings.kafka_bootstrap, source="dispatcher")
    while True:
        try:
            await producer.start()
            break
        except Exception:
            log.warning("kafka unreachable; retrying producer start in 5s")
            await asyncio.sleep(5)

    agent_store = AgentStore(session_factory)
    await agent_store.reload()
    skill_store = SkillStore(settings.skills_root)
    launcher = K8sJobLauncher(batch, settings,
                              session_factory=session_factory, skill_store=skill_store,
                              agent_store=agent_store, core=core,
                              secret_store=K8sSecretStore(core, settings.k8s_namespace))

    verifier = SecretVerifier(SecretRegistry(settings.secrets_root),
                              K8sSecretStore(core, settings.k8s_namespace),
                              session_factory,
                              settings.secret_verify_interval_seconds,
                              api_url=settings.api_internal_url)
    dispatcher = Dispatcher(settings, session_factory, producer, agent_store, launcher,
                            skill_store=skill_store, verifier=verifier)
    watcher = JobWatcher(batch, settings, session_factory, producer)
    materializer_state = SimpleNamespace(
        settings=settings, secret_store=K8sSecretStore(core, settings.k8s_namespace),
        tool_registry=ToolRegistry(settings.tools_root))
    scheduler = Scheduler(session_factory, agent_store, producer, settings=settings,
                          materializer=lambda sf, now: refresh_due(
                              sf, materializer_state, now=now))
    pruner = TranscriptPruner(session_factory, agent_store, settings)
    report_pruner = ReportPruner(session_factory, ReportTypeRegistry(settings.reports_root))
    artifact_pruner = ArtifactPruner(session_factory, settings, producer)
    ui_designer_pruner = UiDesignerPruner(session_factory, settings.ui_designer_prune_days)
    ui_designer_sweeper = UiDesignerAssetSweeper(session_factory)
    live_data_pruner = LiveDataPruner(session_factory)
    app_data_pruner = AppDataPruner(session_factory)
    session_pruner = SessionPruner(session_factory)
    app_provisioner = AppProvisioner(AppRegistry(settings.apps_root), engine,
                                     session_factory,
                                     K8sSecretStore(core, settings.k8s_namespace),
                                     settings)
    tool_provisioner = ToolProvisioner(ToolRegistry(settings.tools_root), engine,
                                       K8sSecretStore(core, settings.k8s_namespace),
                                       settings)
    health_checker = HealthChecker(session_factory, producer, settings)
    ingestor = Ingestor(settings, session_factory, producer)
    audit_ingestor = ToolAuditIngestor(settings, session_factory, producer)
    conv_ingestor = ConversationIngestor(settings, session_factory, producer)
    news_ingestor = NewsStateIngestor(session_factory, settings.kafka_bootstrap, producer)
    # Relay's router (docs/design/19): mentions become runs here, next to the
    # connector ingest, because both are consumers that materialize work.
    relay_router = RelayRouter(settings, session_factory, producer, agent_store)

    # Auto AI summaries on pending changes need the GitHub App to comment.
    def _gh_client():
        if github_app is None or not settings.github_repo:
            return None
        return GitHubClient(github_app.installation_token(), settings.github_repo)

    pr_summarizer = PrSummarizer(_gh_client, session_factory, producer, agent_store)
    merged_tickets = MergedTicketCloser(_gh_client, session_factory, producer,
                                        base=settings.default_branch)

    from agentplatform.ui_designer.figma_import_job import FigmaImportWorker
    figma_imports = FigmaImportWorker(session_factory, settings, producer)
    from agentplatform.ui_designer.comment_wakes import CommentWakeWorker
    comment_wakes = CommentWakeWorker(settings, session_factory, producer, agent_store)

    try:
        await asyncio.gather(figma_imports.run_forever(), comment_wakes.run_forever(),
                             dispatcher.run_forever(), watcher.run_forever(),
                             dispatcher.sweep_forever(), scheduler.run_forever(),
                             pruner.run_forever(), report_pruner.run_forever(),
                             artifact_pruner.run_forever(),
                             ui_designer_pruner.run_forever(),
                             ui_designer_sweeper.run_forever(),
                             live_data_pruner.run_forever(),
                             app_data_pruner.run_forever(),
                             session_pruner.run_forever(),
                             app_provisioner.run_forever(), tool_provisioner.run_forever(),
                             ingestor.run_forever(), audit_ingestor.run_forever(),
                             conv_ingestor.run_forever(), news_ingestor.run_forever(),
                             relay_router.run_forever(),
                             verifier.run_forever(), health_checker.run_forever(),
                             sweep_orphaned_keys_forever(session_factory),
                             pr_summarizer.run_forever(), merged_tickets.run_forever(),
                             rapid_chat.run_forever(session_factory, producer, settings))
    finally:
        await producer.stop()
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
