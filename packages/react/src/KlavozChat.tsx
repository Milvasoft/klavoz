import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { format, labelsEn, type ChatMessage, type ChatSettings, type Labels, type ModelOption, type TourMode } from 'klavoz'
import { useKlavoz } from './context.js'
import { renderMarkdown } from './markdown.js'
import { injectStyles } from './styles.js'

/** One entry of the thread. A tour chip is shown, never sent to the model. */
export interface ChatItem {
  id: string
  role: 'user' | 'assistant' | 'tour'
  content: string
  error?: boolean
}

export interface KlavozChatProps {
  /** floating: a launcher button that opens a panel; inline: the panel fills its container. Default floating. */
  variant?: 'floating' | 'inline'
  title?: string
  placeholder?: string
  /** First assistant message, shown and not sent. */
  welcome?: string
  /** Clickable starter prompts, shown while the thread is empty. */
  suggestions?: string[]
  /** Lets the chat model start tours through show_me. Default true. */
  allowTours?: boolean
  /** The gear button with model, temperature, max tokens and tour mode. Default true. */
  showSettings?: boolean
  labels?: Partial<Labels>
  className?: string
  /** Called when a user message is sent and when an answer is complete. */
  onMessage?: (message: ChatItem) => void
  /** sessionStorage key of the history (localStorage key prefix of the settings). Default klavoz.chat. */
  storageKey?: string
  /** Floating variant: the corner. Default bottom-right. */
  position?: 'bottom-right' | 'bottom-left'
  /** Floating variant: start open. */
  defaultOpen?: boolean
}

const uid = () => Math.random().toString(36).slice(2, 10)

function load<T>(storage: () => Storage, key: string, fallback: T): T {
  try {
    const raw = storage().getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch { return fallback }
}
function store(storage: () => Storage, key: string, value: unknown) {
  try { storage().setItem(key, JSON.stringify(value)) } catch { /* private mode or full */ }
}
const session = () => sessionStorage
const local = () => localStorage

/** A chat for apps that have none: streams answers from /v1/chat, starts tours, has model settings. */
export function KlavozChat(props: KlavozChatProps) {
  const {
    variant = 'floating', welcome, suggestions = [], allowTours = true, showSettings = true, className, onMessage,
    storageKey = 'klavoz.chat', position = 'bottom-right', defaultOpen = false
  } = props
  const { klavoz, config, theme, tourActive } = useKlavoz()
  const L: Labels = { ...labelsEn, ...klavoz.labels, ...props.labels }
  const title = props.title ?? config?.app?.name ?? L.chatTitle
  const placeholder = props.placeholder ?? L.placeholder

  const [items, setItems] = useState<ChatItem[]>(() => load(session, storageKey, [] as ChatItem[]))
  const [input, setInput] = useState('')
  const [streamingId, setStreamingId] = useState<string | null>(null)
  const [open, setOpen] = useState(variant === 'inline' || defaultOpen)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settings, setSettings] = useState<ChatSettings>(() => load(local, `${storageKey}.settings`, {} as ChatSettings))
  // The user's own pick of the tour mode wins over the app's default once made.
  const [mode, setModeState] = useState<TourMode>(() => load<TourMode | null>(local, `${storageKey}.mode`, null) ?? klavoz.mode)
  const callRef = useRef<{ abort(): void } | null>(null)
  const itemsRef = useRef(items)
  itemsRef.current = items
  const threadRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const onMessageRef = useRef(onMessage)
  onMessageRef.current = onMessage

  useLayoutEffect(() => { injectStyles() }, [])
  useEffect(() => { store(session, storageKey, items.filter(i => i.id !== streamingId || i.content)) }, [items, streamingId, storageKey])
  useEffect(() => { store(local, `${storageKey}.settings`, settings) }, [settings, storageKey])
  useEffect(() => {
    const picked = load<TourMode | null>(local, `${storageKey}.mode`, null)
    if (picked) klavoz.setMode(picked)
  }, [klavoz, storageKey])
  const changeMode = (next: TourMode) => {
    setModeState(next)
    klavoz.setMode(next)
    store(local, `${storageKey}.mode`, next)
  }
  useEffect(() => () => callRef.current?.abort(), [])
  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [items, open])

  const update = (id: string, fn: (item: ChatItem) => ChatItem) => setItems(list => list.map(i => (i.id === id ? fn(i) : i)))

  // The tour runs through the instance; the chat only notes it and, when floating, gets out of the way.
  const noteTour = (goal: string) => {
    setItems(list => [...list, { id: uid(), role: 'tour', content: goal }])
    if (variant === 'floating') setOpen(false)
  }

  const send = (raw: string) => {
    const text = raw.trim()
    if (!text || callRef.current) return
    const user: ChatItem = { id: uid(), role: 'user', content: text }
    const answer: ChatItem = { id: uid(), role: 'assistant', content: '' }
    const history = [...itemsRef.current, user]
    setItems([...history, answer])
    setInput('')
    setStreamingId(answer.id)
    onMessageRef.current?.(user)

    const messages: ChatMessage[] = history
      .filter(i => i.role !== 'tour' && !i.error && i.content)
      .map(i => ({ role: i.role as ChatMessage['role'], content: i.content }))
    let content = ''
    const end = () => {
      callRef.current = null
      setStreamingId(null)
    }
    callRef.current = klavoz.chat.send({ messages, settings: clean(settings), allowTours }, {
      onDelta: (delta) => { content += delta; update(answer.id, i => ({ ...i, content })) },
      onTool: (tool) => noteTour(tool.goal),
      onDone: () => {
        end()
        if (content) onMessageRef.current?.({ ...answer, content })
        else setItems(list => list.filter(i => i.id !== answer.id))
      },
      onError: (message) => {
        end()
        update(answer.id, i => ({ ...i, content: content ? `${content}\n\n${message}` : message, error: true }))
      }
    })
  }

  const stop = () => {
    callRef.current?.abort()
    callRef.current = null
    const id = streamingId
    setStreamingId(null)
    setItems(list => list.filter(i => i.id !== id || i.content))
  }

  const showMe = () => {
    const goal = input.trim()
    if (!goal) return
    setInput('')
    noteTour(goal)
    void klavoz.startTour({ goal })
  }

  const onSubmit = (e: FormEvent) => { e.preventDefault(); if (streamingId) stop(); else send(input) }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!streamingId) send(input) }
  }

  // Grows the input with its text, up to its max height.
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    if (el.scrollHeight) el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }, [input])

  const vars = useMemo(() => {
    const v: Record<string, string> = {}
    if (theme?.accent) v['--klz-accent'] = theme.accent
    if (theme?.radius != null) v['--klz-radius'] = `${theme.radius}px`
    if (theme?.font) v['--klz-font'] = theme.font
    return v
  }, [theme])

  const rootClass = ['klz-root', variant === 'floating' ? 'klz-floating' : 'klz-inline', position === 'bottom-left' ? 'klz-left' : '', className ?? '']
    .filter(Boolean).join(' ')

  if (variant === 'floating' && !open) {
    return (
      <div className={rootClass} style={vars} data-klavoz-ui="chat">
        <button type="button" className={`klz-launcher${tourActive ? ' klz-busy' : ''}`} onClick={() => setOpen(true)} aria-label={L.openChat} title={L.openChat}>
          <ChatIcon />
        </button>
      </div>
    )
  }

  const empty = !items.length
  return (
    <div className={rootClass} style={vars} data-klavoz-ui="chat">
      <section className="klz-panel" role={variant === 'floating' ? 'dialog' : 'region'} aria-label={title}>
        <header className="klz-header">
          <span className="klz-dot" aria-hidden="true" />
          <span className="klz-header-title">{title}</span>
          {showSettings && (
            <button type="button" className="klz-icon-btn" aria-pressed={settingsOpen} aria-label={L.settings} title={L.settings} onClick={() => setSettingsOpen(v => !v)}>
              <GearIcon />
            </button>
          )}
          {variant === 'floating' && (
            <button type="button" className="klz-icon-btn" aria-label={L.minimize} title={L.minimize} onClick={() => setOpen(false)}>
              <MinusIcon />
            </button>
          )}
        </header>

        {showSettings && settingsOpen && (
          <Settings
            labels={L}
            models={config?.models ?? []}
            defaultModel={config?.defaultModel}
            settings={settings}
            onSettings={setSettings}
            mode={mode}
            onMode={changeMode}
            onClear={() => { stop(); setItems([]) }}
          />
        )}

        <div className="klz-thread" ref={threadRef} role="log" aria-live="polite">
          {empty && !welcome && <p className="klz-intro">{L.chatIntro}</p>}
          {welcome && <div className="klz-msg klz-msg-assistant" dangerouslySetInnerHTML={{ __html: renderMarkdown(welcome) }} />}
          {items.map(item => item.role === 'tour'
            ? <div key={item.id} className="klz-chip"><TourIcon /><span>{format(L.showingYou, { goal: item.content })}</span></div>
            : item.role === 'user'
              ? <div key={item.id} className="klz-msg klz-msg-user">{item.content}</div>
              : (
                <div key={item.id} className={`klz-msg klz-msg-assistant${item.error ? ' klz-msg-error' : ''}`}>
                  {item.content
                    ? <div dangerouslySetInnerHTML={{ __html: renderMarkdown(item.content) }} />
                    : <span className="klz-typing" aria-label={L.thinking}><span /><span /><span /></span>}
                </div>
              ))}
          {empty && suggestions.length > 0 && (
            <div className="klz-suggestions">
              {suggestions.map(s => <button key={s} type="button" className="klz-suggestion" onClick={() => send(s)}>{s}</button>)}
            </div>
          )}
        </div>

        <form className="klz-composer" onSubmit={onSubmit}>
          <label className="klz-sr" htmlFor={`${storageKey}-input`}>{placeholder}</label>
          <textarea
            id={`${storageKey}-input`}
            ref={inputRef}
            className="klz-input"
            rows={1}
            value={input}
            placeholder={placeholder}
            onChange={e => setInput(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <button type="button" className="klz-icon-btn" onClick={showMe} disabled={!input.trim()} aria-label={L.showMe} title={L.showMe}>
            <TourIcon />
          </button>
          {streamingId
            ? <button type="submit" className="klz-send" aria-label={L.stop} title={L.stop}><StopIcon /></button>
            : <button type="submit" className="klz-send" disabled={!input.trim()} aria-label={L.send} title={L.send}><SendIcon /></button>}
        </form>
      </section>
    </div>
  )
}

/** Drops unset settings so the server uses its defaults. */
function clean(settings: ChatSettings): ChatSettings | undefined {
  const out: ChatSettings = {}
  if (settings.model) out.model = settings.model
  if (typeof settings.temperature === 'number') out.temperature = settings.temperature
  if (typeof settings.maxTokens === 'number' && settings.maxTokens > 0) out.maxTokens = settings.maxTokens
  return Object.keys(out).length ? out : undefined
}

function price(model: ModelOption): string {
  return model.price ? ` · $${model.price.input}/$${model.price.output} per 1M` : ''
}

interface SettingsProps {
  labels: Labels
  models: ModelOption[]
  defaultModel?: string
  settings: ChatSettings
  onSettings(next: ChatSettings): void
  mode: TourMode
  onMode(mode: TourMode): void
  onClear(): void
}

function Settings({ labels: L, models, defaultModel, settings, onSettings, mode, onMode, onClear }: SettingsProps) {
  const fallback = models.find(m => m.id === defaultModel)?.label ?? defaultModel
  const temperature = settings.temperature ?? 0.7
  const hasTemperature = models.find(m => m.id === (settings.model ?? defaultModel))?.temperature !== false
  return (
    <div className="klz-settings">
      <label className="klz-field">
        {L.model}
        <select value={settings.model ?? ''} onChange={e => onSettings({ ...settings, model: e.target.value || undefined })}>
          <option value="">{fallback ? `${L.defaultModel} (${fallback})` : L.defaultModel}</option>
          {models.map(m => <option key={m.id} value={m.id}>{m.label}{price(m)}</option>)}
        </select>
      </label>
      {hasTemperature && <label className="klz-field">
        <span className="klz-field-row"><span>{L.temperature}</span><span>{settings.temperature == null ? '–' : temperature.toFixed(1)}</span></span>
        <input type="range" min={0} max={1} step={0.1} value={temperature} onChange={e => onSettings({ ...settings, temperature: Number(e.target.value) })} />
      </label>}
      <label className="klz-field">
        {L.maxTokens}
        <input
          type="number" min={1} step={64} placeholder="–" value={settings.maxTokens ?? ''}
          onChange={e => onSettings({ ...settings, maxTokens: e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : undefined })}
        />
      </label>
      <label className="klz-field">
        {L.tourMode}
        <select value={mode} onChange={e => onMode(e.target.value as TourMode)}>
          <option value="auto">{L.modeAuto}</option>
          <option value="tagged">{L.modeTagged}</option>
          <option value="untagged">{L.modeUntagged}</option>
        </select>
      </label>
      <button type="button" className="klz-link" onClick={onClear}>{L.clear}</button>
    </div>
  )
}

const Svg = ({ children, size = 18 }: { children: ReactNode; size?: number }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
const ChatIcon = () => <Svg size={24}><path d="M5 5h14a1 1 0 011 1v9a1 1 0 01-1 1H10l-4 3v-3H5a1 1 0 01-1-1V6a1 1 0 011-1z" /></Svg>
const GearIcon = () => <Svg><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.6 15a1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.6a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" /></Svg>
const MinusIcon = () => <Svg><path d="M6 12h12" /></Svg>
const SendIcon = () => <Svg><path d="M5 12h14M13 6l6 6-6 6" /></Svg>
const StopIcon = () => <Svg><rect x="7" y="7" width="10" height="10" rx="1.5" /></Svg>
export const TourIcon = () => <Svg size={16}><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5z" /></Svg>
