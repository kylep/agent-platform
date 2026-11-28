from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

if TYPE_CHECKING:
    from ..models.quota_override import QuotaOverride


T = TypeVar("T", bound="TestSessionBody")


@_attrs_define
class TestSessionBody:
    """
    Attributes:
        length_min (int | Unset):  Default: 8.
        override (bool | None | Unset):
        quota_override (None | QuotaOverride | Unset):
    """

    length_min: int | Unset = 8
    override: bool | None | Unset = UNSET
    quota_override: None | QuotaOverride | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        from ..models.quota_override import QuotaOverride

        length_min = self.length_min

        override: bool | None | Unset
        if isinstance(self.override, Unset):
            override = UNSET
        else:
            override = self.override

        quota_override: dict[str, Any] | None | Unset
        if isinstance(self.quota_override, Unset):
            quota_override = UNSET
        elif isinstance(self.quota_override, QuotaOverride):
            quota_override = self.quota_override.to_dict()
        else:
            quota_override = self.quota_override

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({})
        if length_min is not UNSET:
            field_dict["length_min"] = length_min
        if override is not UNSET:
            field_dict["override"] = override
        if quota_override is not UNSET:
            field_dict["quota_override"] = quota_override

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.quota_override import QuotaOverride

        d = dict(src_dict)
        length_min = d.pop("length_min", UNSET)

        def _parse_override(data: object) -> bool | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(bool | None | Unset, data)

        override = _parse_override(d.pop("override", UNSET))

        def _parse_quota_override(data: object) -> None | QuotaOverride | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                quota_override_type_0 = QuotaOverride.from_dict(data)

                return quota_override_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(None | QuotaOverride | Unset, data)

        quota_override = _parse_quota_override(d.pop("quota_override", UNSET))

        test_session_body = cls(
            length_min=length_min,
            override=override,
            quota_override=quota_override,
        )

        test_session_body.additional_properties = d
        return test_session_body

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
