# Integrating Klavoz

## 1. Run a server

The browser never holds a model key. It talks to a Klavoz server, yours or Klavoz Cloud.

```bash
ANTHROPIC_API_KEY=... npx @klavoz/server --config klavoz.config.json --port 8787
# or
docker run -p 8787:8787 -e ANTHROPIC_API_KEY=... -v $PWD/klavoz.config.json:/app/klavoz.config.json milvasoft/klavoz-server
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

- **Tags.** `data-tour="contact-new"` on important controls. In `auto` mode, Klavoz reads only tagged elements when a
  page has any, and every visible control when it has none. Tagged pages are faster, cheaper and far more reliable.
- **Scopes.** `data-tour-scope="contact-form"` on a form lists all its fields without tagging each one.
- **State.** `<span data-tour-state="unsaved">Unsaved changes</span>` tells the model facts it cannot see.
- **Requirements.** Tell Klavoz what still blocks the goal, from your own validation, and the tour will never point at
  Save while something is missing:

  ```ts
  klavoz.setRequirements('contact-form', errors.map(e => e.message)) // [] clears
  ```

- **Goal reached.** Call `klavoz.goalReached()` after the save succeeds, so the tour ends and the stats count it.

## 5. Limit what a copied key can spend

The server limits model requests per client and per key out of the box. Set `limits.perKeyPerDay` to what you expect,
`allowedOrigins` to your app, and `trustProxy` when a reverse proxy is in front. See the
[server README](../packages/server/README.md#limits).

## 6. Measure

Every step is logged with screen time, model time, element count, tokens and cost. `GET /v1/tour/stats` (admin key)
gives per-mode completion rate, average step time, tokens and cost. In the browser:

```ts
klavoz.on('tour:step', e => console.log(e.number, e.step.metrics))
klavoz.on('tour:end', e => analytics.track('tour', e))
```

## Privacy

- Field values never leave the browser; the model sees "(filled)" or "(empty)".
- E-mail addresses, long numbers, ids and tokens in labels are masked before sending.
- Klavoz's own UI and anything matching the `ignore` selector are never read.
- The model only points; it never clicks or types for the user.
