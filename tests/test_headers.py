import pytest

from pdcdemscheckin.app import create_app
from pdcdemscheckin.settings import Settings


def make_settings(environment: str) -> Settings:
    values = {
        "environment": environment,
        "database_url": "postgresql+psycopg://pdc:secret@db.example/pdc",
        "public_base_url": "https://checkins.example.org",
        "session_secret": "a-unique-test-secret-that-is-long-enough",
        "secure_cookies": True,
    }
    return Settings(**values)


@pytest.mark.asyncio
@pytest.mark.parametrize("environment", ["staging", "production"])
async def test_deployed_headers(environment):
    app = create_app(make_settings(environment), name=f"HeaderTests-{environment}")
    try:
        _request, response = await app.asgi_client.get("/api/health")
        assert response.status == 200
        assert response.headers["strict-transport-security"] == (
            "max-age=31536000; includeSubDomains"
        )
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["referrer-policy"] == "strict-origin-when-cross-origin"
        assert response.headers["permissions-policy"] == (
            "camera=(), microphone=(), geolocation=()"
        )
        assert response.headers.get("x-request-id")
        if environment == "staging":
            assert response.headers["x-robots-tag"] == "noindex, nofollow"
        else:
            assert "x-robots-tag" not in response.headers
    finally:
        await app.ctx.db.close()


@pytest.mark.asyncio
async def test_development_headers_have_no_hsts_and_are_noindex():
    settings = Settings(session_secret="test-secret")
    app = create_app(settings, name="HeaderTests-development")
    try:
        _request, response = await app.asgi_client.get("/api/health")
        assert response.status == 200
        assert "strict-transport-security" not in response.headers
        assert response.headers["x-robots-tag"] == "noindex, nofollow"
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["referrer-policy"] == "strict-origin-when-cross-origin"
        assert response.headers.get("x-request-id")
    finally:
        await app.ctx.db.close()


@pytest.mark.asyncio
async def test_public_config_reports_staging_environment():
    app = create_app(make_settings("staging"), name="HeaderTests-staging-config")
    try:
        _request, response = await app.asgi_client.get("/api/v1/public/config")
        assert response.status == 200
        assert response.json == {"environment": "staging"}
    finally:
        await app.ctx.db.close()


@pytest.mark.asyncio
async def test_public_config_reports_default_development_environment(app):
    _request, response = await app.asgi_client.get("/api/v1/public/config")
    assert response.status == 200
    assert response.json == {"environment": "development"}
