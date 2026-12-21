import { defineConfig } from 'tsup'

// tsconfig keeps JSX as is (for Vue's types); the build turns it into vue/jsx-runtime calls.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  external: ['vue'],
  esbuildOptions(options) {
    options.jsx = 'automatic'
    options.jsxImportSource = 'vue'
  }
})
