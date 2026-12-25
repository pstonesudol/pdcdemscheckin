import logging
import sys

import pytest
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


def test_setup_token_filter_never_raises_on_malformed_record():
    record = logging.LogRecord(
        name="sanic.root",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="bad %d for /setup-password/msg-token",
        args=("GET /setup-password/arg-token",),
        exc_info=None,
    )

    assert SetupTokenFilter().filter(record) is True
    assert "msg-token" not in record.msg
    assert "/setup-password/[redacted]" in record.msg
    assert all("arg-token" not in str(arg) for arg in record.args)
    assert "/setup-password/[redacted]" in str(record.args)
    with pytest.raises(TypeError):
        record.getMessage()


def test_setup_token_filter_redacts_token_in_other_string_fields():
    record = logging.LogRecord(
        name="sanic.access",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="request completed",
        args=(),
        exc_info=None,
    )
    record.path = "GET http://host/setup-password/path-token HTTP/1.1"
    record.extra_field = "link http://host/api/v1/auth/password-setup/extra-token"

    assert SetupTokenFilter().filter(record) is True
    assert "path-token" not in record.path
    assert "/setup-password/[redacted]" in record.path
    assert "extra-token" not in record.extra_field
    assert "/api/v1/auth/password-setup/[redacted]" in record.extra_field


def test_setup_token_filter_handles_non_string_arguments():
    class TokenBearer:
        def __str__(self) -> str:
            return "GET /setup-password/object-token"

    record = logging.LogRecord(
        name="sanic.root",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="status %d",
        args=(404,),
        exc_info=None,
    )
    assert SetupTokenFilter().filter(record) is True
    assert record.getMessage() == "status 404"

    token_record = logging.LogRecord(
        name="sanic.root",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="path %s",
        args=(TokenBearer(),),
        exc_info=None,
    )
    assert SetupTokenFilter().filter(token_record) is True
    assert "object-token" not in token_record.getMessage()
    assert "/setup-password/[redacted]" in token_record.getMessage()

    malformed_record = logging.LogRecord(
        name="sanic.root",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="broken %s %s",
        args=(TokenBearer(),),
        exc_info=None,
    )
    assert SetupTokenFilter().filter(malformed_record) is True
    assert all("object-token" not in str(arg) for arg in malformed_record.args)


def test_setup_token_filter_redacts_exception_text_and_keeps_original_error():
    error = RuntimeError("failed at /setup-password/secret-token")
    try:
        raise error
    except RuntimeError:
        exc_info = sys.exc_info()
    record = logging.LogRecord(
        name="sanic.root",
        level=logging.ERROR,
        pathname=__file__,
        lineno=1,
        msg="request failed",
        args=(),
        exc_info=exc_info,
    )

    assert SetupTokenFilter().filter(record) is True
    assert record.exc_info is exc_info
    assert record.exc_info[1] is error
    assert record.exc_text is not None
    assert "secret-token" not in record.exc_text
    assert "RuntimeError" in record.exc_text
    assert "/setup-password/[redacted]" in record.exc_text
    formatted = logging.Formatter().format(record)
    assert "secret-token" not in formatted
    assert "RuntimeError" in formatted


def test_setup_token_filter_redacts_preformatted_exception_text():
    record = logging.LogRecord(
        name="sanic.root",
        level=logging.ERROR,
        pathname=__file__,
        lineno=1,
        msg="request failed",
        args=(),
        exc_info=None,
    )
    record.exc_text = "Traceback (most recent call last):\nGET /setup-password/old-token"

    assert SetupTokenFilter().filter(record) is True
    assert "old-token" not in record.exc_text
    assert "/setup-password/[redacted]" in record.exc_text
