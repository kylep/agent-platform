import asyncio, json, logging, time
from sqlalchemy import func, or_, select
from agentplatform import readiness
from agentplatform.agents import AgentStore, Manifest
from agentplatform.agentdefs import AgentDefModel, model_of
from agentplatform.agentspec import runtime_of_model
from agentplatform.apikeys import revoke_run_keys
from agentplatform.db import (ACTIVE_STATES, AgentDef, AgentVersion, Run, RunState,
                              SecretMeta, utcnow)
from agentplatform.events import (TOPIC_RUN_DLQ, TOPIC_RUN_EVENTS, TOPIC_RUN_REQUESTS)
from agentplatform.secrets import CLAUDE_CREDENTIAL, CODEX_CREDENTIAL

log = logging.getLogger("dispatcher")

class Launcher:
    async def launch(self, run: Run, manifest: Manifest) -> None: raise NotImplementedError
    async def cancel(self, run_id: str) -> None: raise NotImplementedError

class FakeLauncher(Launcher):
    def __init__(self):
        self.launched: list[str] = []; self.cancelled: list[str] = []
        self.fail_next = False
    async def launch(self, run, manifest):
        if self.fail_next:
            self.fail_next = False
            raise RuntimeError("boom")
        self.launched.append(run.id)
    async def cancel(self, run_id): self.cancelled.append(run_id)

class Dispatcher:
    def __init__(self, settings, session_factory, producer, agent_store: AgentStore, launcher: Launcher,
                 skill_store=None, verifier=None):
        self.settings, self.sf, self.producer = settings, session_factory, producer
        self.agents, self.launcher = agent_store, launcher
        # Readiness gate inputs (docs/design/10): the skill store derives an
        # agent's secret dependencies; the verifier re-checks a failing secret
        # once before blocking (try-before-block). Either may be None in tests.
        self.skills, self.verifier = skill_store, verifier
        # Circuit breaker for the Claude credential: monotonic time at/after
        # which one run may probe a known-bad token (half-open). 0 = probe now.
        # Keep a half-open window per provider. One bad subscription must not
        # consume the other provider's chance to recover.
        self._cred_probe_at: dict[str, float] = {}

    async def _credential_blocks(self, manifest: Manifest,
                                 monotonic=time.monotonic) -> str | None:
        """Pre-flight gate. When the Claude token is known-invalid (a prior run
        got a 401 → recorder marked it), reject further runs up front rather than
        launch pods that can only fail — EXCEPT one run every
        `credential_recheck_seconds` is let through to detect a fixed token
        (half-open probe), so recovery is automatic however the token was fixed.
        Returns a rejection reason, or None to allow the run."""
        recheck = self.settings.credential_recheck_seconds
        if recheck <= 0:
            return None
        async with self.sf() as s:
            credential = (CODEX_CREDENTIAL if manifest.runtime == "codex"
                          else CLAUDE_CREDENTIAL)
            meta = await s.get(SecretMeta, credential)
        if meta is None or meta.status != "invalid":
            return None
        now = monotonic()
        if now >= self._cred_probe_at.get(credential, 0.0):
            # Half-open: allow this one through to re-probe; hold the rest.
            self._cred_probe_at[credential] = now + recheck
            log.warning("%s credential is invalid — letting one run through to re-probe",
                        manifest.runtime)
            return None
        return (f"{manifest.runtime.title()} credential is invalid (a recent run failed to "
                "authenticate). Update it in Settings → Secrets; runs resume "
                "automatically once a token works.")

    async def _dep_statuses(self, names: set[str]) -> dict[str, str]:
        async with self.sf() as s:
            rows = (await s.execute(select(SecretMeta)
                    .where(SecretMeta.name.in_(names)))).scalars()
            return {m.name: m.status for m in rows}

    async def _readiness_blocks(self, manifest: Manifest) -> str | None:
        """The readiness gate (docs/design/10): an unmet REQUIRED secret
        dependency (derived from explicit agent bindings and runtime) rejects
        the run before a pod launches, with the exact reason. Try-before-block:
        each offending secret is re-verified once first, so a transiently-failed
        or just-fixed secret recovers on its own."""
        if self.skills is not None:
            self.skills.reload()
        skill_problem = readiness.blocking_reason(manifest, self.skills, {})
        if skill_problem and skill_problem.startswith("blocked: skill"):
            return skill_problem
        deps = readiness.deps_for(manifest, self.skills)
        if not deps:
            return None
        statuses = await self._dep_statuses({d.secret for d in deps})
        bad = readiness.unmet_required(manifest, self.skills, statuses)
        if not bad or self.verifier is None:
            return readiness.reason(*bad[0]) if bad else None
        for dep, status in bad:
            fresh = await self.verifier.verify_one(dep.secret)
            if fresh is not None:
                statuses[dep.secret] = fresh
            elif status == "missing" and await self.verifier.exists(dep.secret):
                # Set out-of-band (kubectl) with nothing runnable to verify:
                # the store is the truth for existence.
                statuses[dep.secret] = "unprobed"
        return readiness.blocking_reason(manifest, self.skills, statuses)

    async def _event(self, run_id: str, state: str, detail: str = "") -> None:
        await self.producer.publish(TOPIC_RUN_EVENTS, run_id,
            {"run_id": run_id, "type": "state", "state": state, "detail": detail},
            type="run.state")

    @staticmethod
    def _manifest(model: AgentDefModel) -> Manifest:
        return Manifest(**{name: getattr(model, name) for name in Manifest.model_fields})

    async def _freeze_definition(self, run: Run) -> tuple[Manifest | None, str | None]:
        """Return the immutable definition for this run, freezing it once.

        A queued run may be redriven after an outage or wait behind concurrency.
        Once the first dispatch attempt sees a valid definition, every later
        attempt must see that same prompt, grants, runtime, and effective model.
        """
        if run.task_id:
            from agentplatform.db import ScheduledTask
            from agentplatform.task_scheduler import task_authority
            async with self.sf() as task_session:
                task = await task_session.get(ScheduledTask, run.task_id)
                if task is None or task.status == "cancelled":
                    return None, "Task was cancelled or removed"
                reason = await task_authority(task_session, task)
                if reason:
                    return None, "Task blocked before dispatch: " + reason
                if run.requested_runtime and task.runtime != run.requested_runtime:
                    return None, "Task runtime changed before dispatch"
        prepared = None
        if (not run.definition_snapshot and self.settings.memory_semantic_enabled
                and run.agent in self.settings.startup_memory_pilot_agents.split(',')):
            # Only an authorized eligible pilot sends its bounded task to inference.
            from agentplatform.semantic_memory import prepare
            from agentplatform.startup_memory import eligible
            async with self.sf() as preflight:
                current = await preflight.get(AgentDef, run.agent)
                allowed = (current and current.enabled
                    and eligible(run, model_of(current), current, self.settings)[0]
                    and (current.authorization_generation or 0) == (run.authorization_generation or 0))
            if allowed:
                from agentplatform.memory_queries import query_for_run
                query, query_source = query_for_run(run)
                prepared = await prepare(self.sf, self.settings, run.agent,
                                         query)
                prepared[1]['query'] = {**prepared[1].get('query', {}), 'source': query_source}
        from agentplatform.authority import authority_lock, ensure_run_authority
        from agentplatform.startup_memory import capture
        async with self.sf() as s:
            await authority_lock(s)
            row = await s.get(AgentDef, run.agent, with_for_update=True)
            db_run = await s.get(Run, run.id, with_for_update=True)
            if db_run is None or (not db_run.definition_snapshot and db_run.state != RunState.QUEUED):
                return None, "run is no longer queued"
            if row is None:
                return None, "unknown or quarantined agent"
            if not row.enabled:
                return None, "agent is disabled"
            if not await ensure_run_authority(s, db_run):
                return None, "run authority unavailable before freeze"
            from agentplatform.village.commands import fence_definition, run_fence
            village = await run_fence(s, db_run)
            if db_run.definition_snapshot:
                try:
                    model = AgentDefModel(**db_run.definition_snapshot)
                    if village is not None:
                        model = AgentDefModel(**fence_definition(model.model_dump(mode="json"), village[1]))
                except Exception:
                    return None, "run has an invalid frozen agent definition"
                # A pre-protocol snapshot is legacy disabled. Never recapture.
                if db_run.startup_memory_enabled:
                    from agentplatform.startup_memory import envelope
                    await envelope(s, db_run, row, '1')
            else:
                try:
                    model = model_of(row)
                    if run.requested_runtime and model.runtime != run.requested_runtime:
                        return None, "Task target runtime changed before dispatch"
                    if run.requested_model:
                        model.model = run.requested_model
                        # A job can ask for a model its agent's runtime can't serve.
                        model.runtime = runtime_of_model(run.requested_model) or model.runtime
                        if model.backup_runtime == model.runtime and model.backup_model == model.model:
                            model.backup_runtime, model.backup_model = None, ""
                    if village is not None:
                        # GEN-11 §10.2: the frozen definition (and so the
                        # runner, AP_SKILLS, the run JWT's tools and any later
                        # model-fallback) is the fenced one.
                        model = AgentDefModel(**fence_definition(model.model_dump(mode="json"), village[1]))
                    version = ((await s.execute(select(func.max(AgentVersion.version)).where(
                        AgentVersion.agent == run.agent))).scalar() or 0)
                    db_run.runtime, db_run.model = model.runtime, model.model
                    db_run.agent_version = version
                    db_run.definition_snapshot = model.model_dump(mode="json")
                    await capture(s, db_run, model, row, self.settings, prepared)
                    await s.flush()
                except Exception:
                    await s.rollback()
                    return None, "startup definition/context capture failed"
            if village is not None and (model.runtime != "claude" or db_run.fallback_used):
                # The Codex runner is not fenced (full-access sandbox, no tool
                # filter), so a village run never runs there.
                await s.commit()
                return None, "village runs need the claude runtime"
            await s.commit()
            for field in ('runtime', 'model', 'agent_version', 'definition_snapshot', 'startup_memory_enabled'):
                setattr(run, field, getattr(db_run, field))
            if run.fallback_used:
                model.runtime, model.model = run.runtime, run.model
        return self._manifest(model), None

    async def _set_state(self, run: Run, state: RunState, error: str | None = None) -> None:
        async with self.sf() as s:
            db_run = await s.get(Run, run.id)
            if db_run.task_id and db_run.state == RunState.KILLED:
                return  # a queued Task cancellation won the dispatch race
            db_run.state = state
            if error: db_run.error = error
            if state == RunState.DISPATCHED: db_run.started_at = utcnow()
            if state in (RunState.REJECTED, RunState.DLQ, RunState.KILLED):
                db_run.finished_at = utcnow()
                await revoke_run_keys(s, run.id)
            await s.commit()
        await self._event(run.id, state, error or "")

    async def _block_task(self, run: Run, reason: str) -> None:
        from agentplatform.db import ScheduledTask, ScheduledTaskEvent
        async with self.sf() as s:
            task = await s.get(ScheduledTask, run.task_id, with_for_update=True)
            if task and task.status == "launched":
                task.status, task.last_reason = "blocked", reason
                s.add(ScheduledTaskEvent(task_id=task.id, kind="blocked",
                    actor="system:dispatcher", reason=reason, run_id=run.id))
                await s.commit()

    async def _defer_task(self, run: Run, reason: str) -> None:
        """Keep temporary admission failures retryable until the Task deadline."""
        from datetime import timedelta
        from agentplatform.db import ScheduledTask, ScheduledTaskEvent
        from agentplatform.scheduler import as_utc
        expired = False
        async with self.sf() as s:
            async with s.begin():
                task = await s.get(ScheduledTask, run.task_id, with_for_update=True)
                db_run = await s.get(Run, run.id, with_for_update=True)
                if not task or db_run.state != RunState.QUEUED:
                    return
                now = utcnow()
                task.last_reason = reason
                if now >= as_utc(task.expires_at):
                    task.status = "expired"
                    db_run.state = RunState.KILLED
                    db_run.error = f"Task start deadline passed: {reason}"
                    db_run.finished_at = now
                    expired = True
                else:
                    db_run.deferred_until = min(now + timedelta(minutes=5), as_utc(task.expires_at))
                s.add(ScheduledTaskEvent(task_id=task.id,
                    kind="expired" if expired else "deferred", actor="system:dispatcher",
                    reason=reason, run_id=run.id))
        if expired:
            await self._event(run.id, RunState.KILLED, reason)

    async def handle(self, message: dict) -> None:
        run_id = message.get("run_id", "")
        async with self.sf() as s:
            run = await s.get(Run, run_id)
        if run is None: return
        if run.execution_location == 'laptop': return
        if message.get("type") == "cancel":
            if run.state in ACTIVE_STATES:
                await self.launcher.cancel(run_id)
                await self._set_state(run, RunState.KILLED)
            return
        if run.state != RunState.QUEUED: return  # idempotency
        if run.task_id and run.deferred_until:
            from agentplatform.scheduler import as_utc
            if as_utc(run.deferred_until) > utcnow():
                return
        manifest, definition_error = await self._freeze_definition(run)
        if definition_error is not None:
            await self._set_state(run, RunState.REJECTED, definition_error)
            if run.task_id:
                await self._block_task(run, definition_error)
            return
        blocked = await self._credential_blocks(manifest)
        if blocked is not None and manifest.backup_runtime and not run.fallback_used:
            from agentplatform.model_fallback import activate
            backup = manifest.model_copy(update={"runtime": manifest.backup_runtime,
                                                 "model": manifest.backup_model})
            proxy = (self.settings.codex_proxy_url if backup.runtime == "codex"
                     else self.settings.claude_proxy_url)
            if proxy and await self._credential_blocks(backup) is None:
                async with self.sf() as session:
                    db_run = await session.get(Run, run.id, with_for_update=True)
                    if not db_run.fallback_used:
                        await activate(session, db_run, "authentication")
                        await session.commit()
                    run.runtime, run.model = db_run.runtime, db_run.model
                    run.fallback_used, run.fallback_reason = db_run.fallback_used, db_run.fallback_reason
                manifest, blocked = backup, None
        if blocked is not None:
            if run.task_id:
                await self._defer_task(run, blocked)
            else:
                await self._set_state(run, RunState.REJECTED, blocked)
            return
        blocked = await self._readiness_blocks(manifest)
        if blocked is not None:
            if run.task_id:
                await self._defer_task(run, blocked)
            else:
                await self._set_state(run, RunState.REJECTED, blocked)
            return
        async with self.sf() as s:
            busy = (await s.execute(select(func.count()).select_from(Run)
                    .where(Run.execution_location == "cluster", Run.state.in_([RunState.DISPATCHED, RunState.RUNNING])))).scalar_one()
            agent_busy = (await s.execute(select(func.count()).select_from(Run)
                    .where(Run.agent == run.agent,
                           Run.execution_location == "cluster", Run.state.in_([RunState.DISPATCHED, RunState.RUNNING])))).scalar_one()
        if busy >= self.settings.global_concurrency or agent_busy >= manifest.concurrency:
            await asyncio.sleep(5)
            await self.producer.publish(TOPIC_RUN_REQUESTS, run_id, message, type="run.request")
            return
        if run.task_id:
            # Cancellation and dispatch claim the same Task then Run rows, in
            # that order. Once DISPATCHED, cancellation cannot pretend the pod
            # was never launched; before it, cancellation wins without a pod.
            from agentplatform.db import ScheduledTask
            from agentplatform.task_scheduler import task_authority
            async with self.sf() as s:
                async with s.begin():
                    task = await s.get(ScheduledTask, run.task_id, with_for_update=True)
                    db_run = await s.get(Run, run.id, with_for_update=True)
                    if task is None or task.status == "cancelled" or db_run.state != RunState.QUEUED:
                        return
                    reason = await task_authority(s, task)
                    if reason or (db_run.requested_runtime and manifest.runtime != db_run.requested_runtime):
                        db_run.state = RunState.REJECTED
                        db_run.error = reason or "Task runtime changed before dispatch"
                        db_run.finished_at = utcnow()
                        task.last_reason = db_run.error
                        rejected = db_run.error
                    else:
                        db_run.state = RunState.DISPATCHED
                        db_run.deferred_until = None
                        db_run.started_at = utcnow()
                        rejected = None
            if rejected:
                await self._block_task(run, rejected)
                await self._event(run.id, RunState.REJECTED, rejected)
                return
            await self._event(run.id, RunState.DISPATCHED)
            try:
                if not await self._launch_guarded(run, manifest):
                    return
            except Exception as e:
                await self._set_state(run, RunState.DLQ, str(e))
                await self.producer.publish(TOPIC_RUN_DLQ, run_id,
                                            {"message": message, "error": str(e)},
                                            type="run.dlq")
            return
        try:
            if not await self._launch_guarded(run, manifest):
                return
        except Exception as e:
            await self._set_state(run, RunState.DLQ, str(e))
            await self.producer.publish(TOPIC_RUN_DLQ, run_id,
                                        {"message": message, "error": str(e)},
                                        type="run.dlq")
            return
        await self._set_state(run, RunState.DISPATCHED)

    async def _launch_guarded(self, run, manifest) -> bool:
        if run.trigger != "ui_comment":
            await self.launcher.launch(run, manifest)
            return True
        from agentplatform.ui_designer.comment_wakes import guard_run, signal_run
        async with self.sf() as session:
            reason = await guard_run(session, run, self.settings, self.agents)
            if reason is None:
                # The source document lock fences sharing/deletion through launch.
                await self.launcher.launch(run, manifest)
            await session.commit()
            try:
                await signal_run(session, self.producer, run.id)
            except Exception:
                log.exception("comment notification signal failed for %s", run.id)
        if reason is not None:
            await self._set_state(run, RunState.REJECTED, reason)
            return False
        return True

    async def run_forever(self) -> None:
        from aiokafka import AIOKafkaConsumer
        from agentplatform.events import consume_forever
        consumer = AIOKafkaConsumer(TOPIC_RUN_REQUESTS,
                                    bootstrap_servers=self.settings.kafka_bootstrap,
                                    group_id="dispatcher", enable_auto_commit=False)
        await consumer.start(); await self.producer.start()
        try:
            await consume_forever(consumer, self.producer,
                                  lambda msg, data: self.handle(data))
        finally:
            await consumer.stop(); await self.producer.stop()

    async def _kafka_reachable(self) -> bool:
        """Best-effort: can we reach the broker right now? Used to decide whether
        it's safe to dispatch swept runs (a runner pod can't publish its stream
        events to a down broker, so a run launched during an outage just fails)."""
        try:
            from aiokafka.admin import AIOKafkaAdminClient
            admin = AIOKafkaAdminClient(bootstrap_servers=self.settings.kafka_bootstrap,
                                        request_timeout_ms=4000)
            await admin.start()
            try:
                await admin.list_topics()
                return True
            finally:
                await admin.close()
        except Exception:
            return False

    async def sweep_queued(self, older_than_seconds: int = 15) -> int:
        """Drain queued runs whose run-request message never made it to Kafka
        (e.g. the API accepted the run while Kafka was down). handle() is
        idempotent, so re-driving a run that also has a pending message is a
        no-op for whichever copy arrives second.

        Only drains when Kafka is reachable: a run launched during an outage
        can't publish its events and would just fail, so queued runs are HELD
        until recovery ("drain on recovery, nothing lost")."""
        from datetime import timedelta
        cutoff = utcnow() - timedelta(seconds=older_than_seconds)
        async with self.sf() as s:
            rows = (await s.execute(
                select(Run.id).where(Run.state == RunState.QUEUED,
                                     Run.created_at < cutoff,
                                     or_(Run.deferred_until.is_(None), Run.deferred_until <= utcnow())))).scalars().all()
        if not rows:
            return 0
        if not await self._kafka_reachable():
            log.info("sweep: holding %d queued run(s) — Kafka unreachable, "
                     "will drain on recovery", len(rows))
            return 0
        for run_id in rows:
            try:
                await self.handle({"type": "run", "run_id": run_id})
            except Exception:
                log.exception("sweep handle failed for %s", run_id)
        return len(rows)

    async def sweep_forever(self, interval_seconds: int = 15) -> None:
        while True:
            try:
                await self.sweep_queued()
            except Exception:
                log.exception("sweep_queued failed")
            await asyncio.sleep(interval_seconds)
