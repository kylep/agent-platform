from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, cast

from attrs import define as _attrs_define

from ..types import UNSET, Unset

T = TypeVar("T", bound="ViewerSettingsPatch")


@_attrs_define
class ViewerSettingsPatch:
    """A partial update: only the keys sent change (§9 Settings).

    Attributes:
        character_moments (bool | None | Unset):
        intro_card (bool | None | Unset):
        looping (bool | None | Unset):
        resident_chatter (bool | None | Unset):
        since_last_time (bool | None | Unset):
        sound (bool | None | Unset):
        sound_building (bool | None | Unset):
        sound_delivery (bool | None | Unset):
        sound_notice (bool | None | Unset):
        sound_speech (bool | None | Unset):
        volume (int | None | Unset):
    """

    character_moments: bool | None | Unset = UNSET
    intro_card: bool | None | Unset = UNSET
    looping: bool | None | Unset = UNSET
    resident_chatter: bool | None | Unset = UNSET
    since_last_time: bool | None | Unset = UNSET
    sound: bool | None | Unset = UNSET
    sound_building: bool | None | Unset = UNSET
    sound_delivery: bool | None | Unset = UNSET
    sound_notice: bool | None | Unset = UNSET
    sound_speech: bool | None | Unset = UNSET
    volume: int | None | Unset = UNSET

    def to_dict(self) -> dict[str, Any]:
        character_moments: bool | None | Unset
        if isinstance(self.character_moments, Unset):
            character_moments = UNSET
        else:
            character_moments = self.character_moments

        intro_card: bool | None | Unset
        if isinstance(self.intro_card, Unset):
            intro_card = UNSET
        else:
            intro_card = self.intro_card

        looping: bool | None | Unset
        if isinstance(self.looping, Unset):
            looping = UNSET
        else:
            looping = self.looping

        resident_chatter: bool | None | Unset
        if isinstance(self.resident_chatter, Unset):
            resident_chatter = UNSET
        else:
            resident_chatter = self.resident_chatter

        since_last_time: bool | None | Unset
        if isinstance(self.since_last_time, Unset):
            since_last_time = UNSET
        else:
            since_last_time = self.since_last_time

        sound: bool | None | Unset
        if isinstance(self.sound, Unset):
            sound = UNSET
        else:
            sound = self.sound

        sound_building: bool | None | Unset
        if isinstance(self.sound_building, Unset):
            sound_building = UNSET
        else:
            sound_building = self.sound_building

        sound_delivery: bool | None | Unset
        if isinstance(self.sound_delivery, Unset):
            sound_delivery = UNSET
        else:
            sound_delivery = self.sound_delivery

        sound_notice: bool | None | Unset
        if isinstance(self.sound_notice, Unset):
            sound_notice = UNSET
        else:
            sound_notice = self.sound_notice

        sound_speech: bool | None | Unset
        if isinstance(self.sound_speech, Unset):
            sound_speech = UNSET
        else:
            sound_speech = self.sound_speech

        volume: int | None | Unset
        if isinstance(self.volume, Unset):
            volume = UNSET
        else:
            volume = self.volume

        field_dict: dict[str, Any] = {}

        field_dict.update({})
        if character_moments is not UNSET:
            field_dict["character_moments"] = character_moments
        if intro_card is not UNSET:
            field_dict["intro_card"] = intro_card
        if looping is not UNSET:
            field_dict["looping"] = looping
        if resident_chatter is not UNSET:
            field_dict["resident_chatter"] = resident_chatter
        if since_last_time is not UNSET:
            field_dict["since_last_time"] = since_last_time
        if sound is not UNSET:
            field_dict["sound"] = sound
        if sound_building is not UNSET:
            field_dict["sound_building"] = sound_building
        if sound_delivery is not UNSET:
            field_dict["sound_delivery"] = sound_delivery
        if sound_notice is not UNSET:
            field_dict["sound_notice"] = sound_notice
        if sound_speech is not UNSET:
            field_dict["sound_speech"] = sound_speech
        if volume is not UNSET:
            field_dict["volume"] = volume

        return field_dict

    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)

        def _parse_character_moments(data: object) -> bool | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(bool | None | Unset, data)

        character_moments = _parse_character_moments(d.pop("character_moments", UNSET))

        def _parse_intro_card(data: object) -> bool | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(bool | None | Unset, data)

        intro_card = _parse_intro_card(d.pop("intro_card", UNSET))

        def _parse_looping(data: object) -> bool | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(bool | None | Unset, data)

        looping = _parse_looping(d.pop("looping", UNSET))

        def _parse_resident_chatter(data: object) -> bool | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(bool | None | Unset, data)

        resident_chatter = _parse_resident_chatter(d.pop("resident_chatter", UNSET))

        def _parse_since_last_time(data: object) -> bool | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(bool | None | Unset, data)

        since_last_time = _parse_since_last_time(d.pop("since_last_time", UNSET))

        def _parse_sound(data: object) -> bool | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(bool | None | Unset, data)

        sound = _parse_sound(d.pop("sound", UNSET))

        def _parse_sound_building(data: object) -> bool | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(bool | None | Unset, data)

        sound_building = _parse_sound_building(d.pop("sound_building", UNSET))

        def _parse_sound_delivery(data: object) -> bool | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(bool | None | Unset, data)

        sound_delivery = _parse_sound_delivery(d.pop("sound_delivery", UNSET))

        def _parse_sound_notice(data: object) -> bool | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(bool | None | Unset, data)

        sound_notice = _parse_sound_notice(d.pop("sound_notice", UNSET))

        def _parse_sound_speech(data: object) -> bool | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(bool | None | Unset, data)

        sound_speech = _parse_sound_speech(d.pop("sound_speech", UNSET))

        def _parse_volume(data: object) -> int | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(int | None | Unset, data)

        volume = _parse_volume(d.pop("volume", UNSET))

        viewer_settings_patch = cls(
            character_moments=character_moments,
            intro_card=intro_card,
            looping=looping,
            resident_chatter=resident_chatter,
            since_last_time=since_last_time,
            sound=sound,
            sound_building=sound_building,
            sound_delivery=sound_delivery,
            sound_notice=sound_notice,
            sound_speech=sound_speech,
            volume=volume,
        )

        return viewer_settings_patch
