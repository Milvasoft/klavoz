// Starts a mock Klavoz server on :8787 (or a real one when ANTHROPIC_API_KEY / OPENAI_API_KEY is set) and Vite on :5173.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createKlavozServer } from '@klavoz/server'
import { serve } from '@klavoz/server/node'

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const knowledge = { ...read('../src/knowledge.json'), places: read('../klavoz.map.json').places }

const providers = {}
if (process.env.ANTHROPIC_API_KEY) providers.anthropic = { apiKey: process.env.ANTHROPIC_API_KEY }
if (process.env.OPENAI_API_KEY) providers.openai = { apiKey: process.env.OPENAI_API_KEY }
if (!Object.keys(providers).length) providers.mock = true

// Only this demo and the Klavoz extension may use the server: with a real key, other open pages must not spend it.
const allowedOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173', 'chrome-extension://*']
const server = createKlavozServer({ knowledge, providers, allowedOrigins })
const port = Number(process.env.KLAVOZ_PORT || 8787)
await serve(server, { port, host: 'localhost' })
console.log(`Klavoz server on http://localhost:${port} (${Object.keys(providers).join(', ')})`)

const vite = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite'], { stdio: 'inherit', shell: process.platform === 'win32', cwd: fileURLToPath(new URL('..', import.meta.url)) })
vite.on('exit', code => process.exit(code ?? 0))
