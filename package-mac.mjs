import { packager } from '@electron/packager'
import fs from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const dir = fs.mkdtempSync('stage-')
try {
  for (const name of [
    'main.cjs',
    'session.cjs',
    'memory.cjs',
    'workflow.cjs',
    'permissions.cjs',
    'providers.cjs',
    'codex.cjs',
    'preload.cjs',
    'dist',
  ])
    fs.cpSync(name, dir + '/' + name, { recursive: true })
  const { version, main, name } = require('./package.json')
  fs.writeFileSync(
    dir + '/package.json',
    JSON.stringify({ name, version, main }),
  )
  console.log(
    await packager({
      dir,
      name: 'NexusAI',
      icon: 'assets/NexusAI.icns',
      out: 'release',
      platform: 'darwin',
      arch: process.arch,
      overwrite: true,
      prune: false,
      electronVersion: require('electron/package.json').version,
      appBundleId: 'local.nexusai.desktop',
    }),
  )
} finally {
  fs.rmSync(dir, { recursive: true })
}
const bundle = 'release/NexusAI-darwin-' + process.arch + '/NexusAI.app'
const { execFileSync } = require('node:child_process')
execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle])
execFileSync('/usr/bin/codesign', ['--verify', '--deep', bundle])
