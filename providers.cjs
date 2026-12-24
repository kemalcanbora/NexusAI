const codex = require('./codex.cjs')
const { spawn } = require('node:child_process')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
const dirs = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  os.homedir() + '/.local/bin',
  os.homedir() + '/.antigravitycli/bin',
  '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS',
  '/usr/bin',
  '/bin',
  ...(process.env.PATH || '').split(':'),
].filter(path.isAbsolute)
const env = {
  ...process.env,
  PATH: dirs.join(':'),
  HOMEBREW_NO_AUTO_UPDATE: '1',
}
for (const k of Object.keys(env))
  if (
    /API_KEY|AUTH_TOKEN|OAUTH_TOKEN|ACCESS_TOKEN|^GIT_|^ELECTRON_|^NODE_OPTIONS/.test(
      k,
    )
  )
    delete env[k]
function locate(name) {
  for (const dir of dirs) {
    const file = path.join(dir, name)
    try {
      fs.accessSync(file, fs.constants.X_OK)
      if (fs.statSync(file).isFile()) return file
    } catch {}
  }
}
const specs = {
  codex: ['codex', 'login', 'status'],
  claude: ['claude-code', 'auth', 'status'],
  agy: ['antigravity-cli', 'login', '--status'],
}
function run(
  file,
  args,
  { cwd = os.tmpdir(), input = '', signal, line, timeout = 20000 } = {},
) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Error('Stopped'))
    const child = spawn(file, args, { env, cwd, detached: true })
    let out = '',
      err = '',
      pending = '',
      reason
    function stop() {
      reason = signal?.aborted ? 'Stopped' : 'Timed out'
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {}
    }
    const timer = setTimeout(stop, timeout)
    signal?.addEventListener('abort', stop, { once: true })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.stderr
      .setEncoding('utf8')
      .on('data', (s) => (err = (err + s).slice(-4096)))
    child.stdout.setEncoding('utf8').on('data', (s) => {
      if (!line) {
        out = (out + s).slice(-100000)
        return
      }
      const parts = (pending + s).split('\n')
      pending = parts.pop()
      for (const p of parts) line(p)
      if (pending.length > 8000000) stop()
    })
    child.on('error', (e) => (reason = e.message))
    child.on('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      if (reason) return reject(Error(reason))
      if (pending) line(pending)
      resolve({ code, out, err })
    })
  })
}
async function status(id) {
  const file = locate(id)
  if (!file) return 'Not installed'
  try {
    const { code, out, err } = await run(file, specs[id].slice(1))
    if (id === 'claude')
      return JSON.parse(out).loggedIn ? 'Signed in' : 'Signed out'
    if (/unexpected argument|unknown flag|unrecognized/i.test(err + out))
      return 'Session check unsupported'
    return code === 0 ? 'Signed in' : code === 1 ? 'Signed out' : 'Check failed'
  } catch {
    return 'Check failed'
  }
}
// Headless agy ends the turn without an answer when a tool needs approval.
// The leading text also keeps a prompt from being read as a slash command.
const agyRules = (write) =>
  'Use built-in file tools only. Do not run commands or use run_command. If a step needs a command, name it in your answer instead.' +
  (write ? '' : ' Do not create, edit or delete files.') +
  '\n\n'
function command(id, model, write, prompt, role) {
  const tools =
    role === 'Research'
      ? 'Read,Glob,Grep,WebSearch,WebFetch'
      : write
        ? 'Read,Glob,Grep,Edit,Write'
        : 'Read,Glob,Grep'
  const args = {
    claude: [
      '-p',
      '--verbose',
      '--output-format',
      'stream-json',
      '--include-partial-messages',
      '--no-session-persistence',
      '--setting-sources',
      'user',
      '--strict-mcp-config',
      '--permission-mode',
      'dontAsk',
      '--tools',
      tools,
      '--allowedTools',
      tools,
    ],
    agy: [
      '--sandbox',
      '--mode',
      write ? 'accept-edits' : 'plan',
      // agy ignores plan mode when slash commands are disabled.
      ...(write ? ['--disable-slash-commands'] : []),
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
    ],
  }[id]
  if (model) args.push('--model', model)
  return {
    args,
    input:
      id === 'agy'
        ? JSON.stringify({
            event: 'user',
            message: { content: agyRules(write) + prompt },
          }) + '\n'
        : prompt,
  }
}
function parse(e, state, emit) {
  const add = (s) => {
    if (typeof s === 'string' && s) {
      state.text += s
      emit({ delta: s })
    }
  }
  if (e.type === 'stream_event') {
    const event = e.event
    if (
      event?.type === 'message_start' ||
      (event?.type === 'content_block_start' &&
        event.content_block?.type === 'text')
    )
      state.newBlock = true
    if (event?.delta?.type === 'text_delta' && event.delta.text) {
      if (state.newBlock && state.text && !state.text.endsWith('\n\n'))
        add(state.text.endsWith('\n') ? '\n' : '\n\n')
      state.newBlock = false
      add(event.delta.text)
    }
  }
  if (e.step_update?.step_type === 'agent_response')
    add(e.step_update.text_delta)
  if (
    e.type === 'error' ||
    e.type === 'turn.failed' ||
    e.is_error ||
    e.result?.status === 'ERROR'
  )
    state.error = String(
      e.error?.message ||
        e.message ||
        e.result?.error ||
        e.result ||
        'Provider error',
    )
  if (!state.text && !state.error) add(e.result?.response || e.result)
  const usage = e.usage || e.result?.usage
  if (usage) emit({ usage: [usage.input_tokens, usage.output_tokens] })
  if (e.type === 'rate_limit_event' && e.rate_limit_info)
    emit({ limit: e.rate_limit_info.status })
}
async function ask(id, model, write, prompt, cwd, signal, emit, role) {
  if (id === 'codex')
    return codex(locate(id), env, {
      cwd,
      signal,
      model,
      write,
      prompt,
      emit,
      role,
    })
  const { args, input } = command(id, model, write, prompt, role)
  const state = { text: '' }
  const { code, err } = await run(locate(id), args, {
    cwd,
    input,
    signal,
    timeout: 1800000,
    line: (s) => {
      let event
      try {
        event = JSON.parse(s)
      } catch {
        return
      }
      if (event) parse(event, state, emit)
    },
  })
  if (code || state.error || !state.text)
    throw Error((state.error || err || 'No response received').slice(-700))
  return state.text
}
async function worktree(cwd, signal, root = os.homedir()) {
  const dest = path.join(fs.mkdtempSync(path.join(root, 'NexusAI-')), 'work')
  const result = await run(
    '/usr/bin/git',
    [
      '-c',
      'core.hooksPath=/dev/null',
      'worktree',
      'add',
      '--detach',
      dest,
      'HEAD',
    ],
    { cwd, signal, timeout: 120000 },
  )
  if (result.code) {
    try {
      fs.rmdirSync(path.dirname(dest))
    } catch {}
    throw Error(result.err)
  }
  return dest
}
const percent = (used) =>
  Number.isFinite(used) ? Math.max(0, Math.min(100, 100 - used)) : null
function agyData(out, usage) {
  const models = out
    .split('\n')
    .filter((l) => l.includes('\t'))
    .map((l) => {
      const [value, label] = l.trim().split('\t')
      return { value, label }
    })
  const groups = usage?.command?.data?.groups || []
  const limits = []
  for (const line of (usage?.response || '').trimEnd().split('\n')) {
    const [scope, name, pct, reset] = line.split('\t')
    if (!/^\d+(\.\d+)?%$/.test(pct)) continue
    const group = groups.find((g) => g.name === scope)
    const names =
      group?.description
        ?.split(':')[1]
        ?.split(',')
        .map((s) => s.trim())
        .filter(Boolean) || []
    const keys = models
      .filter((m) =>
        names.some((n) => m.label?.toLowerCase().startsWith(n.toLowerCase())),
      )
      .map((m) => m.value)
    limits.push({
      scope,
      name: name
        .replace('Five Hour Limit Remaining', '5 hours')
        .replace('Weekly Limit Remaining', 'Weekly'),
      left: parseFloat(pct),
      reset,
      keys,
    })
  }
  return { models, limits }
}
function claudeData({ models, limits, issue }) {
  const windows = []
  const add = (name, r, scope = 'Account') => {
    if (r)
      windows.push({
        name,
        scope,
        left: percent(r.utilization_precise ?? r.utilization),
        reset: r.resets_at,
      })
  }
  add('5 hours', limits?.five_hour)
  add('Weekly', limits?.seven_day)
  for (const [key, r] of Object.entries(limits || {})) {
    if (key.startsWith('seven_day_'))
      add('Weekly', r, key.slice(10).replaceAll('_', ' '))
  }
  for (const r of limits?.model_scoped || []) add('Model', r, r.display_name)
  return {
    models,
    limits: windows,
    update: /unsupported control request/i.test(issue || ''),
  }
}
async function catalog(id) {
  const file = locate(id)
  if (!file) return { models: [], limits: [] }
  if (id === 'claude') {
    const { claudeModels } = await import('./dist/claude.mjs')
    return claudeData(await claudeModels(file, env, os.tmpdir()))
  }
  if (id === 'agy') {
    const [m, u] = await Promise.all([
      run(file, ['models']),
      run(file, ['usage', '--json']).catch(() => null),
    ])
    let usage
    try {
      usage = JSON.parse(u?.out)
    } catch {}
    return agyData(m.code ? '' : m.out, usage)
  }
  const request = (query) => codex(file, env, { cwd: os.tmpdir(), query })
  const [m, q] = await Promise.all([
    request('model/list'),
    request('account/rateLimits/read').catch(() => null),
  ])
  const limits = []
  const buckets = Object.values(q?.rateLimitsByLimitId || {})
  if (!buckets.length && q?.rateLimits) buckets.push(q.rateLimits)
  for (const bucket of buckets) {
    for (const r of [bucket.primary, bucket.secondary].filter(Boolean)) {
      const mins = r.windowDurationMins
      limits.push({
        scope: bucket.limitName || bucket.limitId || 'Account',
        name:
          mins === 10080
            ? 'Weekly'
            : mins % 60 === 0
              ? mins / 60 + ' hours'
              : mins + ' min',
        left: percent(r.usedPercent),
        reset: r.resetsAt ? new Date(r.resetsAt * 1000).toISOString() : null,
      })
    }
  }
  return {
    models: m.data.map((x) => ({
      value: x.model,
      label: x.displayName || x.model,
    })),
    limits,
  }
}
module.exports = {
  agyData,
  claudeData,
  catalog,
  run,
  locate,
  status,
  specs,
  ask,
  parse,
  command,
  worktree,
}
