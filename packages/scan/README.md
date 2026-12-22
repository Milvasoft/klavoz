# @klavoz/scan

Writes a first draft of `klavoz.map.json` for an app that has none. It opens the running app in a local Chrome or Edge,
reads the visible controls the way Klavoz's own screen reader does, follows the links of the same site and clicks tabs
and menu buttons to see what they reveal. The result is a map with routes and `open` chains already filled in, and a
suggested `data-tour` name for every control that has none yet.

With `--src` it also adds those tags to the source code, after showing you the diff, and with `--describe` a language
model writes what each place is for. Without them, both are left to you. Either way it is a start, not the finished map:
read it, and check it with `klavoz-server check`.

No puppeteer or playwright: it drives the browser over the DevTools Protocol with Node's own `WebSocket` and `fetch`
(Node 22.4 or later), in a fresh throw-away profile.

## Use

```sh
npx @klavoz/scan --url http://localhost:5173                              # the map only
npx @klavoz/scan --url http://localhost:5173 --src src                    # and the tags: shows a diff, then asks
ANTHROPIC_API_KEY=... npx @klavoz/scan --url http://localhost:5173 --src src --describe
```

| Option | |
|---|---|
| `--url` | The running app, start page. Required. |
| `--out` | Where to write the map (`klavoz.map.json`). An existing file is kept unless `--force`. |
| `--max-pages` | Most pages to open (30). |
| `--max-clicks` | Most tabs and menus to click on one page (20). |
| `--depth` | How many clicks deep on one page, such as a menu and its submenu (2). |
| `--login-script` | An ES module that signs in first (below). |
| `--src` | The folder with the app's source code. Shows where each suggested tag goes and asks before it writes. Without a terminal to ask in, it only shows. |
| `--apply` | Write the tags without asking. |
| `--no-verify` | Do not scan again to see that the new tags reach the page. |
| `--describe` | Let a language model write each `does` and settle which tag is meant when several fit. |
| `--model` | The model for `--describe`, as `provider/model`. An Anthropic key needs none. |
| `--headed` | Show the browser window. |
| `--chrome` | The browser to use. Otherwise `KLAVOZ_CHROME` or `CHROME_PATH`, then Chrome, Edge, Chromium and Brave on their usual paths on Windows, macOS and Linux. |
| `--force` | Overwrite `--out`. |
| `--quiet` | No progress lines. |

It prints a report: the pages it visited, the places it found, the controls that need a `data-tour` (with the name it
suggests), what it did not click and why, and pages it could not reach from the start.

## What it writes

```json
{
  "places": [
    {"tour": "nav-contacts", "label": "Contacts", "does": "TODO: describe. Opens the Contacts page", "suggested": true},
    {"tour": "contact-new", "label": "New contact", "route": "/contacts", "open": ["nav-contacts"], "does": "TODO: describe. \"New contact\" on Contacts", "suggested": true},
    {"tour": "settings-export", "label": "Export data", "route": "/settings", "open": ["nav-settings", "settings-tab-data"], "does": "TODO: describe. \"Export data\" on Settings > Data"}
  ]
}
```

- **`tour`**: the control's `data-tour` when it has one. Otherwise a suggested name, marked `"suggested": true`:
  `nav-<label>` for navigation, `<page>-tab-<label>` for a tab, `<page>-<label>` for an action (with the page's own thing
  first: "New contact" on `/contacts` becomes `contact-new`). Add the attribute to the code, or rename it in the map
  first, then drop `suggested`.
- **`route`**: the page, with record ids folded (`/contacts/42` → `/contacts/:id`). Left out for what is on (nearly)
  every page.
- **`open`**: the global link to the page, or the way the crawl came to it, followed by the tabs and menus clicked there.
- **`does`**: a guess from the label, the page heading and the control's `title`, starting with `TODO`. Rewrite it in the
  words users ask with; that is how a question finds the place.
- **`needs`** is never written: the scanner cannot see roles or plans.

Left out, as the skill says: form fields and their save buttons, the rows of a list (one row page is still visited),
links to other sites, and Klavoz's own UI (`[data-klavoz-ui]`). A checkbox or switch outside a form is a setting and is
kept.

## Adding the tags to the code

`--src src` looks for the one tag that makes each control and adds `data-tour="…"` to it. That attribute is all it writes:

```diff
- <button className="primary" onClick={create}>New contact</button>
+ <button data-tour="contact-new" className="primary" onClick={create}>New contact</button>
```

It reads JSX and TSX, Vue, Svelte, Astro, HTML, Razor and other templates, and compares what the browser showed with the
code: the text (also through translation keys, `t('nav.orders')`, when the app's JSON, JS or TS language files are in the
project), where a link goes, the role, and the page, through the router, the file names and the imports.

- **A menu made from a list** (`items.map(i => <Link to={i.to}>{i.label}</Link>)`) gets a `tour` field on each item and
  `data-tour={i.tour}` on the tag. When the list has a declared type, which would refuse the field, it only tells you.
- **When several tags fit**, or one tag makes controls on several pages, it changes nothing and lists them. With
  `--describe` the model picks from that list, or leaves it open.
- **After writing** it scans again. A tag on a component that does not hand `data-tour` on to its element never reaches
  the page; it names the component and where it is declared.
- Files that changed while it ran are not touched, and then no file is.

Commit first, so the change is easy to look through and to undo. Run the app from its dev server, so the second scan sees
the new tags.

## Letting a model describe

`--describe` fills in every `does` that says TODO, in the language of the labels. A `does` you wrote is never changed. The
model sees the labels, page titles and routes, and with `--src` some ten lines of code around each control; e-mail
addresses, long numbers and tokens in them are masked. It answers with text and a choice, it never writes code. Read what
it wrote: it knows only what is on the screen and in those lines.

Keys and providers are those of [`@klavoz/server`](../server): `ANTHROPIC_API_KEY`, or another provider's key with
`--model openai/<model>`. For a model on your own machine, set `KLAVOZ_COMPATIBLE_URL=http://localhost:11434/v1` and
`--model ollama/<model>`. A small model that thinks before it answers can use its whole answer up on that; the draft
then stays as it was.

## What it never clicks

The crawl only clicks controls that open something (`aria-haspopup`, `aria-expanded="false"`, `<summary>`) and tabs that
are not selected, and it follows links of the same site. Even those are left alone when they look risky:

- **Losing data:** delete, remove, destroy, erase, purge, wipe, discard, drop, clear, reset, truncate, trash, archive,
  unlink, disconnect, uninstall, revoke, deactivate, disable, terminate, kill, cancel; sil, kaldır, temizle, sıfırla,
  boşalt, iptal, vazgeç, arşivle, devre dışı.
- **Changing data:** save, submit, apply, confirm, approve, reject, accept, decline, update, import, upload, restore,
  rollback, deploy, publish, merge, run, execute, trigger, start, stop, restart, retry, resend, regenerate, rotate,
  duplicate, clone, move, transfer; kaydet, yayınla, onayla, reddet, kabul, güncelle, yükle, içe aktar, çalıştır,
  başlat, durdur, taşı, kopyala.
- **Money:** pay, purchase, buy, checkout, order, subscribe, unsubscribe, upgrade, downgrade, charge, refund, donate;
  öde, satın, sipariş ver, abone ol, yükselt.
- **Sending:** send, post, share, invite, notify, reply, forward; gönder, paylaş, davet, bildir, yanıtla.
- **The session:** log out, sign out, log off, exit; çıkış, oturumu kapat.
- **By markup:** `type="submit"`, any button inside a `<form>`, a `danger`/`destructive` class, `data-method`,
  `data-confirm`, a `download` attribute.
- **Links** are checked only against losing data and the session ("Orders" is a page to see), and against addresses
  such as `/logout`, `/delete`, `/unsubscribe` and files (`.pdf`, `.csv`, `.zip`...). `mailto:`, `tel:` and other sites
  are never opened.

English words match whole words ("Posts" is not "post"); Turkish stems match the start of a word ("gönderin"). Labels
and the control's `data-tour` are both checked. Downloads and `beforeunload` prompts are refused by the browser.

Run it against a development or test copy of the app with test data, never against production: the deny list lowers
the risk, it cannot know what every button of every app does.

## Signing in

```js
// login.mjs
export default async ({ page, url }) => {
  await page.goto(new URL('/login', url).href)
  await page.type('input[name=email]', process.env.SCAN_USER)
  await page.type('input[name=password]', process.env.SCAN_PASSWORD)
  await page.click('button[type=submit]')
  await page.waitFor('nav')
}
```

`page` has `goto`, `click`, `type`, `enter`, `waitFor`, `evaluate`, `url`, and `cdp` for anything else. The session must
survive a page load (a cookie or storage): the crawl opens every page fresh. Keep credentials in the environment, not in
the script.

## From code

```ts
import { scan, mapJson, formatReport, readSource, findTags, insertionsOf, writeInsertions } from '@klavoz/scan'

const result = await scan({ url: 'http://localhost:5173', maxPages: 10 })
console.log(formatReport(result))
await writeFile('klavoz.map.json', mapJson(result.places))

const files = readSource('src')
const decisions = findTags(result.places, result.controls, files)   // found, unclear or missing, with the reason
writeInsertions('src', files, insertionsOf(decisions))
```

## Limits

- It sees what one signed-in user sees. Pages behind roles, feature flags, empty states or records that do not exist
  yet are not found.
- Plain buttons are not clicked, so a dialog opened by a button without `aria-haspopup` or `aria-expanded` is not found;
  nor is anything reached only through a form.
- A link that is a `<div>` with a click handler is not followed.
- A control whose text comes from a database or is put together at run time is not found in the code, nor is one whose
  tag is in another package.
- An app that keeps its session only in memory loses it on every page load.
