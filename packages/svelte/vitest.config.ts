import { defineConfig } from 'vitest/config'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte()],
  // The browser build of Svelte, so components can mount in happy-dom.
  resolve: { conditions: ['browser'] }
})
