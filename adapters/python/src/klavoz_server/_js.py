"""JavaScript string semantics, so the prompts come out byte for byte as the TypeScript server writes them.

JavaScript counts and cuts strings in UTF-16 code units, and its \\s, trim() and \\b differ from Python's. The prompt
functions use these helpers wherever the TypeScript code does.
"""

from __future__ import annotations

import json
import math
import re
from decimal import Decimal
from typing import Any

#: JavaScript's \\s and the characters trim() removes.
WS = "\t\n\x0b\x0c\r \xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
_WS_RUN = re.compile(f"[{WS}]+")
_TRIM = re.compile(f"^[{WS}]+|[{WS}]+$")
_TRIM_START = re.compile(f"^[{WS}]+")

#: JavaScript's \\b without the u flag: a boundary between [A-Za-z0-9_] and anything else.
B = r"(?:(?<=[A-Za-z0-9_])(?![A-Za-z0-9_])|(?<![A-Za-z0-9_])(?=[A-Za-z0-9_]))"


def _astral(s: str) -> bool:
    return any(ord(c) > 0xFFFF for c in s)


def js_len(s: str) -> int:
    """String length in UTF-16 code units."""
    if not _astral(s):
        return len(s)
    return len(s.encode("utf-16-le", "surrogatepass")) // 2


def js_slice(s: str, end: int) -> str:
    """s.slice(0, end) for end >= 0, in UTF-16 code units (it may leave half of a surrogate pair, as JavaScript does)."""
    if not _astral(s):
        return s[:end]
    units = s.encode("utf-16-le", "surrogatepass")[: end * 2]
    return units.decode("utf-16-le", "surrogatepass")


def js_trim(s: str) -> str:
    return _TRIM.sub("", s)


def js_trim_start(s: str) -> str:
    return _TRIM_START.sub("", s)


def collapse(s: str) -> str:
    """value.replace(/\\s+/g, ' ')"""
    return _WS_RUN.sub(" ", s)


def cut(value: str | None, length: int) -> str:
    """The protocol's cut(): whitespace runs become one space, trimmed, at most `length` UTF-16 units."""
    v = js_trim(collapse(value or ""))
    return js_slice(v, length) if js_len(v) > length else v


def js_str(value: Any) -> str:
    """`${value}` for the values a prompt holds."""
    if value is None:
        return "undefined"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return number_str(value)
    return str(value)


def is_number(value: Any) -> bool:
    """typeof value === 'number' (JSON numbers; not booleans)."""
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def is_finite(value: Any) -> bool:
    return is_number(value) and math.isfinite(value)


def number_str(value: float) -> str:
    """String(value) for a JavaScript number."""
    if isinstance(value, int) and abs(value) < 10**21:
        return str(value)
    value = float(value)
    if math.isnan(value):
        return "NaN"
    if math.isinf(value):
        return "Infinity" if value > 0 else "-Infinity"
    if value == 0:
        return "0"
    # The shortest digits that read back the same, as both languages find them; only the layout differs.
    digits, exponent = Decimal(repr(value)).normalize().as_tuple()[1:]
    sign = "-" if value < 0 else ""
    text = "".join(map(str, digits))
    point = len(text) + exponent  # where the decimal point goes
    if -6 < point <= 21:
        if point <= 0:
            return f"{sign}0.{'0' * -point}{text}"
        if point >= len(text):
            return f"{sign}{text}{'0' * (point - len(text))}"
        return f"{sign}{text[:point]}.{text[point:]}"
    e = point - 1
    mantissa = text[0] + (f".{text[1:]}" if len(text) > 1 else "")
    return f"{sign}{mantissa}e{'+' if e > 0 else '-'}{abs(e)}"


def _no_constant(name: str) -> Any:
    raise ValueError(f"not JSON: {name}")


def json_parse(text: str) -> Any:
    """JSON.parse: like json.loads, without NaN and Infinity."""
    return json.loads(text, parse_constant=_no_constant)


def json_stringify(value: Any) -> str:
    """JSON.stringify for plain data (no spaces, non-ASCII kept)."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), default=_default)


def _default(value: Any) -> Any:
    raise TypeError(f"cannot write {type(value).__name__} as JSON")
