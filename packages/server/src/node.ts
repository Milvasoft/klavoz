import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import type { KlavozServer } from './server.js'

type NodeRequest = IncomingMessage & { originalUrl?: string; body?: unknown }

/**
 * A node:http / Express handler for a Klavoz server. Under Express, mount it with app.use('/klavoz', handler) and give
 * the server basePath '/klavoz' (the full originalUrl is used). A body already parsed by express.json() is reused.
 */
export function toNodeHandler(server: KlavozServer) {
  return async (req: NodeRequest, res: ServerResponse, next?: (error?: unknown) => void): Promise<void> => {
    try {
      const abort = new AbortController()
      res.on('close', () => { if (!res.writableFinished) abort.abort() })
      const response = await server.fetch(toRequest(req, abort.signal), { ip: req.socket.remoteAddress })
      await send(response, res, abort)
    } catch (e) {
      if (next) return next(e)
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ error: 'Internal error.' }))
      } else res.destroy(e instanceof Error ? e : undefined)
    }
  }
}

/** Starts a node:http server for a Klavoz server. */
export function serve(server: KlavozServer, options: { port?: number; host?: string } = {}): Promise<Server> {
  const handler = toNodeHandler(server)
  const http = createServer((req, res) => { void handler(req, res) })
  return new Promise((resolve, reject) => {
    http.once('error', reject)
    http.listen(options.port ?? 8787, options.host, () => {
      http.off('error', reject)
      resolve(http)
    })
  })
}

function toRequest(req: NodeRequest, signal: AbortSignal): Request {
  const proto = (req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http'
  const url = new URL(req.originalUrl ?? req.url ?? '/', `${proto}://${req.headers.host ?? 'localhost'}`)
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined || key.startsWith(':')) continue
    if (Array.isArray(value)) for (const v of value) headers.append(key, v)
    else headers.set(key, value)
  }
  const method = (req.method ?? 'GET').toUpperCase()
  const init: RequestInit & { duplex?: 'half' } = { method, headers, signal }
  if (method !== 'GET' && method !== 'HEAD') {
    if (req.body !== undefined && (req.readableEnded || req.complete)) {
      // Express (or another framework) already read the body.
      const b = req.body
      init.body = typeof b === 'string' ? b : b instanceof Uint8Array ? new TextDecoder().decode(b) : JSON.stringify(b)
      headers.delete('content-length')
    } else {
      init.body = Readable.toWeb(req) as unknown as ReadableStream<Uint8Array>
      init.duplex = 'half'
    }
  }
  return new Request(url, init)
}

async function send(response: Response, res: ServerResponse, abort: AbortController): Promise<void> {
  const headers: Record<string, string | string[]> = {}
  response.headers.forEach((value, key) => { headers[key] = value })
  const setCookie = (response.headers as { getSetCookie?: () => string[] }).getSetCookie?.()
  if (setCookie?.length) headers['set-cookie'] = setCookie
  res.writeHead(response.status, headers)
  const sse = (response.headers.get('content-type') ?? '').includes('text/event-stream')
  if (sse) res.flushHeaders()
  if (!response.body) { res.end(); return }

  const reader = response.body.getReader()
  abort.signal.addEventListener('abort', () => { reader.cancel().catch(() => undefined) }, { once: true })
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!res.write(value)) await new Promise<void>(r => { res.once('drain', r); res.once('close', r) })
      // compression middleware adds flush(); without it each write already goes out.
      ;(res as { flush?: () => void }).flush?.()
    }
  } catch {
    // The client went away or the stream failed mid-way; nothing more can be sent.
  } finally {
    res.end()
  }
}

/** The JSON file the server keeps its data in, and its small Redis client: for apps built on the server, such as Klavoz Cloud. */
export { JsonFile } from './file.js'
export { redisClient } from './redis.js'
