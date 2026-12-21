#!/usr/bin/env node
import { serve } from '@klavoz/server/node'
import type { KlavozServer } from '@klavoz/server'
import { createCloud } from './cloud.js'
import { cloudFromEnv } from './config.js'

async function main() {
  const { port, host, ...options } = cloudFromEnv(process.env)
  const cloud = createCloud(options)
  // serve() takes anything with a fetch handler; the rest of KlavozServer is not used by it.
  const http = await serve({ fetch: cloud.fetch } as KlavozServer, { port, host })
  const shown = host && host !== '0.0.0.0' && host !== '::' ? host : 'localhost'
  console.log(`Klavoz Cloud on http://${shown}:${port} (console at /, projects at /p/<id>/v1)`)
  console.log(`Models: ${options.catalog.map(m => m.id).join(', ') || 'none'}`)

  const stop = async () => {
    http.close()
    await cloud.flush()
    process.exit(0)
  }
  process.on('SIGINT', () => { void stop() })
  process.on('SIGTERM', () => { void stop() })
}

main().catch(e => {
  console.error(e instanceof Error ? e.message : String(e))
  process.exit(1)
})
