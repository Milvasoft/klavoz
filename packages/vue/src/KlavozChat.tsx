import { computed, defineComponent, nextTick, onBeforeMount, onBeforeUnmount, ref, watch, type PropType } from 'vue'
import { format, labelsEn, type ChatMessage, type ChatSettings, type Labels, type ModelOption, type TourMode } from 'klavoz'
import { useKlavoz } from './context.js'
import { renderMarkdown } from './markdown.js'
import { injectStyles } from './styles.js'
import { clean, load, local, price, session, store, themeVars, uid, type ChatItem } from './chat.js'
import { chatIcon, gearIcon, minusIcon, sendIcon, stopIcon, tourIcon } from './icons.js'

/** A chat for apps that have none: streams answers from /v1/chat, starts tours, has model settings. */
export const KlavozChat = defineComponent({
  name: 'KlavozChat',
  props: {
    /** floating: a launcher button that opens a panel; inline: the panel fills its container. Default floating. */
    variant: { type: String as PropType<'floating' | 'inline'>, default: 'floating' },
    title: String,
    placeholder: String,
    /** First assistant message, shown and not sent. */
    welcome: String,
    /** Clickable starter prompts, shown while the thread is empty. */
    suggestions: { type: Array as PropType<string[]>, default: () => [] },
    /** Lets the chat model start tours through show_me. Default true. */
    allowTours: { type: Boolean, default: true },
    /** The gear button with model, temperature, max tokens and tour mode. Default true. */
    showSettings: { type: Boolean, default: true },
    labels: Object as PropType<Partial<Labels>>,
    /** sessionStorage key of the history (localStorage key prefix of the settings). Default klavoz.chat. */
    storageKey: { type: String, default: 'klavoz.chat' },
    /** Floating variant: the corner. Default bottom-right. */
    position: { type: String as PropType<'bottom-right' | 'bottom-left'>, default: 'bottom-right' },
    /** Floating variant: start open. */
    defaultOpen: { type: Boolean, default: false }
  },
  emits: {
    /** A user message was sent or an answer is complete. */
    message: (_message: ChatItem) => true
  },
  setup(props, { emit }) {
    const { klavoz, config, theme, tourActive } = useKlavoz()
    const L = computed<Labels>(() => ({ ...labelsEn, ...klavoz.labels, ...props.labels }))
    const title = computed(() => props.title ?? config.value?.app?.name ?? L.value.chatTitle)
    const placeholder = computed(() => props.placeholder ?? L.value.placeholder)

    const items = ref<ChatItem[]>(load(session, props.storageKey, [] as ChatItem[]))
    const input = ref('')
    const streamingId = ref<string | null>(null)
    const open = ref(props.variant === 'inline' || props.defaultOpen)
    const settingsOpen = ref(false)
    const settings = ref<ChatSettings>(load(local, `${props.storageKey}.settings`, {} as ChatSettings))
    // The user's own pick of the tour mode wins over the app's default once made.
    const picked = load<TourMode | null>(local, `${props.storageKey}.mode`, null)
    const mode = ref<TourMode>(picked ?? klavoz.mode)
    if (picked) klavoz.setMode(picked)
    let call: { abort(): void } | null = null
    const thread = ref<HTMLDivElement | null>(null)
    const inputEl = ref<HTMLTextAreaElement | null>(null)

    onBeforeMount(injectStyles)
    onBeforeUnmount(() => call?.abort())
    watch([items, streamingId], () => store(session, props.storageKey, items.value.filter(i => i.id !== streamingId.value || i.content)))
    watch(settings, value => store(local, `${props.storageKey}.settings`, value))
    watch([items, open], () => {
      const el = thread.value
      if (el) el.scrollTop = el.scrollHeight
    }, { flush: 'post' })
    // Grows the input with its text, up to its max height.
    watch(input, () => {
      const el = inputEl.value
      if (!el) return
      el.style.height = 'auto'
      if (el.scrollHeight) el.style.height = `${Math.min(el.scrollHeight, 140)}px`
    }, { flush: 'post' })

    const changeMode = (next: TourMode) => {
      mode.value = next
      klavoz.setMode(next)
      store(local, `${props.storageKey}.mode`, next)
    }

    const update = (id: string, fn: (item: ChatItem) => ChatItem) => { items.value = items.value.map(i => (i.id === id ? fn(i) : i)) }

    // The tour runs through the instance; the chat only notes it and, when floating, gets out of the way.
    const noteTour = (goal: string) => {
      items.value = [...items.value, { id: uid(), role: 'tour', content: goal }]
      if (props.variant === 'floating') open.value = false
    }

    const send = (raw: string) => {
      const text = raw.trim()
      if (!text || call) return
      const user: ChatItem = { id: uid(), role: 'user', content: text }
      const answer: ChatItem = { id: uid(), role: 'assistant', content: '' }
      const history = [...items.value, user]
      items.value = [...history, answer]
      input.value = ''
      streamingId.value = answer.id
      emit('message', user)

      const messages: ChatMessage[] = history
        .filter(i => i.role !== 'tour' && !i.error && i.content)
        .map(i => ({ role: i.role as ChatMessage['role'], content: i.content }))
      let content = ''
      const end = () => {
        call = null
        streamingId.value = null
      }
      call = klavoz.chat.send({ messages, settings: clean(settings.value), allowTours: props.allowTours }, {
        onDelta: (delta) => { content += delta; update(answer.id, i => ({ ...i, content })) },
        onTool: (tool) => noteTour(tool.goal),
        onDone: () => {
          end()
          if (content) emit('message', { ...answer, content })
          else items.value = items.value.filter(i => i.id !== answer.id)
        },
        onError: (message) => {
          end()
          update(answer.id, i => ({ ...i, content: content ? `${content}\n\n${message}` : message, error: true }))
        }
      })
    }

    const stop = () => {
      call?.abort()
      call = null
      const id = streamingId.value
      streamingId.value = null
      items.value = items.value.filter(i => i.id !== id || i.content)
    }

    const showMe = () => {
      const goal = input.value.trim()
      if (!goal) return
      input.value = ''
      noteTour(goal)
      void klavoz.startTour({ goal })
    }

    const onSubmit = (e: Event) => { e.preventDefault(); if (streamingId.value) stop(); else send(input.value) }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!streamingId.value) send(input.value) }
    }

    const vars = themeVars(theme)

    const renderSettings = () => {
      const l = L.value
      const models: ModelOption[] = config.value?.models ?? []
      const defaultModel = config.value?.defaultModel
      const s = settings.value
      const fallback = models.find(m => m.id === defaultModel)?.label ?? defaultModel
      const temperature = s.temperature ?? 0.7
      const hasTemperature = models.find(m => m.id === (s.model ?? defaultModel))?.temperature !== false
      const set = (next: ChatSettings) => { settings.value = next }
      return (
        <div class="klz-settings">
          <label class="klz-field">
            {l.model}
            <select value={s.model ?? ''} onChange={(e: Event) => set({ ...s, model: (e.target as HTMLSelectElement).value || undefined })}>
              <option value="">{fallback ? `${l.defaultModel} (${fallback})` : l.defaultModel}</option>
              {models.map(m => <option key={m.id} value={m.id}>{m.label}{price(m)}</option>)}
            </select>
          </label>
          {hasTemperature && <label class="klz-field">
            <span class="klz-field-row"><span>{l.temperature}</span><span>{s.temperature == null ? '–' : temperature.toFixed(1)}</span></span>
            <input type="range" min={0} max={1} step={0.1} value={temperature} onInput={(e: Event) => set({ ...s, temperature: Number((e.target as HTMLInputElement).value) })} />
          </label>}
          <label class="klz-field">
            {l.maxTokens}
            <input
              type="number" min={1} step={64} placeholder="–" value={s.maxTokens ?? ''}
              onInput={(e: Event) => {
                const v = (e.target as HTMLInputElement).value
                set({ ...s, maxTokens: v ? Math.max(1, Math.round(Number(v))) : undefined })
              }}
            />
          </label>
          <label class="klz-field">
            {l.tourMode}
            <select value={mode.value} onChange={(e: Event) => changeMode((e.target as HTMLSelectElement).value as TourMode)}>
              <option value="auto">{l.modeAuto}</option>
              <option value="tagged">{l.modeTagged}</option>
              <option value="untagged">{l.modeUntagged}</option>
            </select>
          </label>
          <button type="button" class="klz-link" onClick={() => { stop(); items.value = [] }}>{l.clear}</button>
        </div>
      )
    }

    return () => {
      const l = L.value
      const floating = props.variant === 'floating'
      const rootClass = ['klz-root', floating ? 'klz-floating' : 'klz-inline', props.position === 'bottom-left' ? 'klz-left' : '']
        .filter(Boolean).join(' ')

      if (floating && !open.value) {
        return (
          <div class={rootClass} style={vars} data-klavoz-ui="chat">
            <button type="button" class={`klz-launcher${tourActive.value ? ' klz-busy' : ''}`} onClick={() => { open.value = true }} aria-label={l.openChat} title={l.openChat}>
              {chatIcon()}
            </button>
          </div>
        )
      }

      const empty = !items.value.length
      const text = input.value.trim()
      return (
        <div class={rootClass} style={vars} data-klavoz-ui="chat">
          <section class="klz-panel" role={floating ? 'dialog' : 'region'} aria-label={title.value}>
            <header class="klz-header">
              <span class="klz-dot" aria-hidden="true" />
              <span class="klz-header-title">{title.value}</span>
              {props.showSettings && (
                <button type="button" class="klz-icon-btn" aria-pressed={settingsOpen.value} aria-label={l.settings} title={l.settings} onClick={() => { settingsOpen.value = !settingsOpen.value }}>
                  {gearIcon()}
                </button>
              )}
              {floating && (
                <button type="button" class="klz-icon-btn" aria-label={l.minimize} title={l.minimize} onClick={() => { open.value = false }}>
                  {minusIcon()}
                </button>
              )}
            </header>

            {props.showSettings && settingsOpen.value && renderSettings()}

            <div class="klz-thread" ref={thread} role="log" aria-live="polite">
              {empty && !props.welcome && <p class="klz-intro">{l.chatIntro}</p>}
              {props.welcome && <div class="klz-msg klz-msg-assistant" innerHTML={renderMarkdown(props.welcome)} />}
              {items.value.map(item => item.role === 'tour'
                ? <div key={item.id} class="klz-chip">{tourIcon()}<span>{format(l.showingYou, { goal: item.content })}</span></div>
                : item.role === 'user'
                  ? <div key={item.id} class="klz-msg klz-msg-user">{item.content}</div>
                  : (
                    <div key={item.id} class={`klz-msg klz-msg-assistant${item.error ? ' klz-msg-error' : ''}`}>
                      {item.content
                        ? <div innerHTML={renderMarkdown(item.content)} />
                        : <span class="klz-typing" aria-label={l.thinking}><span /><span /><span /></span>}
                    </div>
                  ))}
              {empty && props.suggestions.length > 0 && (
                <div class="klz-suggestions">
                  {props.suggestions.map(s => <button key={s} type="button" class="klz-suggestion" onClick={() => send(s)}>{s}</button>)}
                </div>
              )}
            </div>

            <form class="klz-composer" onSubmit={onSubmit}>
              <label class="klz-sr" for={`${props.storageKey}-input`}>{placeholder.value}</label>
              <textarea
                id={`${props.storageKey}-input`}
                ref={inputEl}
                class="klz-input"
                rows={1}
                value={input.value}
                placeholder={placeholder.value}
                onInput={(e: Event) => { input.value = (e.target as HTMLTextAreaElement).value }}
                onKeydown={onKeyDown}
              />
              <button type="button" class="klz-icon-btn" onClick={showMe} disabled={!text} aria-label={l.showMe} title={l.showMe}>
                {tourIcon()}
              </button>
              {streamingId.value
                ? <button type="submit" class="klz-send" aria-label={l.stop} title={l.stop}>{stopIcon()}</button>
                : <button type="submit" class="klz-send" disabled={!text} aria-label={l.send} title={l.send}>{sendIcon()}</button>}
            </form>
          </section>
        </div>
      )
    }
  }
})

export type { ChatItem }
