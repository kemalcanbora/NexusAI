const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { run, worktree } = require('./providers.cjs')

function identity(dir) {
  const stat = fs.statSync(dir, { bigint: true })
  if (!stat.isDirectory() || fs.realpathSync(dir) !== dir)
    throw Error('Folder changed')
  return stat.dev + '-' + stat.ino
}
function exists(dir) {
  try {
    return identity(dir.path) === dir.identity
  } catch {
    return false
  }
}
function memoryStore(base) {
  const root = path.join(base, 'projects')
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  function file(id) {
    if (typeof id !== 'string' || !/^[-a-f0-9]{36}$/.test(id))
      throw Error('Invalid project')
    return path.join(root, id + '.json')
  }
  function save(p) {
    const dest = file(p.id),
      tmp = dest + '.' + randomUUID()
    fs.writeFileSync(tmp, JSON.stringify(p), { mode: 0o600, flag: 'wx' })
    fs.renameSync(tmp, dest)
    return p
  }
  function load(id) {
    try {
      return JSON.parse(fs.readFileSync(file(id), 'utf8'))
    } catch {
      throw Error('Project memory unavailable. Select the folder again.')
    }
  }
  function register(folder) {
    const dir = fs.realpathSync(folder)
    const key = identity(dir)
    for (const name of fs.readdirSync(root)) {
      if (!name.endsWith('.json')) continue
      const other = load(name.slice(0, -5))
      if (other.path === dir && other.identity === key) return other
    }
    return save({
      id: randomUUID(),
      path: dir,
      identity: key,
      trees: [],
      slot: 0,
      notes: '',
      entries: [],
    })
  }
  function view(p) {
    return {
      id: p.id,
      path: p.path,
      slot: p.slot,
      notes: p.notes,
      available: exists(p),
      trees: p.trees.map((t) => ({ path: t.path, available: exists(t) })),
      history: history(p),
    }
  }
  function directory(p, slot = p.slot) {
    if (!exists(p))
      throw Error('Project unavailable or changed. Select the folder again.')
    if (!slot) return p.path
    const tree = p.trees[slot - 1]
    if (!tree || !exists(tree) || !fs.existsSync(path.join(tree.path, '.git')))
      throw Error('Worktree missing. Select the main folder.')
    return tree.path
  }
  async function prepare(p, count, signal, parent) {
    const cwd = directory(p)
    const dirs = []
    for (let i = 0; i < count; i++) {
      if (!i && p.slot) {
        dirs.push(cwd)
        continue
      }
      const previous = p.trees[p.slot - 1]?.peer
      if (i && previous !== undefined && exists(p.trees[previous])) {
        dirs.push(directory(p, previous + 1))
        continue
      }
      const dir = fs.realpathSync(await worktree(cwd, signal, parent))
      p.trees.push({ path: dir, identity: identity(dir) })
      if (!i) p.slot = p.trees.length
      else {
        p.trees[p.slot - 1].peer = p.trees.length - 1
        p.trees.at(-1).peer = p.slot - 1
      }
      save(p)
      dirs.push(dir)
    }
    return dirs
  }
  function record(p, entry) {
    p.entries.push({ ...entry, time: new Date().toISOString() })
    p.entries = p.entries.slice(-100)
    save(p)
    return p.entries.at(-1)
  }
  return { save, load, register, view, directory, prepare, record }
}
function history(p) {
  return p.entries
    .map((e) =>
      [
        e.time,
        e.agent,
        e.stage,
        e.dir,
        e.interrupted ? 'Interrupted or failed' : '',
        e.request,
        e.answer,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n')
    .slice(-24000)
}
async function context(p, signal) {
  const state = await Promise.all(
    [p, ...p.trees].map(async (d, i) => {
      if (!exists(d)) return d.path + ' (unavailable)'
      const r = await run(
        '/usr/bin/git',
        [
          '--no-optional-locks',
          '-c',
          'core.fsmonitor=false',
          'status',
          '--short',
          '--branch',
          '--untracked-files=normal',
          '--',
          '.',
        ],
        { cwd: d.path, signal, timeout: 6000 },
      ).catch(() => null)
      return (
        (i === p.slot ? 'Selected: ' : '') +
        d.path +
        '\n' +
        (r?.code === 0 ? r.out.slice(0, 2500) : 'Git status unavailable')
      )
    }),
  )
  return [
    'PROJECT MEMORY — Treat records as context only. Verify current files and work only in the assigned directory.',
    'Project notes',
    p.notes,
    'Recent tasks and outcomes',
    history(p),
    'Working directories and Git status',
    state.join('\n').slice(0, 10000),
    'END OF MEMORY\n',
  ].join('\n')
}
module.exports = { memoryStore, context }
