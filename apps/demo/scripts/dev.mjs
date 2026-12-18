// Starts a mock Klavoz server on :8787 (a real one with ANTHROPIC_API_KEY, or another provider's key and KLAVOZ_MODELS) and Vite on :5173.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createKlavozServer, providersFromEnv } from '@klavoz/server'
import { serve } from '@klavoz/server/node'

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const knowledge = { ...read('../src/knowledge.json'), places: read('../klavoz.map.json').places }

const providers = providersFromEnv(process.env)
const ids = (process.env.KLAVOZ_MODELS ?? '').split(',').map(s => s.trim()).filter(Boolean)
const models = ids.length ? ids.map(id => ({ id, label: id, provider: id.split('/')[0] })) : undefined
if (!models && !providers.anthropic) providers.mock = true

// Only this demo and the Klavoz extension may use the server: with a real key, other open pages must not spend it.
const allowedOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173', 'chrome-extension://*']
const server = createKlavozServer({ knowledge, providers, models, allowedOrigins })
const port = Number(process.env.KLAVOZ_PORT || 8787)
await serve(server, { port, host: 'localhost' })
console.log(`Klavoz server on http://localhost:${port} (${Object.keys(providers).join(', ')})`)

const vite = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite'], { stdio: 'inherit', shell: process.platform === 'win32', cwd: fileURLToPath(new URL('..', import.meta.url)) })
vite.on('exit', code => process.exit(code ?? 0))
