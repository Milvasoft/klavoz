import type { Socket } from 'node:net'

/** Sends one command and gives its reply, such as ioredis' `([name, ...args]) => redis.call(name, ...args)`. */
export type RedisCommand = (command: string[]) => Promise<unknown>

type Reply = string | number | null | Error | Reply[]

const TIMEOUT_MS = 2000
/** After a failure nothing is tried for this long, so requests do not wait for a server that is down. */
const RETRY_MS = 2000

interface Waiting {
  resolve: (reply: unknown) => void
  reject: (e: Error) => void
  timer: ReturnType<typeof setTimeout>
}

function parse(url: string): URL {
  let u: URL
  // The message of URL itself repeats the address, with the password in it.
  try { u = new URL(url) } catch { throw new Error('Klavoz: the Redis address is not a URL, such as redis://localhost:6379.') }
  if ((u.protocol !== 'redis:' && u.protocol !== 'rediss:') || !u.hostname) throw new Error('Klavoz: the Redis address must start with redis:// or rediss://.')
  if (!/^\/?\d*$/.test(u.pathname)) throw new Error('Klavoz: after the host, the Redis address takes only a database number, such as /0.')
  return u
}

/**
 * A small Redis client, so that the server needs no packages: one connection, opened on the first command and again after
 * it broke. One server only, no cluster or sentinel; for those pass a function of your own client.
 */
export function redisClient(url: string): RedisCommand {
  const u = parse(url)
  const secure = u.protocol === 'rediss:'
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const port = Number(u.port || 6379)
  const db = u.pathname.replace('/', '')
  let connection: Promise<RedisCommand> | null = null
  let retryAt = 0
  let last = 'no connection'

  async function connect(): Promise<RedisCommand> {
    const socket: Socket = secure
      ? (await import('node:tls')).connect({ host, port, servername: /^[\d.]+$|:/.test(host) ? undefined : host })
      : (await import('node:net')).connect({ host, port })
    const waiting: Waiting[] = []
    let closed: Error | null = null
    let buffer: Buffer = Buffer.alloc(0)

    const close = (e: Error) => {
      if (closed) return
      closed = e
      last = e.message
      retryAt = Date.now() + RETRY_MS
      connection = null
      socket.destroy()
      for (const w of waiting.splice(0)) {
        clearTimeout(w.timer)
        w.reject(e)
      }
    }
    socket.on('error', close)
    socket.on('close', () => close(new Error('the connection was closed')))
    socket.on('data', (chunk: Buffer) => {
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk
      let at = 0
      try {
        for (let r = read(buffer, at); r; r = read(buffer, at)) {
          at = r.next
          const w = waiting.shift()
          if (!w) continue
          clearTimeout(w.timer)
          if (r.value instanceof Error) w.reject(r.value)
          else w.resolve(r.value)
        }
      } catch (e) {
        return close(e as Error)
      }
      buffer = buffer.subarray(at)
    })
    socket.setNoDelay(true)
    socket.setKeepAlive(true, 60_000)
    // It must not keep a process alive that is otherwise done.
    socket.unref()

    const send: RedisCommand = command => new Promise((resolve, reject) => {
      if (closed) return reject(closed)
      // Replies come in order, so after one that is missing the connection is of no use.
      const timer = setTimeout(() => close(new Error(`no answer in ${TIMEOUT_MS} ms`)), TIMEOUT_MS)
      waiting.push({ resolve, reject, timer })
      socket.write(`*${command.length}\r\n${command.map(a => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join('')}`)
    })
    try {
      const password = decodeURIComponent(u.password)
      const user = decodeURIComponent(u.username)
      if (password) await send(['AUTH', ...(user ? [user] : []), password])
      if (db) await send(['SELECT', db])
      await send(['PING'])
    } catch (e) {
      close(e as Error)
      throw e
    }
    return send
  }

  return async command => {
    if (!connection) {
      if (Date.now() < retryAt) throw new Error(last)
      connection = connect()
    }
    return (await connection)(command)
  }
}

/** One reply from `at` on, or null when the rest of it has not arrived yet. */
function read(b: Buffer, at: number): { value: Reply; next: number } | null {
  const end = b.indexOf('\r\n', at)
  if (end < 0) return null
  const line = b.toString('utf8', at + 1, end)
  const next = end + 2
  switch (String.fromCharCode(b[at])) {
    case '+': return { value: line, next }
    case '-': return { value: new Error(line), next }
    case ':': return { value: Number(line), next }
    case '$': {
      const n = Number(line)
      if (n < 0) return { value: null, next }
      return b.length < next + n + 2 ? null : { value: b.toString('utf8', next, next + n), next: next + n + 2 }
    }
    case '*': {
      const value: Reply[] = []
      let from = next
      for (let i = 0; i < Number(line); i++) {
        const item = read(b, from)
        if (!item) return null
        value.push(item.value)
        from = item.next
      }
      return { value: Number(line) < 0 ? null : value, next: from }
    }
    default: throw new Error('the answer is not from a Redis server')
  }
}
