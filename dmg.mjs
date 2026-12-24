import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const name = 'NexusAI-' + version + '-macOS-' + process.arch + '.dmg'
const source = 'release/NexusAI-darwin-' + process.arch + '/NexusAI.app'
const output = 'release/' + name
const dir = fs.mkdtempSync('stage-')
try {
  execFileSync('ditto', [source, dir + '/NexusAI.app'])
  fs.symlinkSync('/Applications', dir + '/Applications')
  execFileSync(
    'hdiutil',
    [
      'create',
      '-ov',
      '-volname',
      'NexusAI',
      '-srcfolder',
      dir,
      '-format',
      'UDZO',
      output,
    ],
    { stdio: 'inherit' },
  )
  execFileSync('hdiutil', ['verify', output])
  const hash = createHash('sha256')
  for await (const data of fs.createReadStream(output)) hash.update(data)
  fs.writeFileSync(output + '.sha256', hash.digest('hex') + '  ' + name + '\n')
  console.log(output)
} finally {
  fs.rmSync(dir, { recursive: true })
}
