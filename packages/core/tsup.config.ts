import { defineConfig } from 'tsup'

export default defineConfig([
  // The npm package: ESM with types; @klavoz/protocol stays a dependency.
  {
    entry: { index: 'src/index.ts' },
    format: ['esm'],
    dts: true,
    sourcemap: true,
    target: 'es2020',
    platform: 'browser'
  },
  // The <script> tag and extension build: one file, protocol bundled in, window.Klavoz, auto-init from data-server.
  {
    entry: { klavoz: 'src/iife.ts' },
    format: ['iife'],
    globalName: 'Klavoz',
    noExternal: ['@klavoz/protocol'],
    minify: true,
    sourcemap: true,
    target: 'es2020',
    platform: 'browser',
    outExtension: () => ({ js: '.iife.js' })
  }
])
