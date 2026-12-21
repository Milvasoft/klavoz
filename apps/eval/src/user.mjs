// The simulated user: starts a tour with a goal and does what each step shows. A pointed control is clicked with a real
// mouse event at the middle of the spotlight; a field gets a plausible value typed in; a list gets its first choice; a step
// with nothing to point at is answered with the bubble's own button. It never does anything the tour did not show.

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// ---------- functions that run in the page (they may use nothing from this file) ----------

function hookPage() {
  const k = window.klavoz
  if (!k) return false
  const ev = window.__eval = { steps: [], ends: [], errors: [], reached: false }
  k.on('tour:step', p => ev.steps.push({
    number: p.number, mode: p.mode, target: p.step.target, text: p.step.text, waitFor: p.step.waitFor, done: p.step.done,
    metrics: p.step.metrics ?? null, elements: p.elements, screenMs: p.screenMs
  }))
  k.on('tour:end', p => ev.ends.push(p))
  k.on('tour:error', p => ev.errors.push(p.message))
  const original = k.goalReached
  k.goalReached = () => { ev.reached = true; return original.call(k) }
  return true
}

function startTour(goal, mode, model) {
  const k = window.klavoz
  k.setMode(mode)
  void k.startTour({ goal, model: model || undefined })
  return true
}

function pageStatus(success, from) {
  const ev = window.__eval
  let ok = !!(success.reached || success.route || success.selector)
  if (success.reached) ok = ok && ev.reached
  if (success.route) ok = ok && window.location.pathname === success.route
  if (success.selector) ok = ok && !!document.querySelector(success.selector)
  const bubble = document.querySelector('[data-klavoz-ui="tour"]')?.shadowRoot?.querySelector('.bubble')
  return { success: ok, appReached: ev.reached, steps: ev.steps.slice(from), count: ev.steps.length, errors: ev.errors, ended: ev.ends.length > 0, status: bubble?.getAttribute('data-status') ?? null, route: window.location.pathname }
}

/** Middle of the spotlight, from the place the tour gave it (not its moving frame). */
function spotPoint() {
  const spot = document.querySelector('[data-klavoz-ui="tour"]')?.shadowRoot?.querySelector('.spot')
  if (!spot || spot.hidden) return null
  const n = v => parseFloat(v)
  const [top, left, width, height] = [n(spot.style.top), n(spot.style.left), n(spot.style.width), n(spot.style.height)]
  if (![top, left, width, height].every(Number.isFinite)) return null
  return { x: Math.round(left + width / 2), y: Math.round(top + height / 2) }
}

function describeAt(x, y) {
  const hit = document.elementFromPoint(x, y)
  if (!hit) return null
  let el = hit.closest('input, textarea, select, button, a, [role], label, [data-tour]') ?? hit
  if (el.tagName === 'LABEL' && el.control && el.control.type !== 'checkbox' && el.control.type !== 'radio') el = el.control
  const text = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent || '').replace(/\s+/g, ' ').trim()
  const field = el.closest('label')?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
  return {
    tag: el.tagName.toLowerCase(), type: el.getAttribute('type') ?? '', tour: el.getAttribute('data-tour') ?? '',
    label: text.slice(0, 60), field: field.slice(0, 60), placeholder: el.getAttribute('placeholder') ?? '',
    value: 'value' in el ? String(el.value ?? '') : '', disabled: !!el.disabled
  }
}

/** Picks the first real choice of the list at the point, the way React sees a user's pick. */
function pickAt(x, y) {
  const hit = document.elementFromPoint(x, y)
  const el = hit?.closest('select') ?? (hit?.tagName === 'LABEL' ? hit.control : null)
  if (!el || el.tagName !== 'SELECT') return null
  const option = [...el.options].find(o => o.value && !o.disabled && o.value !== el.value)
  if (!option) return null
  el.focus()
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, option.value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
  return option.textContent.trim()
}

function selectFocused() {
  const el = document.activeElement
  if (el && typeof el.select === 'function' && el.value) el.select()
  return el?.tagName?.toLowerCase() ?? null
}

/** Presses the bubble's main button (Next, Finish) or its plain one (Skip). */
function pressBubble(which) {
  const bubble = document.querySelector('[data-klavoz-ui="tour"]')?.shadowRoot?.querySelector('.bubble')
  const button = bubble?.querySelector(which === 'skip' ? '.foot .btn:not(.primary)' : '.foot .btn.primary')
  if (!button) return null
  button.click()
  return button.textContent.trim()
}

function stopTour() {
  window.klavoz?.stopTour()
  return true
}

// ---------- the user ----------

/** A value a person would type into this field. */
export function plausibleValue(d) {
  const words = `${d.type} ${d.tour} ${d.placeholder} ${d.label} ${d.field}`.toLowerCase()
  if (d.type === 'email' || /e-?mail|@/.test(words)) return 'grace.hopper@example.com'
  if (d.type === 'number' || /amount|price|tutar|miktar/.test(words)) return '2500'
  if (/company|şirket|firma/.test(words)) return 'Navy Labs'
  if (/title|başlık|what is being sold/.test(words)) return 'Compiler licence'
  if (/name|ad[ıi]?\b|isim/.test(words)) return 'Grace Hopper'
  if (d.type === 'tel' || /phone|telefon/.test(words)) return '+1 555 0100'
  if (d.type === 'url') return 'https://example.com'
  if (d.type === 'date') return '2027-01-15'
  return 'Eval test'
}

const isTextField = d => (d.tag === 'input' && !/^(checkbox|radio|button|submit|reset|file|range|color)$/.test(d.type)) || d.tag === 'textarea'

/**
 * Runs one goal and gives its result. opts: origin, model, maxSteps, stepTimeout, goalTimeout, log.
 * A failure of the harness itself (the page did not load, DevTools broke) is in harnessError; a tour that went wrong is not.
 */
export async function runGoal(page, goal, opts) {
  const result = {
    id: goal.id, goal: goal.goal, mode: goal.mode, start: goal.start, tags: goal.tags ?? [],
    reached: false, outcome: '', steps: 0, modelMs: 0, inputTokens: 0, outputTokens: 0, cost: null,
    wallMs: 0, model: null, error: null, harnessError: null, trace: []
  }
  const started = Date.now()
  const log = opts.log ?? (() => {})
  try {
    page.errors.length = 0
    await page.goto(`${opts.origin}${goal.start}?eval`)
    const ready = await until(() => page.evaluate('!!window.klavoz && document.readyState === "complete"'), 20_000)
    if (!ready) throw new Error(`the demo did not start at ${goal.start} (no window.klavoz)${page.errors.length ? `: ${page.errors[0]}` : ''}`)
    await sleep(200)
    if (!await page.call(hookPage)) throw new Error('could not hook the Klavoz instance')
    await page.call(startTour, goal.goal, goal.mode, opts.model)

    let seen = 0
    let latest = null
    const deadline = started + (goal.timeoutMs ?? opts.goalTimeout)
    for (;;) {
      // Waits for the next step, the goal, or the end of the tour.
      let status = null
      let skipped = false
      const stepDeadline = Math.min(deadline, Date.now() + opts.stepTimeout)
      for (;;) {
        status = await page.call(pageStatus, goal.success, seen)
        if (status.success || status.appReached || status.count > seen || status.ended || status.status === 'error' || status.errors.length) break
        if (Date.now() > stepDeadline) {
          // The step waits for something the user did (a click on a disabled button): the user skips it once.
          if (!skipped && latest && Date.now() < deadline && await page.call(pressBubble, 'skip')) {
            skipped = true
            result.trace.push({ action: 'skip (nothing happened)' })
            continue
          }
          break
        }
        await sleep(150)
      }

      for (const step of status.steps) {
        const m = step.metrics
        if (m) {
          result.modelMs += m.modelMs ?? 0
          result.inputTokens += m.inputTokens ?? 0
          result.outputTokens += m.outputTokens ?? 0
          if (m.cost != null) result.cost = (result.cost ?? 0) + m.cost
          result.model ??= m.model ?? null
        }
        result.trace.push({ n: step.number, text: step.text, waitFor: step.waitFor, done: step.done, modelMs: m?.modelMs ?? null, tokens: (m?.inputTokens ?? 0) + (m?.outputTokens ?? 0), invalidTarget: !!m?.inventedTarget })
        latest = step
      }
      seen = status.count
      result.steps = seen

      if (status.success) { result.outcome = 'goal'; break }
      // The app finished something, but not what the goal asked for (a contact saved on the way to an export).
      if (status.appReached) {
        // The app says so before its page shows it.
        await sleep(500)
        const after = await page.call(pageStatus, goal.success, seen)
        result.outcome = after.success ? 'goal' : 'other-goal'
        break
      }
      if (status.status === 'error' || status.errors.length) { result.outcome = 'error'; result.error = status.errors.at(-1) ?? 'the tour showed an error'; break }
      if (status.ended) { result.outcome = 'ended'; break }
      if (!status.steps.length) { result.outcome = seen ? 'stuck' : 'no-step'; break }
      if (latest.done) {
        // The model says it is done: the goal may still need a moment to show.
        await sleep(800)
        const after = await page.call(pageStatus, goal.success, seen)
        result.outcome = after.success ? 'goal' : 'model-done'
        break
      }
      if (seen >= opts.maxSteps) { result.outcome = 'max-steps'; break }
      if (Date.now() > deadline) { result.outcome = 'timeout'; break }

      const action = await act(page, latest)
      const last = result.trace.at(-1)
      if (last) last.action = action
      log(`    ${latest.number}. ${latest.text}  →  ${action}`)
    }
    result.reached = result.outcome === 'goal'
  } catch (e) {
    result.outcome = 'harness-error'
    result.harnessError = e instanceof Error ? e.message : String(e)
  } finally {
    await page.call(stopTour).catch(() => {})
    result.wallMs = Date.now() - started
  }
  return result
}

/** Does what the step shows; gives a short description of it. */
async function act(page, step) {
  if (!step.target || step.waitFor === 'none') {
    const pressed = await page.call(pressBubble, 'primary')
    return pressed ? `press ${pressed}` : 'nothing to do'
  }
  // The spotlight is drawn on the next frame.
  let point = null
  await until(async () => (point = await page.call(spotPoint)), 1500, 50)
  if (!point) {
    const skipped = await page.call(pressBubble, 'skip')
    return skipped ? 'skip (no spotlight)' : 'nothing to do (no spotlight)'
  }
  const d = await page.call(describeAt, point.x, point.y)
  const name = d ? (d.tour || d.label || d.tag) : '?'
  if (d?.tag === 'select') {
    const picked = await page.call(pickAt, point.x, point.y)
    return picked ? `pick "${picked}" in ${name}` : `click ${name} (no choice left)`
  }
  await page.click(point.x, point.y)
  if (d && isTextField(d)) {
    await sleep(100)
    await page.call(selectFocused)
    const value = plausibleValue(d)
    await page.type(value)
    return `type "${value}" in ${name}`
  }
  return `click ${name}`
}

async function until(check, timeoutMs, every = 150) {
  const end = Date.now() + timeoutMs
  for (;;) {
    try { if (await check()) return true } catch { /* the page is loading */ }
    if (Date.now() > end) return false
    await sleep(every)
  }
}
