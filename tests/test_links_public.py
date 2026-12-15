import json
from datetime import UTC, datetime
from uuid import uuid4

import pytest

from pdcdemscheckin.auth import issue_session
from pdcdemscheckin.links import issue_links_code, read_links_code
from pdcdemscheckin.models import (
    DEFAULT_ICON,
    Meeting,
    MeetingLink,
    MeetingStatus,
    Profile,
)
from pdcdemscheckin.settings import Settings


async def make_meeting(
    app,
    *,
    title="Test Meeting",
    status=MeetingStatus.open,
    links_title=None,
    links_subtitle=None,
):
    meeting = Meeting(
        title=title,
        starts_at=datetime(2026, 9, 1, 23, 0, tzinfo=UTC),
        status=status,
        public_token=uuid4().hex,
        links_title=links_title,
        links_subtitle=links_subtitle,
    )
    async with app.ctx.db.session() as db:
        db.add(meeting)
        await db.flush()
    return meeting


async def make_link(
    app,
    meeting_id,
    *,
    title="Link",
    subtitle=None,
    url="https://example.com/link",
    icon=DEFAULT_ICON,
    position=0,
    hidden=False,
):
    link = MeetingLink(
        meeting_id=meeting_id,
        position=position,
        title=title,
        subtitle=subtitle,
        url=url,
        icon=icon,
        hidden=hidden,
    )
    async with app.ctx.db.session() as db:
        db.add(link)
        await db.flush()
    return link


async def get_links(app, token, *, code=None):
    headers = {}
    if code is not None:
        headers["X-Links-Code"] = code
    _request, response = await app.asgi_client.get(
        f"/api/v1/public/meetings/{token}/links", headers=headers
    )
    return response


async def make_profile(app, email, *, first_name="Ada", last_name="Lovelace"):
    profile = Profile(
        first_name=first_name,
        last_name=last_name,
        email=email,
        normalized_email=email,
        consented_at=datetime.now(UTC),
    )
    async with app.ctx.db.session() as db:
        db.add(profile)
        await db.flush()
    return profile


async def check_in_existing(app, token, email):
    _request, response = await app.asgi_client.post(
        f"/api/v1/public/meetings/{token}/checkins", json={"email": email}
    )
    return response


async def lookup(app, token, email):
    _request, response = await app.asgi_client.post(
        f"/api/v1/public/meetings/{token}/lookup", json={"email": email}
    )
    return response


async def create_profile(app, token, email):
    _request, response = await app.asgi_client.post(
        f"/api/v1/public/meetings/{token}/profiles",
        json={
            "first_name": "Grace",
            "last_name": "Hopper",
            "email": email,
            "consent": True,
        },
    )
    return response


@pytest.mark.asyncio
async def test_links_endpoint_guards_by_status_and_code(app, organizer):
    open_meeting = await make_meeting(app, status=MeetingStatus.open)
    visible = await make_link(app, open_meeting.id, title="Visible agenda", position=0)
    await make_link(app, open_meeting.id, title="Hidden notes", position=1, hidden=True)
    settings = app.ctx.settings

    draft = await make_meeting(app, status=MeetingStatus.draft)
    draft_code = issue_links_code(draft, settings)
    response = await get_links(app, draft.public_token, code=draft_code)
    assert response.status == 403

    response = await get_links(app, draft.public_token)
    assert response.status == 403

    response = await get_links(app, open_meeting.public_token)
    assert response.status == 403

    other = await make_meeting(app, status=MeetingStatus.closed)
    other_code = issue_links_code(other, settings)
    response = await get_links(app, open_meeting.public_token, code=other_code)
    assert response.status == 403

    changed_secret = Settings(session_secret="a-different-secret")
    changed_code = issue_links_code(open_meeting, changed_secret)
    response = await get_links(app, open_meeting.public_token, code=changed_code)
    assert response.status == 403

    session_cookie = issue_session(organizer, settings, csrf_token="csrf")
    response = await get_links(app, open_meeting.public_token, code=session_cookie)
    assert response.status == 403

    code = issue_links_code(open_meeting, settings)
    response = await get_links(app, open_meeting.public_token, code=code)
    assert response.status == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json["title"]
    assert [item["title"] for item in response.json["links"]] == ["Visible agenda"]
    assert response.json["links"][0]["id"] == str(visible.id)
    assert "Hidden notes" not in json.dumps(response.json)
    assert "hidden" not in response.json["links"][0]

    response = await get_links(app, "unknown-token")
    assert response.status == 404


@pytest.mark.asyncio
async def test_closed_meeting_returns_links_without_code(app):
    closed = await make_meeting(app, status=MeetingStatus.closed)
    await make_link(app, closed.id, title="Visible", position=0)
    hidden = await make_link(
        app, closed.id, title="Hidden", url="https://example.com/hidden", hidden=True
    )
    response = await get_links(app, closed.public_token)
    assert response.status == 200
    assert response.headers["cache-control"] == "no-store"
    assert [item["title"] for item in response.json["links"]] == ["Visible"]
    body = json.dumps(response.json)
    assert "Hidden" not in body
    assert str(hidden.id) not in body


@pytest.mark.asyncio
async def test_meeting_without_visible_links_returns_empty_answer(app):
    closed = await make_meeting(app, status=MeetingStatus.closed)
    await make_link(app, closed.id, title="Hidden", hidden=True)
    response = await get_links(app, closed.public_token)
    assert response.status == 200
    assert response.json == {}
    assert response.headers["cache-control"] == "no-store"

    empty = await make_meeting(app, status=MeetingStatus.closed)
    response = await get_links(app, empty.public_token)
    assert response.status == 200
    assert response.json == {}

    open_meeting = await make_meeting(app, status=MeetingStatus.open)
    code = issue_links_code(open_meeting, app.ctx.settings)
    response = await get_links(app, open_meeting.public_token, code=code)
    assert response.status == 200
    assert response.json == {}


@pytest.mark.asyncio
async def test_links_code_round_trip_contains_only_meeting_id(app):
    meeting = await make_meeting(app, status=MeetingStatus.open)
    code = issue_links_code(meeting, app.ctx.settings)
    payload = read_links_code(code, app.ctx.settings)
    assert set(payload) == {"meeting_id"}
    assert payload["meeting_id"] == str(meeting.id)
    assert read_links_code(code, Settings(session_secret="changed")) is None
    assert read_links_code("not-a-valid-code", app.ctx.settings) is None


@pytest.mark.asyncio
async def test_three_answers_include_links_and_code(app):
    meeting = await make_meeting(app, status=MeetingStatus.open)
    await make_link(app, meeting.id, title="Visible", position=0)
    await make_link(app, meeting.id, title="Hidden", position=1, hidden=True)
    token = meeting.public_token
    settings = app.ctx.settings

    returning_profile = await make_profile(app, "returning@example.com")
    response = await check_in_existing(app, token, returning_profile.email)
    assert response.status == 200
    assert response.json["created"] is True
    assert response.headers["cache-control"] == "no-store"
    assert response.json["links_page"]["links"][0]["title"] == "Visible"
    assert "Hidden" not in json.dumps(response.json["links_page"])
    payload = read_links_code(response.json["links_code"], settings)
    assert payload == {"meeting_id": str(meeting.id)}

    duplicate = await check_in_existing(app, token, returning_profile.email)
    assert duplicate.status == 200
    assert duplicate.json["created"] is False
    assert duplicate.headers["cache-control"] == "no-store"
    assert duplicate.json["links_page"]["links"][0]["title"] == "Visible"
    assert read_links_code(duplicate.json["links_code"], settings) == {
        "meeting_id": str(meeting.id)
    }

    before = await lookup(app, token, "new@example.com")
    assert before.status == 200
    assert before.json["found"] is False
    assert "links_page" not in before.json
    assert "links_code" not in before.json

    created = await create_profile(app, token, "new@example.com")
    assert created.status == 201
    assert created.headers["cache-control"] == "no-store"
    assert created.json["links_page"]["links"][0]["title"] == "Visible"
    assert read_links_code(created.json["links_code"], settings) == {
        "meeting_id": str(meeting.id)
    }

    found_checked_in = await lookup(app, token, "returning@example.com")
    assert found_checked_in.status == 200
    assert found_checked_in.json["already_checked_in"] is True
    assert found_checked_in.headers["cache-control"] == "no-store"
    assert found_checked_in.json["links_page"]["links"][0]["title"] == "Visible"
    assert read_links_code(found_checked_in.json["links_code"], settings) == {
        "meeting_id": str(meeting.id)
    }

    await make_profile(app, "not-checked-in@example.com")
    not_checked_in = await lookup(app, token, "not-checked-in@example.com")
    assert not_checked_in.status == 200
    assert not_checked_in.json["found"] is True
    assert not_checked_in.json["already_checked_in"] is False
    assert "links_page" not in not_checked_in.json
    assert "links_code" not in not_checked_in.json


@pytest.mark.asyncio
async def test_answers_return_null_links_when_no_visible_links(app):
    meeting = await make_meeting(app, status=MeetingStatus.open)
    await make_link(app, meeting.id, title="Hidden", hidden=True)
    token = meeting.public_token

    returning = await make_profile(app, "returning@example.com")
    response = await check_in_existing(app, token, returning.email)
    assert response.status == 200
    assert response.json["links_page"] is None
    assert response.json["links_code"] is None
    assert "cache-control" not in response.headers

    duplicate = await check_in_existing(app, token, returning.email)
    assert duplicate.status == 200
    assert duplicate.json["links_page"] is None
    assert duplicate.json["links_code"] is None

    created = await create_profile(app, token, "new@example.com")
    assert created.status == 201
    assert created.json["links_page"] is None
    assert created.json["links_code"] is None

    found = await lookup(app, token, returning.email)
    assert found.status == 200
    assert found.json["already_checked_in"] is True
    assert found.json["links_page"] is None
    assert found.json["links_code"] is None


@pytest.mark.asyncio
async def test_loading_links_does_not_use_checkin_limit(app):
    meeting = await make_meeting(app, status=MeetingStatus.open)
    await make_link(app, meeting.id, title="Visible")
    token = meeting.public_token
    code = issue_links_code(meeting, app.ctx.settings)
    app.ctx.settings.checkin_rate_limit = 1
    try:
        for _ in range(5):
            response = await get_links(app, token, code=code)
            assert response.status == 200

        first = await check_in_existing(app, token, "nobody@example.com")
        assert first.status == 404
        second = await check_in_existing(app, token, "nobody@example.com")
        assert second.status == 429
    finally:
        app.ctx.settings.checkin_rate_limit = 300


@pytest.mark.asyncio
async def test_loading_links_does_not_use_email_lookup_limit(app):
    meeting = await make_meeting(app, status=MeetingStatus.open)
    await make_link(app, meeting.id, title="Visible")
    token = meeting.public_token
    code = issue_links_code(meeting, app.ctx.settings)
    app.ctx.settings.email_lookup_rate_limit = 1
    try:
        for _ in range(5):
            response = await get_links(app, token, code=code)
            assert response.status == 200

        first = await lookup(app, token, "same@example.com")
        assert first.status == 200
        second = await lookup(app, token, "same@example.com")
        assert second.status == 429
    finally:
        app.ctx.settings.email_lookup_rate_limit = 10


@pytest.mark.asyncio
async def test_links_rate_limit_is_independent(app):
    meeting = await make_meeting(app, status=MeetingStatus.closed)
    await make_link(app, meeting.id, title="Visible")
    token = meeting.public_token
    app.ctx.settings.page_rate_limit = 2
    try:
        for _ in range(2):
            response = await get_links(app, token)
            assert response.status == 200
        limited = await get_links(app, token)
        assert limited.status == 429
        assert limited.json["message"] == "Please wait a minute and try again"

        _request, details = await app.asgi_client.get(
            f"/api/v1/public/meetings/{token}"
        )
        assert details.status == 200

        _request, action = await app.asgi_client.post(
            f"/api/v1/public/meetings/{token}/lookup",
            json={"email": "nobody@example.com"},
        )
        assert action.status == 409
    finally:
        app.ctx.settings.page_rate_limit = 600


@pytest.mark.asyncio
async def test_public_meeting_answers_never_leak_links(app):
    meeting = await make_meeting(app, status=MeetingStatus.open)
    await make_link(app, meeting.id, title="Visible link", url="https://example.com/x")

    _request, details = await app.asgi_client.get(
        f"/api/v1/public/meetings/{meeting.public_token}"
    )
    assert details.status == 200
    body = json.dumps(details.json)
    assert "links" not in body
    assert "https://example.com/x" not in body

    _request, active = await app.asgi_client.get("/api/v1/public/meetings/active")
    assert active.status == 200
    body = json.dumps(active.json)
    assert "links" not in body
    assert "https://example.com/x" not in body
