# @klavoz/vue

Vue 3 bindings for [Klavoz](https://github.com/Milvasoft/klavoz), AI-written live product tours: `createKlavozPlugin`,
`provideKlavoz`, `useKlavoz`, `useShowMeTool`, `<KlavozChat>` (a chat with model settings) and `<ShowMeButton>`.

```sh
npm install @klavoz/vue
```

Needs Vue 3.5 or later.

## Setup

Install the plugin once. It creates one Klavoz instance for the app and destroys it when the app unmounts.

```ts
import { createApp } from 'vue'
import { createKlavozPlugin } from '@klavoz/vue'
import App from './App.vue'

createApp(App)
  .use(createKlavozPlugin({ server: 'http://localhost:8787' }))
  .mount('#app')
```

Pass `instance` instead of options to use an instance you made with `createKlavoz` (it is then not destroyed for you).
For one part of the app only, call `provideKlavoz({ server })` in a component's `setup()`: its children get the
instance and it is destroyed with the component.

Pass `theme` to give the tour your app's colors, corners and font:
[options](https://github.com/Milvasoft/klavoz/blob/master/docs/integration.md#make-it-look-like-your-app).

## Chat

```vue
<script setup lang="ts">
import { KlavozChat, type ChatItem } from '@klavoz/vue'

const onMessage = (m: ChatItem) => console.log(m.role, m.content)
</script>

<template>
  <KlavozChat variant="floating" title="Help" :suggestions="['How do I add a contact?']" @message="onMessage" />
</template>
```

Props: `variant` (`floating` or `inline`), `title`, `placeholder`, `welcome`, `suggestions`, `allowTours`,
`showSettings`, `labels`, `storageKey`, `position` (`bottom-right` or `bottom-left`) and `defaultOpen`, the same as the
React chat. A `class` is added to the root. The `message` event fires when a user message is sent and when an answer
is complete.

## Show me button

For an app that has its own chat:

```vue
<ShowMeButton :get-goal="() => draft" />
<ShowMeButton goal="invite a teammate" act>Do it for me</ShowMeButton>
```

`goal` or `getGoal` (read at click time) gives the goal; `act` lets the tour do the steps itself. The default slot
replaces the icon and "Show me"; a `class` replaces the default classes.

If your own model calls tools, `useShowMeTool()` gives the `show_me` tool (`tool.openai`, `tool.anthropic` or
`tool.mcp`) and `handle(input)` to start the tour from the tool call.

## Events

`useKlavoz()` gives the instance and its state as refs:

```ts
import { onUnmounted } from 'vue'
import { useKlavoz } from '@klavoz/vue'

const { klavoz, tourActive, config } = useKlavoz()
const off = klavoz.on('tour:end', e => console.log(e.outcome, e.steps))
onUnmounted(off)
```

The events are `tour:start`, `tour:step`, `tour:end` and `tour:error`. Change user data or the mode with
`klavoz.setUserData()` and `klavoz.setMode()`.

Run a server with `npx @klavoz/server`. See the [integration guide](https://github.com/Milvasoft/klavoz/blob/master/docs/integration.md).

Apache-2.0
