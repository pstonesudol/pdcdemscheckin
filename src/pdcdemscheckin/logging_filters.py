import logging
import re

from sanic.log import access_logger, error_logger, logger

TOKEN_PATTERN = re.compile(r"(/(?:setup-password|api/v1/auth/password-setup)/)[^\s/?#]+")


def redact_setup_tokens(value: str) -> str:
    return TOKEN_PATTERN.sub(r"\1[redacted]", value)


class SetupTokenFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        request = getattr(record, "request", None)
        if isinstance(request, str):
            redacted_request = redact_setup_tokens(request)
            if redacted_request != request:
                record.request = redacted_request
        message = record.getMessage()
        redacted_message = redact_setup_tokens(message)
        if redacted_message != message:
            record.msg = redacted_message
            record.args = ()
        return True


def install_log_redaction() -> None:
    for target in (access_logger, error_logger, logger):
        if not any(isinstance(item, SetupTokenFilter) for item in target.filters):
            target.addFilter(SetupTokenFilter())
