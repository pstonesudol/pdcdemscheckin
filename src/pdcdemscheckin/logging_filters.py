import logging
import re
from typing import Any

from sanic.log import access_logger, error_logger, logger

TOKEN_PATTERN = re.compile(r"(/(?:setup-password|api/v1/auth/password-setup)/)[^\s/?#]+")


def redact_setup_tokens(value: str) -> str:
    return TOKEN_PATTERN.sub(r"\1[redacted]", value)


def _redact_argument(value: Any) -> Any:
    if isinstance(value, str):
        return redact_setup_tokens(value)
    try:
        text = str(value)
    except Exception:
        return value
    redacted = redact_setup_tokens(text)
    return redacted if redacted != text else value


def _redact_arguments(args: Any) -> Any:
    if isinstance(args, dict):
        return {key: _redact_argument(value) for key, value in args.items()}
    if isinstance(args, tuple):
        return tuple(_redact_argument(value) for value in args)
    if isinstance(args, list):
        return [_redact_argument(value) for value in args]
    return _redact_argument(args)


def _redact_exception(record: logging.LogRecord) -> None:
    exc_text = getattr(record, "exc_text", None)
    if isinstance(exc_text, str):
        record.exc_text = redact_setup_tokens(exc_text)
    exc_info = getattr(record, "exc_info", None)
    if not exc_info:
        return
    try:
        formatted = logging.Formatter().formatException(exc_info)
    except Exception:
        return
    redacted = redact_setup_tokens(formatted)
    if redacted != formatted:
        record.exc_text = redacted


class SetupTokenFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        try:
            self._redact(record)
        except Exception:
            pass
        return True

    def _redact(self, record: logging.LogRecord) -> None:
        for key, value in list(record.__dict__.items()):
            if key in {"msg", "args", "exc_info", "exc_text"}:
                continue
            if isinstance(value, str):
                redacted = redact_setup_tokens(value)
                if redacted != value:
                    setattr(record, key, redacted)

        try:
            message = record.getMessage()
        except Exception:
            try:
                raw_text = str(record.msg)
            except Exception:
                raw_text = None
            if raw_text is not None:
                redacted_raw = redact_setup_tokens(raw_text)
                if redacted_raw != raw_text:
                    record.msg = redacted_raw
            record.args = _redact_arguments(record.args)
            _redact_exception(record)
            return

        redacted_message = redact_setup_tokens(message)
        if redacted_message != message:
            record.msg = redacted_message
            record.args = ()
        _redact_exception(record)


def install_log_redaction() -> None:
    for target in (access_logger, error_logger, logger):
        if not any(isinstance(item, SetupTokenFilter) for item in target.filters):
            target.addFilter(SetupTokenFilter())
