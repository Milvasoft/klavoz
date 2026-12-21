import {
  Component, ElementRef, EventEmitter, Input, Output, ViewChild, ViewEncapsulation, afterRenderEffect, booleanAttribute, computed,
  effect, inject, signal, type OnDestroy, type OnInit
} from '@angular/core'
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser'
import { format, labelsEn, type ChatMessage, type ChatSettings, type Labels, type ModelOption, type TourMode } from 'klavoz'
import { KlavozService } from './klavoz.service.js'
import { renderMarkdown } from './markdown.js'
import { injectStyles } from './styles.js'
import { clean, load, local, price, session, store, themeVars, uid, type ChatItem } from './chat.js'
import { ICONS } from './icons.js'

/** A chat for apps that have none: streams answers from /v1/chat, starts tours, has model settings. */
@Component({
  selector: 'klavoz-chat',
  encapsulation: ViewEncapsulation.None,
  host: { style: 'display: contents' },
  template: `
@if (variant === 'floating' && !open()) {
  <div [class]="rootClass" [style]="vars" data-klavoz-ui="chat">
    <button type="button" class="klz-launcher" [class.klz-busy]="service.tourActive()" (click)="open.set(true)" [attr.aria-label]="L().openChat" [title]="L().openChat">
      <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="icons.chat" /></svg>
    </button>
  </div>
} @else {
  <div [class]="rootClass" [style]="vars" data-klavoz-ui="chat">
    <section class="klz-panel" [attr.role]="variant === 'floating' ? 'dialog' : 'region'" [attr.aria-label]="heading()">
      <header class="klz-header">
        <span class="klz-dot" aria-hidden="true"></span>
        <span class="klz-header-title">{{ heading() }}</span>
        @if (showSettings) {
          <button type="button" class="klz-icon-btn" [attr.aria-pressed]="settingsOpen()" [attr.aria-label]="L().settings" [title]="L().settings" (click)="settingsOpen.set(!settingsOpen())">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path [attr.d]="icons.gear" /></svg>
          </button>
        }
        @if (variant === 'floating') {
          <button type="button" class="klz-icon-btn" [attr.aria-label]="L().minimize" [title]="L().minimize" (click)="open.set(false)">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="icons.minus" /></svg>
          </button>
        }
      </header>

      @if (showSettings && settingsOpen()) {
        <div class="klz-settings">
          <label class="klz-field">
            {{ L().model }}
            <select (change)="setModel($event)">
              <option value="" [selected]="!settings().model">{{ fallback() ? L().defaultModel + ' (' + fallback() + ')' : L().defaultModel }}</option>
              @for (m of models(); track m.id) {
                <option [value]="m.id" [selected]="m.id === settings().model">{{ m.label }}{{ price(m) }}</option>
              }
            </select>
          </label>
          @if (hasTemperature()) {
            <label class="klz-field">
              <span class="klz-field-row"><span>{{ L().temperature }}</span><span>{{ settings().temperature == null ? '–' : temperature().toFixed(1) }}</span></span>
              <input type="range" min="0" max="1" step="0.1" [value]="temperature()" (input)="setTemperature($event)" />
            </label>
          }
          <label class="klz-field">
            {{ L().maxTokens }}
            <input type="number" min="1" step="64" placeholder="–" [value]="settings().maxTokens ?? ''" (input)="setMaxTokens($event)" />
          </label>
          <label class="klz-field">
            {{ L().tourMode }}
            <select (change)="setMode($event)">
              <option value="auto" [selected]="mode() === 'auto'">{{ L().modeAuto }}</option>
              <option value="tagged" [selected]="mode() === 'tagged'">{{ L().modeTagged }}</option>
              <option value="untagged" [selected]="mode() === 'untagged'">{{ L().modeUntagged }}</option>
            </select>
          </label>
          <button type="button" class="klz-link" (click)="clear()">{{ L().clear }}</button>
        </div>
      }

      <div class="klz-thread" #thread role="log" aria-live="polite">
        @if (!items().length && !welcomeHtml()) {
          <p class="klz-intro">{{ L().chatIntro }}</p>
        }
        @if (welcomeHtml()) {
          <div class="klz-msg klz-msg-assistant" [innerHTML]="welcomeHtml()"></div>
        }
        @for (item of view(); track item.id) {
          @if (item.role === 'tour') {
            <div class="klz-chip">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path [attr.d]="icons.tour" /></svg>
              <span>{{ showingYou(item.content) }}</span>
            </div>
          } @else if (item.role === 'user') {
            <div class="klz-msg klz-msg-user">{{ item.content }}</div>
          } @else {
            <div class="klz-msg klz-msg-assistant" [class.klz-msg-error]="item.error">
              @if (item.html) {
                <div [innerHTML]="item.html"></div>
              } @else {
                <span class="klz-typing" [attr.aria-label]="L().thinking"><span></span><span></span><span></span></span>
              }
            </div>
          }
        }
        @if (!items().length && suggestions.length > 0) {
          <div class="klz-suggestions">
            @for (s of suggestions; track s) {
              <button type="button" class="klz-suggestion" (click)="send(s)">{{ s }}</button>
            }
          </div>
        }
      </div>

      <form class="klz-composer" (submit)="onSubmit($event)">
        <label class="klz-sr" [attr.for]="storageKey + '-input'">{{ placeholderText() }}</label>
        <textarea
          #inputEl
          [id]="storageKey + '-input'"
          class="klz-input"
          rows="1"
          [value]="input()"
          [placeholder]="placeholderText()"
          (input)="onInput($event)"
          (keydown)="onKeyDown($event)"
        ></textarea>
        <button type="button" class="klz-icon-btn" (click)="showMe()" [disabled]="!input().trim()" [attr.aria-label]="L().showMe" [title]="L().showMe">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path [attr.d]="icons.tour" /></svg>
        </button>
        @if (streamingId()) {
          <button type="submit" class="klz-send" [attr.aria-label]="L().stop" [title]="L().stop">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5" /></svg>
          </button>
        } @else {
          <button type="submit" class="klz-send" [disabled]="!input().trim()" [attr.aria-label]="L().send" [title]="L().send">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="icons.send" /></svg>
          </button>
        }
      </form>
    </section>
  </div>
}
`
})
export class KlavozChatComponent implements OnInit, OnDestroy {
  /** floating: a launcher button that opens a panel; inline: the panel fills its container. Default floating. */
  @Input() variant: 'floating' | 'inline' = 'floating'
  @Input() set title(value: string | undefined) { this.titleIn.set(value) }
  @Input() set placeholder(value: string | undefined) { this.placeholderIn.set(value) }
  /** First assistant message, shown and not sent. */
  @Input() set welcome(value: string | undefined) {
    this.welcomeHtml.set(value ? this.sanitizer.bypassSecurityTrustHtml(renderMarkdown(value)) : null)
  }
  /** Clickable starter prompts, shown while the thread is empty. */
  @Input() suggestions: string[] = []
  /** Lets the chat model start tours through show_me. Default true. */
  @Input({ transform: booleanAttribute }) allowTours = true
  /** The gear button with model, temperature, max tokens and tour mode. Default true. */
  @Input({ transform: booleanAttribute }) showSettings = true
  @Input() set labels(value: Partial<Labels> | undefined) { this.labelsIn.set(value) }
  @Input() className?: string
  /** sessionStorage key of the history (localStorage key prefix of the settings). Default klavoz.chat. Read once. */
  @Input() storageKey = 'klavoz.chat'
  /** Floating variant: the corner. Default bottom-right. */
  @Input() position: 'bottom-right' | 'bottom-left' = 'bottom-right'
  /** Floating variant: start open. */
  @Input({ transform: booleanAttribute }) defaultOpen = false
  /** A user message was sent or an answer is complete. */
  @Output() readonly message = new EventEmitter<ChatItem>()

  @ViewChild('thread') thread?: ElementRef<HTMLDivElement>
  @ViewChild('inputEl') inputEl?: ElementRef<HTMLTextAreaElement>

  protected readonly service = inject(KlavozService)
  private readonly sanitizer = inject(DomSanitizer)
  private readonly klavoz = this.service.klavoz
  protected readonly icons = ICONS
  protected readonly price = price
  protected readonly vars = themeVars(this.service.theme)

  private readonly labelsIn = signal<Partial<Labels> | undefined>(undefined)
  protected readonly L = computed<Labels>(() => ({ ...labelsEn, ...this.klavoz.labels, ...this.labelsIn() }))
  private readonly titleIn = signal<string | undefined>(undefined)
  protected readonly heading = computed(() => this.titleIn() ?? this.service.config()?.app?.name ?? this.L().chatTitle)
  private readonly placeholderIn = signal<string | undefined>(undefined)
  protected readonly placeholderText = computed(() => this.placeholderIn() ?? this.L().placeholder)

  protected readonly items = signal<ChatItem[]>([])
  protected readonly input = signal('')
  protected readonly streamingId = signal<string | null>(null)
  protected readonly open = signal(false)
  protected readonly settingsOpen = signal(false)
  protected readonly settings = signal<ChatSettings>({})
  protected readonly mode = signal<TourMode>(this.klavoz.mode)
  private ready = false
  private call: { abort(): void } | null = null

  protected readonly models = computed<ModelOption[]>(() => this.service.config()?.models ?? [])
  private readonly defaultModel = computed(() => this.service.config()?.defaultModel)
  protected readonly fallback = computed(() => this.models().find(m => m.id === this.defaultModel())?.label ?? this.defaultModel())
  protected readonly temperature = computed(() => this.settings().temperature ?? 0.7)
  protected readonly hasTemperature = computed(() => this.models().find(m => m.id === (this.settings().model ?? this.defaultModel()))?.temperature !== false)

  // Markdown is rendered (and trusted) once per content: renderMarkdown escapes every HTML of the text itself.
  private readonly htmlCache = new Map<string, { content: string; html: SafeHtml }>()
  protected readonly view = computed(() => this.items().map(item => ({ ...item, html: item.role === 'assistant' && item.content ? this.html(item.id, item.content) : null })))
  protected readonly welcomeHtml = signal<SafeHtml | null>(null)

  constructor() {
    injectStyles()
    effect(() => {
      const items = this.items()
      const streaming = this.streamingId()
      if (this.ready) store(session, this.storageKey, items.filter(i => i.id !== streaming || i.content))
    })
    effect(() => {
      const settings = this.settings()
      if (this.ready) store(local, `${this.storageKey}.settings`, settings)
    })
    afterRenderEffect(() => {
      this.items()
      this.open()
      const el = this.thread?.nativeElement
      if (el) el.scrollTop = el.scrollHeight
    })
    // Grows the input with its text, up to its max height.
    afterRenderEffect(() => {
      this.input()
      const el = this.inputEl?.nativeElement
      if (!el) return
      el.style.height = 'auto'
      if (el.scrollHeight) el.style.height = `${Math.min(el.scrollHeight, 140)}px`
    })
  }

  ngOnInit() {
    this.items.set(load(session, this.storageKey, [] as ChatItem[]))
    this.settings.set(load(local, `${this.storageKey}.settings`, {} as ChatSettings))
    this.open.set(this.variant === 'inline' || this.defaultOpen)
    // The user's own pick of the tour mode wins over the app's default once made.
    const picked = load<TourMode | null>(local, `${this.storageKey}.mode`, null)
    if (picked) {
      this.mode.set(picked)
      this.klavoz.setMode(picked)
    }
    this.ready = true
  }

  ngOnDestroy() {
    this.call?.abort()
  }

  protected get rootClass() {
    return ['klz-root', this.variant === 'floating' ? 'klz-floating' : 'klz-inline', this.position === 'bottom-left' ? 'klz-left' : '', this.className ?? '']
      .filter(Boolean).join(' ')
  }

  private html(id: string, content: string): SafeHtml {
    const hit = this.htmlCache.get(id)
    if (hit && hit.content === content) return hit.html
    const html = this.sanitizer.bypassSecurityTrustHtml(renderMarkdown(content))
    this.htmlCache.set(id, { content, html })
    return html
  }

  protected showingYou(goal: string) {
    return format(this.L().showingYou, { goal })
  }

  private update(id: string, fn: (item: ChatItem) => ChatItem) {
    this.items.update(list => list.map(i => (i.id === id ? fn(i) : i)))
  }

  // The tour runs through the instance; the chat only notes it and, when floating, gets out of the way.
  private noteTour(goal: string) {
    this.items.update(list => [...list, { id: uid(), role: 'tour', content: goal }])
    if (this.variant === 'floating') this.open.set(false)
  }

  send(raw: string) {
    const text = raw.trim()
    if (!text || this.call) return
    const user: ChatItem = { id: uid(), role: 'user', content: text }
    const answer: ChatItem = { id: uid(), role: 'assistant', content: '' }
    const history = [...this.items(), user]
    this.items.set([...history, answer])
    this.input.set('')
    this.streamingId.set(answer.id)
    this.message.emit(user)

    const messages: ChatMessage[] = history
      .filter(i => i.role !== 'tour' && !i.error && i.content)
      .map(i => ({ role: i.role as ChatMessage['role'], content: i.content }))
    let content = ''
    const end = () => {
      this.call = null
      this.streamingId.set(null)
    }
    this.call = this.klavoz.chat.send({ messages, settings: clean(this.settings()), allowTours: this.allowTours }, {
      onDelta: (delta) => { content += delta; this.update(answer.id, i => ({ ...i, content })) },
      onTool: (tool) => this.noteTour(tool.goal),
      onDone: () => {
        end()
        if (content) this.message.emit({ ...answer, content })
        else this.items.update(list => list.filter(i => i.id !== answer.id))
      },
      onError: (message) => {
        end()
        this.update(answer.id, i => ({ ...i, content: content ? `${content}\n\n${message}` : message, error: true }))
      }
    })
  }

  stop() {
    this.call?.abort()
    this.call = null
    const id = this.streamingId()
    this.streamingId.set(null)
    this.items.update(list => list.filter(i => i.id !== id || i.content))
  }

  protected showMe() {
    const goal = this.input().trim()
    if (!goal) return
    this.input.set('')
    this.noteTour(goal)
    void this.klavoz.startTour({ goal })
  }

  protected clear() {
    this.stop()
    this.items.set([])
  }

  protected onSubmit(e: Event) {
    e.preventDefault()
    if (this.streamingId()) this.stop()
    else this.send(this.input())
  }

  protected onInput(e: Event) {
    this.input.set((e.target as HTMLTextAreaElement).value)
  }

  protected onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      if (!this.streamingId()) this.send(this.input())
    }
  }

  protected setModel(e: Event) {
    this.settings.update(s => ({ ...s, model: (e.target as HTMLSelectElement).value || undefined }))
  }

  protected setTemperature(e: Event) {
    this.settings.update(s => ({ ...s, temperature: Number((e.target as HTMLInputElement).value) }))
  }

  protected setMaxTokens(e: Event) {
    const v = (e.target as HTMLInputElement).value
    this.settings.update(s => ({ ...s, maxTokens: v ? Math.max(1, Math.round(Number(v))) : undefined }))
  }

  protected setMode(e: Event) {
    const next = (e.target as HTMLSelectElement).value as TourMode
    this.mode.set(next)
    this.klavoz.setMode(next)
    store(local, `${this.storageKey}.mode`, next)
  }
}
