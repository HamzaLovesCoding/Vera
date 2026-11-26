"""Logging that never contains request bodies, query strings or values from exception messages.

* Nothing in this app logs request or response bodies (no body-logging middleware exists).
* Uvicorn's access log prints "METHOD /path?query HTTP/1.1" status. The query string can hold an
  email address (GET /auth/params?email=...), so StripQueryStringFilter removes it before the
  line is written.
* When a request crashes, uvicorn logs the exception with its traceback. Some exception messages
  quote values (a Pydantic error shows the input it rejected; a database error can show a row),
  so ExceptionValuesFilter keeps WHERE it happened (file, line, function) and the exception's
  type, and drops the message.
* SQLAlchemy is created with hide_parameters=True so database errors don't print bound values.
"""

from __future__ import annotations

import logging
import traceback


class StripQueryStringFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        # uvicorn.access: (client_addr, method, full_path, http_version, status_code)
        if isinstance(args, tuple) and len(args) == 5 and isinstance(args[2], str) and "?" in args[2]:
            record.args = (args[0], args[1], args[2].split("?", 1)[0] + "?[redacted]", args[3], args[4])
        return True


class ExceptionValuesFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        if record.exc_info and record.exc_info[1] is not None:
            exc = record.exc_info[1]
            frames = traceback.extract_tb(exc.__traceback__)
            where = "\n".join(f'  File "{f.filename}", line {f.lineno}, in {f.name}' for f in frames[-12:])
            record.msg = f"{record.getMessage().rstrip()}\nTraceback (values removed):\n{where}\n{type(exc).__name__}: [message removed]"
            record.args = None
            record.exc_info = None
            record.exc_text = None
        return True


def install_log_redaction() -> None:
    access = logging.getLogger("uvicorn.access")
    if not any(isinstance(f, StripQueryStringFilter) for f in access.filters):
        access.addFilter(StripQueryStringFilter())
    for name in ("uvicorn.error", "vera"):
        logger = logging.getLogger(name)
        if not any(isinstance(f, ExceptionValuesFilter) for f in logger.filters):
            logger.addFilter(ExceptionValuesFilter())
