from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

T = TypeVar("T", bound="WorkbenchOpenPr")


@_attrs_define
class WorkbenchOpenPr:
    """Another open platform PR, as facts only: no title or body text.

    Attributes:
        branch (str):
        number (int):
        agent (None | str | Unset):
        files (list[str] | Unset):
        more_files (int | Unset):  Default: 0.
        ticket_keys (list[str] | Unset):
    """

    branch: str
    number: int
    agent: None | str | Unset = UNSET
    files: list[str] | Unset = UNSET
    more_files: int | Unset = 0
    ticket_keys: list[str] | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        branch = self.branch

        number = self.number

        agent: None | str | Unset
        if isinstance(self.agent, Unset):
            agent = UNSET
        else:
            agent = self.agent

        files: list[str] | Unset = UNSET
        if not isinstance(self.files, Unset):
            files = self.files

        more_files = self.more_files

        ticket_keys: list[str] | Unset = UNSET
        if not isinstance(self.ticket_keys, Unset):
            ticket_keys = self.ticket_keys

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "branch": branch,
                "number": number,
            }
        )
        if agent is not UNSET:
            field_dict["agent"] = agent
        if files is not UNSET:
            field_dict["files"] = files
        if more_files is not UNSET:
            field_dict["more_files"] = more_files
        if ticket_keys is not UNSET:
            field_dict["ticket_keys"] = ticket_keys

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        branch = d.pop("branch")

        number = d.pop("number")

        def _parse_agent(data: object) -> None | str | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(None | str | Unset, data)

        agent = _parse_agent(d.pop("agent", UNSET))

        files = cast(list[str], d.pop("files", UNSET))

        more_files = d.pop("more_files", UNSET)

        ticket_keys = cast(list[str], d.pop("ticket_keys", UNSET))

        workbench_open_pr = cls(
            branch=branch,
            number=number,
            agent=agent,
            files=files,
            more_files=more_files,
            ticket_keys=ticket_keys,
        )

        workbench_open_pr.additional_properties = d
        return workbench_open_pr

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
