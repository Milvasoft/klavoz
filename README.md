<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/klavoz-logo-dark.svg">
    <img src="docs/assets/klavoz-logo.svg" alt="Klavoz" height="72">
  </picture>
</h1>

**English** · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md)

[![CI](https://github.com/Milvasoft/klavoz/actions/workflows/ci.yml/badge.svg)](https://github.com/Milvasoft/klavoz/actions/workflows/ci.yml)

**Ask how, and Klavoz shows you, step by step, on your own screen.**

Klavoz writes in-app product tours live with a language model. When a user asks "How do I do this?", it
reads the screen they are on now, points at the one thing to do next, waits for them to do it, then reads the screen
again. Nobody writes or maintains tours, and the steps use the user's own data ("pick your order-api connection").

For web apps (React, Vue, Angular, Svelte or none) and for React Native apps (beta, Android).

**[klavoz.milvasoft.com](https://klavoz.milvasoft.com)**: ask the page itself and it shows you around.

## See it

One uncut take each, with a live model (Claude Haiku 5.5). The first two are on the [demo app](apps/demo).

**In the app's chat:** two questions, two tours. ([video](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-chat.mp4))

[![A user asks how to add a contact and where to export data; Klavoz shows each step on the screen](docs/assets/demo-chat.gif)](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-chat.mp4)

**With the [Chrome extension](apps/extension):** connect, try a tour on a site without code changes, record a goal and play it back. ([video](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-extension.mp4))

[![The Klavoz side panel starts a tour, records three steps and plays them back](docs/assets/demo-extension.gif)](https://github.com/Milvasoft/klavoz/releases/download/v0.1.1/demo-extension.mp4)

**On mobile:** a tour inside [Dump](https://dumpapp.io), a React Native app, in the app's own colors. Recorded with the prototype of
[`@klavoz/react-native`](packages/react-native) (beta, Android). ([video](https://github.com/Milvasoft/klavoz/releases/download/v0.2.0/demo-mobile.mp4))

[![On a phone, a user asks how to switch to dark mode; Klavoz leads through profile, settings and appearance](docs/assets/demo-mobile.gif)](https://github.com/Milvasoft/klavoz/releases/download/v0.2.0/demo-mobile.mp4)

## Why

- **Live, not scripted:** one step at a time from the real screen. If the user wanders off, the tour follows them.
- **Safe by design:** field values never leave the browser or phone (only filled or empty); e-mails, long numbers, ids and
  tokens in labels are masked (names shown in buttons or headings are not: leave those areas out with `ignore`);
  the model can only point at elements that are on the screen. Your own masking runs on top, and `preview()` shows what would be sent.
- **Shows, or does it for them:** in "do it for me" mode Klavoz clicks the steps itself, slowly enough to follow. The user still
  types every value and does every step that deletes, pays, sends or publishes.
- **Knows when to call a person:** a stopped tour offers "Write to support" with the goal and the steps attached, to your help
  desk or a webhook. With `assist`, it offers help when someone clicks the same thing again and again or sees the same error.
- **Tells you where your UI confuses people:** the questions whose tours did not get there, with the page where users stopped.
  Plus a "what's new" card whose items each start a tour.
- **Finds what is not on the screen:** a small map next to your code tells it what is on other pages, in tabs and menus (web).
- **Made for AI-written code:** an [agent skill](skills/klavoz) tags new UI and keeps the map current while your coding
  agent works, and [`klavoz-scan`](packages/scan) writes the first map of an existing app.
- **Fits any chat:** a ready chat component with model settings (web), a `show_me` tool for your own LLM, or a single
  "Show me" button next to your chat.
- **Any model:** Anthropic, OpenAI, Gemini, Azure OpenAI, Amazon Bedrock, Mistral, Groq, DeepSeek, xAI, OpenRouter and
  [more](packages/server#models-and-providers) with just a key, any other OpenAI-compatible server, local models
  (Ollama, LM Studio, vLLM), or a mock for development.
- **Looks like your app:** the tour takes your colors, corners and font, as CSS variables too, so it follows your dark mode.
  [Theme](docs/integration.md#make-it-look-like-your-app).
- **Cheaper the more it is used:** steps that led one user to the goal are shown to the next without the model, per version of
  your app. [Cost](packages/server/README.md#cost).
- **A guide, not a chatbot:** the built-in chat only helps with your app and turns everything else away.
- **Self-hosted:** one Node server (`npx @klavoz/server` or Docker). A hosted version, [Klavoz Cloud](apps/cloud), is on the way.
- **Tested on real tours:** every change runs simulated users through [15 goals](apps/eval) on the demo; Claude Haiku 5.5 reaches all 15.
- **Fast and small:** about 1-2 seconds of model time per step with Claude Haiku 5.5, measured with simulated users.

## Packages

| Package | What it is |
|---|---|
| [`klavoz`](packages/core) | Browser engine: screen reading, the tour loop, spotlight and bubble, headless chat client, a `<script>` build. |
| [`@klavoz/react`](packages/react) | `KlavozProvider`, `useKlavoz`, `<KlavozChat>`, `<ShowMeButton>`. |
| [`@klavoz/vue`](packages/vue), [`@klavoz/angular`](packages/angular), [`@klavoz/svelte`](packages/svelte) | The same for Vue 3, Angular 21+ and Svelte 5: setup, chat and Show me button. |
| [`@klavoz/react-native`](packages/react-native) | Beta, Android: the tour engine, spotlight, bubble and question button for React Native apps. |
| [`@klavoz/server`](packages/server) | Tour and chat endpoints, model providers, stats, CLI and Docker. |
| [`@klavoz/protocol`](packages/protocol) | The shared contract: types, the step prompt and parser, the `show_me` tool definitions. |
| [`@klavoz/scan`](packages/scan) | `klavoz-scan`: opens your app in headless Chrome and writes a first `klavoz.map.json`, without clicking anything risky. |
| [Python](adapters/python), [.NET](adapters/dotnet) | The server for a Python (ASGI, FastAPI) or ASP.NET Core backend, same routes and prompts. |
| [Chrome extension](apps/extension) | For the app's owner: try Klavoz on your app without code, record tags and goals, watch tours. |
| [Agent skill](skills/klavoz) | For coding agents: write UI that Klavoz can guide through. |
| [Klavoz Cloud](apps/cloud) | The hosted server, for many apps: projects, keys, quotas, usage, bring your own model key, a console. Not live yet. |
| [Evals](apps/eval) | Real tours on the demo with simulated users, scored per goal; runs in CI. |
| [Demo](apps/demo) | A small CRM that uses everything above; runs without an API key. |

## Quick start

```bash
# 1. The server (mock model; for a real one: ANTHROPIC_API_KEY=..., or another provider's key and KLAVOZ_MODELS)
KLAVOZ_MOCK=1 npx @klavoz/server --port 8787
```

```tsx
// 2. Your React app
import { KlavozProvider, KlavozChat } from '@klavoz/react'

export function App() {
  return (
    <KlavozProvider server="http://localhost:8787">
      <YourApp />
      <KlavozChat variant="floating" title="Help" suggestions={['How do I add a contact?']} />
    </KlavozProvider>
  )
}
```

Vue, Angular or Svelte: the same with [`@klavoz/vue`](packages/vue), [`@klavoz/angular`](packages/angular) or [`@klavoz/svelte`](packages/svelte). No framework? One tag:

```html
<script src="https://unpkg.com/klavoz/dist/klavoz.iife.js" data-server="http://localhost:8787" data-launcher></script>
```

React Native (beta, Android)? `npm install @klavoz/react-native@beta`, then wrap the app. The button that asks "How do I…?" comes
with it:

```tsx
import { KlavozProvider } from '@klavoz/react-native'

<KlavozProvider server="https://klavoz.example.com" route={usePathname()} appVersion={version}>
  <YourApp />
</KlavozProvider>
```

[Its README](packages/react-native/README.md) covers modals, options and what it was tested on.

On the web, then help the model with a few tags on the important controls (optional but much more reliable):

```html
<a href="/contacts" data-tour="nav-contacts">Contacts</a>
<button data-tour="contact-new">New contact</button>
<div data-tour-state="unsaved" hidden>Unsaved changes</div>
```

See [docs/integration.md](docs/integration.md) for using your existing chat, telling Klavoz about your app, the
requirements API, and measuring tours.

## The server

Klavoz has two parts. The SDK in your app reads the screen and draws the tour. The server is a small HTTP API between the app and the
model: the app sends it the question and the controls on the screen, and it answers with the one next step.

```
your app  ──  question + controls on the screen  ──▶  Klavoz server  ──▶  model (Claude, GPT, Gemini, Ollama...)
          ◀──        "tap Settings"              ──
```

It is there to keep your model key out of the app, to know what your app is, to limit requests, to repeat known steps without the
model, and to count tours and cost. It needs no database: it keeps what it learned in memory, or if you like in a file, or in Redis for
several servers ([store](packages/server/README.md#store)).

Describe your app in `klavoz.config.json`:

```json
{
  "app": { "name": "Acme CRM", "description": "A CRM. The sidebar has Contacts, Deals and Settings." },
  "keys": { "public": ["a-public-key"], "admin": ["a-secret-for-the-stats"] },
  "allowedOrigins": ["https://app.example.com"]
}
```

and run it with Node:

```bash
ANTHROPIC_API_KEY=... npx @klavoz/server --config klavoz.config.json --port 8787
```

or with Docker, from a clone of this repository:

```bash
docker build -f packages/server/Dockerfile -t klavoz-server .
docker run -p 8787:8787 -e ANTHROPIC_API_KEY=... -v $PWD/klavoz.config.json:/app/klavoz.config.json klavoz-server
```

`http://localhost:8787/health` tells whether it is up. Then give its address, and the public key, to the SDK. If you have a Node backend
already, it can [run inside it](packages/server/README.md#in-your-own-server) (Express, Next.js, Hono). Everything else is in the
[server's README](packages/server/README.md).

## Run the demo

```bash
pnpm install
pnpm build
pnpm demo   # http://localhost:5173, with a mock server on :8787
```

## License

Apache-2.0. Made by [Milvasoft](https://milvasoft.com).
