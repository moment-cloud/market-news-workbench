"""Run one authorized Choice SDK request and emit a machine-readable result."""

import json
import os
import re
import sys
from collections.abc import Mapping, Sequence
from contextlib import redirect_stderr, redirect_stdout
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
from urllib.parse import urlsplit


RESULT_PREFIX = "FINANCE_CHOICE_JSON:"
MAX_REQUEST_BYTES = 8192
SHANGHAI = timezone(timedelta(hours=8))
CODE_PATTERN = re.compile(r"[A-Z0-9][A-Z0-9.-]{0,23}\.[A-Z][A-Z0-9]{0,9}")
# The SDK documents a string without a key grammar. Allow token characters
# and optional terminal Base64 padding, without option separators or whitespace.
KEY_PATTERN = re.compile(r"[A-Za-z0-9._~+/-]+={0,2}")


def _sequence(value):
    return isinstance(value, Sequence) and not isinstance(value, (str, bytes, bytearray))


def _status(state, sdk_ready, **fields):
    return {"state": state, "sdkReady": sdk_ready, **fields}


def _error_code(result):
    code = getattr(result, "ErrorCode", None)
    if isinstance(code, str) and re.fullmatch(r"-?[0-9]{1,10}", code):
        code = int(code)
    if type(code) is int and -(2**31) <= code < 2**31:
        return code
    return None


def _error(state, code):
    if code is None:
        return _status(state, True)
    return _status(state, True, errorCode=code)


def _row_fields(row, indicators):
    if isinstance(row, Mapping):
        pairs = row.items()
    elif _sequence(row) and _sequence(indicators) and len(row) == len(indicators):
        pairs = zip(indicators, row)
    else:
        return {}
    return {name.strip().casefold(): value for name, value in pairs if isinstance(name, str)}


def _published_time(value):
    if isinstance(value, datetime):
        moment = value
        precision = None
    elif isinstance(value, date):
        moment = datetime.fromisoformat(value.isoformat())
        precision = "day"
    else:
        if type(value) is int:
            value = str(value)
        if not isinstance(value, str) or len(value) > 80:
            return None, None
        text = value.strip().replace("/", "-")
        precision = "day" if re.fullmatch(r"[0-9]{8}|[0-9]{4}-[0-9]{2}-[0-9]{2}", text) else None
        if re.fullmatch(r"[0-9]{14}", text):
            moment = datetime.strptime(text, "%Y%m%d%H%M%S")
        else:
            moment = datetime.fromisoformat(text)

    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=SHANGHAI)
    return moment.astimezone(SHANGHAI).isoformat(timespec="seconds"), precision


def _text(value, limit):
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())[:limit]


def _news_url(value):
    if not isinstance(value, str) or len(value) > 2048:
        return ""
    value = value.strip()
    if any(char.isspace() or ord(char) < 32 or char in "\\\x7f" for char in value):
        return ""
    try:
        parts = urlsplit(value)
        port = parts.port
        if parts.scheme not in ("http", "https") or not parts.hostname or parts.username is not None or port == 0:
            return ""
    except ValueError:
        return ""
    return value


def _news_item(row, indicators, code):
    fields = _row_fields(row, indicators)
    row_code = _text(fields.get("code"), 40)
    if row_code and row_code.upper() != code:
        return None
    title = _text(fields.get("title"), 500)
    media = _text(fields.get("medianname") or fields.get("medianame"), 150)
    url = _news_url(fields.get("url"))
    if not title or not url or not media:
        return None
    try:
        timestamp, precision = _published_time(fields.get("datetime"))
    except (OverflowError, ValueError):
        return None
    if timestamp is None:
        return None

    source_id = fields.get("infocode")
    if type(source_id) is int:
        source_id = str(source_id)
    source_id = _text(source_id, 128)
    id_kind, id_value = ("id", source_id) if source_id else ("url", url)
    digest = sha256(id_value.encode("utf-8", errors="replace")).hexdigest()
    item = {"id": f"choice:{id_kind}:{digest}", "title": title, "url": url, "publishedAt": timestamp, "media": media}
    if precision:
        item["datePrecision"] = precision
    return item


def _news_result(result, code, count):
    error_code = _error_code(result)
    if error_code is None:
        return _status("format-error", True)
    if error_code != 0:
        return _error("news-unavailable", error_code)

    data = getattr(result, "Data", None)
    if not isinstance(data, Mapping):
        return _status("format-error", True)
    if not data:
        return _status("empty", True, count=0, rows=[])
    code_rows = next((rows for market_code, rows in data.items()
                      if isinstance(market_code, str) and market_code.upper() == code), None)
    if not _sequence(code_rows):
        return _status("format-error", True)
    if not code_rows:
        return _status("empty", True, count=0, rows=[])

    indicators = getattr(result, "Indicators", ())
    rows = []
    ids = set()
    for source_row in code_rows:
        item = _news_item(source_row, indicators, code)
        if item is not None and item["id"] not in ids:
            ids.add(item["id"])
            rows.append(item)
            if len(rows) == count:
                break
    if not rows:
        return _status("format-error", True)
    return _status("verified", True, count=len(rows), rows=rows)


def _request(request):
    if not isinstance(request, dict) or request.get("action") not in ("inspect", "probe", "query"):
        return _status("format-error", False)

    try:
        from EmQuantAPI import c
        if not all(callable(getattr(c, name, None)) for name in ("start", "cfn", "stop")):
            return _status("sdk-missing", False)
    except (Exception, SystemExit):
        return _status("sdk-missing", False)

    if request["action"] == "inspect":
        return _status("sdk-ready", True)

    code = request.get("code")
    count = request.get("count", 5)
    if (not isinstance(code, str) or not CODE_PATTERN.fullmatch(code.upper())
            or type(count) is not int or not 1 <= count <= 50):
        return _status("format-error", True)
    code = code.upper()
    key = request.get("key")
    if not isinstance(key, str) or len(key) > 4096 or not KEY_PATTERN.fullmatch(key):
        return _status("login-failed", True)

    try:
        login_code = _error_code(c.start(f"api_key={key},RecordLoginInfo=0"))
    except (Exception, SystemExit):
        return _status("login-failed", True)
    if login_code != 0:
        return _error("login-failed", login_code)

    try:
        try:
            result = c.cfn(code, "companynews", 2, f"count={count}")
        except (Exception, SystemExit):
            return _status("news-unavailable", True)
        try:
            return _news_result(result, code, count)
        except (Exception, SystemExit):
            return _status("format-error", True)
    finally:
        try:
            c.stop()
        except (Exception, SystemExit):
            pass


def main():
    # Keep a private copy of the response pipe. Suppress Python and native SDK
    # output for the rest of the process, including shutdown callbacks.
    sys.stdout.flush()
    sys.stderr.flush()
    with os.fdopen(os.dup(sys.stdout.fileno()), "wb") as response_pipe, open(os.devnull, "w") as quiet:
        os.dup2(quiet.fileno(), sys.stdout.fileno())
        os.dup2(quiet.fileno(), sys.stderr.fileno())
        with redirect_stdout(quiet), redirect_stderr(quiet):
            try:
                payload = sys.stdin.buffer.readline(MAX_REQUEST_BYTES + 1)
                result = _request(json.loads(payload)) if len(payload) <= MAX_REQUEST_BYTES else _status("format-error", False)
            except (Exception, SystemExit):
                result = _status("format-error", False)
        output = RESULT_PREFIX + json.dumps(result, ensure_ascii=True, separators=(",", ":")) + "\n"
        response_pipe.write(output.encode("ascii"))


if __name__ == "__main__":
    main()
