from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define

from ..types import UNSET, Unset

T = TypeVar("T", bound="ViewerSettings")


@_attrs_define
class ViewerSettings:
    """The spectator's own page settings (§9 Settings), kept server side per
    principal. Sound is off until the viewer turns it on.

        Attributes:
            character_moments (bool | Unset):  Default: True.
            intro_card (bool | Unset):  Default: True.
            looping (bool | Unset):  Default: True.
            resident_chatter (bool | Unset):  Default: True.
            since_last_time (bool | Unset):  Default: True.
            sound (bool | Unset):  Default: False.
            sound_building (bool | Unset):  Default: True.
            sound_delivery (bool | Unset):  Default: True.
            sound_notice (bool | Unset):  Default: True.
            sound_speech (bool | Unset):  Default: True.
            volume (int | Unset):  Default: 60.
    """

    character_moments: bool | Unset = True
    intro_card: bool | Unset = True
    looping: bool | Unset = True
    resident_chatter: bool | Unset = True
    since_last_time: bool | Unset = True
    sound: bool | Unset = False
    sound_building: bool | Unset = True
    sound_delivery: bool | Unset = True
    sound_notice: bool | Unset = True
    sound_speech: bool | Unset = True
    volume: int | Unset = 60

    def to_dict(self) -> dict[str, Any]:
        character_moments = self.character_moments

        intro_card = self.intro_card

        looping = self.looping

        resident_chatter = self.resident_chatter

        since_last_time = self.since_last_time

        sound = self.sound

        sound_building = self.sound_building

        sound_delivery = self.sound_delivery

        sound_notice = self.sound_notice

        sound_speech = self.sound_speech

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
        character_moments = d.pop("character_moments", UNSET)

        intro_card = d.pop("intro_card", UNSET)

        looping = d.pop("looping", UNSET)

        resident_chatter = d.pop("resident_chatter", UNSET)

        since_last_time = d.pop("since_last_time", UNSET)

        sound = d.pop("sound", UNSET)

        sound_building = d.pop("sound_building", UNSET)

        sound_delivery = d.pop("sound_delivery", UNSET)

        sound_notice = d.pop("sound_notice", UNSET)

        sound_speech = d.pop("sound_speech", UNSET)

        volume = d.pop("volume", UNSET)

        viewer_settings = cls(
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

        return viewer_settings
