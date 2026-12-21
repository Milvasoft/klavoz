import type { UsageEvent } from '@klavoz/server'

/** What a project may use in a calendar month (UTC). A missing or 0 limit is no limit. */
export interface Quota {
  /** Tour steps, those shown again without the model included. */
  steps?: number
  /** Chat answers. */
  chats?: number
  /** USD spent on Cloud's own provider keys (requests on the project's own key, BYOK, do not count). */
  usd?: number
}

export interface Plan {
  name: string
  quota: Quota
}

/**
 * The plans and their monthly limits. The numbers are placeholders until pricing is decided: see BILLING.md.
 * A project's own `quota` overrides its plan's, field by field.
 */
export const PLANS: Record<string, Plan> = {
  free: { name: 'free', quota: { steps: 300, chats: 100, usd: 1 } },
  pro: { name: 'pro', quota: { steps: 5000, chats: 2000, usd: 20 } },
  business: { name: 'business', quota: { steps: 50_000, chats: 20_000, usd: 200 } },
  custom: { name: 'custom', quota: {} }
}

export interface Usage {
  steps: number
  /** Of the steps, those shown again without the model. */
  replayedSteps: number
  chats: number
  inputTokens: number
  outputTokens: number
  /** USD at the models' prices, all of it. */
  cost: number
  /** USD on Cloud's own keys: what the USD quota counts. */
  cloudCost: number
}

export const USAGE_FIELDS = ['steps', 'replayedSteps', 'chats', 'inputTokens', 'outputTokens', 'cost', 'cloudCost'] as const
export const emptyUsage = (): Usage => ({ steps: 0, replayedSteps: 0, chats: 0, inputTokens: 0, outputTokens: 0, cost: 0, cloudCost: 0 })

/**
 * Where billing plugs in. Nothing calls a payment provider yet; see BILLING.md for the TODO.
 * Every method is optional and may be async; a failure is logged and does not stop a request.
 */
export interface BillingHook {
  /** After each metered request, with the month's totals after it. Report usage to the payment provider here. */
  usage?(projectId: string, event: UsageEvent, month: string, totals: Usage): void | Promise<void>
  /** A request was refused because the quota was used up: send an e-mail, offer an upgrade. */
  quotaReached?(projectId: string, month: string, totals: Usage, quota: Quota): void | Promise<void>
  /** A plan was set on a project (by the operator, later by checkout): start or change a subscription. */
  planChanged?(projectId: string, plan: string): void | Promise<void>
}

/** The quota in force: the plan's, with the project's own fields over it. */
export function quotaOf(plan: string, own: Quota | undefined): Quota {
  return { ...(PLANS[plan]?.quota ?? {}), ...cleanQuota(own) }
}

export function cleanQuota(q: unknown): Quota {
  const out: Quota = {}
  const given = (q ?? {}) as Record<string, unknown>
  for (const k of ['steps', 'chats', 'usd'] as const) {
    const v = given[k]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = v
  }
  return out
}

/** The first limit the month's usage reached for this kind of request, or null. */
export function overQuota(kind: 'tour-step' | 'chat', usage: Usage, quota: Quota): string | null {
  if (kind === 'tour-step' && quota.steps && usage.steps >= quota.steps) return `tour steps ${usage.steps} of ${quota.steps}`
  if (kind === 'chat' && quota.chats && usage.chats >= quota.chats) return `chat answers ${usage.chats} of ${quota.chats}`
  if (quota.usd && usage.cloudCost >= quota.usd) return `model cost $${usage.cloudCost.toFixed(2)} of $${quota.usd.toFixed(2)}`
  return null
}

/** The month a time is in, UTC: 2026-12. */
export const monthOf = (t: number) => new Date(t).toISOString().slice(0, 7)

/** The start of the next month, UTC. */
export function nextMonth(t: number): Date {
  const d = new Date(t)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
}
