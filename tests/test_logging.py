import logging

from sanic.log import access_logger, error_logger, logger

from pdcdemscheckin.logging_filters import (
    SetupTokenFilter,
    install_log_redaction,
    redact_setup_tokens,
)


def test_redact_setup_tokens_hides_both_url_shapes():
    assert redact_setup_tokens("GET /setup-password/secret-token") == (
        "GET /setup-password/[redacted]"
    )
    assert redact_setup_tokens(
        "GET http://host/api/v1/auth/password-setup/another-secret?x=1"
    ) == "GET http://host/api/v1/auth/password-setup/[redacted]?x=1"
    assert redact_setup_tokens("GET /api/health") == "GET /api/health"
    assert redact_setup_tokens("GET /setup-password") == "GET /setup-password"


def test_setup_token_filter_redacts_request_attribute_and_message():
    record = logging.LogRecord(
        name="sanic.access",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="GET /api/v1/auth/password-setup/%s",
        args=("raw-token-value",),
        exc_info=None,
    )
    record.request = "GET http://host/setup-password/raw-token-value"
    assert SetupTokenFilter().filter(record) is True
    assert "raw-token-value" not in record.request
    assert "raw-token-value" not in record.getMessage()
    assert "[redacted]" in record.request
    assert "[redacted]" in record.getMessage()


def test_install_log_redaction_is_idempotent():
    for target in (access_logger, error_logger, logger):
        target.filters = [f for f in target.filters if not isinstance(f, SetupTokenFilter)]
    install_log_redaction()
    install_log_redaction()
    for target in (access_logger, error_logger, logger):
        filters = [f for f in target.filters if isinstance(f, SetupTokenFilter)]
        assert len(filters) == 1
