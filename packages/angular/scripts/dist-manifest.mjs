// ng-packagr copies package.json to dist as it is: turn workspace: ranges into the versions of the workspace packages,
// so dist can be published by itself, and drop the fields that only matter here.
import { readFileSync, writeFileSync } from 'node:fs'

const manifest = JSON.parse(readFileSync('dist/package.json', 'utf8'))
const versions = {
  klavoz: JSON.parse(readFileSync('../core/package.json', 'utf8')).version,
  '@klavoz/protocol': JSON.parse(readFileSync('../protocol/package.json', 'utf8')).version
}
for (const [name, range] of Object.entries(manifest.dependencies ?? {})) {
  if (range.startsWith('workspace:')) manifest.dependencies[name] = `^${versions[name]}`
}
delete manifest.devDependencies
delete manifest.scripts
if (manifest.publishConfig) delete manifest.publishConfig.directory
writeFileSync('dist/package.json', JSON.stringify(manifest, null, 2) + '\n')
