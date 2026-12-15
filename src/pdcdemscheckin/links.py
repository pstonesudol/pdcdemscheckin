from __future__ import annotations

import unicodedata
from typing import Any
from urllib.parse import urlsplit

from email_validator import EmailNotValidError, validate_email
from itsdangerous import BadSignature, URLSafeTimedSerializer
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from .models import (
    DEFAULT_ICON,
    ICON_NAMES,
    Meeting,
    MeetingLink,
    MeetingStatus,
    SiteSetting,
)
from .settings import Settings

SOCIAL_PLATFORMS = (
    "facebook",
    "instagram",
    "tiktok",
    "threads",
    "x",
    "bluesky",
    "website",
)
DEFAULT_LINKS_TITLE = "Meeting links"
MAX_LINKS_PER_MEETING = 30


def _links_serializer(settings: Settings) -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(settings.session_secret, salt="pdc-links-code")


def issue_links_code(meeting: Meeting, settings: Settings) -> str:
    return _links_serializer(settings).dumps({"meeting_id": str(meeting.id)})


def read_links_code(token: str, settings: Settings) -> dict[str, Any] | None:
    try:
        payload = _links_serializer(settings).loads(token)
    except BadSignature:
        return None
    if not isinstance(payload, dict):
        return None
    meeting_id = payload.get("meeting_id")
    if not isinstance(meeting_id, str) or not meeting_id:
        return None
    return payload


def validate_icon(value: str) -> str:
    if value not in ICON_NAMES:
        raise ValueError("Unknown icon name")
    return value


def _has_forbidden_address_characters(value: str) -> bool:
    for character in value:
        if character.isspace():
            return True
        if unicodedata.category(character).startswith("C"):
            return True
    return False


def validate_address(value: str, *, require_https: bool = False) -> str:
    if not isinstance(value, str):
        raise ValueError("Address must be text")
    trimmed = value.strip()
    if not trimmed:
        raise ValueError("Address is required")
    if _has_forbidden_address_characters(trimmed):
        raise ValueError("Address cannot contain spaces or control characters")
    scheme, separator, remainder = trimmed.partition(":")
    if not separator:
        raise ValueError("Address must start with http, https or mailto")
    normalized_scheme = scheme.lower()
    if normalized_scheme not in {"http", "https", "mailto"}:
        raise ValueError("Address must use http, https or mailto")
    if require_https and normalized_scheme != "https":
        raise ValueError("Address must use https")
    if normalized_scheme == "mailto":
        if not remainder:
            raise ValueError("Mail address is required")
        try:
            validate_email(remainder, check_deliverability=False)
        except EmailNotValidError as error:
            raise ValueError("Mail address is not a valid email") from error
        return f"mailto:{remainder}"
    url = f"{normalized_scheme}:{remainder}"
    parts = urlsplit(url)
    if not parts.hostname:
        raise ValueError("Web address must include a host")
    if parts.username is not None or parts.password is not None or "@" in parts.netloc:
        raise ValueError("Web address cannot include a user name or password")
    return url


def link_json(link: MeetingLink) -> dict[str, Any]:
    return {
        "id": str(link.id),
        "meeting_id": str(link.meeting_id),
        "position": link.position,
        "title": link.title,
        "subtitle": link.subtitle,
        "url": link.url,
        "icon": link.icon or DEFAULT_ICON,
        "hidden": bool(link.hidden),
        "created_at": link.created_at.isoformat() if link.created_at else None,
        "updated_at": link.updated_at.isoformat() if link.updated_at else None,
    }


def build_links_page(meeting: Meeting, site_setting: SiteSetting | None) -> dict[str, Any] | None:
    visible = sorted(
        (link for link in meeting.links if not link.hidden),
        key=lambda link: link.position,
    )
    if not visible:
        return None
    title = (
        meeting.links_title
        or (site_setting.title if site_setting else None)
        or DEFAULT_LINKS_TITLE
    )
    subtitle = (
        meeting.links_subtitle
        or (site_setting.subtitle if site_setting else None)
        or ""
    )
    social_links = []
    if site_setting:
        for platform in SOCIAL_PLATFORMS:
            address = getattr(site_setting, platform)
            if address:
                social_links.append({"platform": platform, "url": address})
    return {
        "title": title,
        "subtitle": subtitle,
        "social_links": social_links,
        "links": [
            {
                "id": str(link.id),
                "title": link.title,
                "subtitle": link.subtitle,
                "url": link.url,
                "icon": link.icon or DEFAULT_ICON,
            }
            for link in visible
        ],
    }


async def find_copy_source(
    db: AsyncSession, target_meeting_id: Any = None
) -> Meeting | None:
    link_count = (
        select(func.count(MeetingLink.id))
        .where(MeetingLink.meeting_id == Meeting.id)
        .correlate(Meeting)
        .scalar_subquery()
    )
    query = (
        select(Meeting)
        .options(selectinload(Meeting.links))
        .where(
            Meeting.status != MeetingStatus.draft,
            link_count > 0,
        )
    )
    if target_meeting_id is not None:
        query = query.where(Meeting.id != target_meeting_id)
    return await db.scalar(
        query.order_by(Meeting.starts_at.desc(), Meeting.created_at.desc()).limit(1)
    )


async def copy_links_from_latest_source(
    db: AsyncSession, target: Meeting, *, existing_count: int = 0
) -> tuple[Meeting | None, list[MeetingLink]]:
    source = await find_copy_source(db, target.id)
    if not source:
        return None, []
    remaining = max(MAX_LINKS_PER_MEETING - existing_count, 0)
    ordered = sorted(source.links, key=lambda link: link.position)
    copied: list[MeetingLink] = []
    for link in ordered[:remaining]:
        copy = MeetingLink(
            meeting_id=target.id,
            position=link.position,
            title=link.title,
            subtitle=link.subtitle,
            url=link.url,
            icon=link.icon,
            hidden=link.hidden,
        )
        db.add(copy)
        copied.append(copy)
    return source, copied
