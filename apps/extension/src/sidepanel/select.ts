/** A select box drawn by the panel itself: `<klz-select>` with `value`, `setOptions()` and a `change` event. */
export interface SelectOption { value: string; label: string; note?: string }

let count = 0

export class KlzSelect extends HTMLElement {
  #options: SelectOption[] = []
  #value = ''
  #active = -1
  #typed = ''
  #typedAt = 0
  #button!: HTMLButtonElement
  #text!: HTMLSpanElement
  #list!: HTMLUListElement

  connectedCallback(): void {
    if (this.#button) return
    const id = `${this.id || 'select'}-${++count}`
    this.#button = document.createElement('button')
    this.#button.type = 'button'
    this.#button.className = 'select-button'
    this.#button.setAttribute('role', 'combobox')
    this.#button.setAttribute('aria-haspopup', 'listbox')
    this.#button.setAttribute('aria-expanded', 'false')
    this.#button.setAttribute('aria-controls', `${id}-list`)
    this.#text = document.createElement('span')
    this.#text.id = `${id}-text`
    this.#button.append(this.#text)
    this.#list = document.createElement('ul')
    this.#list.id = `${id}-list`
    this.#list.className = 'select-list'
    this.#list.setAttribute('role', 'listbox')
    this.#list.hidden = true
    const name = this.getAttribute('label-id')
    if (name) {
      this.#button.setAttribute('aria-labelledby', `${name} ${this.#text.id}`)
      this.#list.setAttribute('aria-labelledby', name)
      document.getElementById(name)?.addEventListener('click', () => this.#button.focus())
    }
    this.append(this.#button, this.#list)
    this.#button.addEventListener('click', () => (this.#list.hidden ? this.#open() : this.#close()))
    this.#button.addEventListener('keydown', e => this.#key(e))
    this.#button.addEventListener('blur', () => this.#close())
    // Keeps the focus on the button, so a click on an option is not a blur first.
    this.#list.addEventListener('mousedown', e => e.preventDefault())
    this.#list.addEventListener('click', e => {
      const item = (e.target as Element).closest('[role=option]')
      if (item) this.#choose([...this.#list.children].indexOf(item))
    })
    this.#list.addEventListener('mousemove', e => {
      const item = (e.target as Element).closest('[role=option]')
      if (item) this.#mark([...this.#list.children].indexOf(item), false)
    })
    const given = this.getAttribute('options')
    if (given) this.setOptions(JSON.parse(given) as SelectOption[])
    else this.#render()
  }

  get value(): string { return this.#value }
  /** Like a native select, a value that is not on offer falls back to the first option. */
  set value(v: string) {
    this.#value = this.#options.some(o => o.value === v) ? v : this.#options[0]?.value ?? ''
    this.#render()
  }

  setOptions(options: SelectOption[]): void {
    this.#options = options
    this.value = this.#value
  }

  #render(): void {
    if (!this.#button) return
    this.#text.textContent = this.#options.find(o => o.value === this.#value)?.label ?? ''
    this.#list.replaceChildren(...this.#options.map((o, i) => {
      const item = document.createElement('li')
      item.id = `${this.#list.id}-${i}`
      item.setAttribute('role', 'option')
      item.setAttribute('aria-selected', String(o.value === this.#value))
      const label = document.createElement('span')
      label.textContent = o.label
      item.append(label)
      if (o.note) {
        const note = document.createElement('small')
        note.textContent = o.note
        item.append(note)
      }
      return item
    }))
  }

  #open(): void {
    if (!this.#options.length) return
    this.#list.hidden = false
    this.#button.setAttribute('aria-expanded', 'true')
    const box = this.#button.getBoundingClientRect()
    const below = window.innerHeight - box.bottom
    this.#list.classList.toggle('above', below < this.#list.offsetHeight + 12 && box.top > below)
    this.#mark(Math.max(0, this.#options.findIndex(o => o.value === this.#value)))
  }

  #close(): void {
    this.#list.hidden = true
    this.#button.setAttribute('aria-expanded', 'false')
    this.#button.removeAttribute('aria-activedescendant')
  }

  #mark(i: number, scroll = true): void {
    this.#active = i
    ;[...this.#list.children].forEach((el, n) => el.classList.toggle('active', n === i))
    const el = this.#list.children[i]
    if (!el) return
    this.#button.setAttribute('aria-activedescendant', el.id)
    if (scroll) el.scrollIntoView?.({ block: 'nearest' })
  }

  #choose(i: number): void {
    const option = this.#options[i]
    this.#close()
    if (!option || option.value === this.#value) return
    this.value = option.value
    this.dispatchEvent(new Event('change', { bubbles: true }))
  }

  #key(e: KeyboardEvent): void {
    const last = this.#options.length - 1
    if (this.#list.hidden) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); this.#open() }
      return
    }
    if (e.key === 'Tab') { this.#choose(this.#active); return }
    if (e.key === 'Escape') this.#close()
    else if (e.key === 'Enter' || e.key === ' ') this.#choose(this.#active)
    else if (e.key === 'ArrowDown') this.#mark(Math.min(last, this.#active + 1))
    else if (e.key === 'ArrowUp') this.#mark(Math.max(0, this.#active - 1))
    else if (e.key === 'Home') this.#mark(0)
    else if (e.key === 'End') this.#mark(last)
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now()
      this.#typed = (now - this.#typedAt > 700 ? '' : this.#typed) + e.key.toLowerCase()
      this.#typedAt = now
      const found = this.#options.findIndex(o => o.label.toLowerCase().startsWith(this.#typed))
      if (found >= 0) this.#mark(found)
    } else return
    e.preventDefault()
  }
}

customElements.define('klz-select', KlzSelect)
