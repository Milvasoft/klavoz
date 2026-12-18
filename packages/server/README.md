# @klavoz/server

The Klavoz server: writes in-app tour steps live with a model, one step at a time, from the screen the user is on, and
runs the built-in chat (which can start a tour through the `show_me` tool). Anthropic, OpenAI, any OpenAI-compatible
server (Ollama, vLLM, LM Studio, OpenRouter) or a mock model that needs no key. No SDKs, no runtime dependencies besides
`@klavoz/protocol`.

## Quick start

```sh
npx @klavoz/server                         # mock model, http://localhost:8787
ANTHROPIC_API_KEY=sk-ant-... npx @klavoz/server --config klavoz.config.json --port 8787
```

Routes: `GET /v1/config`, `POST /v1/tour/next`, `POST /v1/tour/finish`, `GET /v1/tour/stats` (admin key),
`POST /v1/chat` (server-sent events), `GET /health`. The contract is in `@klavoz/protocol` and `docs/PLAN.md`.

## Config

`klavoz.config.json` (see `klavoz.config.example.json`):

| Field | What |
|---|---|
| `app`, `goals` | What the app is and how to reach common goals (`match` words, `hint`, `doneWhen`). |
| `places` | The app's map, or the path of its file (`"./klavoz.map.json"`): what is on other pages, in tabs and menus. See [the map](../../docs/integration.md#the-map-what-is-not-on-the-screen); `klavoz-server check` compares it with the code. |
| `models` | Offered models, ids `provider/model`, with an optional `price: { input, output }` in USD per million tokens. No price, no cost. `temperature: false` hides the chat's temperature setting for a model without one (set for the Claude 5.5 models). |
| `defaultModel`, `tourModel` | Chat default; tour default (a fast one: the first haiku when not set). |
| `keys` | `{ public: [...], admin: [...] }`. None: everything is open (development). |
| `allowedOrigins` | `"*"` (default) or a list of origins. Add `"chrome-extension://*"` while you use the Klavoz Chrome extension. |
| `limits`, `trustProxy` | Request limits and the number of reverse proxies in front; see [Limits](#limits). |
| `basePath`, `statsFile` | Route prefix; JSON file that keeps the tour stats across restarts. |

Environment: `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `KLAVOZ_COMPATIBLE_URL`
(+ `KLAVOZ_COMPATIBLE_NAME`, default `ollama`, and `KLAVOZ_COMPATIBLE_KEY`), `KLAVOZ_PUBLIC_KEYS`, `KLAVOZ_ADMIN_KEYS`
(comma separated), `KLAVOZ_MOCK=1`, `KLAVOZ_PORT` (default 8787), `KLAVOZ_HOST`, `KLAVOZ_STATS_FILE`,
`KLAVOZ_LIMIT_PER_MINUTE`, `KLAVOZ_LIMIT_PER_DAY`, `KLAVOZ_LIMIT_PER_KEY_PER_DAY`, `KLAVOZ_TRUST_PROXY`.

Without `models`, Anthropic offers `anthropic/claude-haiku-5-5`, `claude-sonnet-5-5` and `claude-opus-5-5`. OpenAI and
compatible servers need their models listed (`openai/<model>`, `ollama/llama3.1:8b`).

## In your own server

`createKlavozServer(options)` returns `{ fetch, stats, config, flush }`; `fetch` is a standard
`(Request) => Promise<Response>` handler.

```ts
import { createKlavozServer } from '@klavoz/server'

const klavoz = createKlavozServer({
  knowledge: { app: { name: 'Acme CRM', description: '...' }, goals: [/* ... */] },
  providers: { anthropic: { apiKey: process.env.ANTHROPIC_API_KEY! } },
  keys: { public: [process.env.KLAVOZ_PUBLIC_KEY!], admin: [process.env.KLAVOZ_ADMIN_KEY!] },
  basePath: '/klavoz',
  // Names from the signed-in user's data, so a step can say "pick your order-api connection".
  userData: async request => ({ connections: await connectionNamesFor(request) })
})
```

Express / node:http:

```ts
import { toNodeHandler, serve } from '@klavoz/server/node'
app.use('/klavoz', toNodeHandler(klavoz))   // basePath '/klavoz'; works before or after express.json()
// or standalone: await serve(klavoz, { port: 8787 })
```

Next.js route handler (`app/klavoz/[...path]/route.ts`, basePath `/klavoz`):

```ts
export const GET = (req: Request) => klavoz.fetch(req)
export const POST = GET
export const OPTIONS = GET
```

Hono / Bun / Deno:

```ts
app.all('/klavoz/*', c => klavoz.fetch(c.req.raw))   // Hono
// Bun and Deno: see Limits below, to pass the client's address
```

Other providers: pass `providers: { custom: { name: provider } }` with your own `KlavozProvider`
(`complete` and `stream`) and list its models as `name/<model>`.

## Keys

A public key (`Authorization: Bearer pk_...`, or `?key=pk_...` for `navigator.sendBeacon`) allows config, tour and
chat calls; it is fine in a browser, so limit it with `allowedOrigins`. An admin key also reads `/v1/tour/stats`.
Keep admin keys on the server.

## Limits

Anyone can copy a public key out of the browser, so the requests that call a model (`/v1/tour/next` and `/v1/chat`) are
limited by default. Past a limit the server answers 429 with `Retry-After`. Admin keys are not limited.

| `limits` | Default | What it bounds |
|---|---|---|
| `perMinute` | 60 | One client (IP address; an IPv6 /64) in a minute. |
| `perDay` | 1000 | One client in a day. |
| `perKeyPerDay` | 10000 | One public key in a day, from everyone together. The cap on your model bill: set it to what you expect. |

0 turns one off, `limits: false` all of them. An office behind one address shares the client limits. Counters are in
memory: a restart clears them, and several instances each count on their own.

**Behind a reverse proxy** set `trustProxy: 1` (or the number of proxies), otherwise every user has the proxy's address
and shares one limit. Leave it unset when clients reach the server directly, or they could make up an address.
`toNodeHandler` and `serve` pass the connection's address themselves; on other platforms pass it, or only the key's
limit applies:

```ts
Bun.serve({ fetch: (req, server) => klavoz.fetch(req, { ip: server.requestIP(req)?.address }) })
Deno.serve((req, info) => klavoz.fetch(req, { ip: info.remoteAddr.hostname }))
```

## Docker

```sh
docker build -f packages/server/Dockerfile -t klavoz-server .      # from the repository root
docker run -p 8787:8787 -e ANTHROPIC_API_KEY=sk-ant-... \
  -v "$PWD/klavoz.config.json:/app/klavoz.config.json:ro" klavoz-server
```

Every tour step logs one line (screen and model ms, elements, tokens, cost, target); stats are kept per screen-reading
mode (`tagged`, `untagged`).
