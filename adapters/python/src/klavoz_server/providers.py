"""Model providers: Anthropic Messages and OpenAI Chat Completions (and every server that speaks it), over httpx.

Port of packages/server/src/providers (anthropic.ts, openai.ts, presets.ts, types.ts). A provider of your own only needs
`name`, `complete()` and `stream()`; see the Provider protocol.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Callable, Optional, Protocol

import httpx

from ._js import B, WS, js_slice, js_trim_start, json_parse

# ---- the provider contract ----


@dataclass
class CompleteRequest:
    #: The provider's own model name (without the provider prefix).
    model: str
    system: str
    prompt: str
    max_tokens: int
    temperature: Optional[float] = None
    #: How much a thinking model should think: low, medium or high.
    effort: Optional[str] = None
    #: Ask for a JSON object answer where the provider supports it.
    json: bool = False
    #: Seconds before the call is given up.
    timeout: Optional[float] = None
    #: The structured tour request behind the prompt, for providers that read it (the mock).
    tour: Optional[dict[str, Any]] = None
    knowledge: Optional[dict[str, Any]] = None


@dataclass
class Completion:
    text: str
    #: Every token the model read, also from the provider's prompt cache.
    input_tokens: Optional[float]
    output_tokens: Optional[float]
    model: str
    #: What they cost, counted in tokens at the normal price; input_tokens when None.
    billed_input_tokens: Optional[float] = None


@dataclass
class StreamRequest:
    model: str
    system: str
    #: [{"role": "user" | "assistant", "content": str}]
    messages: list[dict[str, str]]
    #: The show_me tool, as {"name", "description", "schema"}; empty when tours are off.
    tools: list[dict[str, Any]] = field(default_factory=list)
    temperature: Optional[float] = None
    max_tokens: Optional[int] = None


class Provider(Protocol):
    """A model provider: one call for a tour step, one streamed call for the chat.

    stream() yields dicts: {"type": "delta", "text"}, {"type": "tool", "name", "input"} and, last,
    {"type": "usage", "inputTokens", "outputTokens"}.
    """

    name: str

    async def complete(self, request: CompleteRequest) -> Completion: ...

    def stream(self, request: StreamRequest) -> AsyncIterator[dict[str, Any]]: ...


class ProviderError(Exception):
    """A provider call that failed; status is the upstream HTTP status when there was one."""

    def __init__(self, message: str, status: Optional[int] = None) -> None:
        super().__init__(message)
        self.status = status


# ---- helpers ----


def _num(v: Any) -> Optional[float]:
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and v not in (float("inf"), float("-inf")) else None


def _tool_input(text: str) -> dict[str, Any]:
    try:
        v = json_parse(text.strip() or "{}")
    except ValueError:
        return {}
    return v if isinstance(v, dict) else {}


_THINK = re.compile(f"^[{WS}]*<think>[\\s\\S]*?(</think>[{WS}]*|\\Z)")


def without_thinking(text: str) -> str:
    """The answer without the reasoning some open models write in front of it as <think>...</think>."""
    return _THINK.sub("", text, count=1)


def thinking_filter() -> Callable[[str], str]:
    """The same for a stream: holds the text back while it can still be reasoning."""
    held = ""
    passed = False

    def visible(text: str) -> str:
        nonlocal held, passed
        if passed:
            return text
        held += text
        start = js_trim_start(held)
        if ("</think>" not in start) if start.startswith("<think>") else "<think>".startswith(start):
            return ""
        passed = True
        return without_thinking(held)

    return visible


async def _read_sse(response: httpx.Response) -> AsyncIterator[str]:
    """The data of each server-sent event."""
    buffer = ""
    data: list[str] = []

    def line(raw: str) -> Optional[str]:
        nonlocal data
        text = raw[:-1] if raw.endswith("\r") else raw
        if text == "":
            out = "\n".join(data) if data else None
            data = []
            return out
        if text.startswith(":"):
            return None
        name, _, value = text.partition(":")
        if value.startswith(" "):
            value = value[1:]
        if name == "data":
            data.append(value)
        return None

    async for chunk in response.aiter_text():
        buffer += chunk
        while "\n" in buffer:
            raw, buffer = buffer.split("\n", 1)
            event = line(raw)
            if event is not None:
                yield event
    for raw in ([buffer] if buffer else []) + [""]:
        event = line(raw)
        if event is not None:
            yield event


#: Settings some models refuse, and how their error names them.
_OPTIONAL: list[tuple[str, re.Pattern[str]]] = [
    ("temperature", re.compile("temperature", re.I)),
    ("output_config", re.compile("output_config|effort", re.I)),
    ("reasoning_effort", re.compile("reasoning_effort|effort", re.I)),
    ("response_format", re.compile("response_format|json_object|json mode", re.I)),
    ("stream_options", re.compile("stream_options", re.I)),
    # A model without tools still answers; it just cannot start a tour from the chat.
    (
        "tools",
        re.compile(
            f"(tools?|function calling){B}.*(not|n't|un)[{WS}]?[A-Za-z0-9_]*[{WS}]?support|(not|n't|un)[{WS}]?support[A-Za-z0-9_]*.*(tools?{B}|function calling)",
            re.I,
        ),
    ),
]
_LENGTH = ("max_tokens", "max_completion_tokens")
_LENGTH_REFUSED = re.compile(f"max_completion_tokens|max_tokens.*(not|un)[{WS}]?(support|known|recogni|expected)", re.I)


class _AdaptivePost:
    """POSTs JSON; a 400 or 422 that names a setting the model refuses is sent again without it, and remembered."""

    def __init__(self, provider: str, url: Callable[[], str], headers: Callable[[], dict[str, str]], client: Optional[httpx.AsyncClient]) -> None:
        self.provider = provider
        self.url = url
        self.headers = headers
        self.refused: dict[str, set[str]] = {}
        self._client = client

    @property
    def client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient()
        return self._client

    async def _send(self, body: dict[str, Any], stream: bool, timeout: Optional[float]) -> httpx.Response:
        request = self.client.build_request(
            "POST",
            self.url(),
            headers={"content-type": "application/json", **self.headers()},
            content=json.dumps(body, ensure_ascii=False).encode("utf-8"),
            timeout=httpx.Timeout(timeout) if timeout else httpx.Timeout(None, connect=30.0),
        )
        try:
            response = await self.client.send(request, stream=stream)
        except httpx.HTTPError as e:
            raise ProviderError(f"{self.provider}: {e}") from e
        if not response.is_success:
            try:
                await response.aread()
                detail = js_slice(response.text, 300)
            except Exception:  # noqa: BLE001
                detail = ""
            finally:
                await response.aclose()
            raise ProviderError(f"{self.provider} answered {response.status_code}{': ' + detail if detail else ''}", response.status_code)
        return response

    async def __call__(self, body: dict[str, Any], stream: bool = False, timeout: Optional[float] = None) -> httpx.Response:
        model = str(body.get("model"))
        known = self.refused.get(model, set())
        send = dict(body)

        def swap_length() -> None:
            source = next((f for f in _LENGTH if f in send), None)
            if not source:
                return
            send[_LENGTH[1] if source == _LENGTH[0] else _LENGTH[0]] = send.pop(source)

        for f in known:
            if f == "length":
                swap_length()
            else:
                send.pop(f, None)
        while True:
            try:
                return await self._send(send, stream, timeout)
            except ProviderError as e:
                if e.status not in (400, 422):
                    raise
                message = str(e)
                found = next((f for f, named in _OPTIONAL if f in send and named.search(message)), None)
                if found:
                    send.pop(found)
                elif "length" not in known and "messages" in send and _LENGTH_REFUSED.search(message):
                    found = "length"
                    swap_length()
                else:
                    raise
                known.add(found)
                self.refused[model] = known


def _trim_slash(url: str) -> str:
    return url.rstrip("/")


# ---- Anthropic ----


class AnthropicProvider:
    """Anthropic Messages API."""

    def __init__(self, api_key: str, base_url: Optional[str] = None, client: Optional[httpx.AsyncClient] = None) -> None:
        self.name = "anthropic"
        base = _trim_slash(base_url or "https://api.anthropic.com")
        self._post = _AdaptivePost("anthropic", lambda: f"{base}/v1/messages", lambda: {"x-api-key": api_key, "anthropic-version": "2023-06-01"}, client)

    async def complete(self, request: CompleteRequest) -> Completion:
        body: dict[str, Any] = {
            "model": request.model,
            "max_tokens": request.max_tokens,
            # The instructions are the same for every step: cached, they cost a tenth from the second call on.
            "system": [{"type": "text", "text": request.system, "cache_control": {"type": "ephemeral"}}],
            "messages": [{"role": "user", "content": request.prompt}],
        }
        if request.temperature is not None:
            body["temperature"] = request.temperature
        if request.effort:
            body["output_config"] = {"effort": request.effort}
        response = await self._post(body, timeout=request.timeout)
        answer = response.json()
        text = "".join(b.get("text") or "" for b in answer.get("content") or [] if b.get("type") == "text")
        usage = answer.get("usage") or {}
        fresh = _num(usage.get("input_tokens"))
        read = _num(usage.get("cache_read_input_tokens")) or 0
        written = _num(usage.get("cache_creation_input_tokens")) or 0
        return Completion(
            text=text,
            input_tokens=None if fresh is None else fresh + read + written,
            # Some models read the cache for less than a tenth; this is the most it costs.
            billed_input_tokens=fresh + read * 0.1 + written * 1.25 if fresh is not None and (read or written) else None,
            output_tokens=_num(usage.get("output_tokens")),
            model=answer.get("model") or request.model,
        )

    async def stream(self, request: StreamRequest) -> AsyncIterator[dict[str, Any]]:
        body: dict[str, Any] = {
            "model": request.model,
            "max_tokens": request.max_tokens or 1024,
            "system": request.system,
            "messages": [{"role": m["role"], "content": m["content"]} for m in request.messages],
            "stream": True,
        }
        if request.temperature is not None:
            body["temperature"] = request.temperature
        if request.tools:
            body["tools"] = [{"name": t["name"], "description": t["description"], "input_schema": t["schema"]} for t in request.tools]
        response = await self._post(body, stream=True)
        input_tokens: Optional[float] = None
        output_tokens: Optional[float] = None
        tools: dict[Any, dict[str, str]] = {}
        try:
            async for data in _read_sse(response):
                try:
                    e = json_parse(data)
                except ValueError:
                    continue
                if not isinstance(e, dict):
                    continue
                kind = e.get("type")
                if kind == "message_start":
                    usage = (e.get("message") or {}).get("usage") or {}
                    input_tokens = _num(usage.get("input_tokens")) if _num(usage.get("input_tokens")) is not None else input_tokens
                    output_tokens = _num(usage.get("output_tokens")) if _num(usage.get("output_tokens")) is not None else output_tokens
                elif kind == "content_block_start":
                    block = e.get("content_block") or {}
                    if block.get("type") == "tool_use":
                        tools[e.get("index")] = {"name": str(block.get("name") or ""), "json": ""}
                elif kind == "content_block_delta":
                    delta = e.get("delta") or {}
                    if delta.get("type") == "text_delta" and delta.get("text"):
                        yield {"type": "delta", "text": str(delta["text"])}
                    elif delta.get("type") == "input_json_delta" and e.get("index") in tools:
                        tools[e.get("index")]["json"] += str(delta.get("partial_json") or "")
                elif kind == "content_block_stop":
                    tool = tools.pop(e.get("index"), None)
                    if tool:
                        yield {"type": "tool", "name": tool["name"], "input": _tool_input(tool["json"])}
                elif kind == "message_delta":
                    usage = e.get("usage") or {}
                    if _num(usage.get("input_tokens")) is not None:
                        input_tokens = _num(usage.get("input_tokens"))
                    if _num(usage.get("output_tokens")) is not None:
                        output_tokens = _num(usage.get("output_tokens"))
                    if (e.get("delta") or {}).get("stop_reason") == "refusal":
                        raise ProviderError("anthropic: the model declined to answer")
                elif kind == "error":
                    raise ProviderError(f"anthropic: {(e.get('error') or {}).get('message') or 'stream error'}")
        finally:
            await response.aclose()
        yield {"type": "usage", "inputTokens": input_tokens, "outputTokens": output_tokens}


# ---- OpenAI and compatible servers ----


def _text_of(content: Any) -> str:
    """Message content is a string, or parts of which only the text ones are the answer."""
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    return "".join(p["text"] if isinstance(p, dict) and p.get("type") == "text" and isinstance(p.get("text"), str) else "" for p in content)


class OpenAIProvider:
    """OpenAI Chat Completions, and any server that speaks it (Ollama, vLLM, LM Studio, OpenRouter...)."""

    def __init__(
        self,
        name: str = "openai",
        api_key: Optional[str] = None,
        base_url: Optional[str] = None,
        max_tokens_field: Optional[str] = None,
        effort: Optional[bool] = None,
        key_header: Optional[str] = None,
        client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        self.name = name
        base = _trim_slash(base_url or "https://api.openai.com/v1")
        self._max_field = max_tokens_field or ("max_completion_tokens" if name == "openai" else "max_tokens")
        self._effort = effort if effort is not None else name == "openai"

        def headers() -> dict[str, str]:
            if not api_key:
                return {}
            return {key_header: api_key} if key_header else {"authorization": f"Bearer {api_key}"}

        self._post = _AdaptivePost(name, lambda: f"{base}/chat/completions", headers, client)

    async def complete(self, request: CompleteRequest) -> Completion:
        body: dict[str, Any] = {
            "model": request.model,
            "messages": [{"role": "system", "content": request.system}, {"role": "user", "content": request.prompt}],
            self._max_field: request.max_tokens,
        }
        if request.temperature is not None:
            body["temperature"] = request.temperature
        # Only where it is known: a compatible server may ignore an unknown field or refuse it in its own words.
        if request.effort and self._effort:
            body["reasoning_effort"] = request.effort
        if request.json:
            body["response_format"] = {"type": "json_object"}
        response = await self._post(body, timeout=request.timeout)
        answer = response.json()
        choices = answer.get("choices") or [{}]
        usage = answer.get("usage") or {}
        return Completion(
            text=without_thinking(_text_of(((choices[0] or {}).get("message") or {}).get("content"))),
            input_tokens=_num(usage.get("prompt_tokens")),
            output_tokens=_num(usage.get("completion_tokens")),
            model=answer.get("model") or request.model,
        )

    async def stream(self, request: StreamRequest) -> AsyncIterator[dict[str, Any]]:
        body: dict[str, Any] = {
            "model": request.model,
            "messages": [{"role": "system", "content": request.system}] + [{"role": m["role"], "content": m["content"]} for m in request.messages],
            "stream": True,
            "stream_options": {"include_usage": True},
            self._max_field: request.max_tokens or 1024,
        }
        if request.temperature is not None:
            body["temperature"] = request.temperature
        if request.tools:
            body["tools"] = [{"type": "function", "function": {"name": t["name"], "description": t["description"], "parameters": t["schema"]}} for t in request.tools]
        response = await self._post(body, stream=True)
        input_tokens: Optional[float] = None
        output_tokens: Optional[float] = None
        calls: dict[int, dict[str, str]] = {}
        visible = thinking_filter()

        def flush() -> list[dict[str, Any]]:
            out = [{"type": "tool", "name": c["name"], "input": _tool_input(c["args"])} for _, c in sorted(calls.items()) if c["name"]]
            calls.clear()
            return out

        try:
            async for data in _read_sse(response):
                if data.strip() == "[DONE]":
                    break
                try:
                    chunk = json_parse(data)
                except ValueError:
                    continue
                if not isinstance(chunk, dict):
                    continue
                if chunk.get("error"):
                    error = chunk["error"]
                    raise ProviderError(f"{self.name}: {(error.get('message') if isinstance(error, dict) else None) or 'stream error'}")
                usage = chunk.get("usage")
                if isinstance(usage, dict):
                    if _num(usage.get("prompt_tokens")) is not None:
                        input_tokens = _num(usage.get("prompt_tokens"))
                    if _num(usage.get("completion_tokens")) is not None:
                        output_tokens = _num(usage.get("completion_tokens"))
                choices = chunk.get("choices") or []
                choice = choices[0] if choices else None
                if not choice:
                    continue
                delta = choice.get("delta") or {}
                text = visible(_text_of(delta.get("content")))
                if text:
                    yield {"type": "delta", "text": text}
                for call in delta.get("tool_calls") if isinstance(delta.get("tool_calls"), list) else []:
                    index = call.get("index") if isinstance(call.get("index"), int) else 0
                    entry = calls.setdefault(index, {"name": "", "args": ""})
                    fn = call.get("function") or {}
                    if fn.get("name"):
                        entry["name"] += str(fn["name"])
                    if fn.get("arguments"):
                        entry["args"] += str(fn["arguments"])
                if choice.get("finish_reason"):
                    for c in flush():
                        yield c
        finally:
            await response.aclose()
        for c in flush():
            yield c
        yield {"type": "usage", "inputTokens": input_tokens, "outputTokens": output_tokens}


#: Providers known by name: their OpenAI-compatible address (None: the customer's own, which has to be given).
PRESETS: dict[str, dict[str, Any]] = {
    "openai": {"base_url": "https://api.openai.com/v1", "max_tokens_field": "max_completion_tokens", "effort": True},
    "gemini": {"base_url": "https://generativelanguage.googleapis.com/v1beta/openai", "effort": True},
    "azure": {"base_url": None, "max_tokens_field": "max_completion_tokens", "effort": True, "key_header": "api-key"},
    "bedrock": {"base_url": None},
    "mistral": {"base_url": "https://api.mistral.ai/v1"},
    "groq": {"base_url": "https://api.groq.com/openai/v1"},
    "deepseek": {"base_url": "https://api.deepseek.com/v1"},
    "xai": {"base_url": "https://api.x.ai/v1"},
    "cohere": {"base_url": "https://api.cohere.ai/compatibility/v1"},
    "moonshot": {"base_url": "https://api.moonshot.ai/v1"},
    "qwen": {"base_url": "https://dashscope-intl.aliyuncs.com/compatible-mode/v1"},
    "zai": {"base_url": "https://api.z.ai/api/paas/v4"},
    "cerebras": {"base_url": "https://api.cerebras.ai/v1"},
    "together": {"base_url": "https://api.together.xyz/v1"},
    "fireworks": {"base_url": "https://api.fireworks.ai/inference/v1"},
    "nvidia": {"base_url": "https://integrate.api.nvidia.com/v1"},
    "huggingface": {"base_url": "https://router.huggingface.co/v1"},
    "openrouter": {"base_url": "https://openrouter.ai/api/v1"},
    "vercel": {"base_url": "https://ai-gateway.vercel.sh/v1"},
}
