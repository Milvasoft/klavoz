import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, defineConfig, type Plugin } from 'vite'

const here = dirname(fileURLToPath(import.meta.url))
const outDir = resolve(here, 'dist')
const coreIife = resolve(here, '../../packages/core/dist/klavoz.iife.js')

/**
 * The side panel is the main (ES module) build. The background worker and the content script are built after it as
 * single self-contained IIFE files (chrome.scripting.executeScript cannot load ES module chunks). Then the core IIFE
 * is copied in and the manifest is checked against the files in dist.
 */
function extensionParts(): Plugin {
  return {
    name: 'klavoz-extension-parts',
    apply: 'build',
    async closeBundle() {
      for (const [name, entry] of [['background', 'src/background.ts'], ['content', 'src/content.ts']] as const) {
        await build({
          configFile: false,
          logLevel: 'warn',
          publicDir: false,
          build: {
            outDir,
            emptyOutDir: false,
            target: 'chrome116',
            minify: false,
            sourcemap: false,
            lib: { entry: resolve(here, entry), formats: ['iife'], name: `klavozExt_${name}`, fileName: () => `${name}.js` }
          }
        })
      }

      if (existsSync(coreIife)) {
        copyFileSync(coreIife, resolve(outDir, 'klavoz.iife.js'))
      } else if (process.env.KLAVOZ_REQUIRE_CORE) {
        throw new Error(`[klavoz] ${coreIife} is missing. Build the core first: pnpm --filter klavoz build`)
      } else {
        console.warn(`\n[klavoz] WARNING: ${coreIife} is missing, klavoz.iife.js was not copied.\n` +
          '          Tagging and recording work, tours do not. Build the core first (pnpm --filter klavoz build) and rebuild.\n')
      }

      checkManifest()
    }
  }
}

function checkManifest(): void {
  const manifest = JSON.parse(readFileSync(resolve(outDir, 'manifest.json'), 'utf8')) as {
    manifest_version: number
    background: { service_worker: string }
    side_panel: { default_path: string }
    icons: Record<string, string>
  }
  if (manifest.manifest_version !== 3) throw new Error('[klavoz] manifest_version must be 3')
  const pkg = JSON.parse(readFileSync(resolve(here, 'package.json'), 'utf8')) as { version: string }
  const manifestVersion = (manifest as unknown as { version: string }).version
  if (manifestVersion !== pkg.version) console.warn(`[klavoz] manifest version ${manifestVersion} differs from package.json ${pkg.version}`)
  const files = [manifest.background.service_worker, manifest.side_panel.default_path, 'content.js', ...Object.values(manifest.icons)]
  const missing = files.filter(f => !existsSync(resolve(outDir, f)))
  if (missing.length) throw new Error(`[klavoz] files the manifest needs are missing from dist: ${missing.join(', ')}`)
}

export default defineConfig({
  root: resolve(here, 'src/sidepanel'),
  base: './',
  publicDir: resolve(here, 'public'),
  build: {
    outDir,
    emptyOutDir: true,
    target: 'chrome116',
    modulePreload: false,
    rollupOptions: { input: { sidepanel: resolve(here, 'src/sidepanel/sidepanel.html') } }
  },
  plugins: [extensionParts()]
})
