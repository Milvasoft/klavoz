# @klavoz/server

The Klavoz server: writes in-app tour steps live with a model, one step at a time, from the screen the user is on, and
runs the built-in chat (which can start a tour through the `show_me` tool). It works with
Anthropic, OpenAI, Gemini and [every other common provider](#models-and-providers), local models, or a mock that needs no key. No SDKs, no runtime dependencies besides
`@klavoz/protocol`.

## Quick start

```sh
npx @klavoz/server                         # mock model, http://localhost:8787
ANTHROPIC_API_KEY=sk-ant-... npx @klavoz/server --config klavoz.config.json --port 8787
GEMINI_API_KEY=... KLAVOZ_MODELS=gemini/<model> npx @klavoz/server
```

Routes: `GET /v1/config`, `POST /v1/tour/next`, `POST /v1/tour/finish`, `GET /v1/tour/stats` (admin key),
`POST /v1/chat` (server-sent events), `GET /health`. The contract is in `@klavoz/protocol` and [docs/PLAN.md](https://github.com/Milvasoft/klavoz/blob/master/docs/PLAN.md).

## Config

`klavoz.config.json` (see `klavoz.config.example.json`):

| Field | What |
|---|---|
| `app`, `goals` | What the app is and how to reach common goals (`match` words, `hint`, `doneWhen`). |
| `places` | The app's map, or the path of its file (`"./klavoz.map.json"`): what is on other pages, in tabs and menus. See [the map](https://github.com/Milvasoft/klavoz/blob/master/docs/integration.md#the-map-what-is-not-on-the-screen); `klavoz-server check` compares it with the code. |
| `models` | Offered models, ids `provider/model`, with an optional `price: { input, output }` in USD per million tokens. No price, no cost. `temperature: false` hides the chat's temperature setting for a model without one (set for the Claude 5.5 models). |
| `defaultModel`, `tourModel` | Chat default; tour default (a fast one: the first haiku when not set). |
| `compatible` | OpenAI-compatible servers: `[{ name, baseUrl, apiKeyEnv }]`; `apiKeyEnv` names the environment variable with the key. |
| `keys` | `{ public: [...], admin: [...] }`. None: everything is open (development). |
| `allowedOrigins` | `"*"` (default) or a list of origins. Add `"chrome-extension://*"` while you use the Klavoz Chrome extension. |
| `limits`, `trustProxy` | Request limits and the number of reverse proxies in front; see [Limits](#limits). |
| `replay` | Shows steps that already led others there again, without the model: `{ minTours, maxAgeDays }`, or `false`; see [Cost](#cost). |
| `store` | Where learned steps, limits and stats are kept: `"memory"`, a file or Redis; see [Store](#store). |
| `goalLog` | Keeps each question with how its tours ended, for [Questions nobody answered](#questions-nobody-answered); `false` turns it off. |
| `handoffWebhook` | Where "Write to support" goes; see [Handoff](#handoff-to-support). |
| `basePath`, `statsFile` | Route prefix; JSON file for the tour stats alone, whatever the `store`. |

Environment: the keys [below](#models-and-providers), `KLAVOZ_MODELS`, `KLAVOZ_TOUR_MODEL`, `KLAVOZ_PUBLIC_KEYS`, `KLAVOZ_ADMIN_KEYS`
(comma separated), `KLAVOZ_MOCK=1`, `KLAVOZ_PORT` (default 8787), `KLAVOZ_HOST`, `KLAVOZ_STATS_FILE`,
`KLAVOZ_REPLAY=0`, `KLAVOZ_STORE_FILE`, `KLAVOZ_REDIS_URL`, `KLAVOZ_REDIS_PREFIX`, `KLAVOZ_LIMIT_PER_MINUTE`, `KLAVOZ_LIMIT_PER_DAY`, `KLAVOZ_LIMIT_PER_KEY_PER_DAY`, `KLAVOZ_TRUST_PROXY`,
`KLAVOZ_GOAL_LOG=0`, `KLAVOZ_HANDOFF_WEBHOOK`.

## Models and providers

Set the key of one or more providers and name the models to offer as `<provider>/<model>`, in `models` or in
`KLAVOZ_MODELS` (comma separated; the first one is the chat's default). `KLAVOZ_TOUR_MODEL` picks the model that writes
the steps: take a small, fast one.

| Provider | Key | | Provider | Key |
|---|---|---|---|---|
| `anthropic` | `ANTHROPIC_API_KEY` | | `zai` (GLM) | `ZAI_API_KEY` |
| `openai` | `OPENAI_API_KEY` | | `cerebras` | `CEREBRAS_API_KEY` |
| `gemini` | `GEMINI_API_KEY` | | `together` | `TOGETHER_API_KEY` |
| `azure` | `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_ENDPOINT` | | `fireworks` | `FIREWORKS_API_KEY` |
| `bedrock` | `AWS_BEARER_TOKEN_BEDROCK`, `AWS_REGION` | | `nvidia` | `NVIDIA_API_KEY` |
| `mistral` | `MISTRAL_API_KEY` | | `huggingface` | `HF_TOKEN` |
| `groq` | `GROQ_API_KEY` | | `openrouter` | `OPENROUTER_API_KEY` |
| `deepseek` | `DEEPSEEK_API_KEY` | | `vercel` (AI Gateway) | `AI_GATEWAY_API_KEY` |
| `xai` | `XAI_API_KEY` | | `cohere` | `COHERE_API_KEY` |
| `moonshot` (Kimi) | `MOONSHOT_API_KEY` | | `qwen` | `DASHSCOPE_API_KEY` |

`<NAME>_BASE_URL` changes a provider's address. Anthropic needs no model list: it offers Claude Haiku, Sonnet and
Opus 5.5. A setting that a model refuses (temperature, JSON mode, tools...) is left out on its own. A model without tools
answers in the chat but cannot start a tour from it; the "Show me" button still can.

A local or other OpenAI-compatible server:

```sh
KLAVOZ_COMPATIBLE_URL=http://localhost:11434/v1 KLAVOZ_MODELS=ollama/<model> npx @klavoz/server
```

`KLAVOZ_COMPATIBLE_NAME` (default `ollama`) and `KLAVOZ_COMPATIBLE_KEY` name it and give its key; for several, use
`compatible` in the config.

The chat is a guide to your app, not a general assistant: it turns down anything else. It knows the app from `app`,
`goals` and `places`.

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

In code the keys go in `providers` by the same names (`{ gemini: { apiKey }, azure: { apiKey, baseUrl } }`), or use
`providersFromEnv(process.env)`. Any other API: pass `providers: { custom: { name: provider } }` with your own `KlavozProvider`
(`complete` and `stream`) and list its models as `name/<model>`.

## Keys

A public key (`Authorization: Bearer pk_...`, or `?key=pk_...` for `navigator.sendBeacon`) allows config, tour and
chat calls; it is fine in a browser, so limit it with `allowedOrigins`. An admin key also reads `/v1/tour/stats` and
`/v1/tour/goals`.
Keep admin keys on the server.

## Limits

Anyone can copy a public key out of the browser, so the requests that call a model (`/v1/tour/next` and `/v1/chat`) are
limited by default. Past a limit the server answers 429 with `Retry-After`. Admin keys are not limited.

| `limits` | Default | What it bounds |
|---|---|---|
| `perMinute` | 300 | One client (IP address; an IPv6 /64) in a minute. |
| `perDay` | 5000 | One client in a day. |
| `perKeyPerDay` | 10000 | One public key in a day, from everyone together. The cap on your model bill: set it to what you expect. |

0 turns one off, `limits: false` all of them. An office behind one address shares the client limits, and
a tour takes about 12 requests a minute per person. Requests from the machine itself (localhost) count only for the key. Counters are in
memory unless you choose another [store](#store): a restart clears them, and several instances each count on their own.

**Behind a reverse proxy** set `trustProxy: 1` (or the number of proxies), otherwise every user has the proxy's address
and shares one limit. Leave it unset when clients reach the server directly, or they could make up an address.
`toNodeHandler` and `serve` pass the connection's address themselves; on other platforms pass it, or only the key's
limit applies:

```ts
Bun.serve({ fetch: (req, server) => klavoz.fetch(req, { ip: server.requestIP(req)?.address }) })
Deno.serve((req, info) => klavoz.fetch(req, { ip: info.remoteAddr.hostname }))
```

## Cost

Two things keep the model bill down.

**Prompt cache.** The instructions of a step (the rules, your app and its map) are the same every time. With Anthropic they
are sent with a cache mark, so a repeated call pays a tenth or less for that part. Other providers are called as before; many cache
on their own, and the `cost` shown does not include their discount.

**Replay.** Many users ask the same thing. Once `minTours` (default 2) tours that reached their goal took the same step, the
next user who asks the same on the same screen gets that step at once, without the model. It is not a script:

- It works only when the app names its version (`appVersion` in `createKlavoz`). A new version starts with nothing
  kept, so a tour never follows an old screen. The last three versions are kept side by side, for users who have not updated.
- Every step is checked against the screen the user is on: the page, dialogs, messages, what is filled in or chosen, and
  that the element is there exactly once. If anything differs, the model writes that step, and the tour goes on from there.
- When the user skips a step or leaves the path, the model takes over. A step that users keep leaving is forgotten.
- A question in other words, or in another language, is compared with the known ones by the model, once per wording.
- A text with words from one user's own screen, question or data is shown only to users who have the same words.
- Steps are written anew after `maxAgeDays` (default 30). By default a restart clears them, and several instances each learn on
  their own; a [store](#store) changes that.

Replayed steps have `metrics.replayed`, and `/v1/tour/stats` counts them in `replayed`.

## Store

Where the server keeps the steps it learned to repeat, the counters of the limits and the tour stats. All three are optional ways to run
it; without a setting it is memory.

| `store` | Environment | After a restart | Several servers |
|---|---|---|---|
| `"memory"` (default) | | starts afresh | each on its own |
| `{ "file": "klavoz.data.json" }` | `KLAVOZ_STORE_FILE` | goes on | not possible: one file per server |
| `{ "redis": "redis://..." }` | `KLAVOZ_REDIS_URL` | goes on | share everything, also a tour whose steps reach different servers |

**File.** Written a second after a change and at exit. The daily total of each key is in it; counters of clients are not, so no IP address is
written.

**Redis** (tested with 7; its commands are all in 5 and newer): `redis://:password@host:6379/0`, or `rediss://` for TLS. Put an address with a password in
the environment, not in the config file. `prefix` (default `klavoz:`) keeps apps apart that share one Redis: give each app its
own. Everything but the stats expires by itself. While Redis does not answer, tours go on: the model writes every step, and each server
counts the limits for itself. Nothing is installed for it. For a cluster or sentinel, or a client you already have, pass a function in your
own server:

```ts
createKlavozServer({ store: { redis: ([name, ...args]) => ioredis.call(name, ...args), prefix: 'acme:' } })
```

Both hold the text of learned steps and the questions (masked as everywhere), and Redis also, for up to 6 hours, the words on the screens of
a tour that is going on. Protect them like a log of your app.

## Questions nobody answered

`GET /v1/tour/goals` (admin key) lists the questions users asked, most missed first: how often each was asked and reached, how
its tours ended, the pages where users stopped and the last step they saw. `?missed=1` leaves out the ones that always got
there, `?limit=` caps the list. The questions are masked like everything else; the screens are not kept. It is where your app
confuses people, and the Chrome extension shows it in its Watch tab. `goalLog: false` turns it off.

## Handoff to support

When a tour stops short, the bubble offers "Write to support". The SDK sends `POST /v1/handoff` (public key) with the goal, the
page, the steps shown, how the tour ended, the user's note and the `user` the app gave. Pass it on with a webhook:

```ts
createKlavozServer({ handoff: { webhook: 'https://hooks.slack.com/services/...', headers: { /* ... */ } } })
// or your own code:
createKlavozServer({ handoff: { send: async (h, request) => { await helpdesk.createTicket(h) } } })
```

The webhook gets the request as JSON, plus `text` (readable, which Slack shows as it is), `app` and `receivedAt`. Without
`handoff`, the route answers 404 and the SDK hides the button, unless the app handles it itself with `handoff.onRequest`.

## Usage hook

`onUsage(usage, request)` is called after every tour step (also steps shown again without the model) and chat answer, with the
model, tokens, cost and whether it was replayed or failed. Use it to bill or to count per customer; an error in it is logged and
the request goes on. [Klavoz Cloud](https://github.com/Milvasoft/klavoz/tree/master/apps/cloud) meters with it.

## Docker

```sh
docker build -f packages/server/Dockerfile -t klavoz-server .      # from the repository root
docker run -p 8787:8787 -e ANTHROPIC_API_KEY=sk-ant-... \
  -v "$PWD/klavoz.config.json:/app/klavoz.config.json:ro" klavoz-server
```

To keep what it learned when the container is replaced, add `-e KLAVOZ_STORE_FILE=/app/data/klavoz.json -v klavoz-data:/app/data`, or
`-e KLAVOZ_REDIS_URL=redis://...`.

Every tour step logs one line (screen and model ms, elements, tokens, cost, target); stats are kept per screen-reading
mode (`tagged`, `untagged`).
