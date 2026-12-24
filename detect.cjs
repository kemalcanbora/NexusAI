const path = require('node:path')
const fs = require('node:fs')
function detect(env = process.env.PATH || '') {
  const dirs = env.split(path.delimiter).filter((d) => path.isAbsolute(d))
  const extensions =
    process.platform === 'win32' ? ['.exe', '.cmd', '.bat', '.ps1'] : ['']
  return Object.fromEntries(
    ['codex', 'claude', 'agy'].map((name) => [
      name,
      dirs.some((dir) =>
        extensions.some((ext) => {
          const file = path.join(dir, name + ext)
          try {
            fs.accessSync(file, fs.constants.X_OK)
            return fs.statSync(file).isFile()
          } catch {
            return false
          }
        }),
      ),
    ]),
  )
}
module.exports = detect
