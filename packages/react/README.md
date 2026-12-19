# @klavoz/react

React bindings for [Klavoz](https://github.com/Milvasoft/klavoz), AI-written live product tours: `KlavozProvider`, `useKlavoz`, `<KlavozChat>` (a chat
with model settings) and `<ShowMeButton>`.

```sh
npm install @klavoz/react
```

```tsx
import { KlavozProvider, KlavozChat } from '@klavoz/react'

export function App() {
  return (
    <KlavozProvider server="http://localhost:8787">
      <YourApp />
      <KlavozChat variant="floating" title="Help" />
    </KlavozProvider>
  )
}
```

Pass `theme` to the provider to give the tour your app's colors, corners and font:
[options](https://github.com/Milvasoft/klavoz/blob/master/docs/integration.md#make-it-look-like-your-app).

Run a server with `npx @klavoz/server`. See the [integration guide](https://github.com/Milvasoft/klavoz/blob/master/docs/integration.md).

Apache-2.0
