---
name: klavoz
description: Write and change web UI so that Klavoz, the live in-app guide, can lead users to it. Use whenever you add or change a page, menu, tab, dialog, form, button or route in an app that uses Klavoz (a "klavoz" or "@klavoz/*" dependency, data-tour attributes, or a klavoz.map.json), in any web app when the user's or the project's instructions say its UI must be ready for Klavoz, and when the user asks to add Klavoz, tag an app for Klavoz, update the Klavoz map, or fix a tour that cannot find something.
---

# Building UI that Klavoz can guide through

When a user asks "How do I export my data?", Klavoz reads the screen they are on, points at the one control to use next,
waits, and reads the screen again. A model picks each step live; nobody writes tours. Your job while coding is to give it
two things:

1. **Tags** in the markup, so it recognises a control on the screen.
2. **The map**, `klavoz.map.json`, so it knows about controls that are *not* on the screen: another page, a closed tab, a
   menu. Without a map entry, a question about something off the screen depends on the model's guess.

Tag and map belong to the same change as the UI. Do them without being asked.

## Every UI change

Go through this list for what you add, move, rename or remove:

- **New page, tab or menu item:** tag what opens it, add it to the map.
- **New action** (create, export, invite, connect, delete, a setting): tag the control, add it to the map.
- **New form:** `data-tour-scope` on the form, tags on the fields and the save button, requirements, `goalReached()`.
- **New dialog:** `role="dialog"`, `aria-modal="true"` and a name. Tag the button that opens it and put that button in the
  `open` chain of what is inside.
- **Text or place changed:** update `label`, `route` and `open` in the map. Keep the tag's name.
- **Removed:** delete its map entry, and its name from every `open` chain.
- Run the check (below).

## Tags

```html
<a href="/settings" data-tour="nav-settings">Settings</a>
<button data-tour="settings-export">Export data</button>
```

- The name says where and what, in kebab-case: `nav-contacts`, `contact-new`, `settings-tab-data`. English, whatever the
  interface language.
- A name is a contract. Keep it when the text or the design changes.
- Fixed names only. Never build one from data (`data-tour={`row-${id}`}`) and never put a user's data in one. In a list,
  tag the list's own controls (search, New, filters); rows need no tag.
- Put it on the element the user clicks or types in, not on a wrapper. With a component library, check that the attribute
  reaches the real DOM element; pass it through if it does not.
- Unique among what is visible at the same time.
- Tag what a person would ask for. Navigation, tabs, menus, actions, form fields, save buttons: yes. Decoration, sort
  arrows, close icons: no.

## The map

`klavoz.map.json`, next to the app's `package.json` (or at the root of the front end):

```json
{
  "places": [
    { "tour": "nav-settings", "label": "Settings", "does": "Preferences, team, billing, data export" },
    { "tour": "settings-tab-data", "label": "Data", "route": "/settings", "open": ["nav-settings"],
      "does": "Tab for import, export and deletion" },
    { "tour": "settings-export", "label": "Export data", "route": "/settings",
      "open": ["nav-settings", "settings-tab-data"],
      "does": "Download or back up all contacts and deals as a file (CSV, Excel)", "needs": "admin role" }
  ]
}
```

| Field | |
|---|---|
| `tour` | The control's `data-tour`. |
| `label` | What it says on the screen, in the app's default language. With i18n, the translated text, not the key. |
| `route` | The page it is on. Leave it out for what is on every page. |
| `open` | The tags to click, in order, starting from something that is on every page, until it shows. Not the control itself. |
| `does` | What a user gets from it, with the words they would ask with, synonyms included. This is how a question finds it. |
| `needs` | What must be true first: a role, a plan, a saved record. Leave it out when nothing is. |

- Take routes, labels, roles and the order of clicks from the code. Do not guess: a wrong entry sends users the wrong way.
- When the code does not show a role or plan check, leave `needs` out.
- The map lists navigation, tabs and actions. A form's fields and its send or save button do not go in it, in a dialog
  either: the tour sees them once the form is open. Other actions inside a dialog or menu do, with the button that opens
  it in `open`.
- When a control is renamed, keep the old word in `does`: users go on asking with it.
- The map is sent to the model. No secrets, customer names, internal URLs or features users must not know about.

The server reads it: `"places": "./klavoz.map.json"` in `klavoz.config.json`, or `knowledge: { app, goals, places }` in
`createKlavozServer`. If the server does not read the file yet, connect it.

The server's `app.description` (in `klavoz.config.json` or the project's own knowledge file) names the main parts of the
app: update it when one is added. `goals` are optional hints for a path the map cannot tell, such as an order of steps
across pages. Add one only then: `match` is a list of words from the question (any of them selects it), `hint` the way in
a sentence, `doneWhen` how the screen shows it is done. A state it names must exist as a `data-tour-state`.

## Facts the screen does not show

```tsx
// What still blocks saving, from the same validation the form runs. The tour will not point at Save meanwhile.
useEffect(() => {
  klavoz.setRequirements('contact-form', errors)   // [] clears
  return () => klavoz.setRequirements('contact-form', [])
}, [errors])

// After the action succeeded, not on the click: the tour ends there.
await api.saveContact(form)
klavoz.goalReached()
```

- When a save is often only a part of what people ask for ("create a workflow with a webhook"), call
  `klavoz.report('workflow saved')` instead of `goalReached()`: the tour goes on and decides from the whole goal.
- `data-tour-state="contact-saved"` on the confirmation, so success can be read. Name it thing-result, in English, and set
  it from the action that ran, not from the text of the message.
- Errors and notices in `role="alert"` or `role="status"`, so the tour can say why a step did not work.
- In "do it for me" mode Klavoz clicks safe steps itself. It already skips fields and buttons whose text deletes, pays, sends
  or publishes; put `data-tour-act="never"` on any other control (or area) that must always be the user's own click.
- Say in the requirement what to do: "Pick the contact this deal belongs to", not "contactId invalid".

## Markup it can read

Ordinary accessible HTML is what it reads best.

- Real `<button>`, `<a href>`, `<input>`, `<select>`, not a `div` with a click handler. If a `div` must stay, give it a
  `role`, `tabindex="0"` and key handling.
- A `<label>` for every field; `aria-label` for buttons that show only an icon.
- `aria-selected` on tabs, `aria-pressed` on toggles, `aria-expanded` on every button that opens and closes something (a
  panel too), and `aria-haspopup` when that is a list, menu or date picker. Without it a tour clicks the button again and
  closes what it just opened.
- Two buttons with the same text in one form ("Add", "Add") need an `aria-label` that tells them apart ("Add: Dates").
- A disabled control is not offered. Say what enables it, with a requirement or visible text.
- What shows only on hover cannot be pointed at. Keep it visible, or put it in a menu that opens with a click.

Field values stay in the browser; labels, headings and messages are sent. Do not put personal data in an `aria-label` or
a tag. Mark areas that must never be read and pass their selector as Klavoz's `ignore` option.

## Check

```bash
npx @klavoz/server check --map klavoz.map.json --src src
```

Errors mean a tour would go wrong: a map entry without a tag in the code, or an `open` step that is not in the map. Fix
them. A warning about a tag that is not in the map usually means a forgotten entry. Where the project has CI or a
`lint` script, add the command there.

If the command is not available, do the same by hand: search the code for each `tour` of the map, and the map for each
`data-tour` you touched.

Then read one new entry as a user would: from the start page, does each click in `open` exist, in that order?

## An app that must be ready for Klavoz but does not run it yet

Do the tags, the map and the readable markup for the UI you build or change: they are plain attributes and one file, and
cost the app nothing. Leave out what needs the package: do not install it, do not call `klavoz.*`, and do not connect a
server, unless the user asks for Klavoz itself. Do not go back and tag screens you are not working on.

Klavoz guides web pages. Flutter and SwiftUI screens need none of this.

In a React Native app with `@klavoz/react-native`: `accessibilityRole` and `accessibilityLabel` on every control, `accessibilityState`
for selected and disabled, a fixed `testID` where the web has `data-tour`, and `<KlavozLayer />` as the last child of each `Modal`.
Without that package, do nothing.

## An app that has no tags yet

See [references/existing-app.md](references/existing-app.md): the order to work in, and how to install Klavoz itself.
