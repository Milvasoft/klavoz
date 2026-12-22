/**
 * Drives a locally installed Chrome, Edge, Chromium or Brave over the DevTools Protocol with Node's own WebSocket and
 * fetch. Each run gets a fresh, throw-away profile: the user's own browser profile is never touched.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { inPage, settleInPage, type Located, type PageAction, type PageRead } from './page.js'

/** Where browsers are usually installed, in the order they are tried. */
export function browserPaths(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === 'win32') {
    const roots = [env.LOCALAPPDATA, env.PROGRAMFILES ?? 'C:\\Program Files', env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)'].filter(Boolean) as string[]
    const apps = ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe', 'Chromium\\Application\\chrome.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe']
    return apps.flatMap(app => roots.map(root => join(root, app)))
  }
  if (platform === 'darwin') {
    const apps = ['Google Chrome.app/Contents/MacOS/Google Chrome', 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge', 'Chromium.app/Contents/MacOS/Chromium', 'Brave Browser.app/Contents/MacOS/Brave Browser']
    return apps.flatMap(app => ['/Applications', join(env.HOME ?? '', 'Applications')].map(root => `${root}/${app}`))
  }
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable', 'brave-browser']
  const dirs = [...(env.PATH ?? '').split(delimiter).filter(Boolean), '/usr/bin', '/usr/local/bin', '/snap/bin', '/opt/google/chrome']
  return names.flatMap(name => dirs.map(dir => join(dir, name)))
}

/** The browser to use: KLAVOZ_CHROME or CHROME_PATH when set, otherwise the first one installed. */
export function findBrowser(env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): string | null {
  for (const own of [env.KLAVOZ_CHROME, env.CHROME_PATH]) if (own && exists(own)) return own
  return browserPaths(process.platform, env).find(p => exists(p)) ?? null
}

type Listener = (params: any) => void

/** One DevTools Protocol connection. */
export class Cdp {
  private nextId = 0
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; method: string }>()
  private listeners = new Map<string, Set<Listener>>()

  private constructor(private ws: WebSocket) {
    ws.addEventListener('message', event => {
      const msg = JSON.parse(String(event.data))
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id)
        if (!p) return
        this.pending.delete(msg.id)
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`))
        else p.resolve(msg.result)
      } else this.listeners.get(msg.method)?.forEach(fn => fn(msg.params))
    })
    ws.addEventListener('close', () => {
      for (const p of this.pending.values()) p.reject(new Error(`${p.method}: the browser closed the connection`))
      this.pending.clear()
    })
  }

  static connect(url: string, timeoutMs = 10_000): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url)
      const timer = setTimeout(() => { ws.close(); reject(new Error(`could not connect to ${url}`)) }, timeoutMs)
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(new Cdp(ws)) }, { once: true })
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error(`could not connect to ${url}`)) }, { once: true })
    })
  }

  send<T = any>(method: string, params: object = {}, timeoutMs = 30_000): Promise<T> {
    const id = ++this.nextId
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method}: no answer in ${timeoutMs} ms`)) }, timeoutMs)
      this.pending.set(id, { method, resolve: v => { clearTimeout(timer); resolve(v) }, reject: e => { clearTimeout(timer); reject(e) } })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  on(method: string, fn: Listener): () => void {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set())
    this.listeners.get(method)!.add(fn)
    return () => this.listeners.get(method)?.delete(fn)
  }

  /** Resolves with the event's params, or with null after the timeout. */
  once(method: string, timeoutMs: number): Promise<any> {
    return new Promise(resolve => {
      const off = this.on(method, params => { off(); clearTimeout(timer); resolve(params ?? {}) })
      const timer = setTimeout(() => { off(); resolve(null) }, timeoutMs)
    })
  }

  close() { this.ws.close() }
}

export interface Timing {
  /** How long the page must stay unchanged to count as ready, in ms. */
  quietMs: number
  /** The longest wait for a page or a click, in ms. */
  maxMs: number
}

const DEFAULT_TIMING: Timing = { quietMs: 400, maxMs: 8000 }

/** The page the scanner works in. Login scripts get it too. */
export class Tab {
  constructor(readonly cdp: Cdp, readonly timing: Timing = DEFAULT_TIMING) {}

  async init(width = 1366, height = 900) {
    await this.cdp.send('Page.enable')
    await this.cdp.send('Runtime.enable')
    await this.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    // A download or a "leave this page?" prompt would stop the run.
    await this.cdp.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {})
    this.cdp.on('Page.javascriptDialogOpening', () => { this.cdp.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {}) })
  }

  /** Opens an address and waits until the page is ready. A fresh load every time, so a menu left open is gone. */
  async goto(url: string): Promise<void> {
    let loaded = this.cdp.once('Page.loadEventFired', this.timing.maxMs * 2)
    let result = await this.cdp.send<{ loaderId?: string; errorText?: string }>('Page.navigate', { url })
    if (!result.loaderId && !result.errorText) {
      // Only the hash changed: the page was not loaded again. Through a blank page it is.
      await this.cdp.send('Page.navigate', { url: 'about:blank' })
      loaded = this.cdp.once('Page.loadEventFired', this.timing.maxMs * 2)
      result = await this.cdp.send('Page.navigate', { url })
    }
    if (result.errorText) throw new Error(`could not open ${url}: ${result.errorText}`)
    await loaded
    await this.settle()
  }

  /** Waits until nothing changes in the page for a moment. */
  async settle(quietMs = this.timing.quietMs): Promise<void> {
    await this.run(settleInPage, { quiet: quietMs, max: this.timing.maxMs }).catch(() => {})
  }

  /** Evaluates an expression in the page and returns its value. */
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const r = await this.cdp.send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>(
      'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, this.timing.maxMs * 3)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value as T
  }

  /** Runs a self-contained function in the page with one JSON argument. */
  run<A, T>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T> {
    return this.evaluate<T>(`(${fn.toString()})(${JSON.stringify(arg)})`)
  }

  url(): Promise<string> { return this.evaluate<string>('location.href') }

  read(): Promise<PageRead> { return this.run(inPage, { action: 'read' }) as Promise<PageRead> }

  /** Clicks a control found by a read, as a mouse would (menus that open on pointerdown need that). */
  async clickControl(target: { tour: string | null; role: string; label: string; nth: number }): Promise<boolean> {
    const at = await this.run(inPage, { action: 'locate', ...target } as PageAction) as Located
    if (!at.found) return false
    if (!at.clicked) await this.clickAt(at.x!, at.y!)
    await this.settle()
    return true
  }

  async clickAt(x: number, y: number): Promise<void> {
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }

  // For login scripts.

  /** Waits until a CSS selector matches a visible element. */
  async waitFor(selector: string, timeoutMs = this.timing.maxMs): Promise<void> {
    const end = Date.now() + timeoutMs
    const check = `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return !!el && el.getBoundingClientRect().width > 0 })()`
    while (Date.now() < end) {
      if (await this.evaluate<boolean>(check).catch(() => false)) return
      await new Promise(r => setTimeout(r, 100))
    }
    throw new Error(`nothing matched ${selector} in ${timeoutMs} ms`)
  }

  /** Clicks the first element that matches a CSS selector. */
  async click(selector: string): Promise<void> {
    await this.waitFor(selector)
    const at = await this.evaluate<{ x: number; y: number }>(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
    await this.clickAt(at.x, at.y)
    await this.settle()
  }

  /** Types into the first element that matches a CSS selector, as keystrokes would (frameworks see the input events). */
  async type(selector: string, text: string): Promise<void> {
    await this.waitFor(selector)
    await this.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); if ('select' in el) el.select() })()`)
    await this.cdp.send('Input.insertText', { text })
  }

  /** Presses Enter in the focused element. */
  async enter(): Promise<void> {
    for (const type of ['keyDown', 'keyUp']) await this.cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined })
    await this.settle()
  }
}

export interface Browser {
  tab: Tab
  close(): Promise<void>
}

/** Starts the browser with a fresh profile and connects to its first tab. */
export async function launchBrowser(options: { path: string; headed?: boolean; timing?: Timing; timeoutMs?: number }): Promise<Browser> {
  const dir = mkdtempSync(join(tmpdir(), 'klavoz-scan-'))
  const args = [
    `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update',
    '--disable-default-apps', '--disable-features=Translate,MediaRouter', '--password-store=basic', '--window-size=1366,900',
    ...(options.headed ? [] : ['--headless=new', '--hide-scrollbars', '--mute-audio']),
    'about:blank'
  ]
  const proc: ChildProcess = spawn(options.path, args, { stdio: 'ignore' })
  const exited = new Promise<void>(resolve => proc.once('exit', () => resolve()))
  const cleanup = async () => {
    const wait = (ms: number) => Promise.race([exited, new Promise(r => setTimeout(r, ms))])
    // Asked to close, it closes its own processes; killed at once, they live on for a moment and hold the profile.
    await wait(3000)
    if (proc.exitCode === null && !proc.killed) { proc.kill(); await wait(5000) }
    for (let n = 1; ; n++) {
      try { rmSync(dir, { recursive: true, force: true }); return } catch (error) {
        // The scan itself is done: a file held by the system must not turn it into a failure.
        if (n === 40) { console.error(`klavoz-scan: could not remove the throw-away browser profile ${dir} (${(error as Error).message}); delete it by hand`); return }
        await new Promise(r => setTimeout(r, 250))
      }
    }
  }
  try {
    // The browser writes the port it chose into the profile.
    const file = join(dir, 'DevToolsActivePort')
    const end = Date.now() + (options.timeoutMs ?? 20_000)
    let port = 0
    while (!port) {
      if (proc.exitCode !== null) throw new Error(`the browser stopped at once (exit code ${proc.exitCode}): ${options.path}`)
      if (Date.now() > end) throw new Error(`the browser did not open its DevTools port: ${options.path}`)
      if (existsSync(file)) port = Number(readFileSync(file, 'utf8').split('\n')[0]) || 0
      if (!port) await new Promise(r => setTimeout(r, 100))
    }
    let targets: { type: string; webSocketDebuggerUrl: string }[] = []
    while (!targets.some(t => t.type === 'page')) {
      if (Date.now() > end) throw new Error('the browser opened no tab')
      targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).catch(() => [])
      if (!targets.some(t => t.type === 'page')) await new Promise(r => setTimeout(r, 100))
    }
    const cdp = await Cdp.connect(targets.find(t => t.type === 'page')!.webSocketDebuggerUrl)
    const tab = new Tab(cdp, options.timing)
    await tab.init()
    return { tab, close: async () => { await cdp.send('Browser.close', {}, 3000).catch(() => {}); cdp.close(); await cleanup() } }
  } catch (error) {
    if (proc.exitCode === null) proc.kill()
    await cleanup()
    throw error
  }
}
