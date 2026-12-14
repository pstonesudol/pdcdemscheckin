from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from .links import SOCIAL_PLATFORMS, validate_address, validate_icon
from .models import DEFAULT_ICON, MeetingStatus, OrganizerRole


class ApiModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class EmailLookup(ApiModel):
    email: EmailStr


class ProfileCreate(ApiModel):
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    phone: str | None = Field(default=None, max_length=30)
    consent: bool

    @field_validator("consent")
    @classmethod
    def require_consent(cls, value: bool) -> bool:
        if not value:
            raise ValueError("Consent is required to create a profile")
        return value


class ExistingCheckin(ApiModel):
    email: EmailStr
    new_email: EmailStr | None = None
    first_name: str | None = Field(default=None, min_length=1, max_length=100)
    last_name: str | None = Field(default=None, min_length=1, max_length=100)
    phone: str | None = Field(default=None, max_length=30)


class MeetingCreate(ApiModel):
    title: str = Field(min_length=1, max_length=180)
    starts_at: datetime
    location: str | None = Field(default=None, max_length=240)
    attendee_message: str | None = Field(default=None, max_length=2000)
    copy_links: bool = False


class MeetingUpdate(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=180)
    starts_at: datetime | None = None
    location: str | None = Field(default=None, max_length=240)
    attendee_message: str | None = Field(default=None, max_length=2000)
    links_title: str | None = Field(default=None, max_length=80)
    links_subtitle: str | None = Field(default=None, max_length=160)


class MeetingLinkCreate(ApiModel):
    title: str = Field(min_length=1, max_length=80)
    subtitle: str | None = Field(default=None, max_length=120)
    url: str = Field(max_length=2048)
    icon: str = DEFAULT_ICON
    hidden: bool = False

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str) -> str:
        return validate_address(value)

    @field_validator("icon")
    @classmethod
    def check_icon(cls, value: str) -> str:
        return validate_icon(value)


class MeetingLinkUpdate(ApiModel):
    title: str | None = Field(default=None, min_length=1, max_length=80)
    subtitle: str | None = Field(default=None, max_length=120)
    url: str | None = Field(default=None, max_length=2048)
    icon: str | None = None
    hidden: bool | None = None

    @field_validator("title", "url", "icon", "hidden", mode="before")
    @classmethod
    def reject_explicit_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str | None) -> str | None:
        if value is None:
            return value
        return validate_address(value)

    @field_validator("icon")
    @classmethod
    def check_icon(cls, value: str | None) -> str | None:
        if value is None:
            return value
        return validate_icon(value)


class MeetingLinksOrder(ApiModel):
    link_ids: list[UUID]


class SiteSettingsUpdate(ApiModel):
    title: str | None = Field(default=None, max_length=80)
    subtitle: str | None = Field(default=None, max_length=160)
    facebook: str | None = Field(default=None, max_length=2048)
    instagram: str | None = Field(default=None, max_length=2048)
    tiktok: str | None = Field(default=None, max_length=2048)
    threads: str | None = Field(default=None, max_length=2048)
    x: str | None = Field(default=None, max_length=2048)
    bluesky: str | None = Field(default=None, max_length=2048)
    website: str | None = Field(default=None, max_length=2048)

    @field_validator(*SOCIAL_PLATFORMS)
    @classmethod
    def validate_social_address(cls, value: str | None) -> str | None:
        if value is None:
            return value
        return validate_address(value, require_https=True)


class MeetingStatusUpdate(ApiModel):
    status: MeetingStatus


class ProfileUpdate(ApiModel):
    first_name: str | None = Field(default=None, min_length=1, max_length=100)
    last_name: str | None = Field(default=None, min_length=1, max_length=100)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=30)
    committee_person: bool | None = None


class AdminProfileCreate(ApiModel):
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=30)
    committee_person: bool = False


class ManualCheckin(ApiModel):
    profile_id: UUID
    reason: str = Field(min_length=3, max_length=500)


class ManualProfileCheckin(AdminProfileCreate):
    reason: str = Field(
        default="Created and checked in manually by organizer",
        min_length=3,
        max_length=500,
    )


class CorrectionReason(ApiModel):
    reason: str = Field(min_length=3, max_length=500)


class MergeProfiles(ApiModel):
    source_profile_id: UUID
    target_profile_id: UUID
    reason: str = Field(min_length=3, max_length=500)


class OrganizerCreate(ApiModel):
    email: EmailStr
    display_name: str = Field(min_length=1, max_length=180)
    role: OrganizerRole = OrganizerRole.admin


class OrganizerUpdate(ApiModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=180)
    role: OrganizerRole | None = None
    active: bool | None = None


class PasswordSet(ApiModel):
    password: str = Field(min_length=12, max_length=128)


class PasswordChange(PasswordSet):
    current_password: str = Field(min_length=1, max_length=128)


class OneTapBackfill(ApiModel):
    dry_run: bool = True
    confirm: bool = False
