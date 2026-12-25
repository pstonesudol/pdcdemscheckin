from functools import lru_cache
from typing import Literal
from urllib.parse import urlsplit, urlunsplit

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

EnvironmentName = Literal["development", "staging", "production"]


def _normalized_base_url_for_comparison(value: str) -> str:
    """Strip a trailing slash and lowercase the scheme and host, for loop-guard comparisons only."""
    parts = urlsplit(value.strip().rstrip("/"))
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path, "", ""))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="PDC_", extra="ignore")

    environment: EnvironmentName = "development"
    database_url: str = "sqlite+aiosqlite:///./pdcdemscheckin.db"
    public_base_url: str = "http://localhost:8000"
    session_secret: str = "development-only-change-me"
    seed_admin_email: str = ""
    seed_admin_password: str = ""
    seed_admin_name: str = "Test Organizer"
    frontend_dist: str = "frontend/dist"
    secure_cookies: bool = False
    session_max_age_seconds: int = 8 * 60 * 60
    page_rate_limit: int = 600
    checkin_rate_limit: int = 300
    email_lookup_rate_limit: int = 10
    trusted_proxy_header: str = "X-Forwarded-For"
    proxies_count: int = 0
    login_rate_limit: int = 5
    login_rate_window_seconds: int = 15 * 60
    onetap_api_key: str = ""
    forward_to_base_url: str = ""

    @field_validator("database_url", mode="before")
    @classmethod
    def use_psycopg_driver(cls, value: object) -> object:
        if isinstance(value, str) and value.startswith("postgresql://"):
            return value.replace("postgresql://", "postgresql+psycopg://", 1)
        if isinstance(value, str) and value.startswith("postgres://"):
            return value.replace("postgres://", "postgresql+psycopg://", 1)
        return value

    @field_validator("forward_to_base_url", mode="before")
    @classmethod
    def normalize_forward_to_base_url(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().rstrip("/")
        return value

    @model_validator(mode="after")
    def validate_deployed_settings(self) -> Settings:
        errors: list[str] = []
        if self.forward_to_base_url:
            if not self.forward_to_base_url.startswith(("http://", "https://")):
                errors.append("PDC_FORWARD_TO_BASE_URL must start with http:// or https://")
            elif not self.is_development and not self.forward_to_base_url.startswith(
                "https://"
            ):
                errors.append("PDC_FORWARD_TO_BASE_URL must use HTTPS outside development")
            if _normalized_base_url_for_comparison(
                self.forward_to_base_url
            ) == _normalized_base_url_for_comparison(self.public_base_url):
                errors.append("PDC_FORWARD_TO_BASE_URL must differ from PDC_PUBLIC_BASE_URL")

        if self.is_development:
            if errors:
                raise ValueError("; ".join(errors))
            return self

        if not self.database_url.startswith("postgresql+psycopg://"):
            errors.append("PDC_DATABASE_URL must use PostgreSQL outside development")
        if not self.public_base_url.startswith("https://"):
            errors.append("PDC_PUBLIC_BASE_URL must use HTTPS outside development")
        if not self.secure_cookies:
            errors.append("PDC_SECURE_COOKIES must be true outside development")
        if (
            len(self.session_secret) < 32
            or self.session_secret == "development-only-change-me"
        ):
            errors.append("PDC_SESSION_SECRET must be a unique value of at least 32 characters")
        if bool(self.seed_admin_email) != bool(self.seed_admin_password):
            errors.append(
                "PDC_SEED_ADMIN_EMAIL and PDC_SEED_ADMIN_PASSWORD must be set together"
            )
        if self.seed_admin_password and len(self.seed_admin_password) < 12:
            errors.append("PDC_SEED_ADMIN_PASSWORD must be at least 12 characters")
        if errors:
            raise ValueError("; ".join(errors))
        return self

    @property
    def is_development(self) -> bool:
        return self.environment == "development"

    @property
    def is_staging(self) -> bool:
        return self.environment == "staging"

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def is_deployed(self) -> bool:
        return self.environment in ("staging", "production")

    @property
    def forwarding_enabled(self) -> bool:
        return bool(self.forward_to_base_url)

    @property
    def sync_database_url(self) -> str:
        return self.database_url.replace("+aiosqlite", "")


@lru_cache
def get_settings() -> Settings:
    return Settings()
