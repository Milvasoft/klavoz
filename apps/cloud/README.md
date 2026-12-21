# Klavoz Cloud

The hosted Klavoz server. A customer adds one script tag to their app and runs no server of their own:

```html
<script src="https://cloud.example.com/sdk/klavoz.iife.js"
        data-server="https://cloud.example.com/p/<project>" data-key="pk_..." data-launcher></script>
```

One Cloud serves many **projects**. Each has its own public and admin key, allowed origins, app description, goals, map,
chat and tour model, plan and monthly quota, and optionally its own provider key. Every project runs on its own
`createKlavozServer` instance, made on its first request and made again when the project changes; Cloud adds the
routing, the metering, the quota and a console. This app is private to the monorepo and not published.

## Routes

| Route | |
|---|---|
| `/p/<project>/v1/...` | The Klavoz API of one project (`config`, `tour/next`, `tour/finish`, `chat`). |
| `/v1/...` | The same, with the project found from its public key, so `server: 'https://cloud.example.com'` works too. |
| `/sdk/klavoz.iife.js` | The browser SDK's script tag build. |
| `/` | The console. |
| `/api/...` | The console's JSON API (below). |
| `/health` | `{ "ok": true }`. |

A tour step or chat answer over the project's monthly quota gets `402` with `"code": "quota_exceeded"` and a message that
says which limit and when it renews. The server's own rate limits (per client per minute and day, per key per day)
still answer `429`.

## Running it

```bash
pnpm install
pnpm --filter @klavoz/protocol build && pnpm --filter @klavoz/server build && pnpm --filter klavoz build
pnpm --filter @klavoz/cloud build
KLAVOZ_CLOUD_OPERATOR_TOKEN=$(openssl rand -hex 24) KLAVOZ_CLOUD_SECRET_KEY=$(openssl rand -hex 32) \
  ANTHROPIC_API_KEY=... node apps/cloud/dist/main.js
```

Open http://localhost:8788, sign in with the operator token, create a project, and give its admin key to its owner.

### Environment

| Variable | |
|---|---|
| `KLAVOZ_CLOUD_OPERATOR_TOKEN` | The operator's console sign-in, 24 characters or more. Without it nobody can create projects. |
| `KLAVOZ_CLOUD_SECRET_KEY` | 32 bytes (64 hex characters or base64) that encrypt the projects' own provider keys (AES-256-GCM). Without it, own keys are refused. Losing it makes the saved own keys unreadable: keep it with the backups, apart from them. |
| `KLAVOZ_CLOUD_URL` | Cloud's public address, for the install snippet, such as `https://cloud.example.com`. Default: the request's. |
| `KLAVOZ_CLOUD_MODELS` | Path of a JSON list of the models projects may choose, with prices (below). Default: Claude Haiku 5.5 and Sonnet 5.5 without prices. |
| `KLAVOZ_CLOUD_DATA` | Folder of `projects.json` and each project's learned steps (`projects/<id>.json`). Default `data`; `/app/data` in Docker. |
| `KLAVOZ_REDIS_URL`, `KLAVOZ_REDIS_PREFIX` | Keep projects, usage and each project's data in Redis instead (prefix default `klavoz-cloud:`), to run several Cloud servers. |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, ... | Cloud's own provider keys, read as `klavoz-server` reads them. |
| `KLAVOZ_MOCK=1` | Adds the mock model (`mock/mock`), for trying it out without a key. |
| `KLAVOZ_TRUST_PROXY` | Number of reverse proxies in front, for the client's address (rate limits) and the snippet's address. |
| `KLAVOZ_PORT`, `KLAVOZ_HOST` | Default 8788, all addresses. |
| `KLAVOZ_CLOUD_SDK_FILE` | Another `klavoz.iife.js` to serve. Default: the one of the `klavoz` package. |

### The model catalog

```json
[
  { "id": "anthropic/claude-haiku-5-5", "label": "Claude Haiku 5.5", "price": { "input": <USD>, "output": <USD> } },
  { "id": "anthropic/claude-sonnet-5-5", "label": "Claude Sonnet 5.5", "price": { "input": <USD>, "output": <USD> } },
  { "id": "openai/<model>", "label": "An OpenAI model (own key)" }
]
```

Prices are USD per million tokens, input and output; put in the numbers from the providers' current price pages. Only priced
models count toward a USD quota. A model whose provider has no Cloud key can be chosen by a project that brings its own
key for that provider.

## Deploying

```bash
docker build -f apps/cloud/Dockerfile -t klavoz-cloud .
docker run -d -p 8788:8788 -v klavoz-cloud-data:/app/data \
  -e KLAVOZ_CLOUD_OPERATOR_TOKEN=... -e KLAVOZ_CLOUD_SECRET_KEY=... -e KLAVOZ_CLOUD_URL=https://cloud.example.com \
  -e ANTHROPIC_API_KEY=... -e KLAVOZ_TRUST_PROXY=1 klavoz-cloud
```

Put it behind a TLS reverse proxy (Caddy, nginx, a platform's load balancer). For the chat stream, turn response
buffering off on the proxy (Cloud already sends `X-Accel-Buffering: no`). With the file store run one instance; for
more, use Redis.

## Backups

- **File store**: `projects.json` in the data folder holds every project (keys, origins, knowledge, map, sealed own
  keys) and the monthly usage. It is written a second after each change, atomically (a temporary file, then a rename),
  so a copy of it is always whole. Copy it on a schedule, such as `docker cp` or a snapshot of the volume. The
  `projects/<id>.json` files hold the learned steps and stats; they can be lost without harm.
- **Redis**: back up with RDB snapshots or AOF. Projects are in the hash `klavoz-cloud:projects`, usage in
  `klavoz-cloud:usage:<id>:<month>`.
- `KLAVOZ_CLOUD_SECRET_KEY` is needed to read the own keys in a backup. Keep it, but not next to the backup.
- Admin keys are kept only as SHA-256 hashes: a backup does not leak them.

## Console

The operator sees every project, creates, deletes, stops projects and sets plans and quotas. A project owner signs in
with the project's admin key and sees only that project: settings, origins, models, map, keys, own provider key, usage
and the install snippet. Both send their token as `Authorization: Bearer`; the console keeps it in `sessionStorage`.

The console is tagged for Klavoz (`data-tour`, `console/klavoz.map.json`).

## Console API

All under `/api`, with `Authorization: Bearer <operator token or admin key>`.

| | |
|---|---|
| `GET /me` | `{ role: "operator" }` or `{ role: "owner", projectId }`. |
| `GET /models` | The catalog, the providers that take an own key, the plans. |
| `GET /projects` | Projects with this month's usage (an owner gets their own). |
| `POST /projects` | Operator: `{ name, app?, goals?, allowedOrigins?, models?, plan?, quota? }`. Answers the project, the admin key (only now) and the snippet. |
| `GET /projects/:id` | The project; own keys only as their last four characters. |
| `PATCH /projects/:id` | `name`, `app`, `goals`, `allowedOrigins`, `models: { chat, tour }`; operator also `plan`, `quota`, `disabled`. |
| `DELETE /projects/:id` | Operator. |
| `POST /projects/:id/rotate` | `{ key: "public" }` or `{ key: "admin" }`; the old key stops at once. |
| `GET /projects/:id/map`, `PUT /projects/:id/map`, `POST /projects/:id/map/check` | The map; checked like `klavoz-server check` does without the code (every `open` step in the map, nothing opening through itself, a `does` on each place). A map with errors is not saved. |
| `PUT /projects/:id/byok/:provider`, `DELETE ...` | `{ apiKey }`: the project's own key for a provider, stored encrypted. |
| `GET /projects/:id/usage?month=2026-12` | Usage, quota, plan and the tour stats of the running instance. |
| `GET /projects/:id/snippet` | The script tag and the npm code. |

## Billing

Not built: see [BILLING.md](BILLING.md) for the hook, how plan limits map to the quota, and the TODO.

## Tests

```bash
pnpm --filter @klavoz/cloud test
```
