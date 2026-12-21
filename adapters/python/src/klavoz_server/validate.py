"""Port of packages/server/src/validate.ts: request bodies are read and cut the way the Node server does it."""

from __future__ import annotations

import math
from typing import Any

from ._js import is_finite, is_number, js_slice, js_trim, json_parse, number_str

MAX_BODY = 256 * 1024
MAX_CHAT_MESSAGES = 30
MAX_MESSAGE_CHARS = 8 * 1024

OUTCOMES = ("done", "offtrack", "skipped", "timeout")
END_OUTCOMES = ("done", "closed", "limit", "error", "restarted", "goal")


class HttpError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def read_json_text(raw: bytes, limit: int = MAX_BODY) -> Any:
    if len(raw) > limit:
        raise HttpError(413, f"The body is larger than {limit // 1024} KB.")
    text = raw.decode("utf-8", "replace")
    if text.startswith("\ufeff"):
        text = text[1:]
    if not js_trim(text):
        raise HttpError(400, "A JSON body is required.")
    try:
        return json_parse(text)
    except ValueError:
        raise HttpError(400, "The body is not valid JSON.") from None


def _str(v: Any, max_len: int) -> str:
    if isinstance(v, str):
        return js_slice(v, max_len)
    if is_number(v):
        return number_str(v)
    return ""


def _mode(v: Any) -> str:
    if v is None or v == "":
        return "untagged"
    if v in ("tagged", "untagged") and isinstance(v, str):
        return v
    raise HttpError(400, "mode must be tagged or untagged.")


def _is_in(value: Any, options: tuple[str, ...]) -> bool:
    return isinstance(value, str) and value in options


def user_data(v: Any) -> dict[str, list[str]] | None:
    if not isinstance(v, dict):
        return None
    out: dict[str, list[str]] = {}
    for kind, names in list(v.items())[:20]:
        if not isinstance(names, list):
            continue
        kept = [js_slice(n, 120) for n in [n for n in names if isinstance(n, str) and js_trim(n)][:50]]
        if kept:
            out[js_slice(kind, 60)] = kept
    return out or None


def merge_user_data(server: dict[str, list[str]] | None, browser: dict[str, list[str]] | None) -> dict[str, list[str]] | None:
    """Server data first, then the browser's names not already listed."""
    if not server:
        return browser
    if not browser:
        return server
    out = {k: list(v) for k, v in server.items()}
    for k, v in browser.items():
        out[k] = list(dict.fromkeys([*out.get(k, []), *v]))
    return out


def tour_next_request(body: Any) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise HttpError(400, "The body must be a JSON object.")
    goal = js_trim(_str(body.get("goal"), 4000))
    if not goal:
        raise HttpError(400, "goal is required.")
    s = body.get("screen")
    if not isinstance(s, dict):
        raise HttpError(400, "screen is required.")
    raw_elements = s.get("elements") if isinstance(s.get("elements"), list) else []
    elements = [
        {
            "id": _str(e.get("id"), 20),
            "role": _str(e.get("role"), 40),
            "label": _str(e.get("label"), 300),
            "tour": js_slice(e["tour"], 120) if isinstance(e.get("tour"), str) else None,
        }
        for e in raw_elements[:500]
        if isinstance(e, dict)
    ]
    elements = [e for e in elements if e["id"]]
    raw_steps = body.get("steps") if isinstance(body.get("steps"), list) else []
    steps = [
        {
            "target": js_slice(h["target"], 120) if isinstance(h.get("target"), str) else None,
            "text": _str(h.get("text"), 600),
            "outcome": h.get("outcome") if _is_in(h.get("outcome"), OUTCOMES) else None,
        }
        for h in raw_steps[-50:]
        if isinstance(h, dict)
    ]
    unmet = s.get("unmet") if isinstance(s.get("unmet"), list) else []
    request: dict[str, Any] = {
        "tourId": _str(body.get("tourId"), 100),
        "goal": goal,
        "mode": _mode(body.get("mode")),
        "screen": {
            "route": _str(s.get("route"), 1000),
            "title": _str(s.get("title"), 300),
            "state": _str(s.get("state"), 4000),
            "unmet": [js_slice(u, 300) for u in [u for u in unmet if isinstance(u, str)][:20]],
            "elements": elements,
        },
        "steps": steps,
    }
    data = user_data(body.get("userData"))
    if data:
        request["userData"] = data
    if isinstance(body.get("model"), str) and body["model"]:
        request["model"] = js_slice(body["model"], 200)
    if is_finite(body.get("screenMs")):
        request["screenMs"] = max(0, body["screenMs"])
    if isinstance(body.get("locale"), str) and body["locale"]:
        request["locale"] = js_slice(body["locale"], 20)
    if isinstance(body.get("hint"), str) and js_trim(body["hint"]):
        request["hint"] = js_slice(body["hint"], 1000)
    if isinstance(body.get("version"), str) and js_trim(body["version"]):
        request["version"] = js_slice(js_trim(body["version"]), 100)
    return request


def tour_finish_request(body: Any) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise HttpError(400, "The body must be a JSON object.")
    outcome = body.get("outcome")
    if not _is_in(outcome, END_OUTCOMES):
        raise HttpError(400, f"outcome must be one of {', '.join(END_OUTCOMES)}.")
    steps = body.get("steps")
    return {
        "tourId": _str(body.get("tourId"), 100),
        "mode": _mode(body.get("mode")),
        "outcome": outcome,
        "goalReached": body.get("goalReached") is True,
        "steps": max(0, math.floor(steps)) if is_finite(steps) else 0,
    }


def chat_request(body: Any) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise HttpError(400, "The body must be a JSON object.")
    if not isinstance(body.get("messages"), list):
        raise HttpError(400, "messages is required.")
    messages = [
        {"role": m["role"], "content": js_slice(m["content"], MAX_MESSAGE_CHARS)}
        for m in body["messages"]
        if isinstance(m, dict) and _is_in(m.get("role"), ("user", "assistant")) and isinstance(m.get("content"), str) and js_trim(m["content"])
    ][-MAX_CHAT_MESSAGES:]
    # Model APIs want the conversation to open with the user.
    first = next((i for i, m in enumerate(messages) if m["role"] == "user"), -1)
    messages = [] if first < 0 else messages[first:]
    if not messages:
        raise HttpError(400, "messages needs at least one user message.")

    request: dict[str, Any] = {"messages": messages}
    s = body.get("settings")
    if isinstance(s, dict):
        settings: dict[str, Any] = {}
        if isinstance(s.get("model"), str) and s["model"]:
            settings["model"] = js_slice(s["model"], 200)
        if is_finite(s.get("temperature")):
            settings["temperature"] = min(1, max(0, s["temperature"]))
        if is_finite(s.get("maxTokens")):
            settings["maxTokens"] = min(4096, max(1, math.floor(s["maxTokens"])))
        request["settings"] = settings
    if isinstance(body.get("allowTours"), bool):
        request["allowTours"] = body["allowTours"]
    page = body.get("page")
    if isinstance(page, dict):
        request["page"] = {"route": _str(page.get("route"), 1000), "title": _str(page.get("title"), 300)}
    data = user_data(body.get("userData"))
    if data:
        request["userData"] = data
    if isinstance(body.get("locale"), str) and body["locale"]:
        request["locale"] = js_slice(body["locale"], 20)
    return request
