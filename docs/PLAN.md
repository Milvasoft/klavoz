# Klavoz: plan and contracts

Klavoz: ask how, and it shows you on your own screen. An open-source (Apache-2.0) SDK that writes in-app product tours
live with a model: one step at a time, from the screen the user is on now and the user's own data. Nobody writes or
maintains tours.

Born as a proof of concept inside Fulow (Milvasoft/fulow, `AssistantTourService`, `TourHost.jsx`, `tourScreen.js`).
Measured there with Claude Haiku 5.5 on "How do I create a workflow?": tagged mode 2/2 tours reached the goal, ~1.7 s per
step, ~2,500 input / ~215 output tokens per step, ~$0.0045 per tour at a test price of $0.10/$0.50 per million tokens (cost scales with the real model price). Untagged mode 0/2 (stuck in a code editor).

## What ships in 0.1

| Package | npm | What it is |
|---|---|---|
| `packages/protocol` | `@klavoz/protocol` | Shared types, the step prompt, the answer parser, the `show_me` tool definitions. No DOM, no Node APIs. |
| `packages/core` | `klavoz` | Browser engine: reads the screen, runs the tour loop, draws the spotlight and bubble (shadow DOM), headless chat client. Framework-free. |
| `packages/react` | `@klavoz/react` | `KlavozProvider`, `useKlavoz`, `<KlavozChat>` (chat with model settings), `<ShowMeButton>`. |
| `packages/server` | `@klavoz/server` | Node server: tour and chat endpoints, model providers (Anthropic, OpenAI, OpenAI-compatible incl. Ollama, mock), stats, CLI, Docker. A standard `fetch` handler, so it mounts in Express, Next.js, Hono, Bun or Deno. |
| `apps/extension` | Chrome Web Store | Tool for the SaaS owner: try Klavoz on their app without code, record tags and goals by clicking, watch tours. Connects to Klavoz Cloud or their own server. |
| `apps/demo` | - | A small demo SaaS ("Acme CRM") using `@klavoz/react` with the mock provider, so it runs without a key. |

Later (not in 0.1): Klavoz Cloud (multi-tenant hosted server with project keys, analytics dashboard, quotas, billing);
.NET server adapter (for Fulow); Vue/Svelte bindings; a React Native package (tried on Android inside Dump, 2026-12: the server and
protocol needed no change); "do it for me" mode; end-user extension mode.

## Three ways to use it with a chat

1. **No chat yet:** drop in `<KlavozChat>` (or `klavoz.mountLauncher()` without React). It talks to `/chat` on the Klavoz
   server, has a model settings panel (provider, model, temperature) from what the server offers, and a "Show me" action.
   The chat model can start a tour itself through the `show_me` tool.
2. **Own chat, own LLM:** give the model the `show_me` tool (`showMeTool.openai`, `.anthropic`, `.mcp` from
   `@klavoz/protocol`). When the model calls it, run `klavoz.startTour({ goal })`.
3. **Own chat, no tool calling:** put `<ShowMeButton goal={lastUserMessage} />` (or `klavoz.mountShowMe(el, getGoal)`)
   next to its send button.

## The server API

All JSON. Auth: `Authorization: Bearer <public project key>` when the server has keys configured (a public key only
allows tour and chat calls; it is fine in a browser, like a Stripe publishable key; limit by origin).

- `GET  /v1/config` → `{ models: ModelOption[], defaultModel, features: { chat, tour } }`
- `POST /v1/tour/next` body `TourNextRequest` → `TourStep`
- `POST /v1/tour/finish` body `TourFinishRequest` → `{ ok: true }`
- `GET  /v1/tour/stats` (admin key) → `TourStats[]`
- `POST /v1/chat` body `ChatRequest` → `text/event-stream` of `ChatEvent` (`delta`, `tool` (show_me), `done`, `error`)

Types live in `packages/protocol/src/types.ts` and are the contract.

## The tour loop (browser)

1. `startTour({ goal })`: new tour id; read the screen; `POST /v1/tour/next`.
2. Show the step: spotlight on the element with that id, bubble with the text. `waitFor`: click, input (1.5 s after the
   last keystroke), route (URL changed), none (Next button).
3. Any other click, a URL change, or the element disappearing makes it read the screen again and ask with outcome
   `offtrack`; Skip, a 90 s timeout and Escape exist. Max 40 steps.
4. `done: true` or the page calling `klavoz.goalReached()` ends it; `POST /v1/tour/finish` with the outcome.

Screen reading (`readScreen`): modes `tagged` (elements with `data-tour`, plus controls inside `data-tour-scope`),
`untagged` (every visible control in `main`/`[role=main]` and nav links, max 60), `auto` (tagged elements first, then the
other controls). A front modal (`[aria-modal=true]`, `[role=alertdialog]`, `dialog[open]`, or unmarked content over a
shade that covers the window) is reported as BLOCKING and only its controls are listed, with any popup open over it.
Controls that another layer covers are left out.
What is not on the screen comes from the app's map (`knowledge.places`, `klavoz.map.json`), sent with the instructions. Alerts, toasts and form errors are part of the state. Field values never leave the browser, only `filled`/`empty`; e-mails,
numbers, ids and tokens in labels are masked. Pages add facts with `data-tour-state="name"` and requirements with
`klavoz.setRequirements(key, list)` (what still blocks the goal: the tour never points at Save while one is unmet).

## App knowledge (the manifest)

The server is told what the app is, once, in `klavoz.config.json` (or code):

```json
{
  "app": { "name": "Acme CRM", "description": "...how the app works, in a paragraph..." },
  "goals": [
    { "id": "create-contact", "match": ["contact", "kişi"], "hint": "Contacts in the sidebar, then New contact...",
      "doneWhen": "the state says contact-saved" }
  ]
}
```

The browser can add per-user data (`klavoz.setUserData({ "connections": ["order-api"] })`) so a step can say "pick
your order-api connection". The extension's recorder writes this manifest by clicking through the app.

## Replay

The server keeps the steps of tours that reached their goal, per app version, and shows them to the next user who asks the
same on the same screen, without the model. Each step is checked against the live screen first; anything unexpected goes to the
model. In memory, on by default, off without `appVersion`. Details: `packages/server/README.md`, Cost.

## Measurements

Every step: screen ms, model ms, element count, input/output tokens, cost (from the model's price), invalid target.
Every tour: outcome and goal reached. `GET /v1/tour/stats` per mode. The extension shows the live log.

## Repository rules

- pnpm workspaces, TypeScript strict, tsup builds (ESM + types), vitest tests, Vite for apps.
- Apache-2.0.
