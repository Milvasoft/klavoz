import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.map': 'application/json; charset=utf-8'
}

/** The console folder, next to src/ and dist/. */
export const defaultConsoleDir = () => fileURLToPath(new URL('../console/', import.meta.url))

/** The SDK's script tag build from the klavoz package. */
export function defaultSdkFile(): string | undefined {
  try { return createRequire(import.meta.url).resolve('klavoz/iife') } catch { return undefined }
}

const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer'
}
// The console needs no other origin: no inline scripts, nothing from elsewhere.
const CONSOLE_CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"

/** The console's files at /, and the SDK at /sdk/klavoz.iife.js. */
export async function staticFile(path: string, request: Request, options: { consoleDir?: string; sdkFile?: string }): Promise<Response> {
  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') return new Response('Not found.', { status: 404 })

  if (path === '/sdk/klavoz.iife.js' || path === '/sdk/klavoz.iife.js.map') {
    const file = options.sdkFile ?? defaultSdkFile()
    if (!file) return new Response('The SDK is not built (pnpm --filter klavoz build).', { status: 404 })
    const body = await readFile(path.endsWith('.map') ? `${file}.map` : file).catch(() => null)
    if (!body) return new Response('The SDK is not built (pnpm --filter klavoz build).', { status: 404 })
    return new Response(method === 'HEAD' ? null : body, {
      headers: {
        ...SECURITY,
        'content-type': TYPES[extname(path)],
        // Any site loads it with a script tag.
        'access-control-allow-origin': '*',
        'cross-origin-resource-policy': 'cross-origin',
        'cache-control': 'public, max-age=300'
      }
    })
  }

  const dir = options.consoleDir ?? defaultConsoleDir()
  const name = path === '/' ? 'index.html' : path.slice(1)
  const full = normalize(join(dir, name))
  if (!full.startsWith(normalize(dir)) || name.includes('..') || !TYPES[extname(full)]) return new Response('Not found.', { status: 404 })
  const body = await readFile(full).catch(() => null)
  if (!body) return new Response('Not found.', { status: 404 })
  return new Response(method === 'HEAD' ? null : body, {
    headers: { ...SECURITY, 'content-type': TYPES[extname(full)], 'cache-control': 'no-cache', 'content-security-policy': CONSOLE_CSP, 'x-frame-options': 'DENY' }
  })
}
