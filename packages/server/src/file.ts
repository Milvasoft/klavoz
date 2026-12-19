interface Section {
  name: string
  dump: () => unknown
  load: (saved: unknown) => void
}

/** One JSON file that keeps parts of the server across restarts. Written a moment after a change, and by flush(). */
export class JsonFile {
  private sections: Section[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing: Promise<void> = Promise.resolve()
  private loading: Promise<void> | null = null

  constructor(readonly path: string, private warn: (msg: string) => void = () => undefined, private delayMs = 1000) {}

  /** Adds a part; before the file is read, so before `ready`. */
  add(name: string, dump: Section['dump'], load: Section['load']): void {
    this.sections.push({ name, dump, load })
  }

  /** The file is read the first time this is asked for. */
  get ready(): Promise<void> {
    return this.loading ??= this.read()
  }

  changed(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.queue()
    }, this.delayMs)
    const t = this.timer as { unref?: () => void }
    t.unref?.()
  }

  /** Writes now, when something changed. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
      this.queue()
    }
    await this.writing
  }

  private queue(): void {
    this.writing = this.writing.then(() => this.write())
  }

  private async read(): Promise<void> {
    let saved: Record<string, unknown>
    try {
      const fs = await import('node:fs/promises')
      const text = await fs.readFile(this.path, 'utf8').catch((e: NodeJS.ErrnoException) => e.code === 'ENOENT' ? null : Promise.reject(e))
      if (text === null) return
      saved = JSON.parse(text) as Record<string, unknown>
    } catch (e) {
      this.warn(`Klavoz: could not read the file ${this.path}: ${e instanceof Error ? e.message : String(e)}`)
      return
    }
    for (const s of this.sections) {
      if (saved?.[s.name] === undefined) continue
      try { s.load(saved[s.name]) } catch { this.warn(`Klavoz: "${s.name}" in ${this.path} is not readable; starting without it.`) }
    }
  }

  private async write(): Promise<void> {
    // Never over a file that is not read yet.
    await this.ready
    try {
      const fs = await import('node:fs/promises')
      const path = await import('node:path')
      const data: Record<string, unknown> = { version: 1, savedAt: new Date().toISOString() }
      for (const s of this.sections) data[s.name] = s.dump()
      const tmp = `${this.path}.tmp`
      await fs.mkdir(path.dirname(this.path), { recursive: true })
      await fs.writeFile(tmp, JSON.stringify(data))
      await fs.rename(tmp, this.path)
    } catch (e) {
      this.warn(`Klavoz: could not write the file ${this.path}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}
