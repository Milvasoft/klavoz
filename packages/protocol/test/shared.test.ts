import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { asFile, buildGolden, buildPrompts } from '../scripts/shared.js'

const shared = resolve(__dirname, '../../../adapters/shared')

describe('the files of the server adapters', () => {
  it('prompts.json is up to date (pnpm --filter @klavoz/protocol export-prompts)', () => {
    expect(readFileSync(resolve(shared, 'prompts.json'), 'utf8')).toBe(asFile(buildPrompts()))
    expect(readFileSync(resolve(shared, '../python/src/klavoz_server/prompts.json'), 'utf8')).toBe(asFile(buildPrompts()))
  })
  it('golden/protocol.json is up to date (pnpm --filter @klavoz/protocol export-prompts)', () => {
    expect(readFileSync(resolve(shared, 'golden/protocol.json'), 'utf8')).toBe(asFile(buildGolden()))
  })
})
