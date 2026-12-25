from datetime import UTC, datetime

import pytest
from pydantic import ValidationError
from sqlalchemy import func, select

from pdcdemscheckin.app import create_app
from pdcdemscheckin.models import Base, Checkin, Meeting, MeetingStatus, Profile
from pdcdemscheckin.settings import Settings


def make_forwarding_settings(database_path, **overrides) -> Settings:
    values = {
        "database_url": f"sqlite+aiosqlite:///{database_path}",
        "session_secret": "test-secret",
        "forward_to_base_url": "https://new.example.org",
        **overrides,
    }
    return Settings(**values)


def test_forwarding_is_off_by_default():
    settings = Settings(session_secret="test-secret")
    assert settings.forward_to_base_url == ""
    assert settings.forwarding_enabled is False


@pytest.mark.asyncio
async def test_off_leaves_requests_unchanged(app):
    _request, response = await app.asgi_client.get("/api/v1/public/meetings/active")
    assert response.status == 200
    assert "location" not in response.headers


@pytest.mark.asyncio
async def test_meeting_link_reaches_same_path_on_new_address(tmp_path):
    settings = make_forwarding_settings(tmp_path / "link.sqlite3")
    forwarding_app = create_app(settings, name="ForwardingTests-link")
    try:
        _request, response = await forwarding_app.asgi_client.get(
            "/m/july-meeting-token?x=1"
        )
        assert response.status == 307
        assert response.headers["location"] == "https://new.example.org/m/july-meeting-token?x=1"
        assert response.headers["cache-control"] == "no-store"
    finally:
        await forwarding_app.ctx.db.close()


@pytest.mark.asyncio
async def test_api_requests_are_forwarded(tmp_path):
    settings = make_forwarding_settings(tmp_path / "api.sqlite3")
    forwarding_app = create_app(settings, name="ForwardingTests-api")
    try:
        _request, response = await forwarding_app.asgi_client.get(
            "/api/v1/public/meetings/july-meeting-token"
        )
        assert response.status == 307
        assert response.headers["location"] == (
            "https://new.example.org/api/v1/public/meetings/july-meeting-token"
        )
    finally:
        await forwarding_app.ctx.db.close()


async def _seed_meeting_and_matching_profile(target_app) -> None:
    async with target_app.ctx.db.engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    meeting = Meeting(
        title="July Monthly Meeting",
        starts_at=datetime(2026, 7, 27, 23, 0, tzinfo=UTC),
        location="Phoenixville Recreation Center",
        status=MeetingStatus.open,
        public_token="july-meeting-token",
    )
    profile = Profile(
        first_name="Someone",
        last_name="Visitor",
        email="someone@example.com",
        normalized_email="someone@example.com",
        consented_at=datetime.now(UTC),
    )
    async with target_app.ctx.db.session() as db:
        db.add(meeting)
        db.add(profile)


@pytest.mark.asyncio
async def test_checkin_post_saves_nothing(tmp_path):
    forwarding_app = create_app(
        make_forwarding_settings(tmp_path / "checkin-on.sqlite3"),
        name="ForwardingTests-checkin-on",
    )
    control_app = create_app(
        make_forwarding_settings(tmp_path / "checkin-off.sqlite3", forward_to_base_url=""),
        name="ForwardingTests-checkin-off",
    )
    try:
        await _seed_meeting_and_matching_profile(forwarding_app)
        await _seed_meeting_and_matching_profile(control_app)

        # Control: with forwarding off, the same request against the same seeded profile
        # saves a check-in, so the zero count below proves forwarding is what stopped it.
        _request, control_response = await control_app.asgi_client.post(
            "/api/v1/public/meetings/july-meeting-token/checkins",
            json={"email": "someone@example.com"},
        )
        assert control_response.status == 200
        async with control_app.ctx.db.session() as db:
            control_count = await db.scalar(select(func.count()).select_from(Checkin))
        assert control_count == 1

        _request, response = await forwarding_app.asgi_client.post(
            "/api/v1/public/meetings/july-meeting-token/checkins",
            json={"email": "someone@example.com"},
        )
        assert response.status == 307

        async with forwarding_app.ctx.db.session() as db:
            count = await db.scalar(select(func.count()).select_from(Checkin))
        assert count == 0
    finally:
        await forwarding_app.ctx.db.close()
        await control_app.ctx.db.close()


@pytest.mark.asyncio
async def test_health_and_ready_are_not_forwarded(tmp_path):
    settings = make_forwarding_settings(tmp_path / "health.sqlite3")
    forwarding_app = create_app(settings, name="ForwardingTests-health")
    try:
        async with forwarding_app.ctx.db.engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)

        _request, health_response = await forwarding_app.asgi_client.get("/api/health")
        assert health_response.status == 200
        assert health_response.json == {"status": "ok"}

        _request, ready_response = await forwarding_app.asgi_client.get("/api/ready")
        assert ready_response.status == 200
    finally:
        await forwarding_app.ctx.db.close()


@pytest.mark.asyncio
async def test_trailing_slash_is_normalized(tmp_path):
    settings = make_forwarding_settings(
        tmp_path / "trailing.sqlite3", forward_to_base_url="https://new.example.org/"
    )
    forwarding_app = create_app(settings, name="ForwardingTests-trailing-slash")
    try:
        _request, response = await forwarding_app.asgi_client.get("/m/july-meeting-token")
        assert response.status == 307
        assert response.headers["location"] == "https://new.example.org/m/july-meeting-token"
    finally:
        await forwarding_app.ctx.db.close()


def test_invalid_forward_targets_are_rejected():
    base = {
        "environment": "production",
        "database_url": "postgresql+psycopg://pdc:secret@db.example/pdc",
        "public_base_url": "https://checkins.example.org",
        "session_secret": "a-unique-test-secret-that-is-long-enough",
        "secure_cookies": True,
    }
    with pytest.raises(ValidationError):
        Settings(**base, forward_to_base_url="http://new.example.org")
    with pytest.raises(ValidationError):
        Settings(**base, forward_to_base_url="https://checkins.example.org")
    with pytest.raises(ValidationError):
        Settings(**base, forward_to_base_url="new.example.org")


def test_loop_guard_catches_a_trailing_slash_difference():
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            database_url="postgresql+psycopg://pdc:secret@db.example/pdc",
            public_base_url="https://checkins.example.org/",
            session_secret="a-unique-test-secret-that-is-long-enough",
            secure_cookies=True,
            forward_to_base_url="https://checkins.example.org",
        )


def test_loop_guard_catches_a_hostname_case_difference():
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            database_url="postgresql+psycopg://pdc:secret@db.example/pdc",
            public_base_url="https://Checkins.Example.Org",
            session_secret="a-unique-test-secret-that-is-long-enough",
            secure_cookies=True,
            forward_to_base_url="https://checkins.example.org",
        )


def test_development_rejects_a_value_without_a_scheme():
    with pytest.raises(ValidationError):
        Settings(session_secret="test-secret", forward_to_base_url="new.example.org")


def test_development_accepts_an_http_value():
    settings = Settings(session_secret="test-secret", forward_to_base_url="http://new.example.org")
    assert settings.forward_to_base_url == "http://new.example.org"


def test_development_loop_guard_rejects_a_value_equal_to_the_public_address():
    with pytest.raises(ValidationError):
        Settings(
            session_secret="test-secret",
            public_base_url="http://localhost:8000",
            forward_to_base_url="http://localhost:8000",
        )
