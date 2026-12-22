#!/usr/bin/env node
import { existsSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline/promises'
import { openModel, providersFromEnv } from '@klavoz/server'
import { describePlaces } from './describe.js'
import { formatDecisions, formatReport, mapJson } from './report.js'
import { scan, type LoginContext, type ScanOptions } from './scan.js'
import { declarationOf, findTags, formatDiff, insertionsOf, readSource, writeInsertions, type Decision, type SourceFile } from './tagger.js'
import { projectRoot, readTranslations } from './translations.js'

const usage = `klavoz-scan: crawls a running app, writes a first draft of its klavoz.map.json and can add the data-tour tags to the code

  klavoz-scan --url http://localhost:5173 [--out klavoz.map.json] [--max-pages 30] [--max-clicks 20] [--depth 2]
              [--login-script ./login.mjs] [--headed] [--chrome <path>] [--force] [--quiet]
              [--src src [--apply] [--no-verify]] [--describe [--model provider/model]]

--url           the running app (start page)
--out           where to write the map; an existing file is kept unless --force
--max-pages     most pages to open (30)
--max-clicks    most tabs and menus to click on one page (20)
--depth         clicks deep on one page, such as a menu and its submenu (2)
--login-script  an ES module whose default export signs in: export default async ({ page, url }) => { ... }
--src           the app's source code: shows where each suggested data-tour goes and asks before it writes them
--apply         write them without asking
--no-verify     do not scan again to see that the new tags reach the page
--describe      let a language model write each "does"; with --src it also settles which tag is meant when several fit.
                Labels, page titles and the code around each control are sent to it. Keys come from the environment, as for
                klavoz-server: ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, KLAVOZ_COMPATIBLE_URL (Ollama)...
--model         the model for --describe, such as openai/<model>; an Anthropic key needs none
--headed        show the browser window
--chrome        the browser to use (or KLAVOZ_CHROME); Chrome, Edge, Chromium or Brave is found otherwise
--force         overwrite --out
--quiet         no progress lines`

/** Asks in a terminal; without one the answer is no. */
async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  try { return /^y(es)?$/i.test((await terminal.question(`${question} [y/N] `)).trim()) } finally { terminal.close() }
}

async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: 'string' }, out: { type: 'string', default: 'klavoz.map.json' }, 'max-pages': { type: 'string' },
      'max-clicks': { type: 'string' }, depth: { type: 'string' }, 'login-script': { type: 'string' }, headed: { type: 'boolean' },
      chrome: { type: 'string' }, force: { type: 'boolean' }, src: { type: 'string' }, apply: { type: 'boolean' }, 'no-verify': { type: 'boolean' },
      describe: { type: 'boolean' }, model: { type: 'string' }, quiet: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }
    }
  })
  if (values.help || !values.url) { console.log(usage); process.exit(values.help ? 0 : 1) }
  const out = resolve(values.out!)
  if (existsSync(out) && !values.force) {
    console.error(`${out} exists. Give another --out, or --force to overwrite it.`)
    process.exit(1)
  }
  if (values.apply && !values.src) { console.error('--apply needs --src, the folder with the code'); process.exit(1) }
  const src = values.src ? resolve(values.src) : undefined
  if (src && !(existsSync(src) && statSync(src).isDirectory())) { console.error(`--src: ${src} is not a folder`); process.exit(1) }
  // Before the crawl, so a missing key does not cost one.
  const model = values.describe || values.model ? openModel(values.model, providersFromEnv(process.env)) : undefined
  const log = values.quiet ? undefined : (line: string) => console.error(line)
  const number = (v: string | undefined, name: string) => {
    if (v === undefined) return undefined
    const n = Number(v)
    if (!Number.isInteger(n) || n < 1) { console.error(`--${name} must be a whole number above 0`); process.exit(1) }
    return n
  }
  let login: ((c: LoginContext) => Promise<void>) | undefined
  if (values['login-script']) {
    const mod = await import(pathToFileURL(resolve(values['login-script'])).href)
    login = mod.default ?? mod.login
    if (typeof login !== 'function') { console.error('the login script must export a function (export default async ({ page, url }) => { ... })'); process.exit(1) }
  }
  const options: ScanOptions = {
    url: values.url, headed: values.headed, chrome: values.chrome, login,
    maxPages: number(values['max-pages'], 'max-pages'), maxClicks: number(values['max-clicks'], 'max-clicks'), depth: number(values.depth, 'depth'),
    log
  }
  const result = await scan(options)

  let files: SourceFile[] = []
  let decisions: Decision[] = []
  if (src) {
    files = readSource(src)
    decisions = findTags(result.places, result.controls, files, readTranslations(projectRoot(src)))
  }
  if (model) {
    log?.(`asking ${model.option.id}`)
    const answer = await describePlaces({
      places: result.places, decisions, pages: result.pages, log,
      ask: async ({ system, prompt }) => (await model.provider.complete({
        model: model.model, system, prompt, maxTokens: 16_000, json: true, effort: 'low', signal: AbortSignal.timeout(600_000)
      })).text
    })
    result.places = answer.places
    result.errors.push(...answer.errors)
    decisions = answer.decisions
  }

  let applied: string[] = []
  const insertions = insertionsOf(decisions)
  if (src && insertions.length) {
    const found = decisions.filter(d => d.status === 'found')
    console.log(`${formatDiff(files, insertions)}\n`)
    if (values.apply || await confirm(`Add these ${found.length} data-tour tags to the code?`)) {
      const changed = writeInsertions(src, files, insertions)
      applied = found.map(d => d.tour)
      for (const p of result.places) if (applied.includes(p.tour)) delete p.suggested
      console.log(`Changed ${changed.length} ${changed.length === 1 ? 'file' : 'files'} in ${src}\n`)
    } else console.log('The code was not changed. Run it with --apply to write these tags.\n')
  }
  // Before the second scan: what is written so far is kept when that one fails.
  writeFileSync(out, mapJson(result.places))
  if (applied.length && !values['no-verify']) {
    log?.('scanning again to see that the new tags reach the page')
    const again = await scan({ ...options, log: undefined })
    const live = new Set(Object.values(again.controls).map(c => c.tour))
    const lost = applied.filter(t => !live.has(t))
    if (!lost.length) console.log(`All ${applied.length} new tags are on the page.\n`)
    else if (lost.length === applied.length) console.log('None of the new tags is on the page yet: the running app was probably not rebuilt. Scan again after the build.\n')
    else {
      console.log(`${applied.length - lost.length} of ${applied.length} new tags are on the page. Written in the code but not on the page:`)
      for (const d of decisions) {
        if (d.status !== 'found' || !lost.includes(d.tour)) continue
        const { element, component, path, line } = d.candidate
        const at = component ? declarationOf(element, files) : null
        console.log(`  ${d.tour}  (${path}:${line}): ${component ? `<${element}> does not hand data-tour on to its element; do that ${at ? `in ${at}` : 'where it is used, or wrap it'}` : 'look at it by hand'}`)
      }
      console.log('')
      // The control still has no tag on the page, which is what "suggested" says.
      applied = applied.filter(t => live.has(t))
      for (const p of result.places) if (lost.includes(p.tour)) p.suggested = true
      writeFileSync(out, mapJson(result.places))
    }
  }
  const open = formatDecisions(decisions)
  if (open) console.log(`${open}\n`)
  console.log(formatReport(result, values.out, applied))
  console.log(`\nWrote ${out}`)
}

main().catch(error => { console.error(`klavoz-scan: ${(error as Error).message}`); process.exit(1) })
