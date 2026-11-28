from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, cast

from attrs import define as _attrs_define

from ..types import UNSET, Unset

T = TypeVar("T", bound="QuotaOverride")


@_attrs_define
class QuotaOverride:
    """Simulated utilization fractions for the start gate (L9): each stands in
    for the stored Claude snapshot's value; a key left out keeps the real one.

        Attributes:
            five_hour (float | None | Unset):
            seven_day (float | None | Unset):
    """

    five_hour: float | None | Unset = UNSET
    seven_day: float | None | Unset = UNSET

    def to_dict(self) -> dict[str, Any]:
        five_hour: float | None | Unset
        if isinstance(self.five_hour, Unset):
            five_hour = UNSET
        else:
            five_hour = self.five_hour

        seven_day: float | None | Unset
        if isinstance(self.seven_day, Unset):
            seven_day = UNSET
        else:
            seven_day = self.seven_day

        field_dict: dict[str, Any] = {}

        field_dict.update({})
        if five_hour is not UNSET:
            field_dict["five_hour"] = five_hour
        if seven_day is not UNSET:
            field_dict["seven_day"] = seven_day

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)

        def _parse_five_hour(data: object) -> float | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(float | None | Unset, data)

        five_hour = _parse_five_hour(d.pop("five_hour", UNSET))

        def _parse_seven_day(data: object) -> float | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(float | None | Unset, data)

        seven_day = _parse_seven_day(d.pop("seven_day", UNSET))

        quota_override = cls(
            five_hour=five_hour,
            seven_day=seven_day,
        )

        return quota_override
