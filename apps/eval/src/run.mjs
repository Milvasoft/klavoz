#!/usr/bin/env node
// Runs every goal of goals.json as a real tour on the built demo app, with a simulated user, and writes report.json and
// report.md. See ../README.md.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createKlavozServer, providersFromEnv } from '@klavoz/server'
import { serve } from '@klavoz/server/node'
import { Cdp, launchChrome } from './cdp.mjs'
import { serveDemo } from './static.mjs'
import { runGoal } from './user.mjs'
import { markdown, summarize, verdict } from './report.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = resolve(here, '..')
const demo = resolve(pkg, '../demo')

/** USD per million tokens (input, output), from the providers' price pages. --price-input/--price-output override. */
const PRICES = {
  'anthropic/claude-haiku-5-5': { input: 0.10, output: 0.50 }
}

const HELP = `pnpm --filter @klavoz/eval eval [options]

  --model <id>          provider/model; default anthropic/claude-haiku-5-5 with ANTHROPIC_API_KEY, else mock/mock
  --mock                use the mock model even when a key is set
  --goals <file>        default goals.json
  --only <ids>          comma-separated goal ids
  --out <dir>           default reports/latest
  --min-success <0..1>  exit 1 when fewer goals are reached (default 0)
  --smoke               exit 1 unless every goal got steps and the user acted (for the mock run in CI)
  --max-steps <n>       steps per goal before giving up (default 12)
  --step-timeout <ms>   wait for one step (default 45000)
  --goal-timeout <ms>   one goal in all (default 180000)
  --no-map              run without klavoz.map.json
  --price-input <usd>, --price-output <usd>   per million tokens, for the cost column
  --headed              show the browser
  --quiet               no per-step log`

const { values: args } = parseArgs({
  options: {
    model: { type: 'string' }, mock: { type: 'boolean' }, goals: { type: 'string' }, only: { type: 'string' },
    out: { type: 'string' }, 'min-success': { type: 'string' }, smoke: { type: 'boolean' },
    'max-steps': { type: 'string' }, 'step-timeout': { type: 'string' }, 'goal-timeout': { type: 'string' },
    'no-map': { type: 'boolean' }, 'price-input': { type: 'string' }, 'price-output': { type: 'string' },
    headed: { type: 'boolean' }, quiet: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }
  }
})
if (args.help) { console.log(HELP); process.exit(0) }

const num = (v, fallback) => (v === undefined ? fallback : Number(v))
const minSuccess = num(args['min-success'], 0)
if (!(minSuccess >= 0 && minSuccess <= 1)) throw new Error('--min-success is a number from 0 to 1')

// ---------- the model ----------
const hasKey = !!process.env.ANTHROPIC_API_KEY?.trim()
const model = args.mock ? 'mock/mock' : args.model ?? (hasKey ? 'anthropic/claude-haiku-5-5' : 'mock/mock')
const providerName = model.split('/')[0]
const providers = providerName === 'mock' ? { mock: true } : providersFromEnv(process.env)
if (providerName !== 'mock' && !(providerName in providers)) {
  console.error(`No key for ${providerName} in the environment (for ${model}).`)
  process.exit(2)
}
const price = args['price-input'] !== undefined && args['price-output'] !== undefined
  ? { input: Number(args['price-input']), output: Number(args['price-output']) }
  : PRICES[model]
const models = [{ id: model, label: model, provider: providerName, ...(price ? { price } : {}) }]

// ---------- the goals ----------
const goalsFile = resolve(args.goals ?? join(pkg, 'goals.json'))
let goals = JSON.parse(readFileSync(goalsFile, 'utf8')).goals
if (args.only) {
  const ids = new Set(args.only.split(',').map(s => s.trim()))
  goals = goals.filter(g => ids.has(g.id))
}
for (const g of goals) {
  if (!g.id || !g.goal || !g.start || !['tagged', 'untagged', 'auto'].includes(g.mode) || !g.success) throw new Error(`goal ${g.id ?? '?'}: needs id, goal, start, mode (tagged|untagged|auto) and success`)
}
if (!goals.length) throw new Error('no goals to run')

// ---------- demo, server, browser ----------
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const knowledge = read(join(demo, 'src/knowledge.json'))
if (!args['no-map']) knowledge.places = read(join(demo, 'klavoz.map.json')).places

const site = await serveDemo(join(demo, 'dist'))
const server = createKlavozServer({
  knowledge, providers, models, defaultModel: model, tourModel: model,
  allowedOrigins: [site.origin], limits: false, replay: false,
  logger: { info() {}, warn: msg => console.warn(msg) }
})
const http = await serve(server, { port: 0, host: '127.0.0.1' })
const serverUrl = `http://127.0.0.1:${http.address().port}`
site.setServer(serverUrl)

const browser = await launchChrome({ headed: args.headed })
let cdp
const results = []
const runStarted = Date.now()
try {
  cdp = await Cdp.connect(browser.url)
  const page = await cdp.newPage()
  console.log(`Klavoz eval: ${goals.length} goals, model ${model}, demo ${site.origin}, server ${serverUrl}`)
  const opts = {
    origin: site.origin, model,
    maxSteps: num(args['max-steps'], 12), stepTimeout: num(args['step-timeout'], 45_000), goalTimeout: num(args['goal-timeout'], 180_000),
    log: args.quiet ? undefined : line => console.log(line)
  }
  for (const goal of goals) {
    console.log(`- ${goal.id} (${goal.mode}, ${goal.start}): ${goal.goal}`)
    const r = await runGoal(page, goal, opts)
    results.push(r)
    console.log(`  ${r.reached ? 'REACHED' : 'not reached'}: ${r.outcome}${r.error ? ` (${r.error})` : ''}${r.harnessError ? ` (${r.harnessError})` : ''}, ${r.steps} steps, ${r.modelMs} ms model, ${r.wallMs} ms in all`)
  }
} finally {
  cdp?.close()
  await browser.stop()
  await new Promise(done => { http.closeAllConnections?.(); http.close(() => done()) })
  await site.close()
}

// ---------- report ----------
const summary = summarize(results, {
  model, date: new Date().toISOString(), wallMs: Date.now() - runStarted, map: !args['no-map'],
  goalsFile: goalsFile.replace(/\\/g, '/').split('/').slice(-2).join('/')
})
const out = resolve(args.out ?? join(pkg, 'reports/latest'))
mkdirSync(out, { recursive: true })
const md = markdown(summary, results)
writeFileSync(join(out, 'report.json'), JSON.stringify({ summary, results }, null, 2))
writeFileSync(join(out, 'report.md'), md)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md)
console.log(`\n${md}\nReport: ${join(out, 'report.md')}`)

const problem = verdict(summary, results, { minSuccess, smoke: !!args.smoke })
if (problem) {
  console.error(`Eval failed: ${problem}`)
  process.exit(1)
}
