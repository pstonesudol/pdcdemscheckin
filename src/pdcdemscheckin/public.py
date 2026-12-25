import hashlib
import re
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta
from typing import Any

from sanic import Blueprint, Request
from sanic.exceptions import InvalidUsage, NotFound, SanicException
from sanic.response import json
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from .links import build_links_page, issue_links_code, read_links_code
from .models import Checkin, Meeting, MeetingStatus, Profile, SiteSetting
from .schemas import EmailLookup, ExistingCheckin, ProfileCreate

public_bp = Blueprint("public", url_prefix="/api/v1/public")
_attempts: dict[str, deque[datetime]] = defaultdict(deque)
_RATE_WINDOW = timedelta(minutes=1)
_SWEEP_INTERVAL = timedelta(seconds=60)
_last_sweep = datetime.min.replace(tzinfo=UTC)


def normalize_email(email: str) -> str:
    return email.strip().casefold()


def normalize_phone(phone: str | None) -> str | None:
    if not phone:
        return None
    value = re.sub(r"[^\d+]", "", phone)
    if len(re.sub(r"\D", "", value)) < 7:
        raise InvalidUsage("Please enter a valid phone number")
    return value


def _rate_key(*parts: str) -> str:
    return hashlib.sha256("\0".join(parts).encode()).hexdigest()


def _sweep_stale_attempts(now: datetime) -> None:
    global _last_sweep
    if now - _last_sweep < _SWEEP_INTERVAL:
        return
    _last_sweep = now
    stale = [
        key
        for key, window in _attempts.items()
        if not window or window[-1] < now - _RATE_WINDOW
    ]
    for key in stale:
        del _attempts[key]


def _check(*, key: str, limit: int) -> None:
    now = datetime.now(UTC)
    _sweep_stale_attempts(now)
    window = _attempts[key]
    while window and window[0] < now - _RATE_WINDOW:
        window.popleft()
    if len(window) >= limit:
        raise SanicException("Please wait a minute and try again", status_code=429)
    window.append(now)


def check_page_rate_limit(request: Request, token: str) -> None:
    key = _rate_key("page", request.client_ip, token)
    _check(key=key, limit=request.app.ctx.settings.page_rate_limit)


def check_action_rate_limit(request: Request, token: str) -> None:
    key = _rate_key("action", request.client_ip, token)
    _check(key=key, limit=request.app.ctx.settings.checkin_rate_limit)


def check_email_lookup_rate_limit(request: Request, token: str, email: str) -> None:
    key = _rate_key("email", token, email)
    _check(key=key, limit=request.app.ctx.settings.email_lookup_rate_limit)


def check_links_rate_limit(request: Request, token: str) -> None:
    key = _rate_key("links", request.client_ip, token)
    _check(key=key, limit=request.app.ctx.settings.page_rate_limit)


async def links_page_and_code(db, meeting: Meeting, settings):
    loaded = await db.scalar(
        select(Meeting)
        .options(selectinload(Meeting.links))
        .where(Meeting.id == meeting.id)
    )
    if loaded is None:
        return None, None
    setting = await db.get(SiteSetting, 1)
    links_page = build_links_page(loaded, setting)
    if links_page is None:
        return None, None
    return links_page, issue_links_code(loaded, settings)


async def get_open_meeting(db, token: str) -> Meeting:
    meeting = (
        await db.execute(select(Meeting).where(Meeting.public_token == token))
    ).scalar_one_or_none()
    if not meeting:
        raise NotFound("Meeting not found")
    return meeting


def meeting_json(meeting: Meeting) -> dict[str, Any]:
    return {
        "id": str(meeting.id),
        "title": meeting.title,
        "starts_at": meeting.starts_at.isoformat(),
        "location": meeting.location,
        "attendee_message": meeting.attendee_message,
        "status": meeting.status.value,
    }


@public_bp.get("/config")
async def public_config(request: Request):
    return {"environment": request.app.ctx.settings.environment}


@public_bp.get("/meetings/<token:str>")
async def meeting_details(request: Request, token: str):
    check_page_rate_limit(request, token)
    async with request.app.ctx.db.session() as db:
        return meeting_json(await get_open_meeting(db, token))


@public_bp.get("/meetings/active")
async def active_meeting(request: Request):
    async with request.app.ctx.db.session() as db:
        meeting = (
            await db.execute(
                select(Meeting)
                .where(Meeting.status == MeetingStatus.open)
                .order_by(Meeting.starts_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if not meeting:
            return {"active": False, "meeting": None}
        return {
            "active": True,
            "meeting": {**meeting_json(meeting), "public_token": meeting.public_token},
        }


@public_bp.get("/meetings/<token:str>/links")
async def public_meeting_links(request: Request, token: str):
    check_links_rate_limit(request, token)
    settings = request.app.ctx.settings
    async with request.app.ctx.db.session() as db:
        meeting = await db.scalar(
            select(Meeting)
            .options(selectinload(Meeting.links))
            .where(Meeting.public_token == token)
        )
        if not meeting:
            raise NotFound("Meeting not found")
        if meeting.status == MeetingStatus.draft:
            raise SanicException("Check-in is not open for this meeting", status_code=403)
        if meeting.status == MeetingStatus.open:
            code = request.headers.get("x-links-code")
            payload = read_links_code(code, settings) if code else None
            if not payload or payload.get("meeting_id") != str(meeting.id):
                raise SanicException("Links code is not valid for this meeting", status_code=403)
        setting = await db.get(SiteSetting, 1)
        links_page = build_links_page(meeting, setting)
        response = json(links_page or {})
        response.headers["Cache-Control"] = "no-store"
        return response


@public_bp.post("/meetings/<token:str>/lookup")
async def lookup_profile(request: Request, token: str):
    check_action_rate_limit(request, token)
    payload = EmailLookup.model_validate(request.json or {})
    email = normalize_email(str(payload.email))
    check_email_lookup_rate_limit(request, token, email)
    async with request.app.ctx.db.session() as db:
        meeting = await get_open_meeting(db, token)
        if meeting.status != MeetingStatus.open:
            raise SanicException("Check-in is not open for this meeting", status_code=409)
        profile = (
            await db.execute(
                select(Profile).where(
                    Profile.normalized_email == email,
                    Profile.deleted_at.is_(None),
                )
            )
        ).scalar_one_or_none()
        if not profile:
            return {"found": False}
        existing = (
            await db.execute(
                select(Checkin.id).where(
                    Checkin.meeting_id == meeting.id, Checkin.profile_id == profile.id
                )
            )
        ).scalar_one_or_none()
        body: dict[str, Any] = {
            "found": True,
            "first_name": profile.first_name,
            "last_name": profile.last_name,
            "email": profile.email,
            "phone": profile.phone,
            "committee_person": profile.committee_person,
            "already_checked_in": existing is not None,
        }
        if existing is None:
            return body
        links_page, links_code = await links_page_and_code(
            db, meeting, request.app.ctx.settings
        )
        body["links_page"] = links_page
        body["links_code"] = links_code
        response = json(body)
        if links_page is not None:
            response.headers["Cache-Control"] = "no-store"
        return response


@public_bp.post("/meetings/<token:str>/checkins")
async def checkin_existing(request: Request, token: str):
    check_action_rate_limit(request, token)
    payload = ExistingCheckin.model_validate(request.json or {})
    async with request.app.ctx.db.session() as db:
        meeting = await get_open_meeting(db, token)
        if meeting.status != MeetingStatus.open:
            raise SanicException("Check-in is not open for this meeting", status_code=409)
        profile = (
            await db.execute(
                select(Profile).where(
                    Profile.normalized_email == normalize_email(str(payload.email)),
                    Profile.deleted_at.is_(None),
                )
            )
        ).scalar_one_or_none()
        if not profile:
            raise NotFound("Profile not found")

        if payload.new_email is not None:
            new_email = normalize_email(str(payload.new_email))
            duplicate = await db.scalar(
                select(Profile.id).where(
                    Profile.normalized_email == new_email,
                    Profile.id != profile.id,
                    Profile.deleted_at.is_(None),
                )
            )
            if duplicate:
                raise InvalidUsage("A profile already exists for that email")
            profile.email = new_email
            profile.normalized_email = new_email

        changes = payload.model_dump(
            exclude={"email", "new_email"}, exclude_unset=True
        )
        for field, value in changes.items():
            if field in {"first_name", "last_name"}:
                value = value.strip()
            elif field == "phone":
                value = normalize_phone(value)
            setattr(profile, field, value)
        profile_first_name = profile.first_name
        profile_committee_person = profile.committee_person
        links_page, links_code = await links_page_and_code(
            db, meeting, request.app.ctx.settings
        )
        try:
            await db.flush()
        except IntegrityError as error:
            raise InvalidUsage("A profile already exists for that email") from error
        checkin = Checkin(meeting_id=meeting.id, profile_id=profile.id)
        db.add(checkin)
        try:
            await db.flush()
            created = True
        except IntegrityError:
            await db.rollback()
            created = False
        response = json(
            {
                "checked_in": True,
                "created": created,
                "first_name": profile_first_name,
                "committee_person": profile_committee_person,
                "links_page": links_page,
                "links_code": links_code,
            }
        )
        if links_page is not None:
            response.headers["Cache-Control"] = "no-store"
        return response


@public_bp.post("/meetings/<token:str>/profiles")
async def create_profile_and_checkin(request: Request, token: str):
    check_action_rate_limit(request, token)
    payload = ProfileCreate.model_validate(request.json or {})
    email = normalize_email(str(payload.email))
    async with request.app.ctx.db.session() as db:
        meeting = await get_open_meeting(db, token)
        if meeting.status != MeetingStatus.open:
            raise SanicException("Check-in is not open for this meeting", status_code=409)
        existing = (
            await db.execute(
                select(Profile).where(
                    Profile.normalized_email == email, Profile.deleted_at.is_(None)
                )
            )
        ).scalar_one_or_none()
        if existing:
            raise SanicException("A profile already exists for that email", status_code=409)
        profile = Profile(
            first_name=payload.first_name.strip(),
            last_name=payload.last_name.strip(),
            email=email,
            normalized_email=email,
            phone=normalize_phone(payload.phone),
            consented_at=datetime.now(UTC),
        )
        db.add(profile)
        await db.flush()
        db.add(Checkin(meeting_id=meeting.id, profile_id=profile.id))
        await db.flush()
        links_page, links_code = await links_page_and_code(
            db, meeting, request.app.ctx.settings
        )
        response = json(
            {
                "checked_in": True,
                "created": True,
                "profile_id": str(profile.id),
                "first_name": profile.first_name,
                "committee_person": profile.committee_person,
                "links_page": links_page,
                "links_code": links_code,
            },
            status=201,
        )
        if links_page is not None:
            response.headers["Cache-Control"] = "no-store"
        return response
