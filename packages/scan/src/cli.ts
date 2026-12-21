#!/usr/bin/env node
import { existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { formatReport, mapJson } from './report.js'
import { scan, type LoginContext } from './scan.js'

const usage = `klavoz-scan: crawls a running app and writes a first draft of its klavoz.map.json

  klavoz-scan --url http://localhost:5173 [--out klavoz.map.json] [--max-pages 30] [--max-clicks 20] [--depth 2]
              [--login-script ./login.mjs] [--headed] [--chrome <path>] [--force] [--quiet]

--url           the running app (start page)
--out           where to write the map; an existing file is kept unless --force
--max-pages     most pages to open (30)
--max-clicks    most tabs and menus to click on one page (20)
--depth         clicks deep on one page, such as a menu and its submenu (2)
--login-script  an ES module whose default export signs in: export default async ({ page, url }) => { ... }
--headed        show the browser window
--chrome        the browser to use (or KLAVOZ_CHROME); Chrome, Edge, Chromium or Brave is found otherwise
--force         overwrite --out
--quiet         no progress lines`

async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: 'string' }, out: { type: 'string', default: 'klavoz.map.json' }, 'max-pages': { type: 'string' },
      'max-clicks': { type: 'string' }, depth: { type: 'string' }, 'login-script': { type: 'string' }, headed: { type: 'boolean' },
      chrome: { type: 'string' }, force: { type: 'boolean' }, quiet: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }
    }
  })
  if (values.help || !values.url) { console.log(usage); process.exit(values.help ? 0 : 1) }
  const out = resolve(values.out!)
  if (existsSync(out) && !values.force) {
    console.error(`${out} exists. Give another --out, or --force to overwrite it.`)
    process.exit(1)
  }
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
  const result = await scan({
    url: values.url, headed: values.headed, chrome: values.chrome, login,
    maxPages: number(values['max-pages'], 'max-pages'), maxClicks: number(values['max-clicks'], 'max-clicks'), depth: number(values.depth, 'depth'),
    log: values.quiet ? undefined : line => console.error(line)
  })
  writeFileSync(out, mapJson(result.places))
  console.log(formatReport(result, values.out))
  console.log(`\nWrote ${out}`)
}

main().catch(error => { console.error(`klavoz-scan: ${(error as Error).message}`); process.exit(1) })
