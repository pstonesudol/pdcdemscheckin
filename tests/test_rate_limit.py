from datetime import UTC, datetime, timedelta

import pytest
from conftest import forwarded_for

from pdcdemscheckin import public
from pdcdemscheckin.app import create_app
from pdcdemscheckin.settings import Settings


def profile_payload(index: int) -> dict:
    return {
        "first_name": "Attendee",
        "last_name": str(index),
        "email": f"attendee{index}@example.com",
        "consent": True,
    }


@pytest.mark.asyncio
async def test_hundred_attendees_on_one_address_are_never_refused(app, open_meeting):
    token = open_meeting.public_token
    for i in range(100):
        _request, page = await app.asgi_client.get(f"/api/v1/public/meetings/{token}")
        assert page.status == 200

        email = f"attendee{i}@example.com"
        _request, lookup = await app.asgi_client.post(
            f"/api/v1/public/meetings/{token}/lookup", json={"email": email}
        )
        assert lookup.status == 200
        assert lookup.json["found"] is False

        _request, created = await app.asgi_client.post(
            f"/api/v1/public/meetings/{token}/profiles", json=profile_payload(i)
        )
        assert created.status == 201


@pytest.mark.asyncio
async def test_forged_leftmost_address_does_not_reset_the_bucket(app, open_meeting):
    token = open_meeting.public_token
    app.ctx.settings.checkin_rate_limit = 5
    try:
        for _ in range(5):
            _request, response = await app.asgi_client.post(
                f"/api/v1/public/meetings/{token}/checkins",
                json={"email": "nobody@example.com"},
                headers=forwarded_for("9.9.9.9", "203.0.113.5"),
            )
            assert response.status == 404  # profile not found, but not rate limited

        _request, limited = await app.asgi_client.post(
            f"/api/v1/public/meetings/{token}/checkins",
            json={"email": "nobody@example.com"},
            headers=forwarded_for("9.9.9.9", "203.0.113.5"),
        )
        assert limited.status == 429
        assert limited.json["message"] == "Please wait a minute and try again"

        # A different client-controlled leftmost value with the same trusted
        # (rightmost) hop still hits the same bucket.
        _request, still_limited = await app.asgi_client.post(
            f"/api/v1/public/meetings/{token}/checkins",
            json={"email": "nobody@example.com"},
            headers=forwarded_for("1.2.3.4", "203.0.113.5"),
        )
        assert still_limited.status == 429
    finally:
        app.ctx.settings.checkin_rate_limit = 300


@pytest.mark.asyncio
async def test_two_trusted_addresses_have_independent_budgets(app, open_meeting):
    token = open_meeting.public_token
    app.ctx.settings.checkin_rate_limit = 3
    try:
        for _ in range(3):
            _request, response = await app.asgi_client.post(
                f"/api/v1/public/meetings/{token}/checkins",
                json={"email": "nobody@example.com"},
                headers=forwarded_for("attacker", "203.0.113.1"),
            )
            assert response.status == 404

        _request, limited = await app.asgi_client.post(
            f"/api/v1/public/meetings/{token}/checkins",
            json={"email": "nobody@example.com"},
            headers=forwarded_for("attacker", "203.0.113.1"),
        )
        assert limited.status == 429

        _request, other_address = await app.asgi_client.post(
            f"/api/v1/public/meetings/{token}/checkins",
            json={"email": "nobody@example.com"},
            headers=forwarded_for("attacker", "203.0.113.2"),
        )
        assert other_address.status == 404
    finally:
        app.ctx.settings.checkin_rate_limit = 300


@pytest.mark.asyncio
async def test_per_email_lookup_limit_applies_across_addresses(app, open_meeting):
    token = open_meeting.public_token
    app.ctx.settings.email_lookup_rate_limit = 10
    addresses = [f"198.51.100.{n}" for n in range(1, 12)]
    for address in addresses[:10]:
        _request, response = await app.asgi_client.post(
            f"/api/v1/public/meetings/{token}/lookup",
            json={"email": "same.person@example.com"},
            headers=forwarded_for(address),
        )
        assert response.status == 200

    _request, limited = await app.asgi_client.post(
        f"/api/v1/public/meetings/{token}/lookup",
        json={"email": "same.person@example.com"},
        headers=forwarded_for(addresses[10]),
    )
    assert limited.status == 429
    assert limited.json["message"] == "Please wait a minute and try again"


@pytest.mark.asyncio
async def test_action_rate_limit_triggers_on_the_301st_request(
    app, open_meeting, monkeypatch
):
    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 1, 1, 12, 0, tzinfo=tz)

    monkeypatch.setattr(public, "datetime", FrozenDateTime)
    token = open_meeting.public_token
    app.ctx.settings.checkin_rate_limit = 300
    for i in range(300):
        _request, response = await app.asgi_client.post(
            f"/api/v1/public/meetings/{token}/lookup",
            json={"email": f"unique{i}@example.com"},
        )
        assert response.status == 200

    _request, limited = await app.asgi_client.post(
        f"/api/v1/public/meetings/{token}/lookup",
        json={"email": "overflow@example.com"},
    )
    assert limited.status == 429
    assert limited.json["message"] == "Please wait a minute and try again"


@pytest.mark.asyncio
async def test_login_rate_limit_uses_client_ip_and_allows_five_attempts(app, organizer):
    app.ctx.login_attempts.clear()
    try:
        for _attempt in range(5):
            _request, response = await app.asgi_client.post(
                "/api/v1/auth/login",
                json={"email": organizer.email, "password": "wrong-password"},
                headers=forwarded_for("attacker-value", "203.0.113.9"),
            )
            assert response.status == 401

        _request, limited = await app.asgi_client.post(
            "/api/v1/auth/login",
            json={"email": organizer.email, "password": "wrong-password"},
            headers=forwarded_for("attacker-value", "203.0.113.9"),
        )
        assert limited.status == 429

        # Spoofing the leftmost value does not create a new bucket.
        _request, still_limited = await app.asgi_client.post(
            "/api/v1/auth/login",
            json={"email": organizer.email, "password": "wrong-password"},
            headers=forwarded_for("other-attacker-value", "203.0.113.9"),
        )
        assert still_limited.status == 429

        # A different trusted address is not affected.
        _request, other_address = await app.asgi_client.post(
            "/api/v1/auth/login",
            json={"email": organizer.email, "password": "wrong-password"},
            headers=forwarded_for("203.0.113.10"),
        )
        assert other_address.status == 401
    finally:
        app.ctx.login_attempts.clear()


@pytest.mark.asyncio
async def test_direct_deployment_ignores_forged_forwarded_for(app, open_meeting):
    settings = Settings(
        database_url=app.ctx.settings.database_url,
        session_secret="test-secret",
        public_base_url="http://localhost:8000",
    )
    assert settings.proxies_count == 0
    settings.checkin_rate_limit = 2
    direct_app = create_app(settings, name="PhoenixvilleDemocratsCheckinDirectTests")

    @direct_app.get("/api/test-client-ip")
    async def client_ip(request):
        return {"client_ip": request.client_ip, "peer": request.ip}

    try:
        for forged in ("9.9.9.9", "8.8.8.8", "7.7.7.7"):
            _request, response = await direct_app.asgi_client.get(
                "/api/test-client-ip", headers=forwarded_for(forged)
            )
            assert response.status == 200
            assert response.json["client_ip"] == response.json["peer"]
            assert response.json["client_ip"] != forged

        token = open_meeting.public_token
        for forged in ("9.9.9.9", "8.8.8.8"):
            _request, response = await direct_app.asgi_client.post(
                f"/api/v1/public/meetings/{token}/checkins",
                json={"email": "nobody@example.com"},
                headers=forwarded_for(forged),
            )
            assert response.status == 404

        # Rotating the forged header does not create a new bucket.
        _request, limited = await direct_app.asgi_client.post(
            f"/api/v1/public/meetings/{token}/checkins",
            json={"email": "nobody@example.com"},
            headers=forwarded_for("6.6.6.6"),
        )
        assert limited.status == 429
        assert limited.json["message"] == "Please wait a minute and try again"
    finally:
        await direct_app.ctx.db.close()


@pytest.mark.asyncio
async def test_stale_rate_limit_entries_are_swept(app, open_meeting):
    token = open_meeting.public_token
    long_ago = datetime.now(UTC) - timedelta(hours=1)
    public._attempts["stale-empty-key"].clear()
    public._attempts["stale-expired-key"].append(long_ago)
    public._last_sweep = datetime.min.replace(tzinfo=UTC)

    _request, response = await app.asgi_client.get(f"/api/v1/public/meetings/{token}")
    assert response.status == 200

    assert "stale-empty-key" not in public._attempts
    assert "stale-expired-key" not in public._attempts


@pytest.mark.asyncio
async def test_login_forged_leftmost_address_does_not_reset_the_bucket(app, organizer):
    app.ctx.settings.login_rate_limit = 2
    try:
        for _ in range(2):
            _request, response = await app.asgi_client.post(
                "/api/v1/auth/login",
                json={"email": organizer.email, "password": "wrong-password"},
                headers=forwarded_for("9.9.9.9", "203.0.113.5"),
            )
            assert response.status == 401

        _request, limited = await app.asgi_client.post(
            "/api/v1/auth/login",
            json={"email": organizer.email, "password": "wrong-password"},
            headers=forwarded_for("9.9.9.9", "203.0.113.5"),
        )
        assert limited.status == 429

        _request, still_limited = await app.asgi_client.post(
            "/api/v1/auth/login",
            json={"email": organizer.email, "password": "wrong-password"},
            headers=forwarded_for("1.2.3.4", "203.0.113.5"),
        )
        assert still_limited.status == 429
    finally:
        app.ctx.settings.login_rate_limit = 5
        app.ctx.login_attempts.clear()


@pytest.mark.asyncio
async def test_login_two_trusted_addresses_have_independent_budgets(app, organizer):
    app.ctx.settings.login_rate_limit = 2
    try:
        for _ in range(2):
            _request, response = await app.asgi_client.post(
                "/api/v1/auth/login",
                json={"email": organizer.email, "password": "wrong-password"},
                headers=forwarded_for("attacker", "203.0.113.1"),
            )
            assert response.status == 401

        _request, limited = await app.asgi_client.post(
            "/api/v1/auth/login",
            json={"email": organizer.email, "password": "wrong-password"},
            headers=forwarded_for("attacker", "203.0.113.1"),
        )
        assert limited.status == 429

        _request, other_address = await app.asgi_client.post(
            "/api/v1/auth/login",
            json={"email": organizer.email, "password": "wrong-password"},
            headers=forwarded_for("attacker", "203.0.113.2"),
        )
        assert other_address.status == 401
    finally:
        app.ctx.settings.login_rate_limit = 5
        app.ctx.login_attempts.clear()
