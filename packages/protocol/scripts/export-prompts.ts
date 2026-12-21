/**
 * Writes adapters/shared/prompts.json and adapters/shared/golden/protocol.json for the .NET and Python server adapters, and
 * a copy of prompts.json inside the Python package (a wheel can only hold files from its own folder).
 * Run after changing the prompt: pnpm --filter @klavoz/protocol export-prompts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { asFile, buildGolden, buildPrompts } from './shared.js'

const shared = resolve(process.cwd(), '../../adapters/shared')
const write = (path: string, value: unknown) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, asFile(value))
  console.log(`wrote ${path}`)
}
write(resolve(shared, 'prompts.json'), buildPrompts())
write(resolve(shared, '../python/src/klavoz_server/prompts.json'), buildPrompts())
write(resolve(shared, 'golden/protocol.json'), buildGolden())
