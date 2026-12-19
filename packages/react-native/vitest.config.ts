import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const stub = fileURLToPath(new URL('./test/react-native.ts', import.meta.url))

export default defineConfig({
  // React Native's own sources are Flow and need a device; the tests run on a small stand-in.
  resolve: { alias: [{ find: /^react-native(\/.*)?$/, replacement: stub }] }
})
