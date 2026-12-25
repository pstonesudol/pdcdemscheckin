import asyncio
import io
import logging
import uuid

import pytest
from sanic.log import access_logger
from sanic.logging.formatter import AutoAccessFormatter
from sanic_testing.testing import SanicTestClient
from sqlalchemy import create_engine

from pdcdemscheckin.app import create_app
from pdcdemscheckin.models import Base
from pdcdemscheckin.settings import Settings


@pytest.fixture(autouse=True)
def clean_database():
    yield


@pytest.mark.parametrize(
    ("path_template", "redacted_path", "expected_statuses"),
    [
        (
            "/api/v1/auth/password-setup/{token}",
            "/api/v1/auth/password-setup/[redacted]",
            {400},
        ),
        (
            "/setup-password/{token}",
            "/setup-password/[redacted]",
            {200, 404},
        ),
    ],
)
def test_access_log_redacts_password_setup_token(
    tmp_path, path_template, redacted_path, expected_statuses
):
    token = f"raw-setup-token-{uuid.uuid4().hex}"
    database_path = tmp_path / "access-log.sqlite3"
    sync_engine = create_engine(f"sqlite:///{database_path}")
    try:
        Base.metadata.create_all(sync_engine)
    finally:
        sync_engine.dispose()

    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{database_path}",
        session_secret="test-secret",
        public_base_url="http://localhost:8000",
    )
    app = create_app(settings, name=f"AccessLogTests{uuid.uuid4().hex}")
    app.config.ACCESS_LOG = True

    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(AutoAccessFormatter())
    previous_level = access_logger.level
    access_logger.addHandler(handler)
    access_logger.setLevel(logging.INFO)
    try:
        _request, response = SanicTestClient(app, port=None).get(
            path_template.format(token=token)
        )
    finally:
        access_logger.removeHandler(handler)
        access_logger.setLevel(previous_level)
        asyncio.run(app.ctx.db.close())

    output = stream.getvalue()
    assert response.status in expected_statuses
    assert "[redacted]" in output
    assert redacted_path in output
    assert token not in output
