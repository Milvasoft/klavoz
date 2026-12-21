import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkMap } from '@klavoz/server'
import { FileProjectStore } from '../src/store.js'
import type { Project } from '../src/store.js'
import { overQuota, quotaOf } from '../src/plans.js'

const dir = mkdtempSync(join(tmpdir(), 'klavoz-cloud-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const project: Project = {
  id: 'abc123', name: 'Acme', plan: 'free', allowedOrigins: [], publicKey: 'pk_1', adminKeyHash: 'h',
  knowledge: { app: { name: 'Acme', description: '' } }, models: { chat: 'mock/mock', tour: 'mock/mock' },
  createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', version: 1
}

describe('FileProjectStore', () => {
  it('keeps projects and usage across restarts', async () => {
    const path = join(dir, 'projects.json')
    const a = new FileProjectStore(path)
    await a.ready
    await a.save(project)
    await a.addUsage('abc123', '2026-12', { steps: 2, cost: 0.5 })
    await a.flush()
    expect(JSON.parse(readFileSync(path, 'utf8')).projects).toHaveLength(1)

    const b = new FileProjectStore(path)
    await b.ready
    expect((await b.byPublicKey('pk_1'))?.id).toBe('abc123')
    expect((await b.usage('abc123', '2026-12')).steps).toBe(2)
    expect((await b.usage('abc123', '2027-01')).steps).toBe(0)
  })
})

describe('plans', () => {
  it('lets the project quota override the plan, field by field', () => {
    expect(quotaOf('free', { steps: 10 })).toMatchObject({ steps: 10, chats: 100 })
    expect(overQuota('chat', { steps: 99, replayedSteps: 0, chats: 0, inputTokens: 0, outputTokens: 0, cost: 0, cloudCost: 0 }, { steps: 10 })).toBeNull()
  })
})

describe('the console map', () => {
  it('is a valid map whose tags are in the console', () => {
    const map = JSON.parse(readFileSync(new URL('../console/klavoz.map.json', import.meta.url), 'utf8'))
    expect(checkMap(map.places).errors).toEqual([])
    const code = readFileSync(new URL('../console/app.js', import.meta.url), 'utf8') + readFileSync(new URL('../console/index.html', import.meta.url), 'utf8')
    for (const p of map.places) expect(code, p.tour).toContain(p.tour)
  })
})
