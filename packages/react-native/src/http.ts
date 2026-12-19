/** POSTs JSON to the Klavoz server, with the public key as a bearer token. */
export async function post<T>(
  options: { server: string; apiKey?: string; fetch?: typeof fetch }, path: string, body: unknown, signal?: AbortSignal
): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`
  const url = `${options.server.replace(/\/+$/, '')}/v1${path}`
  const response = await (options.fetch ?? fetch)(url, { method: 'POST', headers, body: JSON.stringify(body), signal })
  const text = await response.text()
  let json: unknown
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  if (!response.ok) {
    const { error, message } = (json ?? {}) as { error?: unknown; message?: unknown }
    throw new Error([error, message].find(m => typeof m === 'string' && m) as string | undefined ?? `HTTP ${response.status}`)
  }
  if (json === undefined) throw new Error('There is no Klavoz server at this address: the answer is not JSON.')
  return json as T
}
