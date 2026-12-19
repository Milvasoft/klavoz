# @klavoz/react-native

[Klavoz](https://github.com/Milvasoft/klavoz) for React Native: a user asks "How do I switch to dark mode?", and the tour points at
the control to use next, waits for them to use it, then reads the screen again. A model writes each step live; nobody writes tours.

**Beta, Android only.** See [what it was tested on](#status).

```sh
npm install @klavoz/react-native@beta
```

It is JavaScript only: no native module, no new build of your app. It needs React Native 0.82 or newer and a Klavoz server
([`@klavoz/server`](https://www.npmjs.com/package/@klavoz/server)).

```tsx
import { KlavozProvider } from '@klavoz/react-native'
import { Stack, usePathname } from 'expo-router'

export default function RootLayout() {
  return (
    <KlavozProvider server="https://klavoz.example.com" apiKey="public-key" route={usePathname()} appVersion={version}>
      <Stack />
    </KlavozProvider>
  )
}
```

With React Navigation, put the provider around `NavigationContainer` and pass the current route's name, kept in state from
`onStateChange`.

On a phone `localhost` is the phone. In development run `adb reverse tcp:8787 tcp:8787`, or use your computer's address.

## Modals

React Native's `Modal` is a window over your app, and over the tour. Put one layer in each, as the last child:

```tsx
<Modal visible={open}>
  <YourForm />
  <KlavozLayer />
</Modal>
```

Without it the bubble is behind the modal and nothing is framed; a warning in the console tells you while developing.

If your app has one sheet or dialog component, that is one line. Screens of your navigator need nothing, also when they are
presented as a modal.

## Options

| Prop | What it does |
|---|---|
| `server`, `apiKey` | Your Klavoz server and its public key |
| `route` | The page the user is on |
| `appVersion` | Your app's version **and** the id of the over-the-air update. The server then repeats steps that already led other users there, without asking the model. A new value starts afresh. |
| `theme` | `accent`, `onAccent`, `background`, `text`, `muted`, `border`, `radius`, `font`. Pass your current colors and the tour follows your dark mode. |
| `launcher` | `{ bottom, right }` places the button, for example above a tab bar; `false` removes it |
| `labels`, `locale` | Texts of the buttons (`labelsTr` is Turkish); language of the steps. Set `locale` when your app's language may differ from the user's question |
| `ignore` | testIDs of areas that are never read |
| `userData` | Names from the user's own data, so a step can say "pick your Groceries list" |
| `mode`, `debug` | `untagged` leaves the testIDs out; `debug` logs every screen and step |

```tsx
const klavoz = useKlavoz()

klavoz.startTour({ goal: 'Where are the people I blocked?' })
klavoz.openAsk()                       // opens the question, for a button of your own
klavoz.goalReached()                   // after a save: the tour ends
klavoz.report('list saved')            // it goes on, and the model decides whether that was the goal
klavoz.setRequirements('form', errors) // what still blocks the goal; [] clears
klavoz.on('tour:end', e => analytics.track('tour', e))
```

## Help it be right

It reads what a screen reader reads, so an accessible app works best:

- `accessibilityRole` and `accessibilityLabel` on controls, above all on those that only show an icon.
- `accessibilityState` for selected, checked and disabled ones; `accessibilityRole="header"` on titles.
- A `testID` on the important controls. Not required, but a step then says the same in every language.

## Privacy

What a field holds is never sent, only `(filled)` or `(empty)`. E-mail addresses, long numbers, ids and tokens in labels are
masked. Other text of controls, headings and dialogs goes to the model as it is, names included: leave such areas out with
`ignore`.

## Status

Beta. Tested in one real app (Expo, Expo Router, React Native 0.88) on one Android 12 phone, in a release build with code shrinking:
tabs, stacks, lists that must be scrolled, text fields, modals, light and dark mode. Reading a screen took 3-12 ms there, a step of
Claude Haiku 5.5 about 1-2 seconds.

- **iOS is not tested.** Nothing in it is meant for Android only, but do not ship it there yet.
- It reads React Native's internals, as there is no public way to see the screen. The parts it needs are in 0.82, 0.83, 0.88 and 0.89; it
  ran only on 0.88. Try it after each React Native upgrade.
- What is drawn without React Native views (a map, a game, a web view) cannot be pointed at.
- Not in it yet: a chat component, the app map check and recorded tours of the web packages.

Apache-2.0
