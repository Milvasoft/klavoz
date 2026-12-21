# @klavoz/angular

Angular bindings for [Klavoz](https://github.com/Milvasoft/klavoz), AI-written live product tours: `provideKlavoz`,
`KlavozService`, `injectShowMeTool`, `<klavoz-chat>` (a chat with model settings) and `<klavoz-show-me>`. The
components are standalone.

```sh
npm install @klavoz/angular
```

Needs Angular 21 or later. Works with and without zone.js.

## Setup

```ts
import { bootstrapApplication } from '@angular/platform-browser'
import { provideKlavoz } from '@klavoz/angular'
import { App } from './app'

bootstrapApplication(App, {
  providers: [provideKlavoz({ server: 'http://localhost:8787' })]
})
```

This creates one Klavoz instance for the app and destroys it with the injector. Pass `instance` instead of options to
use an instance you made with `createKlavoz` (it is then not destroyed for you). Klavoz runs in the browser only; with
server-side rendering, render the chat on the client.

Pass `theme` to give the tour your app's colors, corners and font:
[options](https://github.com/Milvasoft/klavoz/blob/master/docs/integration.md#make-it-look-like-your-app).

## Chat

```ts
import { Component } from '@angular/core'
import { KlavozChatComponent, type ChatItem } from '@klavoz/angular'

@Component({
  selector: 'app-root',
  imports: [KlavozChatComponent],
  template: `<klavoz-chat variant="floating" title="Help" [suggestions]="['How do I add a contact?']" (message)="log($event)" />`
})
export class App {
  log(m: ChatItem) { console.log(m.role, m.content) }
}
```

Inputs: `variant` (`floating` or `inline`), `title`, `placeholder`, `welcome`, `suggestions`, `allowTours`,
`showSettings`, `labels`, `className`, `storageKey`, `position` (`bottom-right` or `bottom-left`) and `defaultOpen`,
the same as the React chat. The `message` output fires when a user message is sent and when an answer is complete.

## Show me button

For an app that has its own chat:

```html
<klavoz-show-me [getGoal]="readDraft" />
<klavoz-show-me goal="invite a teammate" act>Do it for me</klavoz-show-me>
```

`goal` or `getGoal` (read at click time) gives the goal; `act` lets the tour do the steps itself. Projected content
replaces the icon and "Show me"; `className` replaces the default classes.

If your own model calls tools, `injectShowMeTool()` (in an injection context) gives the `show_me` tool (`tool.openai`,
`tool.anthropic` or `tool.mcp`) and `handle(input)` to start the tour from the tool call.

## Events

`KlavozService` gives the instance and its state as signals:

```ts
import { DestroyRef, inject } from '@angular/core'
import { KlavozService } from '@klavoz/angular'

const { klavoz, tourActive, config } = inject(KlavozService)
inject(DestroyRef).onDestroy(klavoz.on('tour:end', e => console.log(e.outcome, e.steps)))
```

The events are `tour:start`, `tour:step`, `tour:end` and `tour:error`. Change user data or the mode with
`klavoz.setUserData()` and `klavoz.setMode()`.

## Build

The package is built with ng-packagr in partial compilation mode, so apps on Angular 21 and later link it with their
own compiler. `pnpm build` writes the publishable package to `dist` (`publishConfig.directory`); a small script then
turns the `workspace:` ranges of `dist/package.json` into the versions of `klavoz` and `@klavoz/protocol`. Tests run
under Vitest with the just-in-time compiler, so the components use decorator inputs (`experimentalDecorators`) rather
than signal inputs, which need the CLI's compiler.

Run a server with `npx @klavoz/server`. See the [integration guide](https://github.com/Milvasoft/klavoz/blob/master/docs/integration.md).

Apache-2.0
