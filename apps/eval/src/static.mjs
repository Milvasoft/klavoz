// Serves the built demo (apps/demo/dist). Every path without a file gets index.html, for the demo's own router. The demo
// has its Klavoz server address built in (http://localhost:8787); it is swapped for the eval's server on the way out,
// so the eval runs on free ports next to a demo that is already running.
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' }
export const BUILT_IN_SERVER = 'http://localhost:8787'

/** Gives { origin, close, setServer(url) }; the server address can be set once the Klavoz server is up. */
export function serveDemo(dist) {
  const root = resolve(dist)
  if (!existsSync(join(root, 'index.html'))) throw new Error(`No built demo at ${root}. Run pnpm build first.`)
  let server = BUILT_IN_SERVER
  const http = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
    let file = normalize(join(root, path))
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) file = join(root, 'index.html')
    let body = readFileSync(file)
    const type = TYPES[extname(file)] ?? 'application/octet-stream'
    if (extname(file) === '.js') body = Buffer.from(body.toString('utf8').replaceAll(BUILT_IN_SERVER, server))
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' })
    res.end(body)
  })
  return new Promise((resolveStart, reject) => {
    http.once('error', reject)
    http.listen(0, '127.0.0.1', () => {
      const { port } = http.address()
      resolveStart({
        origin: `http://127.0.0.1:${port}`,
        setServer(url) { server = url },
        close: () => new Promise(done => { http.closeAllConnections?.(); http.close(() => done()) })
      })
    })
  })
}
