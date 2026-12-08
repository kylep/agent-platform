from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.agent_summary_entrypoints import AgentSummaryEntrypoints
    from ..models.relay_face import RelayFace


T = TypeVar("T", bound="AgentSummary")


@_attrs_define
class AgentSummary:
    """A listing row: the stored definition plus the readiness only the
    platform can derive — deliberately not columns, because they are computed
    from secrets and validation, not declared.

        Attributes:
            face (RelayFace): An agent's avatar: its own `AgentDef.icon` when set, else the
                deterministic fallback so `news` looks the same in every client forever.
                `image_url` is the agent's picture (docs/design/23) — the thumb route of
                its `image_artifact_id` — which a client shows over the emoji when set.
                Optional so every producer of a face keeps working; `faces_for` fills it.
            name (str):
            accept_scheduled_tasks (bool | Unset):  Default: True.
            agent_type (str | Unset):  Default: 'worker'.
            backup_model (str | Unset):  Default: ''.
            backup_runtime (None | str | Unset):
            blocked (bool | Unset):  Default: False.
            blocked_reason (None | str | Unset):
            can_invoke (bool | Unset):  Default: False.
            concurrency (int | Unset):  Default: 1.
            description (str | Unset):  Default: ''.
            discord_identity_id (None | str | Unset):
            enabled (bool | Unset):  Default: True.
            entrypoints (AgentSummaryEntrypoints | Unset):
            error (None | str | Unset):
            external_observer (bool | Unset):  Default: False.
            harness_tools (list[str] | Unset):
            image_artifact_id (None | str | Unset):
            may_delete_tests (bool | Unset):  Default: False.
            model (str | Unset):  Default: ''.
            platform_tools (list[str] | Unset):
            prompt (str | Unset):  Default: ''.
            push_path_globs (list[str] | Unset):
            quarantined (bool | Unset):  Default: False.
            quota_5h_max_pct (int | Unset):  Default: 80.
            quota_7d_max_pct (int | Unset):  Default: 50.
            responds_to_all (bool | Unset):  Default: True.
            result_topic (str | Unset):  Default: ''.
            role (str | Unset):  Default: 'operator'.
            runtime (str | Unset):  Default: 'claude'.
            schedule (str | Unset):  Default: ''.
            secrets (list[str] | Unset):
            skills (list[str] | Unset):
            system (bool | Unset):  Default: False.
            system_revision (None | str | Unset):
            system_source (None | str | Unset):
            timeout_seconds (int | Unset):  Default: 1800.
            transcript_retention_days (int | None | Unset):
            version (int | None | Unset):
    """

    face: RelayFace
    name: str
    accept_scheduled_tasks: bool | Unset = True
    agent_type: str | Unset = "worker"
    backup_model: str | Unset = ""
    backup_runtime: None | str | Unset = UNSET
    blocked: bool | Unset = False
    blocked_reason: None | str | Unset = UNSET
    can_invoke: bool | Unset = False
    concurrency: int | Unset = 1
    description: str | Unset = ""
    discord_identity_id: None | str | Unset = UNSET
    enabled: bool | Unset = True
    entrypoints: AgentSummaryEntrypoints | Unset = UNSET
    error: None | str | Unset = UNSET
    external_observer: bool | Unset = False
    harness_tools: list[str] | Unset = UNSET
    image_artifact_id: None | str | Unset = UNSET
    may_delete_tests: bool | Unset = False
    model: str | Unset = ""
    platform_tools: list[str] | Unset = UNSET
    prompt: str | Unset = ""
    push_path_globs: list[str] | Unset = UNSET
    quarantined: bool | Unset = False
    quota_5h_max_pct: int | Unset = 80
    quota_7d_max_pct: int | Unset = 50
    responds_to_all: bool | Unset = True
    result_topic: str | Unset = ""
    role: str | Unset = "operator"
    runtime: str | Unset = "claude"
    schedule: str | Unset = ""
    secrets: list[str] | Unset = UNSET
    skills: list[str] | Unset = UNSET
    system: bool | Unset = False
    system_revision: None | str | Unset = UNSET
    system_source: None | str | Unset = UNSET
    timeout_seconds: int | Unset = 1800
    transcript_retention_days: int | None | Unset = UNSET
    version: int | None | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        face = self.face.to_dict()

        name = self.name

        accept_scheduled_tasks = self.accept_scheduled_tasks

        agent_type = self.agent_type

        backup_model = self.backup_model

        backup_runtime: None | str | Unset
        if isinstance(self.backup_runtime, Unset):
            backup_runtime = UNSET
        else:
            backup_runtime = self.backup_runtime

        blocked = self.blocked

        blocked_reason: None | str | Unset
        if isinstance(self.blocked_reason, Unset):
            blocked_reason = UNSET
        else:
            blocked_reason = self.blocked_reason

        can_invoke = self.can_invoke

        concurrency = self.concurrency

        description = self.description

        discord_identity_id: None | str | Unset
        if isinstance(self.discord_identity_id, Unset):
            discord_identity_id = UNSET
        else:
            discord_identity_id = self.discord_identity_id

        enabled = self.enabled

        entrypoints: dict[str, Any] | Unset = UNSET
        if not isinstance(self.entrypoints, Unset):
            entrypoints = self.entrypoints.to_dict()

        error: None | str | Unset
        if isinstance(self.error, Unset):
            error = UNSET
        else:
            error = self.error

        external_observer = self.external_observer

        harness_tools: list[str] | Unset = UNSET
        if not isinstance(self.harness_tools, Unset):
            harness_tools = self.harness_tools

        image_artifact_id: None | str | Unset
        if isinstance(self.image_artifact_id, Unset):
            image_artifact_id = UNSET
        else:
            image_artifact_id = self.image_artifact_id

        may_delete_tests = self.may_delete_tests

        model = self.model

        platform_tools: list[str] | Unset = UNSET
        if not isinstance(self.platform_tools, Unset):
            platform_tools = self.platform_tools

        prompt = self.prompt

        push_path_globs: list[str] | Unset = UNSET
        if not isinstance(self.push_path_globs, Unset):
            push_path_globs = self.push_path_globs

        quarantined = self.quarantined

        quota_5h_max_pct = self.quota_5h_max_pct

        quota_7d_max_pct = self.quota_7d_max_pct

        responds_to_all = self.responds_to_all

        result_topic = self.result_topic

        role = self.role

        runtime = self.runtime

        schedule = self.schedule

        secrets: list[str] | Unset = UNSET
        if not isinstance(self.secrets, Unset):
            secrets = self.secrets

        skills: list[str] | Unset = UNSET
        if not isinstance(self.skills, Unset):
            skills = self.skills

        system = self.system

        system_revision: None | str | Unset
        if isinstance(self.system_revision, Unset):
            system_revision = UNSET
        else:
            system_revision = self.system_revision

        system_source: None | str | Unset
        if isinstance(self.system_source, Unset):
            system_source = UNSET
        else:
            system_source = self.system_source

        timeout_seconds = self.timeout_seconds

        transcript_retention_days: int | None | Unset
        if isinstance(self.transcript_retention_days, Unset):
            transcript_retention_days = UNSET
        else:
            transcript_retention_days = self.transcript_retention_days

        version: int | None | Unset
        if isinstance(self.version, Unset):
            version = UNSET
        else:
            version = self.version

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "face": face,
                "name": name,
            }
        )
        if accept_scheduled_tasks is not UNSET:
            field_dict["accept_scheduled_tasks"] = accept_scheduled_tasks
        if agent_type is not UNSET:
            field_dict["agent_type"] = agent_type
        if backup_model is not UNSET:
            field_dict["backup_model"] = backup_model
        if backup_runtime is not UNSET:
            field_dict["backup_runtime"] = backup_runtime
        if blocked is not UNSET:
            field_dict["blocked"] = blocked
        if blocked_reason is not UNSET:
            field_dict["blocked_reason"] = blocked_reason
        if can_invoke is not UNSET:
            field_dict["can_invoke"] = can_invoke
        if concurrency is not UNSET:
            field_dict["concurrency"] = concurrency
        if description is not UNSET:
            field_dict["description"] = description
        if discord_identity_id is not UNSET:
            field_dict["discord_identity_id"] = discord_identity_id
        if enabled is not UNSET:
            field_dict["enabled"] = enabled
        if entrypoints is not UNSET:
            field_dict["entrypoints"] = entrypoints
        if error is not UNSET:
            field_dict["error"] = error
        if external_observer is not UNSET:
            field_dict["external_observer"] = external_observer
        if harness_tools is not UNSET:
            field_dict["harness_tools"] = harness_tools
        if image_artifact_id is not UNSET:
            field_dict["image_artifact_id"] = image_artifact_id
        if may_delete_tests is not UNSET:
            field_dict["may_delete_tests"] = may_delete_tests
        if model is not UNSET:
            field_dict["model"] = model
        if platform_tools is not UNSET:
            field_dict["platform_tools"] = platform_tools
        if prompt is not UNSET:
            field_dict["prompt"] = prompt
        if push_path_globs is not UNSET:
            field_dict["push_path_globs"] = push_path_globs
        if quarantined is not UNSET:
            field_dict["quarantined"] = quarantined
        if quota_5h_max_pct is not UNSET:
            field_dict["quota_5h_max_pct"] = quota_5h_max_pct
        if quota_7d_max_pct is not UNSET:
            field_dict["quota_7d_max_pct"] = quota_7d_max_pct
        if responds_to_all is not UNSET:
            field_dict["responds_to_all"] = responds_to_all
        if result_topic is not UNSET:
            field_dict["result_topic"] = result_topic
        if role is not UNSET:
            field_dict["role"] = role
        if runtime is not UNSET:
            field_dict["runtime"] = runtime
        if schedule is not UNSET:
            field_dict["schedule"] = schedule
        if secrets is not UNSET:
            field_dict["secrets"] = secrets
        if skills is not UNSET:
            field_dict["skills"] = skills
        if system is not UNSET:
            field_dict["system"] = system
        if system_revision is not UNSET:
            field_dict["system_revision"] = system_revision
        if system_source is not UNSET:
            field_dict["system_source"] = system_source
        if timeout_seconds is not UNSET:
            field_dict["timeout_seconds"] = timeout_seconds
        if transcript_retention_days is not UNSET:
            field_dict["transcript_retention_days"] = transcript_retention_days
        if version is not UNSET:
            field_dict["version"] = version

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.agent_summary_entrypoints import AgentSummaryEntrypoints
        from ..models.relay_face import RelayFace

        d = dict(src_dict)
        face = RelayFace.from_dict(d.pop("face"))

        name = d.pop("name")

        accept_scheduled_tasks = d.pop("accept_scheduled_tasks", UNSET)

        agent_type = d.pop("agent_type", UNSET)

        backup_model = d.pop("backup_model", UNSET)

        def _parse_backup_runtime(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        backup_runtime = _parse_backup_runtime(d.pop("backup_runtime", UNSET))

        blocked = d.pop("blocked", UNSET)

        def _parse_blocked_reason(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        blocked_reason = _parse_blocked_reason(d.pop("blocked_reason", UNSET))

        can_invoke = d.pop("can_invoke", UNSET)

        concurrency = d.pop("concurrency", UNSET)

        description = d.pop("description", UNSET)

        def _parse_discord_identity_id(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        discord_identity_id = _parse_discord_identity_id(
            d.pop("discord_identity_id", UNSET)
        )

        enabled = d.pop("enabled", UNSET)

        _entrypoints = d.pop("entrypoints", UNSET)
        entrypoints: AgentSummaryEntrypoints | Unset
        if isinstance(_entrypoints, Unset):
            entrypoints = UNSET
        else:
            entrypoints = AgentSummaryEntrypoints.from_dict(_entrypoints)

        def _parse_error(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        error = _parse_error(d.pop("error", UNSET))

        external_observer = d.pop("external_observer", UNSET)

        harness_tools = cast(list[str], d.pop("harness_tools", UNSET))

        def _parse_image_artifact_id(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        image_artifact_id = _parse_image_artifact_id(d.pop("image_artifact_id", UNSET))

        may_delete_tests = d.pop("may_delete_tests", UNSET)

        model = d.pop("model", UNSET)

        platform_tools = cast(list[str], d.pop("platform_tools", UNSET))

        prompt = d.pop("prompt", UNSET)

        push_path_globs = cast(list[str], d.pop("push_path_globs", UNSET))

        quarantined = d.pop("quarantined", UNSET)

        quota_5h_max_pct = d.pop("quota_5h_max_pct", UNSET)

        quota_7d_max_pct = d.pop("quota_7d_max_pct", UNSET)

        responds_to_all = d.pop("responds_to_all", UNSET)

        result_topic = d.pop("result_topic", UNSET)

        role = d.pop("role", UNSET)

        runtime = d.pop("runtime", UNSET)

        schedule = d.pop("schedule", UNSET)

        secrets = cast(list[str], d.pop("secrets", UNSET))

        skills = cast(list[str], d.pop("skills", UNSET))

        system = d.pop("system", UNSET)

        def _parse_system_revision(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        system_revision = _parse_system_revision(d.pop("system_revision", UNSET))

        def _parse_system_source(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        system_source = _parse_system_source(d.pop("system_source", UNSET))

        timeout_seconds = d.pop("timeout_seconds", UNSET)

        def _parse_transcript_retention_days(data: object) -> int | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(int | None | Unset, data)

        transcript_retention_days = _parse_transcript_retention_days(
            d.pop("transcript_retention_days", UNSET)
        )

        def _parse_version(data: object) -> int | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(int | None | Unset, data)

        version = _parse_version(d.pop("version", UNSET))

        agent_summary = cls(
            face=face,
            name=name,
            accept_scheduled_tasks=accept_scheduled_tasks,
            agent_type=agent_type,
            backup_model=backup_model,
            backup_runtime=backup_runtime,
            blocked=blocked,
            blocked_reason=blocked_reason,
            can_invoke=can_invoke,
            concurrency=concurrency,
            description=description,
            discord_identity_id=discord_identity_id,
            enabled=enabled,
            entrypoints=entrypoints,
            error=error,
            external_observer=external_observer,
            harness_tools=harness_tools,
            image_artifact_id=image_artifact_id,
            may_delete_tests=may_delete_tests,
            model=model,
            platform_tools=platform_tools,
            prompt=prompt,
            push_path_globs=push_path_globs,
            quarantined=quarantined,
            quota_5h_max_pct=quota_5h_max_pct,
            quota_7d_max_pct=quota_7d_max_pct,
            responds_to_all=responds_to_all,
            result_topic=result_topic,
            role=role,
            runtime=runtime,
            schedule=schedule,
            secrets=secrets,
            skills=skills,
            system=system,
            system_revision=system_revision,
            system_source=system_source,
            timeout_seconds=timeout_seconds,
            transcript_retention_days=transcript_retention_days,
            version=version,
        )

        agent_summary.additional_properties = d
        return agent_summary

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
