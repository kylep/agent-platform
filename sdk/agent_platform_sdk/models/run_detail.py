from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.run_detail_permission_denials_item import (
        RunDetailPermissionDenialsItem,
    )


T = TypeVar("T", bound="RunDetail")


@_attrs_define
class RunDetail:
    """
    Attributes:
        agent (str):
        created_at (None | str):
        depth (int):
        error (None | str):
        exit_code (int | None):
        finished_at (None | str):
        id (str):
        parent_run_id (None | str):
        permission_denials (list[RunDetailPermissionDenialsItem]):
        prompt (str):
        requested_by (str):
        secrets_granted (list[str]):
        started_at (None | str):
        state (str):
        summary (None | str):
        tags (list[str]):
        tokens_in (int):
        tokens_out (int):
        tool_calls (int):
        trigger (str):
        agent_version (int | None | Unset):
        authority_lost_at (None | str | Unset):
        authority_lost_reason (None | str | Unset):
        fallback_reason (None | str | Unset):
        fallback_used (bool | Unset):  Default: False.
        initiated_by (None | str | Unset):
        model (str | Unset):  Default: ''.
        project_id (None | str | Unset):
        project_name (None | str | Unset):
        requested_model (str | Unset):  Default: ''.
        runtime (str | Unset):  Default: ''.
        task_id (None | str | Unset):
        team_id (None | str | Unset):
        team_name (None | str | Unset):
        ticket_id (None | str | Unset):
    """

    agent: str
    created_at: None | str
    depth: int
    error: None | str
    exit_code: int | None
    finished_at: None | str
    id: str
    parent_run_id: None | str
    permission_denials: list[RunDetailPermissionDenialsItem]
    prompt: str
    requested_by: str
    secrets_granted: list[str]
    started_at: None | str
    state: str
    summary: None | str
    tags: list[str]
    tokens_in: int
    tokens_out: int
    tool_calls: int
    trigger: str
    agent_version: int | None | Unset = UNSET
    authority_lost_at: None | str | Unset = UNSET
    authority_lost_reason: None | str | Unset = UNSET
    fallback_reason: None | str | Unset = UNSET
    fallback_used: bool | Unset = False
    initiated_by: None | str | Unset = UNSET
    model: str | Unset = ""
    project_id: None | str | Unset = UNSET
    project_name: None | str | Unset = UNSET
    requested_model: str | Unset = ""
    runtime: str | Unset = ""
    task_id: None | str | Unset = UNSET
    team_id: None | str | Unset = UNSET
    team_name: None | str | Unset = UNSET
    ticket_id: None | str | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        agent = self.agent

        created_at: None | str
        created_at = self.created_at

        depth = self.depth

        error: None | str
        error = self.error

        exit_code: int | None
        exit_code = self.exit_code

        finished_at: None | str
        finished_at = self.finished_at

        id = self.id

        parent_run_id: None | str
        parent_run_id = self.parent_run_id

        permission_denials = []
        for permission_denials_item_data in self.permission_denials:
            permission_denials_item = permission_denials_item_data.to_dict()
            permission_denials.append(permission_denials_item)

        prompt = self.prompt

        requested_by = self.requested_by

        secrets_granted = self.secrets_granted

        started_at: None | str
        started_at = self.started_at

        state = self.state

        summary: None | str
        summary = self.summary

        tags = self.tags

        tokens_in = self.tokens_in

        tokens_out = self.tokens_out

        tool_calls = self.tool_calls

        trigger = self.trigger

        agent_version: int | None | Unset
        if isinstance(self.agent_version, Unset):
            agent_version = UNSET
        else:
            agent_version = self.agent_version

        authority_lost_at: None | str | Unset
        if isinstance(self.authority_lost_at, Unset):
            authority_lost_at = UNSET
        else:
            authority_lost_at = self.authority_lost_at

        authority_lost_reason: None | str | Unset
        if isinstance(self.authority_lost_reason, Unset):
            authority_lost_reason = UNSET
        else:
            authority_lost_reason = self.authority_lost_reason

        fallback_reason: None | str | Unset
        if isinstance(self.fallback_reason, Unset):
            fallback_reason = UNSET
        else:
            fallback_reason = self.fallback_reason

        fallback_used = self.fallback_used

        initiated_by: None | str | Unset
        if isinstance(self.initiated_by, Unset):
            initiated_by = UNSET
        else:
            initiated_by = self.initiated_by

        model = self.model

        project_id: None | str | Unset
        if isinstance(self.project_id, Unset):
            project_id = UNSET
        else:
            project_id = self.project_id

        project_name: None | str | Unset
        if isinstance(self.project_name, Unset):
            project_name = UNSET
        else:
            project_name = self.project_name

        requested_model = self.requested_model

        runtime = self.runtime

        task_id: None | str | Unset
        if isinstance(self.task_id, Unset):
            task_id = UNSET
        else:
            task_id = self.task_id

        team_id: None | str | Unset
        if isinstance(self.team_id, Unset):
            team_id = UNSET
        else:
            team_id = self.team_id

        team_name: None | str | Unset
        if isinstance(self.team_name, Unset):
            team_name = UNSET
        else:
            team_name = self.team_name

        ticket_id: None | str | Unset
        if isinstance(self.ticket_id, Unset):
            ticket_id = UNSET
        else:
            ticket_id = self.ticket_id

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "agent": agent,
                "created_at": created_at,
                "depth": depth,
                "error": error,
                "exit_code": exit_code,
                "finished_at": finished_at,
                "id": id,
                "parent_run_id": parent_run_id,
                "permission_denials": permission_denials,
                "prompt": prompt,
                "requested_by": requested_by,
                "secrets_granted": secrets_granted,
                "started_at": started_at,
                "state": state,
                "summary": summary,
                "tags": tags,
                "tokens_in": tokens_in,
                "tokens_out": tokens_out,
                "tool_calls": tool_calls,
                "trigger": trigger,
            }
        )
        if agent_version is not UNSET:
            field_dict["agent_version"] = agent_version
        if authority_lost_at is not UNSET:
            field_dict["authority_lost_at"] = authority_lost_at
        if authority_lost_reason is not UNSET:
            field_dict["authority_lost_reason"] = authority_lost_reason
        if fallback_reason is not UNSET:
            field_dict["fallback_reason"] = fallback_reason
        if fallback_used is not UNSET:
            field_dict["fallback_used"] = fallback_used
        if initiated_by is not UNSET:
            field_dict["initiated_by"] = initiated_by
        if model is not UNSET:
            field_dict["model"] = model
        if project_id is not UNSET:
            field_dict["project_id"] = project_id
        if project_name is not UNSET:
            field_dict["project_name"] = project_name
        if requested_model is not UNSET:
            field_dict["requested_model"] = requested_model
        if runtime is not UNSET:
            field_dict["runtime"] = runtime
        if task_id is not UNSET:
            field_dict["task_id"] = task_id
        if team_id is not UNSET:
            field_dict["team_id"] = team_id
        if team_name is not UNSET:
            field_dict["team_name"] = team_name
        if ticket_id is not UNSET:
            field_dict["ticket_id"] = ticket_id

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.run_detail_permission_denials_item import (
            RunDetailPermissionDenialsItem,
        )

        d = dict(src_dict)
        agent = d.pop("agent")

        def _parse_created_at(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        created_at = _parse_created_at(d.pop("created_at"))

        depth = d.pop("depth")

        def _parse_error(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        error = _parse_error(d.pop("error"))

        def _parse_exit_code(data: object) -> int | None:
            if data is None:
                return data
            return cast(int | None, data)

        exit_code = _parse_exit_code(d.pop("exit_code"))

        def _parse_finished_at(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        finished_at = _parse_finished_at(d.pop("finished_at"))

        id = d.pop("id")

        def _parse_parent_run_id(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        parent_run_id = _parse_parent_run_id(d.pop("parent_run_id"))

        permission_denials = []
        _permission_denials = d.pop("permission_denials")
        for permission_denials_item_data in _permission_denials:
            permission_denials_item = RunDetailPermissionDenialsItem.from_dict(
                permission_denials_item_data
            )

            permission_denials.append(permission_denials_item)

        prompt = d.pop("prompt")

        requested_by = d.pop("requested_by")

        secrets_granted = cast(list[str], d.pop("secrets_granted"))

        def _parse_started_at(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        started_at = _parse_started_at(d.pop("started_at"))

        state = d.pop("state")

        def _parse_summary(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        summary = _parse_summary(d.pop("summary"))

        tags = cast(list[str], d.pop("tags"))

        tokens_in = d.pop("tokens_in")

        tokens_out = d.pop("tokens_out")

        tool_calls = d.pop("tool_calls")

        trigger = d.pop("trigger")

        def _parse_agent_version(data: object) -> int | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(int | None | Unset, data)

        agent_version = _parse_agent_version(d.pop("agent_version", UNSET))

        def _parse_authority_lost_at(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        authority_lost_at = _parse_authority_lost_at(d.pop("authority_lost_at", UNSET))

        def _parse_authority_lost_reason(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        authority_lost_reason = _parse_authority_lost_reason(
            d.pop("authority_lost_reason", UNSET)
        )

        def _parse_fallback_reason(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        fallback_reason = _parse_fallback_reason(d.pop("fallback_reason", UNSET))

        fallback_used = d.pop("fallback_used", UNSET)

        def _parse_initiated_by(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        initiated_by = _parse_initiated_by(d.pop("initiated_by", UNSET))

        model = d.pop("model", UNSET)

        def _parse_project_id(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        project_id = _parse_project_id(d.pop("project_id", UNSET))

        def _parse_project_name(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        project_name = _parse_project_name(d.pop("project_name", UNSET))

        requested_model = d.pop("requested_model", UNSET)

        runtime = d.pop("runtime", UNSET)

        def _parse_task_id(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        task_id = _parse_task_id(d.pop("task_id", UNSET))

        def _parse_team_id(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        team_id = _parse_team_id(d.pop("team_id", UNSET))

        def _parse_team_name(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        team_name = _parse_team_name(d.pop("team_name", UNSET))

        def _parse_ticket_id(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        ticket_id = _parse_ticket_id(d.pop("ticket_id", UNSET))

        run_detail = cls(
            agent=agent,
            created_at=created_at,
            depth=depth,
            error=error,
            exit_code=exit_code,
            finished_at=finished_at,
            id=id,
            parent_run_id=parent_run_id,
            permission_denials=permission_denials,
            prompt=prompt,
            requested_by=requested_by,
            secrets_granted=secrets_granted,
            started_at=started_at,
            state=state,
            summary=summary,
            tags=tags,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            tool_calls=tool_calls,
            trigger=trigger,
            agent_version=agent_version,
            authority_lost_at=authority_lost_at,
            authority_lost_reason=authority_lost_reason,
            fallback_reason=fallback_reason,
            fallback_used=fallback_used,
            initiated_by=initiated_by,
            model=model,
            project_id=project_id,
            project_name=project_name,
            requested_model=requested_model,
            runtime=runtime,
            task_id=task_id,
            team_id=team_id,
            team_name=team_name,
            ticket_id=ticket_id,
        )

        run_detail.additional_properties = d
        return run_detail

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
