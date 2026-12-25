import pytest
from pydantic import ValidationError

from pdcdemscheckin.settings import Settings


def deployed_settings(**overrides):
    values = {
        "environment": "production",
        "database_url": "postgresql://pdc:secret@db.example/pdc",
        "public_base_url": "https://checkins.phoenixvilledems.org",
        "session_secret": "a-unique-production-secret-that-is-long-enough",
        "secure_cookies": True,
    }
    values.update(overrides)
    return Settings(**values)


def test_proxy_trust_is_disabled_by_default():
    settings = Settings(
        database_url="sqlite+aiosqlite:///./test.db",
        session_secret="test-secret",
    )
    assert settings.proxies_count == 0


def test_render_database_url_uses_psycopg_driver():
    settings = deployed_settings()
    assert settings.database_url == "postgresql+psycopg://pdc:secret@db.example/pdc"


def test_staging_normalizes_postgresql_driver():
    settings = deployed_settings(environment="staging")
    assert settings.database_url == "postgresql+psycopg://pdc:secret@db.example/pdc"
    assert settings.is_staging
    assert settings.is_deployed
    assert not settings.is_development
    assert not settings.is_production


@pytest.mark.parametrize("environment", ["staging", "production"])
@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("database_url", "sqlite+aiosqlite:///production.db"),
        ("public_base_url", "http://checkins.phoenixvilledems.org"),
        ("session_secret", "too-short"),
        ("session_secret", "development-only-change-me"),
        ("secure_cookies", False),
    ],
)
def test_deployed_environment_rejects_insecure_configuration(environment, field, value):
    with pytest.raises(ValidationError):
        deployed_settings(environment=environment, **{field: value})


@pytest.mark.parametrize("environment", ["staging", "production"])
def test_deployed_seed_credentials_must_be_complete_and_strong(environment):
    with pytest.raises(ValidationError):
        deployed_settings(environment=environment, seed_admin_email="owner@example.com")
    with pytest.raises(ValidationError):
        deployed_settings(
            environment=environment,
            seed_admin_email="owner@example.com",
            seed_admin_password="short",
        )


def test_development_accepts_defaults():
    settings = Settings()
    assert settings.is_development
    assert not settings.is_deployed
    assert settings.environment == "development"


@pytest.mark.parametrize("environment", ["Production", "prod", "test"])
def test_unknown_environment_is_rejected(environment):
    with pytest.raises(ValidationError):
        deployed_settings(environment=environment)
