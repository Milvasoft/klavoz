"""Anthropic and OpenAI over a fake transport: no network, no keys."""

import asyncio
import json

import httpx
import pytest

from klavoz_server import AnthropicProvider, CompleteRequest, OpenAIProvider, ProviderError, StreamRequest
from klavoz_server.protocol import SHOW_ME
from klavoz_server.providers import thinking_filter, without_thinking


def client(handler):
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def sse(*events: str) -> httpx.Response:
    return httpx.Response(200, headers={"content-type": "text/event-stream"}, content="".join(events).encode("utf-8"))


async def collect(stream):
    return [c async for c in stream]


def test_anthropic_complete():
    sent = []

    def handler(request: httpx.Request):
        sent.append((request.url, dict(request.headers), json.loads(request.content)))
        return httpx.Response(200, json={"content": [{"type": "thinking"}, {"type": "text", "text": '{"target":'}, {"type": "text", "text": "null}"}], "usage": {"input_tokens": 10, "cache_read_input_tokens": 100, "output_tokens": 5}, "model": "claude-x"})

    p = AnthropicProvider("sk-test", "https://example.test/", client(handler))
    c = asyncio.run(p.complete(CompleteRequest(model="claude-x", system="S", prompt="P", max_tokens=50, temperature=0, effort="low", json=True)))
    assert c.text == '{"target":null}'
    assert c.input_tokens == 110 and c.billed_input_tokens == pytest.approx(20) and c.output_tokens == 5
    url, headers, body = sent[0]
    assert str(url) == "https://example.test/v1/messages"
    assert headers["x-api-key"] == "sk-test" and headers["anthropic-version"] == "2023-06-01"
    assert body["system"] == [{"type": "text", "text": "S", "cache_control": {"type": "ephemeral"}}]
    assert body["output_config"] == {"effort": "low"} and body["temperature"] == 0


def test_a_refused_setting_is_dropped_and_remembered():
    bodies = []

    def handler(request: httpx.Request):
        body = json.loads(request.content)
        bodies.append(body)
        if "temperature" in body:
            return httpx.Response(400, json={"error": {"message": "temperature is deprecated for this model"}})
        return httpx.Response(200, json={"content": [{"type": "text", "text": "ok"}], "usage": {"input_tokens": 1, "output_tokens": 1}})

    p = AnthropicProvider("k", "https://example.test", client(handler))
    req = CompleteRequest(model="m", system="S", prompt="P", max_tokens=5, temperature=0)
    assert asyncio.run(p.complete(req)).text == "ok"
    assert asyncio.run(p.complete(req)).text == "ok"
    assert ["temperature" in b for b in bodies] == [True, False, False]


def test_an_error_is_a_provider_error():
    p = OpenAIProvider("openai", "k", "https://example.test/v1", client=client(lambda r: httpx.Response(401, text="bad key")))
    with pytest.raises(ProviderError) as e:
        asyncio.run(p.complete(CompleteRequest(model="m", system="S", prompt="P", max_tokens=5)))
    assert e.value.status == 401 and "openai answered 401: bad key" in str(e.value)


def test_anthropic_stream_with_a_tool():
    events = [
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12,"output_tokens":1}}}\n\n',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Let me "}}\r\n\r\n',
        ': keep-alive\n\n',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"show you."}}\n\n',
        'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","name":"show_me"}}\n\n',
        'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"goal\\":"}}\n\n',
        'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\\"add\\"}"}}\n\n',
        'data: {"type":"content_block_stop","index":1}\n\n',
        'data: {"type":"message_delta","usage":{"output_tokens":30}}\n\n',
    ]
    sent = []

    def handler(request):
        sent.append(json.loads(request.content))
        return sse(*events)

    p = AnthropicProvider("k", "https://example.test", client(handler))
    chunks = asyncio.run(collect(p.stream(StreamRequest(model="m", system="S", messages=[{"role": "user", "content": "how?"}], tools=[SHOW_ME]))))
    assert chunks == [
        {"type": "delta", "text": "Let me "},
        {"type": "delta", "text": "show you."},
        {"type": "tool", "name": "show_me", "input": {"goal": "add"}},
        {"type": "usage", "inputTokens": 12, "outputTokens": 30},
    ]
    assert sent[0]["tools"][0]["input_schema"] == SHOW_ME["schema"] and sent[0]["stream"] is True


def test_openai_stream_with_thinking_and_tool_calls():
    def chunk(delta, finish=None, usage=None):
        return "data: " + json.dumps({"choices": [{"delta": delta, "finish_reason": finish}] if delta is not None else [], **({"usage": usage} if usage else {})}) + "\n\n"

    events = [
        chunk({"content": "<thi"}),
        chunk({"content": "nk>hmm</think> Hi"}),
        chunk({"content": " there"}),
        chunk({"tool_calls": [{"index": 0, "function": {"name": "show_", "arguments": '{"go'}}]}),
        chunk({"tool_calls": [{"index": 0, "function": {"name": "me", "arguments": 'al":"x"}'}}]}, "tool_calls"),
        chunk(None, usage={"prompt_tokens": 7, "completion_tokens": 3}),
        "data: [DONE]\n\n",
    ]
    sent = []

    def handler(request):
        sent.append(json.loads(request.content))
        return sse(*events)

    p = OpenAIProvider("ollama", None, "http://localhost:11434/v1", client=client(handler))
    chunks = asyncio.run(collect(p.stream(StreamRequest(model="llama", system="S", messages=[{"role": "user", "content": "hi"}], tools=[SHOW_ME], max_tokens=99))))
    assert chunks == [
        {"type": "delta", "text": "Hi"},
        {"type": "delta", "text": " there"},
        {"type": "tool", "name": "show_me", "input": {"goal": "x"}},
        {"type": "usage", "inputTokens": 7, "outputTokens": 3},
    ]
    assert sent[0]["max_tokens"] == 99 and "authorization" not in sent[0]
    assert sent[0]["tools"][0]["function"]["name"] == "show_me"


def test_openai_complete_fields():
    sent = []

    def handler(request):
        sent.append((dict(request.headers), json.loads(request.content)))
        return httpx.Response(200, json={"choices": [{"message": {"content": "<think>x</think>\n{}"}}], "usage": {"prompt_tokens": 3, "completion_tokens": 4}})

    p = OpenAIProvider("openai", "sk", client=client(handler))
    c = asyncio.run(p.complete(CompleteRequest(model="gpt", system="S", prompt="P", max_tokens=10, temperature=0, effort="low", json=True)))
    headers, body = sent[0]
    assert c.text == "{}" and c.input_tokens == 3
    assert headers["authorization"] == "Bearer sk"
    assert body["max_completion_tokens"] == 10 and body["reasoning_effort"] == "low" and body["response_format"] == {"type": "json_object"}


def test_thinking():
    assert without_thinking("  <think>a\nb</think>\n answer") == "answer"
    assert without_thinking("<think>never closed") == ""
    f = thinking_filter()
    assert [f(t) for t in ["<", "think>", "x</think>", "A", "B"]] == ["", "", "", "A", "B"]
    g = thinking_filter()
    assert g("Hello") == "Hello"
