import { Component, Input, ViewEncapsulation, booleanAttribute, inject } from '@angular/core'
import { labelsEn } from 'klavoz'
import { KlavozService } from './klavoz.service.js'
import { injectStyles } from './styles.js'
import { ICONS } from './icons.js'

/** A Show me button for an existing chat: starts a tour with the goal. Projected content replaces the icon and "Show me". */
@Component({
  selector: 'klavoz-show-me',
  encapsulation: ViewEncapsulation.None,
  host: { style: 'display: contents' },
  template: `
<button type="button" data-klavoz-ui="show-me" [class]="className ?? 'klz-root klz-show-me'" (click)="onClick()" [title]="label" [attr.aria-label]="label">
  <ng-content><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path [attr.d]="tourPath" /></svg><span>{{ label }}</span></ng-content>
</button>
`
})
export class ShowMeButtonComponent {
  /** The goal to show; or use getGoal to read it at click time (the chat's input, say). */
  @Input() goal?: string
  @Input() getGoal?: () => string
  /** Do it for me: the tour does the steps itself instead of showing them. */
  @Input({ transform: booleanAttribute }) act = false
  /** Replaces the default classes. */
  @Input() className?: string

  private readonly klavoz = inject(KlavozService).klavoz
  protected readonly label = this.klavoz.labels?.showMe ?? labelsEn.showMe
  protected readonly tourPath = ICONS.tour

  constructor() {
    injectStyles()
  }

  protected onClick() {
    const text = (this.getGoal ? this.getGoal() : this.goal ?? '').trim()
    if (!text) return
    // act is newer than some cores; a variable keeps it out of the excess property check.
    const input: { goal: string; act?: boolean } = this.act ? { goal: text, act: true } : { goal: text }
    void this.klavoz.startTour(input)
  }
}
