# @klavoz/svelte

Svelte 5 bindings for [Klavoz](https://github.com/Milvasoft/klavoz), AI-written live product tours: `setKlavoz`,
`getKlavoz`, `<KlavozProvider>`, `<KlavozChat>` (a chat with model settings) and `<ShowMeButton>`.

```sh
npm install @klavoz/svelte
```

Needs Svelte 5.16 or later. The components ship as `.svelte` files and are compiled by your app's build.

## Setup

Call `setKlavoz` in the root component (or `+layout.svelte` in SvelteKit). It creates one Klavoz instance for the
component and its children and destroys it with the component.

```svelte
<script lang="ts">
  import { setKlavoz, KlavozChat } from '@klavoz/svelte'
  let { children } = $props()
  setKlavoz({ server: 'http://localhost:8787' })
</script>

{@render children()}
<KlavozChat variant="floating" title="Help" />
```

Or wrap the app in `<KlavozProvider server="http://localhost:8787">...</KlavozProvider>`, which does the same. Pass
`instance` instead of options to use an instance you made with `createKlavoz` (it is then not destroyed for you).

Klavoz runs in the browser only. In SvelteKit, render the chat on the client, for example inside `{#if browser}`.

Pass `theme` to give the tour your app's colors, corners and font:
[options](https://github.com/Milvasoft/klavoz/blob/master/docs/integration.md#make-it-look-like-your-app).

## Chat

```svelte
<KlavozChat
  variant="inline"
  welcome="Hi! Ask me anything."
  suggestions={['How do I add a contact?']}
  onmessage={m => console.log(m.role, m.content)}
/>
```

Props: `variant` (`floating` or `inline`), `title`, `placeholder`, `welcome`, `suggestions`, `allowTours`,
`showSettings`, `labels`, `class`, `onmessage`, `storageKey`, `position` (`bottom-right` or `bottom-left`) and
`defaultOpen`, the same as the React chat. `onmessage` is called when a user message is sent and when an answer is
complete.

## Show me button

For an app that has its own chat:

```svelte
<ShowMeButton getGoal={() => draft} />
<ShowMeButton goal="invite a teammate" act>Do it for me</ShowMeButton>
```

`goal` or `getGoal` (read at click time) gives the goal; `act` lets the tour do the steps itself. Children replace
the icon and "Show me"; `class` replaces the default classes.

If your own model calls tools, `getShowMeTool()` (during component init) gives the `show_me` tool (`tool.openai`,
`tool.anthropic` or `tool.mcp`) and `handle(input)` to start the tour from the tool call.

## Events

`getKlavoz()` gives the instance and its state as stores:

```svelte
<script lang="ts">
  import { onDestroy } from 'svelte'
  import { getKlavoz } from '@klavoz/svelte'

  const { klavoz, tourActive, config } = getKlavoz()
  onDestroy(klavoz.on('tour:end', e => console.log(e.outcome, e.steps)))
</script>

{#if $tourActive}A tour is running{/if}
```

The events are `tour:start`, `tour:step`, `tour:end` and `tour:error`. Change user data or the mode with
`klavoz.setUserData()` and `klavoz.setMode()`.

Run a server with `npx @klavoz/server`. See the [integration guide](https://github.com/Milvasoft/klavoz/blob/master/docs/integration.md).

Apache-2.0
