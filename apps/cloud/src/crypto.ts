import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * The key that encrypts the projects' own provider keys (BYOK) at rest: 32 bytes, as 64 hex characters or base64.
 * Make one with `openssl rand -hex 32`.
 */
export function secretKey(text: string | undefined): Buffer | null {
  const t = text?.trim()
  if (!t) return null
  const key = /^[0-9a-f]{64}$/i.test(t) ? Buffer.from(t, 'hex') : Buffer.from(t, 'base64')
  if (key.length !== 32) throw new Error('Klavoz Cloud: KLAVOZ_CLOUD_SECRET_KEY must be 32 bytes (64 hex characters or base64).')
  return key
}

/**
 * AES-256-GCM, written as "v1.<iv>.<tag>.<ciphertext>" in base64url. `context` (the project id and provider) is bound in,
 * so a sealed value cannot be moved to another project.
 */
export function encrypt(key: Buffer, plain: string, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(context))
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.')
}

export function decrypt(key: Buffer, sealed: string, context: string): string {
  const [v, iv, tag, data] = sealed.split('.')
  if (v !== 'v1' || !iv || !tag || data === undefined) throw new Error('not an encrypted value')
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
  decipher.setAAD(Buffer.from(context))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
}

/** A new random key with a prefix, such as pk_… or ak_…. */
export const newKey = (prefix: string) => `${prefix}_${randomBytes(24).toString('base64url')}`
export const newId = () => randomBytes(6).toString('hex')

/** Admin keys are kept only as this fingerprint. */
export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex')

/** Compares without stopping at the first different character. */
export function sameSecret(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}

/** The last characters of a secret, to show which one is set. */
export const hint = (secret: string) => `…${secret.slice(-4)}`
