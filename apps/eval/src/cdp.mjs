// Headless Chrome over the DevTools Protocol with Node's own WebSocket: no puppeteer, no packages.
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** CHROME_PATH, else the usual places of Chrome, Chromium or Edge on this system. */
export function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  const candidates = process.platform === 'win32'
    ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
        .filter(Boolean)
        .flatMap(base => [join(base, 'Google/Chrome/Application/chrome.exe'), join(base, 'Microsoft/Edge/Application/msedge.exe')])
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : []
  for (const path of candidates) if (existsSync(path)) return path
  if (process.platform !== 'win32') {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
      try { return execFileSync('which', [name], { encoding: 'utf8' }).trim() } catch { /* next */ }
    }
  }
  throw new Error('No Chrome found. Install Chrome or set CHROME_PATH.')
}

/** Starts Chrome and gives the browser's WebSocket address and a function that stops it. */
export async function launchChrome({ headed = false, width = 1280, height = 900 } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'klavoz-eval-'))
  const args = [
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync', '--mute-audio',
    `--window-size=${width},${height}`, 'about:blank'
  ]
  if (!headed) args.unshift('--headless=new', '--disable-gpu')
  // CI runners (Ubuntu 24.04) block the sandbox's user namespaces.
  if (process.env.CI && process.platform === 'linux') args.unshift('--no-sandbox')
  const chrome = spawn(findChrome(), args, { stdio: ['ignore', 'ignore', 'pipe'] })
  const url = await new Promise((resolve, reject) => {
    let err = ''
    const timer = setTimeout(() => reject(new Error(`Chrome did not start in 20 s:\n${err}`)), 20_000)
    chrome.stderr.on('data', chunk => {
      err += chunk
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(err)
      if (m) { clearTimeout(timer); resolve(m[1]) }
    })
    chrome.on('exit', code => { clearTimeout(timer); reject(new Error(`Chrome ended (${code}):\n${err}`)) })
  })
  chrome.stderr.resume()
  const stop = async () => {
    if (chrome.exitCode === null) {
      chrome.kill()
      await new Promise(resolve => { chrome.once('exit', resolve); setTimeout(resolve, 3000) })
    }
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 3 }) } catch { /* a locked file on Windows */ }
  }
  return { url, stop }
}

/** One WebSocket to the browser; pages are flat sessions on it. */
export class Cdp {
  #ws
  #id = 0
  #waiting = new Map()
  #listeners = new Set()

  static async connect(url) {
    const cdp = new Cdp()
    cdp.#ws = new WebSocket(url)
    await new Promise((resolve, reject) => {
      cdp.#ws.addEventListener('open', resolve, { once: true })
      cdp.#ws.addEventListener('error', () => reject(new Error(`no DevTools connection at ${url}`)), { once: true })
    })
    cdp.#ws.addEventListener('message', event => cdp.#onMessage(JSON.parse(String(event.data))))
    cdp.#ws.addEventListener('close', () => {
      for (const w of cdp.#waiting.values()) w.reject(new Error('DevTools connection closed'))
      cdp.#waiting.clear()
    })
    return cdp
  }

  #onMessage(msg) {
    if (msg.id !== undefined) {
      const w = this.#waiting.get(msg.id)
      if (!w) return
      this.#waiting.delete(msg.id)
      if (msg.error) w.reject(new Error(`${w.method}: ${msg.error.message}`))
      else w.resolve(msg.result)
      return
    }
    for (const fn of this.#listeners) fn(msg)
  }

  send(method, params = {}, sessionId) {
    const id = ++this.#id
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject, method })
      this.#ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }

  /** Calls fn(message) for every event; returns the function that stops it. */
  on(fn) {
    this.#listeners.add(fn)
    return () => this.#listeners.delete(fn)
  }

  close() {
    try { this.#ws.close() } catch { /* closed */ }
  }

  /** Opens a tab and gives a small page API on its session. */
  async newPage({ width = 1280, height = 900 } = {}) {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true })
    const send = (method, params) => this.send(method, params, sessionId)
    await send('Page.enable')
    await send('Runtime.enable')
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    // An export must not leave files behind.
    await this.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {})
    const errors = []
    this.on(msg => {
      if (msg.sessionId !== sessionId) return
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text)
    })
    return {
      send,
      errors,
      /** Runs an expression in the page and gives its value (promises are awaited). */
      async evaluate(expression) {
        const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
        return r.result.value
      },
      /** Runs fn(...args) in the page; fn must not use anything from outside itself. */
      call(fn, ...args) {
        return this.evaluate(`(${fn.toString()})(...${JSON.stringify(args)})`)
      },
      async goto(url) {
        const r = await send('Page.navigate', { url })
        if (r.errorText) throw new Error(`could not open ${url}: ${r.errorText}`)
      },
      /** A real mouse click at a point of the viewport, the way a user's click arrives. */
      async click(x, y) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
      },
      /** Types into the focused element as a keyboard would (input events included). */
      type(text) {
        return send('Input.insertText', { text })
      },
      close: () => this.send('Target.closeTarget', { targetId }).catch(() => {})
    }
  }
}
