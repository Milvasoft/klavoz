/** A short fingerprint: what is only compared need not be kept as text. */
export async function hash(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return Array.from(bytes.subarray(0, 16), b => b.toString(16).padStart(2, '0')).join('')
}
