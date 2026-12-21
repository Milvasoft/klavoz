<script lang="ts">
  import { onDestroy } from 'svelte'
  import { format, labelsEn, type ChatMessage, type ChatSettings, type Labels, type ModelOption, type TourMode } from 'klavoz'
  import { getKlavoz } from './context.js'
  import { renderMarkdown } from './markdown.js'
  import { injectStyles } from './styles.js'
  import { clean, load, local, price, session, store, themeVars, uid, type ChatItem } from './chat.js'
  import TourIcon from './TourIcon.svelte'

  interface Props {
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
    class?: string
    /** Called when a user message is sent and when an answer is complete. */
    onmessage?: (message: ChatItem) => void
    /** sessionStorage key of the history (localStorage key prefix of the settings). Default klavoz.chat. */
    storageKey?: string
    /** Floating variant: the corner. Default bottom-right. */
    position?: 'bottom-right' | 'bottom-left'
    /** Floating variant: start open. */
    defaultOpen?: boolean
  }

  // A chat for apps that have none: streams answers from /v1/chat, starts tours, has model settings.
  let {
    variant = 'floating', title: titleProp, placeholder: placeholderProp, welcome, suggestions = [], allowTours = true,
    showSettings = true, labels, class: className, onmessage, storageKey = 'klavoz.chat', position = 'bottom-right',
    defaultOpen = false
  }: Props = $props()

  const { klavoz, config, theme, tourActive } = getKlavoz()
  injectStyles()

  const L: Labels = $derived({ ...labelsEn, ...klavoz.labels, ...labels })
  const title = $derived(titleProp ?? $config?.app?.name ?? L.chatTitle)
  const placeholder = $derived(placeholderProp ?? L.placeholder)

  // The key is read once, like the first state of the React chat.
  // svelte-ignore state_referenced_locally
  const key = storageKey
  let items: ChatItem[] = $state(load(session, key, [] as ChatItem[]))
  let input = $state('')
  let streamingId: string | null = $state(null)
  // svelte-ignore state_referenced_locally
  let open = $state(variant === 'inline' || defaultOpen)
  let settingsOpen = $state(false)
  let settings: ChatSettings = $state(load(local, `${key}.settings`, {} as ChatSettings))
  // The user's own pick of the tour mode wins over the app's default once made.
  const picked = load<TourMode | null>(local, `${key}.mode`, null)
  let mode: TourMode = $state(picked ?? klavoz.mode)
  if (picked) klavoz.setMode(picked)
  let call: { abort(): void } | null = null
  let thread: HTMLDivElement | undefined = $state()
  let inputEl: HTMLTextAreaElement | undefined = $state()

  $effect(() => { store(session, key, items.filter(i => i.id !== streamingId || i.content)) })
  $effect(() => { store(local, `${key}.settings`, $state.snapshot(settings)) })
  $effect(() => {
    void items
    void open
    if (thread) thread.scrollTop = thread.scrollHeight
  })
  // Grows the input with its text, up to its max height.
  $effect(() => {
    void input
    if (!inputEl) return
    inputEl.style.height = 'auto'
    if (inputEl.scrollHeight) inputEl.style.height = `${Math.min(inputEl.scrollHeight, 140)}px`
  })
  onDestroy(() => call?.abort())

  function changeMode(next: TourMode) {
    mode = next
    klavoz.setMode(next)
    store(local, `${key}.mode`, next)
  }

  const update = (id: string, fn: (item: ChatItem) => ChatItem) => { items = items.map(i => (i.id === id ? fn(i) : i)) }

  // The tour runs through the instance; the chat only notes it and, when floating, gets out of the way.
  function noteTour(goal: string) {
    items = [...items, { id: uid(), role: 'tour', content: goal }]
    if (variant === 'floating') open = false
  }

  function send(raw: string) {
    const text = raw.trim()
    if (!text || call) return
    const user: ChatItem = { id: uid(), role: 'user', content: text }
    const answer: ChatItem = { id: uid(), role: 'assistant', content: '' }
    const history = [...items, user]
    items = [...history, answer]
    input = ''
    streamingId = answer.id
    onmessage?.(user)

    const messages: ChatMessage[] = history
      .filter(i => i.role !== 'tour' && !i.error && i.content)
      .map(i => ({ role: i.role as ChatMessage['role'], content: i.content }))
    let content = ''
    const end = () => {
      call = null
      streamingId = null
    }
    call = klavoz.chat.send({ messages, settings: clean($state.snapshot(settings)), allowTours }, {
      onDelta: (delta) => { content += delta; update(answer.id, i => ({ ...i, content })) },
      onTool: (tool) => noteTour(tool.goal),
      onDone: () => {
        end()
        if (content) onmessage?.({ ...answer, content })
        else items = items.filter(i => i.id !== answer.id)
      },
      onError: (message) => {
        end()
        update(answer.id, i => ({ ...i, content: content ? `${content}\n\n${message}` : message, error: true }))
      }
    })
  }

  function stop() {
    call?.abort()
    call = null
    const id = streamingId
    streamingId = null
    items = items.filter(i => i.id !== id || i.content)
  }

  function showMe() {
    const goal = input.trim()
    if (!goal) return
    input = ''
    noteTour(goal)
    void klavoz.startTour({ goal })
  }

  function onsubmit(e: SubmitEvent) { e.preventDefault(); if (streamingId) stop(); else send(input) }
  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!streamingId) send(input) }
  }

  const style = Object.entries(themeVars(theme)).map(([k, v]) => `${k}: ${v}`).join('; ') || undefined
  const rootClass = $derived(['klz-root', variant === 'floating' ? 'klz-floating' : 'klz-inline', position === 'bottom-left' ? 'klz-left' : '', className ?? '']
    .filter(Boolean).join(' '))

  const models: ModelOption[] = $derived($config?.models ?? [])
  const defaultModel = $derived($config?.defaultModel)
  const fallback = $derived(models.find(m => m.id === defaultModel)?.label ?? defaultModel)
  const hasTemperature = $derived(models.find(m => m.id === (settings.model ?? defaultModel))?.temperature !== false)
</script>

{#if variant === 'floating' && !open}
  <div class={rootClass} {style} data-klavoz-ui="chat">
    <button type="button" class={['klz-launcher', $tourActive && 'klz-busy']} onclick={() => (open = true)} aria-label={L.openChat} title={L.openChat}>
      <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5h14a1 1 0 011 1v9a1 1 0 01-1 1H10l-4 3v-3H5a1 1 0 01-1-1V6a1 1 0 011-1z" /></svg>
    </button>
  </div>
{:else}
  <div class={rootClass} {style} data-klavoz-ui="chat">
    <section class="klz-panel" role={variant === 'floating' ? 'dialog' : 'region'} aria-label={title}>
      <header class="klz-header">
        <span class="klz-dot" aria-hidden="true"></span>
        <span class="klz-header-title">{title}</span>
        {#if showSettings}
          <button type="button" class="klz-icon-btn" aria-pressed={settingsOpen} aria-label={L.settings} title={L.settings} onclick={() => (settingsOpen = !settingsOpen)}>
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06A1.65 1.65 0 004.6 15a1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06A1.65 1.65 0 009 4.6a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" /></svg>
          </button>
        {/if}
        {#if variant === 'floating'}
          <button type="button" class="klz-icon-btn" aria-label={L.minimize} title={L.minimize} onclick={() => (open = false)}>
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 12h12" /></svg>
          </button>
        {/if}
      </header>

      {#if showSettings && settingsOpen}
        <div class="klz-settings">
          <label class="klz-field">
            {L.model}
            <select value={settings.model ?? ''} onchange={e => (settings = { ...settings, model: e.currentTarget.value || undefined })}>
              <option value="">{fallback ? `${L.defaultModel} (${fallback})` : L.defaultModel}</option>
              {#each models as m (m.id)}<option value={m.id}>{m.label}{price(m)}</option>{/each}
            </select>
          </label>
          {#if hasTemperature}
            <label class="klz-field">
              <span class="klz-field-row"><span>{L.temperature}</span><span>{settings.temperature == null ? '–' : (settings.temperature ?? 0.7).toFixed(1)}</span></span>
              <input type="range" min="0" max="1" step="0.1" value={settings.temperature ?? 0.7} oninput={e => (settings = { ...settings, temperature: Number(e.currentTarget.value) })} />
            </label>
          {/if}
          <label class="klz-field">
            {L.maxTokens}
            <input
              type="number" min="1" step="64" placeholder="–" value={settings.maxTokens ?? ''}
              oninput={e => (settings = { ...settings, maxTokens: e.currentTarget.value ? Math.max(1, Math.round(Number(e.currentTarget.value))) : undefined })}
            />
          </label>
          <label class="klz-field">
            {L.tourMode}
            <select value={mode} onchange={e => changeMode(e.currentTarget.value as TourMode)}>
              <option value="auto">{L.modeAuto}</option>
              <option value="tagged">{L.modeTagged}</option>
              <option value="untagged">{L.modeUntagged}</option>
            </select>
          </label>
          <button type="button" class="klz-link" onclick={() => { stop(); items = [] }}>{L.clear}</button>
        </div>
      {/if}

      <div class="klz-thread" bind:this={thread} role="log" aria-live="polite">
        {#if !items.length && !welcome}<p class="klz-intro">{L.chatIntro}</p>{/if}
        {#if welcome}<div class="klz-msg klz-msg-assistant">{@html renderMarkdown(welcome)}</div>{/if}
        {#each items as item (item.id)}
          {#if item.role === 'tour'}
            <div class="klz-chip"><TourIcon /><span>{format(L.showingYou, { goal: item.content })}</span></div>
          {:else if item.role === 'user'}
            <div class="klz-msg klz-msg-user">{item.content}</div>
          {:else}
            <div class={['klz-msg klz-msg-assistant', item.error && 'klz-msg-error']}>
              {#if item.content}
                <div>{@html renderMarkdown(item.content)}</div>
              {:else}
                <span class="klz-typing" aria-label={L.thinking}><span></span><span></span><span></span></span>
              {/if}
            </div>
          {/if}
        {/each}
        {#if !items.length && suggestions.length > 0}
          <div class="klz-suggestions">
            {#each suggestions as s (s)}<button type="button" class="klz-suggestion" onclick={() => send(s)}>{s}</button>{/each}
          </div>
        {/if}
      </div>

      <form class="klz-composer" {onsubmit}>
        <label class="klz-sr" for={`${key}-input`}>{placeholder}</label>
        <textarea id={`${key}-input`} bind:this={inputEl} class="klz-input" rows="1" bind:value={input} {placeholder} {onkeydown}></textarea>
        <button type="button" class="klz-icon-btn" onclick={showMe} disabled={!input.trim()} aria-label={L.showMe} title={L.showMe}>
          <TourIcon />
        </button>
        {#if streamingId}
          <button type="submit" class="klz-send" aria-label={L.stop} title={L.stop}>
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5" /></svg>
          </button>
        {:else}
          <button type="submit" class="klz-send" disabled={!input.trim()} aria-label={L.send} title={L.send}>
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </button>
        {/if}
      </form>
    </section>
  </div>
{/if}
