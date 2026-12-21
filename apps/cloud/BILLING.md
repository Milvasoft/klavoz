# Billing: what is there and what is left to do

Klavoz Cloud meters every project and stops it at its monthly quota. It takes no payments. This file is the TODO for
that part.

## What exists

- **Plans** (`src/plans.ts`, `PLANS`): `free`, `pro`, `business`, `custom`, each a monthly quota. The numbers are
  placeholders.
- **Quota** per project: the plan's, with the project's own `quota` over it field by field (set by the operator in the
  console or with `PATCH /api/projects/:id { "quota": { ... } }`).
- **Metering** per project per calendar month (UTC): tour steps (those shown again without the model counted apart),
  chat answers, input and output tokens, cost at the catalog's prices, and the cost on Cloud's own keys.
- **The stop**: a tour step or chat request over the quota gets `402` with `{ "error": "...", "code": "quota_exceeded" }`
  and `Retry-After` until the next month. The per-client and per-key rate limits of the server still answer `429`.
- **The hook** (`BillingHook` in `src/plans.ts`), passed as `billing` to `createCloud`:
  - `usage(projectId, event, month, totals)` after each metered request,
  - `quotaReached(projectId, month, totals, quota)` when a request is refused,
  - `planChanged(projectId, plan)` when the operator sets another plan.

## How plan limits map to the quota

| Plan field | Counts | Stopped requests |
|---|---|---|
| `steps` | Tour steps, replayed ones included (they cost no tokens but are the product's unit) | `POST /v1/tour/next` |
| `chats` | Chat answers | `POST /v1/chat` |
| `usd` | Model cost on Cloud's own provider keys, at the prices in `KLAVOZ_CLOUD_MODELS` | both |

- A project with its own key (BYOK) pays its provider itself: its requests count toward `steps` and `chats`, not `usd`.
- A model without a price in the catalog adds nothing to `usd`.
- `0` or no value is no limit.

## TODO

1. **Decide the plans**: names, prices, and the `steps` / `chats` / `usd` of each. Decide whether `usd` is a hidden
   guard on Cloud's margin (likely) or something shown to customers.
2. **Overage**: hard stop (today) or pay per step past the quota. With overage, `overQuota` in `src/plans.ts` only stops
   at a spending cap the customer sets, and `usage()` reports the extra steps as metered usage.
3. **Payment provider** (Stripe or another, decided with the pricing): a `BillingHook` that
   - creates the customer and subscription on `planChanged`,
   - reports metered usage from `usage` (batched, such as once an hour, not one call per step),
   - e-mails the owner from `quotaReached` (once per month, not per request).
4. **Webhooks back**: an endpoint for the provider's events (paid, failed, cancelled) that sets the project's `plan` or
   `disabled`. Verify the signature.
5. **Self-service sign-up**: today the operator creates projects. Checkout would create the project and show the admin
   key once.
6. **Invoices and history**: usage is kept per month (`usage:<id>:<month>` in Redis for 460 days, or in
   `projects.json`); an export for accounting is not built.
7. **Warnings before the stop**: e-mail at 80 % and 100 % of a quota.
