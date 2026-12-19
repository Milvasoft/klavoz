/**
 * The <script> tag build. Exposes everything as window.Klavoz, and starts an instance by itself when the tag carries
 * data-server:
 *   <script src="klavoz.iife.js" data-server="http://localhost:8787" data-key="pk_..." data-launcher></script>
 * → window.klavoz (data-launcher mounts the floating chat; data-mode, data-locale, data-app-version and data-debug are read too).
 */
import { createKlavoz } from './klavoz.js'
import { labelsTr } from './labels.js'
import type { Klavoz } from './types.js'
import type { TourMode } from '@klavoz/protocol'

export * from './index.js'

declare global {
  interface Window { klavoz?: Klavoz }
}

const script = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null) : null
const data = script?.dataset
if (data?.server && !window.klavoz) {
  const mode = data.mode === 'tagged' || data.mode === 'untagged' || data.mode === 'auto' ? (data.mode as TourMode) : undefined
  const instance = createKlavoz({
    server: data.server,
    key: data.key || undefined,
    mode,
    locale: data.locale || undefined,
    appVersion: data.appVersion || undefined,
    debug: 'debug' in data,
    labels: data.locale?.toLowerCase().startsWith('tr') ? labelsTr : undefined,
    theme: data.accent ? { accent: data.accent } : undefined
  })
  window.klavoz = instance
  if ('launcher' in data) {
    const mount = () => instance.mountLauncher({ position: data.launcher === 'bottom-left' ? 'bottom-left' : 'bottom-right', title: data.title || undefined })
    if (document.body) mount()
    else document.addEventListener('DOMContentLoaded', mount, { once: true })
  }
}
