import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
const make = (size, out) =>
  execFileSync('/usr/bin/sips', [
    '-z',
    String(size),
    String(size),
    'assets/NexusAI.png',
    '--out',
    out,
  ])
const dir = fs.mkdtempSync('stage-')
try {
  const set = dir + '/NexusAI.iconset'
  fs.mkdirSync(set)
  for (const size of [16, 32, 128, 256, 512]) {
    make(size, set + '/icon_' + size + 'x' + size + '.png')
    make(size * 2, set + '/icon_' + size + 'x' + size + '@2x.png')
  }
  execFileSync('/usr/bin/iconutil', [
    '-c',
    'icns',
    set,
    '-o',
    'assets/NexusAI.icns',
  ])
  make(192, 'public/nexus.png')
} finally {
  fs.rmSync(dir, { recursive: true })
}
