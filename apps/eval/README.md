# Klavoz tour eval

Runs real tours on the [demo app](../demo) from start to end and counts how many reach their goal. For each goal in
[goals.json](goals.json) it opens the demo in headless Chrome, starts a tour, and a simulated user does what every step
shows:

- a control in the spotlight gets a real mouse click in its middle (through the DevTools Protocol, as a user's click arrives);
- a field gets a plausible value typed in (a name, an e-mail, an amount), and a list gets its first choice;
- a step with nothing to point at is answered with the bubble's own button (Next).

The user never does anything the tour did not show. When a step waits for something that does not happen (a click on a
disabled button), the user presses Skip once.

It needs no packages beyond the workspace: Chrome is driven over the DevTools Protocol with Node's own `WebSocket`
(Node 22), so there is no puppeteer or Playwright. It is a workspace app (`apps/eval`) rather than a script so that it
can import `@klavoz/server` and start the server itself, with its own model, no request limits and no replay of learned
steps (every step comes from the model).

## Run it

```bash
pnpm install && pnpm build               # the eval serves apps/demo/dist
pnpm eval --mock                         # the mock model, no key
ANTHROPIC_API_KEY=... pnpm eval          # anthropic/claude-haiku-5-5
pnpm eval --model openai/gpt-5-mini      # any model the server knows, with its provider's key
```

Chrome is looked for in the usual places; set `CHROME_PATH` for another one (Chromium and Edge work too). The demo and
the server run on free ports, so a running `pnpm demo` is no problem.

| Option | |
|---|---|
| `--model <id>` | `provider/model`. Default `anthropic/claude-haiku-5-5` when `ANTHROPIC_API_KEY` is set, else `mock/mock`. |
| `--mock` | The mock model even when a key is set. |
| `--goals <file>`, `--only <ids>` | Another goals file; only some goals (comma separated). |
| `--out <dir>` | Where report.json and report.md go. Default `reports/latest` (ignored by git). |
| `--min-success <0..1>` | Exit 1 when a smaller share of goals is reached. Default 0. |
| `--smoke` | Exit 1 unless every goal got at least one step and the user acted. For the mock run in CI. |
| `--max-steps`, `--step-timeout`, `--goal-timeout` | Give up after 12 steps, 45 s for one step, 180 s for one goal (defaults). |
| `--no-map` | Without `klavoz.map.json`, to see what the map is worth. |
| `--price-input`, `--price-output` | USD per million tokens for the cost column. Known for Claude Haiku 5.5; other models show no cost without them. |
| `--headed` | Show the browser. `--quiet`: no line per step. |

It exits 1 also when the harness itself failed for a goal (the page did not load, Chrome went away).

## Goals

```json
{ "id": "export-tagged", "goal": "Where can I export my data?", "start": "/", "mode": "tagged",
  "success": { "reached": true, "selector": "[data-tour-state=\"export-ready\"]" }, "tags": ["map", "tab"] }
```

- `start`: the page the user is on when they ask.
- `mode`: `tagged` (the tour reads `data-tour` names), `untagged` (it ignores them and reads the page as it is) or `auto`.
- `success`: every condition given must hold. `reached`: the app called `klavoz.goalReached()`. `route`: the path the
  user is on. `selector`: an element on the page, such as a toast's `data-tour-state` or a `:checked` box.
- `timeoutMs` (optional) overrides `--goal-timeout`; `tags` only label the goal.

The 15 goals cover both modes, every page of the demo, a form with a select, a checkbox, a tab, goals that need the map
(export sits in a tab of another page) and two in Turkish.

## Outcomes

| Outcome | |
|---|---|
| `goal` | Reached. |
| `model-done` | The model said it was done, but the goal was not met. |
| `other-goal` | The app finished something else (a contact saved on the way to an export). |
| `max-steps`, `timeout` | Gave up. |
| `stuck` | No new step came even after Skip. `no-step`: not even a first one. |
| `ended`, `error` | The tour ended by itself or showed an error. |
| `harness-error` | The eval itself failed; this always fails the run. |

## Report

`report.json` has the summary (success rate, rate per mode, steps, median model time a step, tokens, cost) and every
goal with its trace: each step's text, what the user did, model time and tokens. `report.md` is the table below; in
GitHub Actions it is also written to the job summary.

Claude Haiku 5.5, 2026-12-21, on Windows:

| Goal | Mode | Start | Reached | Outcome | Steps | Model ms | Tokens in / out | Cost |
|---|---|---|---|---|---:|---:|---:|---:|
| How do I add a contact? | tagged | `/` | yes | goal | 5 | 4685 | 11558 / 337 | $0.0005 |
| How do I add a contact? | untagged | `/` | yes | goal | 5 | 4660 | 11265 / 412 | $0.0005 |
| I want to add a new customer | tagged | `/deals` | yes | goal | 5 | 4742 | 11884 / 380 | $0.0005 |
| How do I create a deal? | tagged | `/` | yes | goal | 6 | 5681 | 14266 / 394 | $0.0006 |
| How do I create a deal? | untagged | `/contacts` | yes | goal | 6 | 6340 | 13741 / 430 | $0.0006 |
| Where can I export my data? | tagged | `/` | yes | goal | 3 | 2833 | 6866 / 171 | $0.0003 |
| Where can I export my data? | untagged | `/deals` | yes | goal | 3 | 3364 | 6708 / 304 | $0.0003 |
| How do I download a backup of my contacts as a spreadsheet? | tagged | `/contacts` | yes | goal | 3 | 3005 | 6756 / 229 | $0.0003 |
| Turn on the weekly summary e-mail | tagged | `/` | yes | goal | 2 | 1751 | 4534 / 119 | $0.0002 |
| Turn on the weekly summary e-mail | untagged | `/contacts` | yes | goal | 2 | 1776 | 4437 / 119 | $0.0002 |
| Show me the data settings | tagged | `/contacts` | yes | goal | 2 | 1792 | 4540 / 110 | $0.0002 |
| Where can I see all my deals? | untagged | `/settings` | yes | goal | 1 | 1030 | 2165 / 53 | $0.0001 |
| Where do I see my total pipeline value? | tagged | `/deals` | yes | goal | 1 | 906 | 2220 / 74 | $0.0001 |
| Yeni bir kişi nasıl eklerim? | tagged | `/` | yes | goal | 5 | 5668 | 11900 / 494 | $0.0006 |
| Yeni bir satış fırsatı nasıl oluştururum? | untagged | `/` | yes | goal | 6 | 6513 | 14310 / 595 | $0.0007 |

15 of 15 reached, 55 steps, a median of 967 ms of model time a step, $0.0055 in all.

## In CI

- [ci.yml](../../.github/workflows/ci.yml) runs the eval with the mock model and `--smoke` on every push and pull request.
  The mock reaches only some goals; the run checks that the harness drives tours end to end.
- [eval.yml](../../.github/workflows/eval.yml) runs the real eval by hand (Run workflow: model, threshold) and every Monday,
  only when the repository has an `ANTHROPIC_API_KEY` secret. The report is uploaded as the `eval-report` artifact and
  shown in the job summary; the run fails below 80% reached by default.

A badge for the README:

```markdown
[![CI](https://github.com/Milvasoft/klavoz/actions/workflows/ci.yml/badge.svg)](https://github.com/Milvasoft/klavoz/actions/workflows/ci.yml)
```

## How the demo takes part

The demo puts its Klavoz instance on `window.klavoz` only when its address has `?eval` ([main.tsx](../demo/src/main.tsx)).
The eval listens to its `tour:step` events for the steps and their metrics, wraps `goalReached()` to see the app's own
signal, and sets the tour mode. The demo's built-in server address (`http://localhost:8787`) is swapped for the eval's
server as the files are served.
