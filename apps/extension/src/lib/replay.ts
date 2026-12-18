import type { GoalRecording, RecordedStep } from '../shared/types.js'
import { hintFromSteps } from './goals.js'
import { CONTROL_SELECTOR, controlFor, labelFor, roleFor } from './selector.js'

const NOT_TYPED = ['input:checkbox', 'input:radio', 'input:range', 'input:file', 'input:color']

/** Whether the step is done by typing into it; everything else is a click or a choice. */
export function isTyped(step: Pick<RecordedStep, 'role' | 'tagName'>): boolean {
  return step.tagName === 'textarea' || (step.tagName === 'input' && step.role !== 'button' && !NOT_TYPED.includes(step.role))
}

/** What the bubble says for a recorded step. */
export function stepText(step: RecordedStep, locale = ''): string {
  const label = step.label.trim() || step.role
  const tr = locale.toLowerCase().startsWith('tr')
  if (isTyped(step)) return tr ? `"${label}" alanını doldur.` : `Fill in "${label}".`
  if (step.tagName === 'select') return tr ? `"${label}" için bir seçim yap.` : `Choose a value for "${label}".`
  return tr ? `"${label}" öğesine tıkla.` : `Click "${label}".`
}

/**
 * The recorded element on the page as it is now. A selector can match another element once the page changed, so its
 * match must still have the recorded label; else the first visible control with that label and role is taken.
 */
export function findRecorded(step: RecordedStep, visible: (el: Element) => boolean, doc: Document = document): Element | null {
  const usable = (el: Element) => !el.closest('[data-klavoz-ui]') && visible(el)
  const same = (el: Element) => labelFor(el) === step.label && roleFor(el) === step.role
  let matches: Element[] = []
  try { matches = [...doc.querySelectorAll(step.selector)].filter(usable) } catch { /* an old or edited selector */ }
  const exact = matches.find(same)
  if (exact) return exact
  const byLabel = [...doc.querySelectorAll(CONTROL_SELECTOR)].find(el => usable(el) && same(el))
  if (byLabel) return controlFor(byLabel)
  // A named element (not a position in the page) is the same one even when its label changed, such as "Save (2)".
  return matches.length === 1 && !step.selector.includes(':nth-of-type') && /[#[]/.test(step.selector) ? matches[0] : null
}

/** Goal text and hint for a live tour of a recorded goal. */
export function liveTourOf(goal: GoalRecording): { goal: string; hint: string } {
  const hint = goal.hint?.trim() || hintFromSteps(goal.steps)
  const done = goal.doneWhen?.trim()
  return { goal: goal.question.trim() || goal.id.replace(/-/g, ' '), hint: done ? `${hint} (reached when: ${done})` : hint }
}

export function isVisible(el: Element): boolean {
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return false
  const style = getComputedStyle(el)
  return style.visibility !== 'hidden' && style.display !== 'none'
}
