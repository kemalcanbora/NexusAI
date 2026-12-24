const test = require('node:test'),
  assert = require('node:assert/strict')
const detect = require('./detect.cjs')
test('empty PATH', () =>
  assert.deepEqual(detect(''), { codex: false, claude: false, agy: false }))
test('find executable without running it', () => {
  const fs = require('node:fs'),
    path = require('node:path')
  const dir = fs.mkdtempSync(path.join(__dirname, 'fixture-'))
  try {
    fs.writeFileSync(
      path.join(dir, process.platform === 'win32' ? 'claude.cmd' : 'claude'),
      '',
      { mode: 0o755 },
    )
    assert.equal(detect(dir).claude, true)
  } finally {
    fs.rmSync(dir, { recursive: true })
  }
})
const { parse, run, command, worktree } = require('./providers.cjs')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os')
test('partial messages do not duplicate final answer', () => {
  for (const delta of [
    {
      type: 'stream_event',
      event: { delta: { type: 'text_delta', text: 'Mer' } },
    },
    { step_update: { step_type: 'agent_response', text_delta: 'Mer' } },
  ]) {
    const state = { text: '' },
      updates = []
    for (const event of [
      delta,
      { result: 'Mer', usage: { input_tokens: 4, output_tokens: 1 } },
    ])
      parse(event, state, (u) => updates.push(u))
    assert.equal(state.text, 'Mer')
    assert.deepEqual(updates, [{ delta: 'Mer' }, { usage: [4, 1] }])
  }
})
test('provider errors and limits', () => {
  let data
  const state = { text: '' }
  parse(
    { type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } },
    state,
    (u) => (data = u),
  )
  assert.equal(data.limit, 'rejected')
  parse({ result: { status: 'ERROR', error: '401' } }, state, () => {})
  assert.equal(state.error, '401')
})
test('no prompt in arguments or shell, plan mode by default', () => {
  const prompt = '$(echo secret)\n--help'
  for (const id of ['agy', 'claude']) {
    const { args, input } = command(id, '', false, prompt)
    assert(!args.includes(prompt))
    assert(args.includes(id === 'agy' ? 'plan' : 'dontAsk'))
    const content = id === 'agy' ? JSON.parse(input).message.content : input
    assert(content.endsWith(prompt))
  }
})
test('Antigravity keeps plan mode active and avoids tools that need approval', () => {
  const read = command('agy', '', false, '/clear')
  const write = command('agy', '', true, '/clear')
  assert(!read.args.includes('--disable-slash-commands'))
  assert(write.args.includes('--disable-slash-commands'))
  assert(write.args.includes('accept-edits'))
  for (const { args, input } of [read, write]) {
    const { content } = JSON.parse(input).message
    assert.doesNotMatch(content, /^\s*\//)
    assert.match(content, /Do not run commands/)
    assert(!args.includes('--dangerously-skip-permissions'))
  }
  assert.match(read.input, /Do not create, edit or delete files/)
  assert.doesNotMatch(write.input, /Do not create, edit or delete files/)
})
test('cancel running process', async () => {
  const ctrl = new AbortController()
  const task = run(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], {
    signal: ctrl.signal,
  })
  setTimeout(() => ctrl.abort(), 60)
  await assert.rejects(task, /Stopped/)
})
test('independent detached worktrees preserve uncommitted changes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-test-'))
  const cwd = path.join(root, 'repo')
  fs.mkdirSync(cwd)
  const git = (...args) =>
    require('node:child_process').execFileSync(
      '/usr/bin/git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args],
      { cwd },
    )
  try {
    git('init', '-q')
    fs.writeFileSync(path.join(cwd, 'a'), 'start')
    git('add', 'a')
    git(
      '-c',
      'user.name=Nexus',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      'init',
    )
    fs.writeFileSync(path.join(cwd, 'a'), 'local')
    const a = await worktree(cwd, undefined, root),
      b = await worktree(cwd, undefined, root)
    fs.writeFileSync(path.join(a, 'a'), 'edit')
    assert.equal(fs.readFileSync(path.join(b, 'a'), 'utf8'), 'start')
    assert.equal(fs.readFileSync(path.join(cwd, 'a'), 'utf8'), 'local')
  } finally {
    fs.rmSync(root, { recursive: true })
  }
})
test('Antigravity matches shared quotas without inventing reset dates', () => {
  const { agyData } = require('./providers.cjs')
  const data = agyData('x\tAlpha (high)\ny\tBeta', {
    command: {
      data: { groups: [{ name: 'Shared', description: 'Models: Alpha' }] },
    },
    response: 'Shared\tWeekly Limit Remaining\t0%\t',
  })
  assert.deepEqual(data.limits[0].keys, ['x'])
  assert.equal(data.limits[0].left, 0)
  assert.ok(!data.limits[0].reset)
})
test('Claude unknown usage remains unknown and percentages reflect remaining allowance', () => {
  const { claudeData } = require('./providers.cjs')
  const data = claudeData({
    models: [],
    limits: {
      five_hour: { utilization: 35 },
      seven_day: { utilization: null },
    },
  })
  assert.deepEqual(
    data.limits.map((l) => l.left),
    [65, null],
  )
  assert.equal(
    claudeData({
      models: [],
      issue: 'Unsupported control request subtype: get_usage',
    }).update,
    true,
  )
})
const { memoryStore, context } = require('./memory.cjs')
test('project context survives restart, isolates folders and refuses replacements', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-memory-'))
  t.after(() => fs.rmSync(root, { recursive: true }))
  const a = path.join(root, 'one'),
    b = path.join(root, 'two')
  fs.mkdirSync(a)
  fs.mkdirSync(b)
  const store = memoryStore(root)
  const p = store.register(a)
  p.notes = 'Use the approved schema'
  store.record(p, {
    agent: 'codex',
    stage: 'Response',
    request: 'Review',
    answer: 'Tests passed',
  })
  const again = memoryStore(root)
  assert.equal(again.register(a).id, p.id)
  const snapshot = await context(again.load(p.id))
  assert.match(snapshot, /approved schema/)
  assert.match(snapshot, /Tests passed/)
  assert.doesNotMatch(
    await context(again.register(b)),
    /approved schema|Tests passed/,
  )
  fs.renameSync(a, a + '-moved')
  fs.mkdirSync(a)
  assert.throws(() => again.directory(p), /changed/)
  assert.notEqual(again.register(a).id, p.id)
  assert.throws(() => again.load('../bad'))
})
test('new provider resumes edited worktree and can switch to parallel peer', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-reuse-'))
  t.after(() => fs.rmSync(root, { recursive: true }))
  const cwd = path.join(root, 'git')
  fs.mkdirSync(cwd)
  const git = (...args) =>
    require('node:child_process').execFileSync(
      '/usr/bin/git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args],
      { cwd },
    )
  git('init', '-q')
  git(
    '-c',
    'user.name=Nexus',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '--allow-empty',
    '-qm',
    'initial',
  )
  const store = memoryStore(root)
  const p = store.register(cwd)
  const [first] = await store.prepare(p, 1, undefined, root)
  fs.writeFileSync(path.join(first, 'draft.txt'), 'codex work')
  const after = memoryStore(root).load(p.id)
  const [same, peer] = await store.prepare(after, 2, undefined, root)
  assert.equal(same, first)
  assert.notEqual(peer, first)
  assert.equal(
    fs.readFileSync(path.join(same, 'draft.txt'), 'utf8'),
    'codex work',
  )
  assert.match(await context(after), /draft.txt/)
  after.slot = 2
  store.save(after)
  assert.deepEqual(await store.prepare(store.load(p.id), 2, undefined, root), [
    peer,
    first,
  ])
  assert.equal(fs.existsSync(path.join(cwd, 'draft.txt')), false)
})
const { workflow, validFlow } = require('./workflow.cjs')
const roles = ['Research', 'Development', 'Review', 'Test'].map((role, i) => ({
  role,
  id: ['claude', 'agy', 'codex', 'codex'][i],
  model: '',
}))
test('workflow carries prior reports in order and writes in development only', async () => {
  const seen = []
  const results = await workflow({
    members: roles,
    dir: '/sample',
    prompt: 'original',
    write: true,
    signal: new AbortController().signal,
    task: async (i, role, dir, input, edit) => {
      assert.equal(dir, '/sample')
      assert.equal(i, seen.length)
      assert.equal(edit, role === 'Development')
      assert.match(input, /original/)
      for (const previous of seen) assert.ok(input.includes(previous))
      const report = 'REPORT-' + role
      seen.push(report)
      return report
    },
  })
  assert.equal(results.length, 4)
  assert.equal(validFlow([...roles, roles[1]]), false)
  assert.equal(validFlow([]), false)
  assert.equal(validFlow([{ role: 'shell' }]), false)
})
test('workflow stops on failure and cancellation', async () => {
  const controller = new AbortController()
  const opts = {
    members: roles,
    dir: '/sample',
    prompt: 'task',
    signal: controller.signal,
    write: false,
  }
  const calls = []
  await assert.rejects(
    workflow({
      ...opts,
      task: async (i, role, d, input, edit) => {
        assert.equal(edit, false)
        calls.push(i)
        if (i === 1) throw Error('denied')
        return 'ok'
      },
    }),
    /denied/,
  )
  assert.deepEqual(calls, [0, 1])
  await assert.rejects(
    workflow({
      ...opts,
      task: async (i) => {
        assert.equal(i, 0)
        controller.abort()
        return 'stopped'
      },
    }),
    /Stopped/,
  )
})
test('Claude web tools are scoped to research', () => {
  const args = (role) =>
    command('claude', '', false, 'test', role).args.join(' ')
  assert.match(args('Research'), /WebSearch,WebFetch/)
  assert.doesNotMatch(args('Review'), /WebSearch|WebFetch|Bash/)
})
test('remember only approved read sessions for the exact chat, workspace and agents', async () => {
  const { sessionPermissions } = require('./permissions.cjs')
  let count = 0
  const p = sessionPermissions(async (opts) => ({
    response: ++count === 1 ? 0 : 1,
    checkboxChecked: !!opts.checkboxLabel,
  }))
  const a = {
    chatId: 'one',
    selected: '',
    mode: 'Parallel',
    members: roles.slice(0, 2),
    write: false,
  }
  assert.equal(await p.request(a), false)
  assert.equal(await p.request(a), true)
  await p.request(a)
  assert.equal(count, 2)
  for (const change of [
    { chatId: 'two' },
    { selected: '/sample' },
    { members: roles.slice(2) },
    { write: true },
    { write: true },
  ])
    await p.request({ ...a, ...change })
  assert.equal(count, 7)
  p.clear()
  await p.request(a)
  assert.equal(count, 8)
})
test('render escaped and native Markdown safely', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-markdown-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const file = path.join(dir, 'render.cjs')
  require('esbuild').buildSync({
    stdin: {
      contents:
        "import {Answer} from './markdown';import {renderToStaticMarkup} from 'react-dom/server';export const render=text=>renderToStaticMarkup(<Answer text={text}/>)",
      resolveDir: __dirname,
      loader: 'tsx',
    },
    bundle: true,
    jsx: 'automatic',
    platform: 'node',
    outfile: file,
  })
  const { render } = require(file)
  const sample = [
    'Modeller:\\',
    '\\',
    '\\### 1. Gemini Modelleri\\',
    '\\* \\*\\*Gemini Neon:\\*\\* (\\`Low\\`)\\',
    '\\',
    '[antigravity.google/docs/models]\\(https\\://antigravity.google/docs/models)',
  ].join('\n')
  const table = [
    '\\*\\*Güncel Claude modelleri\\*\\*\\',
    '\\',
    '\\| Model | ID |\\',
    '\\|---|---|\\',
    '\\| Fable 5.2 | \\`claude-fable-5-2\\` |\\',
    '\\| Opus 5.6 | \\`claude-opus-5-6\\` |\\',
    '\\| Sonnet 5.6 | \\`claude-sonnet-5-6\\` |\\',
    '\\| Haiku 5.5 | \\`claude-haiku-5-5\\` |\\',
    '\\',
    '\\- \\*\\*Sonnet:\\*\\* \\`/ars-\\*\\` komutları\\',
  ]
  const result = render(table.join('\n'))
  assert.match(result, /<th>Model<\/th>/)
  assert.equal(result.match(/<td>/g)?.length, 8)
  assert.ok(result.includes('<li><strong>Sonnet:</strong> <code>/ars-*</code>'))
  assert.doesNotMatch(result, /\\/)
  assert.match(render(table.slice(2, 6).join('\n')), /<table>/)
  assert.match(render('| A | B |\n|---|---|\n| x\\|y | z |'), /<td>x\|y<\/td>/)
  const html = render(sample)
  assert.match(html, /<h3>1\. Gemini Modelleri<\/h3>/)
  assert.match(html, /<li><strong>Gemini Neon:<\/strong>/)
  assert.match(html, /<code>Low<\/code>/)
  assert.ok(html.includes('href="https://antigravity.google/docs/models"'))
  assert.doesNotMatch(html, /\\/)
  assert.match(render('| A | B |\n|---|---|\n| 1 | 2 |'), /<table>/)
  assert.match(render('**Merhaba**'), /<strong>Merhaba<\/strong>/)
  const literal = '\\### test\\'
  assert.ok(
    render('\\### Başlık\n\n```js\n' + literal + '\n```').includes(literal),
  )
  assert.doesNotMatch(
    render(
      '<script>alert(1)</script>\n\n[x](javascript:alert)\n\n![x](https://example.org/a.png)',
    ),
    /<script|href=|<img/,
  )
})

test('Claude separates progress from the next message without splitting tokens', () => {
  const state = { text: '' }
  const stream = (event) =>
    parse({ type: 'stream_event', event }, state, () => {})
  const chunk = (text) => stream({ delta: { type: 'text_delta', text } })
  chunk('Bakıyorum.')
  stream({ type: 'message_start' })
  stream({ type: 'content_block_start', content_block: { type: 'text' } })
  chunk('Şu an')
  chunk('da')
  assert.equal(state.text, 'Bakıyorum.\n\nŞu anda')
})
test('parallel participants receive current labels and separate identities without account metadata', () => {
  const { selection, sessionContext } = require('./session.cjs')
  const selected = selection(
    'Parallel',
    [
      { id: 'claude', model: 'alias' },
      { id: 'agy', model: 'id-2' },
    ],
    {
      claude: {
        models: [{ value: 'alias', label: 'First' }],
        limits: [{ scope: 'private' }],
      },
      agy: { models: [{ value: 'id-2', label: 'Second' }] },
    },
  )
  for (let i = 0; i < 2; i++) {
    const input = sessionContext('Parallel', selected, i)
    const data = JSON.parse(input.split('\n')[1])
    assert.deepEqual(
      data.participants.map((p) => p.model),
      ['First', 'Second'],
    )
    assert.equal(data.yourPosition, i + 1)
    assert.ok(!input.includes('private'))
  }
  const changed = selection('Single', [{ id: 'codex', model: '' }], {})
  assert.equal(changed.length, 1)
  assert.equal(changed[0].selection, null)
})
