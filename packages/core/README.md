# klavoz

The browser engine of [Klavoz](https://github.com/Milvasoft/klavoz): AI-written product tours, live on the screen the user is on. It reads the screen,
asks your Klavoz server for the one next step, points at it, waits for the user, then reads the screen again. No framework
needed. For React there is [`@klavoz/react`](https://www.npmjs.com/package/@klavoz/react).

```sh
npm install klavoz
```

```ts
import { createKlavoz } from 'klavoz'

const klavoz = createKlavoz({ server: 'http://localhost:8787' })
klavoz.startTour({ goal: 'How do I add a contact?' })
```

`theme` gives the tour your app's colors, corners and font, CSS variables included:
[options](https://github.com/Milvasoft/klavoz/blob/master/docs/integration.md#make-it-look-like-your-app).

It needs a server: [`@klavoz/server`](https://www.npmjs.com/package/@klavoz/server), or your own backend that speaks the
same protocol. Field values never leave the browser. See the [integration guide](https://github.com/Milvasoft/klavoz/blob/master/docs/integration.md).

Apache-2.0
