# Integrating Klavoz

## 1. Run a server

The browser never holds a model key. It talks to a Klavoz server.

```bash
ANTHROPIC_API_KEY=... npx @klavoz/server --config klavoz.config.json --port 8787
# or
docker build -f packages/server/Dockerfile -t klavoz-server .   # in a clone of the repository
docker run -p 8787:8787 -e ANTHROPIC_API_KEY=... -v $PWD/klavoz.config.json:/app/klavoz.config.json klavoz-server
```

Or mount it inside your own backend; it is a standard `fetch` handler:

```ts
import { createKlavozServer } from '@klavoz/server'
const klavoz = createKlavozServer({ providers: { anthropic: { apiKey: process.env.ANTHROPIC_API_KEY! } }, knowledge })

// Next.js app router: app/api/klavoz/[...path]/route.ts
export const GET = (req: Request) => klavoz.fetch(req)
export const POST = GET
// with basePath: '/api/klavoz'

// Express
import { toNodeHandler } from '@klavoz/server/node'
app.use('/klavoz', toNodeHandler(klavoz))
```

Mounting it in your backend has one big advantage: `userData` can read the signed-in user's own records, so a step
can name them.

```ts
createKlavozServer({
  userData: async (req) => ({ connections: await db.connectionNames(userFrom(req)) }),
})
```

### A backend in another language

**Python or .NET:** use the ready ports, [`klavoz-server`](../adapters/python) (ASGI, FastAPI) and
[`Klavoz.Server`](../adapters/dotnet) (`app.MapKlavoz("/klavoz", ...)` in ASP.NET Core). They answer the same routes with the same
prompts, checked against the Node server's own answers. Replay, the file and Redis stores, the questions report and handoff are
Node-only for now.

Any other language: no Node server is needed. Answer `POST /v1/tour/next` and `/v1/tour/finish` yourself, in the shapes of
[`@klavoz/protocol`](../packages/protocol/src/types.ts), with your own LLM client:

1. At build time, write the system prompt to a file with `tourInstructions({ app, places }, '', Infinity)` from
   `@klavoz/protocol` and ship the file with your backend. With `Infinity` it holds the whole map and stays the same from
   step to step, so a provider's prompt cache keeps it (Anthropic
   needs a `cache_control` mark on it). Let CI fail when the file is out of date.
2. Send the model that text and the request (goal, screen, steps), and read its JSON answer. Drop a `target` that is not
   in the request's `elements`.
3. If your API has its own address, sign-in or response wrapper, pass a `fetch` to `createKlavoz` that adapts the call.

## 2. Tell it about your app

`klavoz.config.json` (or the `knowledge` option):

```json
{
  "knowledge": {
    "app": { "name": "Acme CRM", "description": "Contacts live under Contacts in the sidebar. A deal belongs to a contact..." },
    "goals": [
      { "id": "create-contact", "match": ["contact", "kişi"], "hint": "Contacts in the sidebar, then New contact; name and e-mail are required.", "doneWhen": "the state says contact-saved" }
    ]
  },
  "models": [{ "id": "anthropic/claude-haiku-5-5", "label": "Haiku 5.5", "provider": "anthropic", "price": { "input": <USD per 1M>, "output": <USD per 1M> } }],
  "tourModel": "anthropic/claude-haiku-5-5",
  "keys": { "public": ["pk_live_..."], "admin": ["sk_admin_..."] },
  "allowedOrigins": ["https://app.acme.com"]
}
```

A paragraph about how the app works and a hint per common goal is all it needs. The Chrome extension's recorder can
write the goals for you by clicking through the app.

### The map: what is not on the screen

A tour reads the screen the user is on. To lead them to something on another page, in a closed tab or in a menu, give
Klavoz the app's map, `klavoz.map.json`, kept next to the code:

```json
{
  "places": [
    { "tour": "nav-settings", "label": "Settings" },
    { "tour": "settings-tab-data", "label": "Data", "route": "/settings", "open": ["nav-settings"] },
    { "tour": "settings-export", "label": "Export data", "route": "/settings", "open": ["nav-settings", "settings-tab-data"],
      "does": "Download or back up all contacts and deals as a file", "needs": "admin role" }
  ]
}
```

`tour` is the control's `data-tour`, `open` the tags to use, in order, until it shows, and `does` the words a user
would ask with. Point the config at it with `"places": "./klavoz.map.json"` next to `app`, or pass
`knowledge: { app, goals, places }`. The chat uses it too. Up to 150 places go to the model whole; from a bigger map,
those that fit the goal. `npx @klavoz/server check --map klavoz.map.json --src src` fails when the map and the code no
longer agree, so it can run in CI.

### Let your coding agent keep it up to date

[`skills/klavoz`](../skills/klavoz) is an agent skill: with it, Claude Code and other agents that read `SKILL.md`
files tag new UI, keep the map current and report requirements while they write your code. Copy the folder into your
project as `.claude/skills/klavoz` (or into `~/.claude/skills/` for all your projects), then ask "add Klavoz to this
app", or just keep building.

## 3. Pick how users ask

### a) You have no AI chat

```tsx
<KlavozProvider server="/api/klavoz" locale="tr">
  <KlavozChat variant="floating" title="Yardım" welcome="Merhaba! Ne yapmak istiyorsun?" />
</KlavozProvider>
```

The chat streams answers, has a model settings panel (model, temperature, max tokens, tour mode), and starts a tour on
its own when the user asks how to do something.

### b) You have a chat with your own LLM

Give your model the `show_me` tool and start a tour when it calls it:

```ts
import { showMeTool } from '@klavoz/protocol'

const response = await anthropic.messages.create({ tools: [showMeTool.anthropic, ...yourTools], ... })
// OpenAI: tools: [showMeTool.openai]   MCP: showMeTool.mcp

for (const block of response.content)
  if (block.type === 'tool_use' && block.name === 'show_me') klavoz.startTour({ goal: block.input.goal })
```

### c) You have a chat without tool calling

Put a button next to its send button:

```tsx
<ShowMeButton getGoal={() => inputRef.current.value} />
```

```js
klavoz.mountShowMe(document.querySelector('#chat-actions'), () => input.value)
```

## 4. Help it be right

- **Tags.** `data-tour="contact-new"` on important controls. In `auto` mode, Klavoz lists tagged elements first
  and then the other visible controls, so a page that is tagged only in part still works. `tagged` mode reads nothing
  but tags: cheaper, for apps whose important controls all have one.
- **Messages.** Errors and notices are read from `role="alert"`, `role="status"` and elements whose class names a
  toast, snackbar or error. Mark dialogs with `aria-modal="true"` and toggles with `aria-pressed`: Klavoz also finds a
  dialog by the shade behind it and a toggle by a class such as `selected`, but the marks are certain.
- **A known path.** `startTour({ goal, hint: 'Deals → New deal → Save' })` passes a path you know, such as a goal
  recorded with the extension. `playSteps` shows fixed steps in order, without a model.
- **Scopes.** `data-tour-scope="contact-form"` on a form lists all its fields without tagging each one.
- **State.** `<span data-tour-state="unsaved">Unsaved changes</span>` tells the model facts it cannot see.
- **Requirements.** Tell Klavoz what still blocks the goal, from your own validation, and the tour will never point at
  Save while something is missing:

  ```ts
  klavoz.setRequirements('contact-form', errors.map(e => e.message)) // [] clears
  ```

- **Goal reached.** Call `klavoz.goalReached()` after the save succeeds, so the tour ends and the stats count it.
  Where a save is often only a part of what the user asked for ("create a workflow **with a webhook**"), call
  `klavoz.report('workflow saved')` instead: the tour goes on, and the model decides whether that was the goal.

### Make it look like your app

```tsx
<KlavozProvider
  server="/api/klavoz"
  theme={{
    accent: 'var(--primary)',
    onAccent: 'var(--on-primary)',
    background: 'var(--surface)',
    text: 'var(--text)',
    muted: 'var(--text-muted)',
    border: 'var(--border)',
    radius: 8,
    font: 'inherit'
  }}
>
```

`createKlavoz({ theme })` takes the same. All of it is optional.

| Option | What it sets | Default |
|---|---|---|
| `accent`, `onAccent` | Buttons and the frame around the control; the text on them | `#3D45AA`, white |
| `background`, `text`, `muted`, `border` | The tour bubble | A light card |
| `radius` | Corners, in px | `12` |
| `font` | Font stack; `'inherit'` takes the page's | The system font |
| `zIndex` | The tour's layer | `2147483000` |

With CSS variables the bubble follows your app's light and dark mode by itself. The built-in chats take `accent`, `radius` and
`font`: `<KlavozChat>` follows the system's dark mode, the launcher without React is always light. For a chat that is fully
yours, use [your own](#b-you-have-a-chat-with-your-own-llm). The `labels` option changes the texts of the buttons.

## 5. Keep the model bill small

The server limits model requests per client and per key out of the box. Set `limits.perKeyPerDay` to what you expect,
`allowedOrigins` to your app, and `trustProxy` when a reverse proxy is in front. See the
[server README](../packages/server/README.md#limits).

**Name your app's version** and the server shows steps that already led other users there again, without asking the model. A
new version starts afresh, so change it with every release:

```ts
createKlavoz({ server: '/api/klavoz', appVersion: __APP_VERSION__ })   // data-app-version on the script tag
```

Use something that changes whenever the screens may: the release's version or commit, and in a mobile app the version with the id
of the over-the-air update. Without `appVersion` every step is written live. How it works: [Cost](../packages/server/README.md#cost).

## 6. Measure

Every step is logged with screen time, model time, element count, tokens and cost. `GET /v1/tour/stats` (admin key)
gives per-mode completion rate, average step time, tokens and cost. In the browser:

```ts
klavoz.on('tour:step', e => console.log(e.number, e.step.metrics))
klavoz.on('tour:end', e => analytics.track('tour', e))
```

**Questions nobody answered.** The server keeps each question with how its tours ended (masked, no screen). `GET /v1/tour/goals`
(admin key; `?missed=1` for only the ones that did not get there) lists them, most missed first, with the page where users stopped
and the last step they saw. This is where your UI confuses people. The Chrome extension shows it in its Watch tab. Turn it off with
`goalLog: false` (`KLAVOZ_GOAL_LOG=0`).

## 7. When the tour is not enough

**Do it for me.** `startTour({ goal, act: true })` (or `<ShowMeButton act />`) clicks the steps for the user, one by one, slowly
enough to follow. The user still types every value, and does every step that deletes, pays, sends or publishes (English and Turkish
words, and anything inside `data-tour-act="never"`). The bubble has a Pause button.

**Write to support.** When a tour stops short, the bubble offers "Write to support": the user adds a note, and the goal, the page and
the steps shown go to a person. Either the server passes it on:

```json
{ "handoffWebhook": "https://hooks.slack.com/services/..." }
```

(`handoff: { webhook, headers, send }` in code, `KLAVOZ_HANDOFF_WEBHOOK` in the environment; the webhook gets the request as JSON with a
readable `text`, which Slack shows as it is) or the app handles it:

```ts
createKlavoz({ server, handoff: { user: { id: user.id, email: user.email }, onRequest: r => helpdesk.open(r) } })
```

`handoff.user` goes to support only, never to the model. `klavoz.requestHandoff({ note })` opens one from your own UI.

**Help before they ask.** With `assist: true`, Klavoz offers a tour when someone clicks the same thing again and again, sees the same
error twice within a minute, or (with `idleMs`) leaves a half-filled form. The offer is a small card where the user writes what they
want; nothing is sent before that. One offer per page every ten minutes, three per visit at most. `onStuck` lets you show your own help
instead (return `false`), and the `assist:stuck` event lets you count it.

**What's new.** Show the changes of a release once per browser, each with a Show me:

```ts
klavoz.announce({ id: '2.4.0', items: [{ text: 'Export to Excel', goal: 'Export my deals to Excel', hint: 'Deals, then Export' }] })
```

## Mobile apps

[`@klavoz/react-native`](../packages/react-native) (beta, Android) does in a React Native app what `@klavoz/react` does on the web,
with the same server. There is no DOM, so it reads the screen from React's own tree: roles, labels and `testID`s.

```tsx
<KlavozProvider server="https://klavoz.example.com" route={usePathname()} appVersion={version}>
```

`appVersion` must change with every over-the-air update too, not only with a store release. There is no chat component; start tours
from your own chat with `startTour({ goal })`. The [package's README](../packages/react-native/README.md) has the options, what to do in
modals, and what it was tested on.

A web app inside a web view is a web page: use the normal packages there.

## Privacy

- Field values never leave the browser; the model sees "(filled)" or "(empty)".
- E-mail addresses, long numbers, ids and tokens in labels are masked before sending.
- Other text on the screen is sent as it is: the labels of buttons and links, headings, messages and dialog texts. If
  they show names of people or companies, the model sees them. Keep such parts out with the `ignore` selector, or use a
  local model.
- The user's question, the chat messages and the `userData` you pass are not masked by Klavoz itself.
- Your own masking runs over everything that leaves the browser, after Klavoz's: the screen, the question and the chat messages.
  `mask: text => text.replace(/INV-\d+/g, '[invoice]')`.
- `klavoz.preview(goal)` returns exactly what the next step would send from the screen as it is now: look at it before going live.
- Klavoz's own UI and anything matching the `ignore` selector are never read.
- The model only points. Only in "do it for me" mode does Klavoz click, and never types for the user.
