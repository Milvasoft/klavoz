# @klavoz/scan

Writes a first draft of `klavoz.map.json` for an app that has none. It opens the running app in a local Chrome or Edge,
reads the visible controls the way Klavoz's own screen reader does, follows the links of the same site and clicks tabs
and menu buttons to see what they reveal. The result is a map with routes and `open` chains already filled in, and a
suggested `data-tour` name for every control that has none yet.

It is a start, not the finished map: a person still writes each `does`, adds the suggested tags to the code and checks
the result with `klavoz-server check`.

No puppeteer or playwright: it drives the browser over the DevTools Protocol with Node's own `WebSocket` and `fetch`
(Node 22.4 or later), in a fresh throw-away profile.

## Use

```sh
npx @klavoz/scan --url http://localhost:5173
```

| Option | |
|---|---|
| `--url` | The running app, start page. Required. |
| `--out` | Where to write the map (`klavoz.map.json`). An existing file is kept unless `--force`. |
| `--max-pages` | Most pages to open (30). |
| `--max-clicks` | Most tabs and menus to click on one page (20). |
| `--depth` | How many clicks deep on one page, such as a menu and its submenu (2). |
| `--login-script` | An ES module that signs in first (below). |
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
import { scan, mapJson, formatReport } from '@klavoz/scan'

const result = await scan({ url: 'http://localhost:5173', maxPages: 10 })
console.log(formatReport(result))
await writeFile('klavoz.map.json', mapJson(result.places))
```

## Limits

- It sees what one signed-in user sees. Pages behind roles, feature flags, empty states or records that do not exist
  yet are not found.
- Plain buttons are not clicked, so a dialog opened by a button without `aria-haspopup` or `aria-expanded` is not found;
  nor is anything reached only through a form.
- A link that is a `<div>` with a click handler is not followed.
- An app that keeps its session only in memory loses it on every page load.
