# klavoz-server (Python)

The Klavoz HTTP API for Python backends, without Node: an ASGI app that serves the same routes as
[`@klavoz/server`](../../packages/server), so the Klavoz browser SDK, the React and React Native packages and the Chrome
extension talk to it unchanged.

- `GET /health`
- `GET /v1/config` (public key)
- `POST /v1/tour/next`, `POST /v1/tour/finish` (public key)
- `GET /v1/tour/stats` (admin key)
- `POST /v1/chat` (public key; server-sent events)

It runs in FastAPI, Starlette, Litestar, Quart or any ASGI server (uvicorn, hypercorn, granian). Its one dependency is
`httpx`, for the model providers. Python 3.9 or newer.

## Install

```sh
pip install klavoz-server
```

## Minimal setup

On its own, with uvicorn:

```python
# klavoz_app.py
from klavoz_server import Keys, ProviderKey, Providers, create_app

app = create_app(
    knowledge={"app": {"name": "Acme CRM", "description": "A small CRM: contacts, deals and tasks, from the sidebar."}},
    providers=Providers(anthropic=ProviderKey(api_key="sk-ant-...")),
    keys=Keys(public=["pk_live_..."], admin=["ak_live_..."]),
    allowed_origins=["https://app.example.com"],
)
```

```sh
uvicorn klavoz_app:app --port 8787
```

In a FastAPI app, mount it next to your own routes ([examples/fastapi_app.py](examples/fastapi_app.py)):

```python
from fastapi import FastAPI
from klavoz_server import Keys, ProviderKey, Providers, create_app

app = FastAPI()
app.mount("/klavoz", create_app(
    knowledge=knowledge,                      # dict, e.g. json.load(open("klavoz.knowledge.json"))
    providers=Providers(anthropic=ProviderKey(api_key=os.environ["ANTHROPIC_API_KEY"])),
    keys=Keys(public=["pk_..."], admin=["ak_..."]),
))
```

The browser SDK then uses `https://your.server/klavoz` as its server address. Without any provider the app uses the
mock model (`mock/mock`), which needs no key: good for trying the SDK and for tests.

## Options

`create_app(**options)` and `KlavozApp(KlavozOptions(...))` take the same fields:

| Option | What |
|---|---|
| `knowledge` | What the app is: `{"app": {"name", "description"}, "goals": [{"id", "match", "hint", "doneWhen"}], "places": [...]}`, the same JSON as the Node server's config (`places` is the content of `klavoz.map.json`, not its path). |
| `providers` | `Providers(anthropic=ProviderKey(api_key, base_url=None), openai=ProviderKey(...), named={"gemini": ProviderKey(...)}, compatible=[CompatibleProvider(name, base_url, api_key=None)], mock=False, custom={})`. `named` takes the providers the Node server knows by name (gemini, azure, bedrock, mistral, groq, deepseek, xai, cohere, moonshot, qwen, zai, cerebras, together, fireworks, nvidia, huggingface, openrouter, vercel); azure and bedrock need `base_url`. `compatible` is any OpenAI-compatible server (Ollama, vLLM, LM Studio...). `custom` maps a model-id prefix to your own `Provider`. |
| `models` | Offered models: `[{"id": "provider/model", "label": "...", "price": {"input": 1, "output": 5}, "temperature": False}]`, price in USD per million tokens. Without it, Anthropic offers Claude Haiku, Sonnet and Opus 5.5; other providers need their models listed. |
| `default_model`, `tour_model` | The chat's default; the tour steps' default (a fast, cheap one: the first haiku when not set). |
| `keys` | `Keys(public=[...], admin=[...])`. No keys: everything is open (development). The key comes in `Authorization: Bearer <key>` or `?key=`. |
| `allowed_origins` | `"*"` (default) or a list of origins. Add `"chrome-extension://*"` while you use the Klavoz Chrome extension. |
| `limits` | `Limits(per_minute=300, per_day=5000, per_key_per_day=10000)`: model requests per client a minute and a day, and per public key a day; `0` turns one off, `False` turns them all off. Admin keys are not limited. |
| `trust_proxy` | Behind a reverse proxy: how many proxies to trust for `X-Forwarded-For` (`True` is 1). Without it the connection's address is used. |
| `user_data` | `(KlavozRequest) -> {"kind": ["name", ...]}` (sync or async): names from the signed-in user's own data, merged with the browser's, so a step can say "pick your order-api connection". `KlavozRequest` has `method`, `path`, `headers`, `client` and the ASGI `scope`. |
| `logger` | A `logging.Logger`; default `logging.getLogger("klavoz")`. One line per step and chat answer at INFO. |
| `base_path` | Route prefix when the app is not mounted under one (a mount's prefix is taken from `root_path` on its own). |

`app.config()` gives what `/v1/config` answers, and `app.stats_snapshot()` the tour stats.

### Your own provider

```python
from klavoz_server import Completion, Providers, create_app

class MyModel:
    name = "mine"

    async def complete(self, request):          # a tour step: request.system, request.prompt, request.model...
        text = await call_my_model(request.system, request.prompt)
        return Completion(text=text, input_tokens=None, output_tokens=None, model=request.model)

    async def stream(self, request):            # the chat: request.system, request.messages, request.tools
        async for piece in stream_my_model(request.system, request.messages):
            yield {"type": "delta", "text": piece}
        yield {"type": "usage", "inputTokens": None, "outputTokens": None}

app = create_app(providers=Providers(custom={"mine": MyModel()}), models=[{"id": "mine/v1", "label": "Mine"}])
```

A chat model that calls the `show_me` tool yields `{"type": "tool", "name": "show_me", "input": {"goal": "..."}}`.

## The same prompt as the Node server

The fixed prompt text and the `show_me` tool are not copied by hand: `packages/protocol/scripts/export-prompts.ts`
writes them to `adapters/shared/prompts.json` and to `src/klavoz_server/prompts.json`, which this package reads. The
functions that put a prompt together (`tour_instructions`, `tour_input`, `chat_instructions`, `parse_step`) are ported,
with JavaScript's string rules (UTF-16 lengths, its whitespace and word boundaries), and the tests check them byte for
byte against cases the TypeScript code wrote (`adapters/shared/golden`). The request checks, the server's answers and
the mock model are checked the same way against `@klavoz/server`.

After changing the prompt or the server:

```sh
pnpm --filter @klavoz/protocol export-prompts
pnpm --filter @klavoz/server export-golden
```

## What differs from the Node server

- **No replay.** The Node server can show steps that already led other users to a goal again without calling the model
  (`replay`); this port always asks the model. A request's `version` is accepted and ignored.
- **No store.** Limits and stats live in memory, per process: several workers or instances each count for themselves,
  and a restart starts afresh. There is no file or Redis store and no `statsFile`.
- **No CLI, config file or environment variables.** You build the options in code; read `klavoz.config.json`, the map
  and your keys yourself. There is no `klavoz-server check` and no Docker image.
- **`user_data`** gets a `KlavozRequest` instead of a fetch `Request`.
- **`HEAD`** answers with headers only (the Node handler returns the body too; servers drop it anyway).
- The chat stops the model call when the client disconnects, as the Node server does; the step call has the same 60 s
  timeout.

## Tests

```sh
pip install -e ".[test]" fastapi   # fastapi only for the mount tests
pytest
```

The tests use the mock model and fake HTTP transports: no network, no keys.

## License

Apache-2.0
