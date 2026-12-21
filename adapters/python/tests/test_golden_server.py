"""The port answers as the Node server does (adapters/shared/golden/server.json, written by packages/server)."""

import asyncio
import json
import logging

import httpx
import pytest
from conftest import golden

from klavoz_server import Completion, KlavozApp, KlavozOptions, Keys, Providers, mock_step
from klavoz_server.validate import HttpError, chat_request, tour_finish_request, tour_next_request

CASES = golden("server")

PRICED = [{"id": "script/fast", "label": "Fast", "provider": "script", "price": {"input": 1, "output": 5}}, {"id": "script/big", "label": "Big", "provider": "script"}]


def check(read, body):
    try:
        return {"result": read(body)}
    except HttpError as e:
        return {"error": {"status": e.status, "message": e.message}}


@pytest.mark.parametrize(
    "kind,case",
    [(k, c) for k in ("tourNext", "tourFinish", "chat") for c in CASES["validation"][k]],
    ids=lambda v: v if isinstance(v, str) else json.dumps(v["body"])[:50],
)
def test_validation(kind, case):
    read = {"tourNext": tour_next_request, "tourFinish": tour_finish_request, "chat": chat_request}[kind]
    expected = {k: v for k, v in case.items() if k != "body"}
    assert check(read, case["body"]) == expected


@pytest.mark.parametrize("case", CASES["mock"], ids=lambda c: c["request"]["goal"][:30])
def test_mock_step(case):
    assert mock_step(case["request"], case["knowledge"]) == case["step"]


class Scripted:
    """Answers what the case says and keeps what it was asked."""

    name = "script"

    def __init__(self, script):
        self.answers = list(script.get("complete") or [])
        self.chunks = script.get("stream") or []
        self.complete_calls = []
        self.stream_calls = []

    async def complete(self, r):
        self.complete_calls.append(
            {"model": r.model, "system": r.system, "prompt": r.prompt, "maxTokens": r.max_tokens, "temperature": r.temperature, "effort": r.effort, "json": r.json, "hasTour": bool(r.tour)}
        )
        a = self.answers.pop(0) if self.answers else ""
        if not isinstance(a, str):
            raise RuntimeError(a["error"])
        return Completion(text=a, input_tokens=100, output_tokens=20, model=r.model)

    async def stream(self, r):
        self.stream_calls.append(
            {"model": r.model, "system": r.system, "messages": r.messages, "tools": [t["name"] for t in r.tools], "temperature": r.temperature, "maxTokens": r.max_tokens}
        )
        for c in self.chunks:
            if "error" in c:
                raise RuntimeError(c["error"])
            yield c


def steady(value):
    if isinstance(value, list):
        return [steady(v) for v in value]
    if isinstance(value, dict):
        return {k: 0 if k == "modelMs" else steady(v) for k, v in value.items()}
    return value


def make_app(case):
    o = case["options"]
    scripted = Scripted(case["script"])
    providers = Providers(mock=True) if o.get("mock") else Providers(custom={"script": scripted})
    keys = o.get("keys") or {}
    data = o.get("userData")
    app = KlavozApp(
        KlavozOptions(
            knowledge=o.get("knowledge"),
            providers=providers,
            models=o.get("models", PRICED),
            tour_model=o.get("tourModel", "script/fast"),
            default_model=o.get("defaultModel", "script/fast"),
            keys=Keys(public=keys.get("public", []), admin=keys.get("admin", [])),
            allowed_origins=o.get("allowedOrigins", "*"),
            base_path=o.get("basePath", ""),
            limits=False,
            user_data=(lambda _request: data) if data else None,
            logger=logging.getLogger("klavoz.test"),
        )
    )
    return app, scripted


async def run(case):
    app, scripted = make_app(case)
    r = case["request"]
    if "rawBodyBytes" in r:
        content = b"x" * r["rawBodyBytes"]
    elif r.get("rawBody") is not None:
        content = r["rawBody"].encode("utf-8")
    elif r.get("body") is not None:
        content = json.dumps(r["body"]).encode("utf-8")
    else:
        content = None
    headers = {**({"content-type": "application/json"} if content else {}), **(r.get("headers") or {})}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        response = await client.request(r["method"], r["path"], content=content, headers=headers)
    return response, scripted


@pytest.mark.parametrize("case", CASES["http"], ids=lambda c: c["name"])
def test_http(case):
    response, scripted = asyncio.run(run(case))
    expected = case["response"]
    assert response.status_code == expected["status"]
    headers = {k: v for k, v in response.headers.items() if k not in ("content-length",)}
    assert headers == expected["headers"]
    if case["request"]["method"] == "HEAD":
        assert response.content == b""
    elif "events" in expected:
        blocks = [b for b in response.text.split("\n\n") if b.startswith("data: ")]
        assert [steady(json.loads(b[6:])) for b in blocks] == expected["events"]
    else:
        assert (steady(response.json()) if response.content else None) == expected["body"]
    assert scripted.complete_calls == case["calls"]["complete"]
    assert scripted.stream_calls == case["calls"]["stream"]
