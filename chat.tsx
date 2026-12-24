import { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'
import { Answer } from './markdown'

const agents = { codex: 'Codex', claude: 'Claude Code', agy: 'Antigravity' }
type Agent = keyof typeof agents
const providerIds = Object.keys(agents) as Agent[]
type Limit = {
  scope: string
  name: string
  left: number | null
  reset?: string
  keys?: string[]
}
type Catalog = {
  models: { value: string; label: string }[]
  limits: Limit[]
  update?: boolean
}
function limitsFor(data: Catalog, model: string) {
  const matching = data.limits.filter((l) => model && l.keys?.includes(model))
  if (matching.length) return matching
  if (model && data.limits.some((l) => l.keys)) return []
  return data.limits
}
function summary(data: Catalog, model: string) {
  const labels = limitsFor(data, model)
    .filter((l) => l.left !== null)
    .map((l) => l.name + ' ' + Number(l.left!.toFixed(1)) + '%')
  return labels.length ? ' · ' + labels.join(' / ') : ''
}
function Meters({
  data,
  model,
  now,
}: {
  data?: Catalog
  model: string
  now: number
}) {
  if (!data) return <span>Loading usage…</span>
  const limits = limitsFor(data, model)
  if (!limits.length) return <span>Usage unavailable</span>
  return (
    <div className="meters">
      {limits.map((l, i) => {
        const time = Date.parse(l.reset || '')
        const min = Math.ceil((time - now) / 60000)
        const remaining =
          min > 0
            ? [
                Math.floor(min / 1440) + 'd',
                Math.floor((min % 1440) / 60) + 'h',
                (min % 60) + 'm',
              ]
                .filter((x) => !x.startsWith('0'))
                .join(' ')
            : 'Waiting for reset'
        const value = l.left === null ? '—' : Number(l.left.toFixed(1)) + '%'
        return (
          <div className="meter" key={i}>
            <svg
              width="48"
              height="48"
              viewBox="0 0 48 48"
              aria-label={value + ' left'}
            >
              <circle
                cx="24"
                cy="24"
                r="21"
                stroke="currentColor"
                opacity=".15"
              />
              <circle
                cx="24"
                cy="24"
                r="21"
                pathLength="100"
                stroke={
                  l.left !== null && l.left < 15 ? '#e98b62' : 'currentColor'
                }
                strokeDasharray={String(l.left ?? 0) + ' 100'}
                transform="rotate(-90 24 24)"
              />
              <text x="24" y="27" textAnchor="middle">
                {value}
              </text>
            </svg>
            <div>
              <b>
                {l.scope} · {l.name}
              </b>
              <br />
              {l.left === null
                ? 'Remaining quota unknown'
                : value + ' left'} ·{' '}
              {time ? remaining : 'Reset time unavailable'}
              {time > 0 && (
                <div>
                  Resets{' '}
                  {new Date(time).toLocaleString('en-US', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
type Member = { id: Agent; model: string }
type Project = {
  id: string
  path: string
  available: boolean
  notes: string
  history: string
  slot: number
  trees: { path: string; available: boolean }[]
}
type Step = Member & { role: string; enabled: boolean }
type Execution = { command: string; exit: number | null }
function defaultSteps(): Step[] {
  return ['Research', 'Planning', 'Development', 'Review', 'Fixes', 'Test'].map(
    (role, i) => ({
      role,
      enabled: i !== 1 && i !== 4,
      id: i < 2 ? 'claude' : i === 2 || i === 4 ? 'agy' : 'codex',
      model: '',
    }),
  )
}
// Preserve chat metadata and saved role selections from the Turkish build.
const oldLabels: Record<string, string> = {
  Siz: 'You',
  Yanıt: 'Response',
  Araştırma: 'Research',
  Planlama: 'Planning',
  Geliştirme: 'Development',
  İnceleme: 'Review',
  Düzeltme: 'Fixes',
}
function restoreSteps() {
  const defaults = defaultSteps()
  try {
    const saved = JSON.parse(localStorage.getItem('workflow') || '[]')
    return defaults.map((s, i) => {
      const m = saved[i]
      return (oldLabels[m?.role] ?? m?.role) === s.role &&
        Object.hasOwn(agents, m.id) &&
        typeof m.model === 'string' &&
        typeof m.enabled === 'boolean'
        ? {
            ...s,
            id: m.id as Agent,
            model: String(m.model),
            enabled: Boolean(m.enabled),
          }
        : s
    })
  } catch {
    return defaults
  }
}
type Row = Member & {
  modelLabel?: string
  executions?: Execution[]
  projectId?: string
  request?: string
  stage: string
  key: string
  text: string
  dir?: string
  error?: string
  done?: boolean
  usage?: number[]
  limit?: string
}
type ChatData = {
  projectId?: string
  id: string
  rows: Row[]
  name?: string
  pinned?: boolean
}
type Update = Partial<Row> & {
  execution?: Execution
  delta?: string
  key: string
}
declare global {
  interface Window {
    nexus: {
      openLink(url: string): Promise<void>
      catalog(id: Agent): Promise<Catalog>
      upgrade(): Promise<void>
      status(): Promise<Record<Agent, string>>
      setup(id: Agent): Promise<boolean>

      folder(): Promise<Project | undefined>
      projectPath(id: string): Promise<string>
      project(id: string): Promise<Project>
      settings(data: {
        id: string
        notes?: string
        slot?: number
        erase?: boolean
      }): Promise<Project>
      attach(): Promise<string[] | null>

      resetPermissions(): Promise<void>
      start(o: {
        chatId: string
        projectId?: string
        request?: string
        members: Member[]
        prompt: string
        write: boolean
        mode: string
      }): Promise<void>
      stop(): Promise<void>
      listen(fn: (u: Update) => void): void
    }
  }
}
const api = window.nexus
const fresh = (): ChatData => ({ id: crypto.randomUUID(), rows: [] })
function restore(): ChatData[] {
  try {
    const saved = JSON.parse(
      localStorage.getItem('chats') || '[]',
    ) as ChatData[]
    if (saved.length)
      return saved.map((c) => ({
        ...c,
        rows: c.rows.map((r) => ({
          ...r,
          stage: oldLabels[r.stage] ?? r.stage,
          done: true,
          error: r.done ? r.error : 'Interrupted',
        })),
      }))
  } catch {
    alert('Could not load chat history')
  }
  return [fresh()]
}
function Chat() {
  const [chats, set] = useState(restore)
  const [current, select] = useState(
    () =>
      chats.find((c) => c.id === localStorage.getItem('currentChat'))?.id ||
      chats[0].id,
  )
  const [sidebar, expand] = useState(
    () =>
      window.innerWidth >= 900 && localStorage.getItem('sidebar') !== 'closed',
  )
  const [filter, search] = useState('')
  const menu = useRef<HTMLDivElement>(null)
  const modal = useRef<HTMLDialogElement>(null)
  const [target, focusChat] = useState('')
  const [action, chooseAction] = useState<'rename' | 'delete'>('rename')
  const [name, editName] = useState('')
  const chosen = chats.find((c) => c.id === target)
  function openDialog(kind: 'rename' | 'delete') {
    if (!chosen || busy) return
    menu.current?.hidePopover()
    chooseAction(kind)
    editName(title(chosen, chats.indexOf(chosen)))
    modal.current?.showModal()
    requestAnimationFrame(() => modal.current?.querySelector('input')?.select())
  }
  function applyAction() {
    if (!chosen || busy) return
    if (action === 'rename') {
      if (!name.trim()) return
      set((old) =>
        old.map((c) => (c.id === target ? { ...c, name: name.trim() } : c)),
      )
      search('')
    } else {
      const rest = chats.filter((c) => c.id !== target)
      if (!rest.length) rest.push(fresh())
      set(rest)
      if (current === target) reset((rest.find((c) => c.pinned) || rest[0]).id)
    }
    modal.current?.close()
  }
  function toggleHistory() {
    localStorage.setItem('sidebar', sidebar ? 'closed' : 'open')
    expand(!sidebar)
  }
  function title(c: ChatData, i: number) {
    return (
      c.name ||
      c.rows[0]?.text.split('\n')[0].trim().slice(0, 120) ||
      'New chat ' + (chats.length - i)
    )
  }
  const [paths, setPaths] = useState<Record<string, string>>({})
  const [folded, fold] = useState<Set<string>>(() => new Set())
  const projectIds = Array.from(
    new Set(chats.map((c) => c.projectId).filter((id): id is string => !!id)),
  ).join(',')
  useEffect(() => {
    let valid = true
    for (const id of projectIds.split(',').filter(Boolean)) {
      api
        .projectPath(id)
        .then((path) => {
          if (valid) setPaths((old) => ({ ...old, [id]: path }))
        })
        .catch(() => {
          if (valid)
            setPaths((old) => ({ ...old, [id]: 'Project unavailable' }))
        })
    }
    return () => {
      valid = false
    }
  }, [projectIds])
  const groups = new Map<string, { c: ChatData; label: string }[]>()
  const query = filter.trim().toLocaleLowerCase('en')
  function groupName(id: string) {
    return id
      ? paths[id]?.split('/').pop() || 'Project ' + id.slice(0, 6)
      : 'No project'
  }
  chats.forEach((c, i) => {
    const id = c.projectId || ''
    const label = title(c, i)
    if (
      ![label, groupName(id)].some((s) =>
        s.toLocaleLowerCase('en').includes(query),
      )
    )
      return
    const list = groups.get(id) || []
    list.push({ c, label })
    groups.set(id, list)
  })
  function newChat(id = '') {
    const c = { ...fresh(), projectId: id || undefined }
    set((old) => [c, ...old])
    fold((old) => {
      const next = new Set(old)
      next.delete(id)
      return next
    })
    reset(c.id)
    requestAnimationFrame(() =>
      document
        .querySelector('.chatLink[aria-current]')
        ?.scrollIntoView({ block: 'nearest' }),
    )
  }
  const activeChat = chats.find((c) => c.id === current)!
  const rows = activeChat.rows
  const [members, change] = useState<Member[]>([
    { id: 'codex', model: '' },
    { id: 'agy', model: '' },
  ])
  const [mode, choose] = useState('Single')
  const flow = mode === 'Workflow'
  const flowDialog = useRef<HTMLDialogElement>(null)
  const [steps, configure] = useState(restoreSteps)
  const enabled = steps.filter((s) => s.enabled)
  const team = flow ? enabled : members.slice(0, mode === 'Single' ? 1 : 2)
  const [running, setRunning] = useState('')
  useEffect(() => {
    try {
      localStorage.setItem('workflow', JSON.stringify(steps))
    } catch {
      warn('Could not save workflow.')
    }
  }, [steps])
  const [models, list] = useState<Partial<Record<Agent, Catalog>>>({})
  const invalid =
    flow &&
    enabled.find(
      (s) => s.model && !models[s.id]?.models.some((m) => m.value === s.model),
    )
  const flowError =
    flow && !enabled.length
      ? 'Select at least one role.'
      : invalid
        ? invalid.role + ' model unavailable. Check the model list.'
        : ''
  const [now, tick] = useState(Date.now)
  const [expired, mark] = useState<Partial<Record<Agent, boolean>>>({})
  const version = useRef(0)
  const [status, show] = useState<Partial<Record<Agent, string>>>({})
  const [draft, write] = useState('')
  const [files, attach] = useState<string[]>([])
  const projectId = activeChat.projectId
  const [loaded, loadProject] = useState<Project>()
  const project = loaded?.id === projectId ? loaded : undefined
  const folder = project?.path || ''
  const projectDialog = useRef<HTMLDialogElement>(null)
  const [notes, setNotes] = useState('')
  const scoped = rows.filter((r) => r.projectId === projectId)
  function bind(p?: Project) {
    loadProject(p)
    if (p) setPaths((old) => ({ ...old, [p.id]: p.path }))
    search('')
    fold((old) => {
      const next = new Set(old)
      next.delete(p?.id || '')
      return next
    })
    set((old) =>
      old.map((c) => (c.id === current ? { ...c, projectId: p?.id } : c)),
    )
    allow(false)
    attach([])
  }
  useEffect(() => {
    localStorage.setItem('currentChat', current)
    let valid = true
    if (projectId)
      api
        .project(projectId)
        .then((p) => {
          if (valid) loadProject(p)
        })
        .catch(() => {
          if (valid)
            warn('Project memory unavailable. Select the folder again.')
        })
    return () => {
      valid = false
    }
  }, [current, projectId])
  const [edit, allow] = useState(false)
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  const [light, toggle] = useState(localStorage.getItem('theme') === 'light')
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const turn = useRef('')
  const update = (fn: (rows: Row[]) => Row[]) =>
    set((old) =>
      old.map((c) => (c.id === current ? { ...c, rows: fn(c.rows) } : c)),
    )
  const pending = useRef<Row | null>(null)
  const receive = useRef<(u: Update) => void>(() => {})
  receive.current = ({ delta, key, execution, ...data }) => {
    if (flow && data.stage) setRunning(data.stage)
    if (
      data.error &&
      /401|oauth|authentication|sign in|not logged|unauthorized/i.test(
        data.error,
      )
    ) {
      const id = team[Number(key.slice(-1))]?.id
      if (id) mark((old) => ({ ...old, [id]: true }))
    }
    if (key === 'accepted') {
      follow.current = true
      const message = pending.current
      if (message) {
        update((old) => [...old, message])
        write('')
        attach([])
        pending.current = null
      }
      return
    }
    update((old) => {
      const k = turn.current + key
      const row = old.find((r) => r.key === k)
      if (!row)
        return [
          ...old,
          { ...data, projectId, key: k, text: delta || '' } as Row,
        ]
      return old.map((r) =>
        r === row
          ? {
              ...r,
              ...data,
              executions: execution
                ? [...(r.executions || []), execution]
                : r.executions,
              text: r.text + (delta || ''),
            }
          : r,
      )
    })
  }
  async function handle(fn: () => Promise<unknown>) {
    warn('')
    try {
      await fn()
    } catch (e) {
      warn(
        String(e).replace(
          /^Error: Error invoking remote method '[^']+': Error: /,
          '',
        ),
      )
    }
  }
  async function refresh() {
    const v = ++version.current
    const states = await api.status()
    if (v !== version.current) return
    show(states)
    await Promise.all(
      (Object.keys(agents) as Agent[]).map(async (id) => {
        const data: Catalog = await api
          .catalog(id)
          .catch(() => ({ models: [], limits: [] }))
        if (v !== version.current) return
        list((old) => ({ ...old, [id]: data }))
        if (data.models.length)
          change((old) =>
            old.map((m) =>
              m.id === id &&
              m.model &&
              !data.models.some((x) => x.value === m.model)
                ? { ...m, model: '' }
                : m,
            ),
          )
      }),
    )
  }
  const [forgot, setForgot] = useState(false)
  const [checking, setChecking] = useState(false)
  function refreshPanel() {
    setChecking(true)
    handle(refresh).finally(() => {
      setChecking(false)
      tick(Date.now())
    })
  }
  function selectedModel(id: Agent) {
    const choices = new Set(team.filter((m) => m.id === id).map((m) => m.model))
    return choices.size === 1 ? [...choices][0] : ''
  }
  function needsAction(id: Agent) {
    return (
      expired[id] ||
      models[id]?.update ||
      (status[id] && status[id] !== 'Signed in') ||
      models[id]?.models.length === 0
    )
  }
  function resolveIssue(id: Agent, upgrade: boolean) {
    document.getElementById('account')?.hidePopover()
    handle(async () => {
      lock(true)
      try {
        if (upgrade) await api.upgrade()
        else if (await api.setup(id)) mark((old) => ({ ...old, [id]: false }))
      } finally {
        lock(false)
        handle(refresh)
      }
    })
  }
  useEffect(() => {
    api.listen((u) => receive.current(u))
    handle(refresh)
    const clock = setInterval(() => tick(Date.now()), 30000)
    const poll = setInterval(() => {
      if (!document.hidden) refresh().catch(() => {})
    }, 300000)
    return () => {
      clearInterval(clock)
      clearInterval(poll)
    }
  }, [])
  useEffect(() => {
    document.body.classList.toggle('light', light)
    localStorage.setItem('theme', light ? 'light' : 'dark')
  }, [light])
  useEffect(() => {
    try {
      localStorage.setItem('chats', JSON.stringify(chats))
    } catch {
      warn('Storage full. Chat history could not be saved.')
    }
    if (log.current && follow.current)
      log.current.scrollTop = log.current.scrollHeight
  }, [chats, current])
  function reset(id: string) {
    search('')
    if (window.innerWidth < 900) expand(false)
    follow.current = true
    select(id)
    loadProject(undefined)
    allow(false)
    attach([])
    write('')
    warn('')
  }
  async function send(retry = false) {
    if (busy || flowError) return
    if (retry) pending.current = null
    const index = scoped.map((r) => r.stage).lastIndexOf('You')
    const text = retry
      ? scoped[index]?.text
      : [draft.trim(), ...files.map((f) => 'Attachment · ' + f)].join('\n\n')
    if (!text) return
    const history = (retry ? scoped.slice(0, index) : scoped)
      .filter((r) => r.done && !r.error)
      .map((r) => r.stage + ' ' + r.id + ' ' + r.model + '\n' + r.text)
      .join('\n')
      .slice(-40000)
    const prompt =
      (history
        ? 'Previous conversation for context\n' + history + '\n\n'
        : '') +
      'User request\n' +
      text
    lock(true)
    turn.current = crypto.randomUUID()
    await handle(async () => {
      try {
        await api.start({
          chatId: current,
          members: team,
          prompt,
          mode,
          write: edit,
          projectId,
          request: retry ? scoped[index].request : draft.trim(),
        })
      } finally {
        setRunning('')
        if (projectId)
          await api
            .project(projectId)
            .then(loadProject)
            .catch(() => loadProject(undefined))
        lock(false)
        refresh().catch(() => {})
      }
    })
  }
  function submit() {
    if (!draft.trim() || busy || flowError) return
    const text = [draft.trim(), ...files.map((f) => 'Attachment · ' + f)].join(
      '\n\n',
    )
    pending.current = {
      ...team[0],
      projectId,
      request: draft.trim().slice(0, 1200),
      stage: 'You',
      key: crypto.randomUUID(),
      text,
      done: true,
    }
    send()
  }
  return (
    <main
      className={sidebar ? 'expanded' : ''}
      onKeyDown={(e) => {
        if (
          e.key === 'Escape' &&
          sidebar &&
          !modal.current?.open &&
          !projectDialog.current?.open &&
          !flowDialog.current?.open &&
          !document.querySelector(':popover-open')
        )
          toggleHistory()
      }}
    >
      <header>
        <button
          aria-label="Chat history"
          aria-expanded={sidebar}
          aria-controls="history"
          onClick={toggleHistory}
          title="Chat history"
        >
          <svg
            width="18"
            height="16"
            viewBox="0 0 18 16"
            stroke="currentColor"
            fill="none"
            strokeWidth="1.5"
          >
            <rect x="1" y="1" width="16" height="14" rx="3" />
            <path d="M7 1v14" />
          </svg>
        </button>
        <b className="brand">
          <img src="./nexus.png" width="32" height="32" alt="" />
          NexusAI
        </b>
        <span className="currentTitle">
          {title(activeChat, chats.indexOf(activeChat))}
        </span>
        <button
          disabled={busy}
          title="New chat without a project"
          onClick={() => newChat()}
        >
          ＋ New
        </button>
        <button className="themeButton" onClick={() => toggle(!light)}>
          {light ? '☾ Dark' : '☀ Light'}
        </button>
        <div className="accountTools">
          {providerIds.map((id) => {
            const data = models[id]
            const limits = data ? limitsFor(data, selectedModel(id)) : []
            const values = limits.flatMap((l) =>
              l.left === null ? [] : [l.left],
            )
            const left = values.length ? Math.min(...values) : null
            const label =
              agents[id] +
              ' · ' +
              (left === null
                ? 'Usage unavailable'
                : 'Lowest remaining quota, ' + Number(left.toFixed(1)) + '%')
            return (
              <button
                key={id}
                className={'quotaRing ' + id}
                popoverTarget={'quota-' + id}
                title={label}
                aria-label={label}
              >
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 36 36"
                  aria-hidden="true"
                >
                  <circle cx="18" cy="18" r="15" opacity=".22" />
                  {left !== null && (
                    <circle
                      cx="18"
                      cy="18"
                      r="15"
                      pathLength="100"
                      strokeDasharray={left + ' 100'}
                      transform="rotate(-90 18 18)"
                      stroke={left < 15 ? '#e67553' : 'currentColor'}
                    />
                  )}
                  <text x="18" y="21.5" textAnchor="middle">
                    {{ codex: 'Co', claude: 'Cl', agy: 'Ag' }[id]}
                  </text>
                </svg>
              </button>
            )
          })}
          <button
            className="accountButton"
            aria-label="Accounts"
            title="Accounts"
            popoverTarget="account"
          >
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21a8 7 0 0 1 16 0" />
            </svg>
            {providerIds.some(needsAction) && <i />}
          </button>
        </div>
      </header>
      {providerIds.map((id) => (
        <div
          key={id}
          id={'quota-' + id}
          className="accountPanel"
          popover="auto"
        >
          <div className="panelHeading">
            <b>{agents[id]} · Usage</b>
            <button onClick={refreshPanel} disabled={checking}>
              {checking ? 'Refreshing…' : '↻ Refresh'}
            </button>
          </div>
          {selectedModel(id) && <p>{selectedModel(id)}</p>}
          <Meters data={models[id]} model={selectedModel(id)} now={now} />
          <p>
            The ring shows the lowest remaining percentage. Models in the same
            group share a quota.
          </p>
          {needsAction(id) && (
            <button className="attention" popoverTarget="account">
              Check accounts
            </button>
          )}
        </div>
      ))}
      <div id="account" className="accountPanel" popover="auto">
        <div className="panelHeading">
          <b>Accounts</b>
          <button onClick={refreshPanel} disabled={checking}>
            {checking ? 'Refreshing…' : '↻ Refresh'}
          </button>
        </div>
        {providerIds.map((id) => {
          const missing = status[id] === 'Not installed'
          return (
            <div key={id} className="accountRow">
              <div>
                <b>{agents[id]}</b>
                <span>
                  {expired[id] ? 'Session expired' : status[id] || 'Checking…'}
                </span>
                {models[id] && !models[id]?.models.length && !missing && (
                  <span>Could not load models</span>
                )}
              </div>
              <button
                className={needsAction(id) ? 'attention' : ''}
                disabled={busy || !status[id]}
                onClick={() => resolveIssue(id, false)}
              >
                {missing
                  ? 'Install'
                  : status[id] === 'Signed in' && !expired[id]
                    ? 'Sign in again'
                    : 'Sign in'}
              </button>
              {models[id]?.update && (
                <button disabled={busy} onClick={() => resolveIssue(id, true)}>
                  Update Claude Code
                </button>
              )}
            </div>
          )
        })}
        <p>
          Refresh checks your connections and usage. Sign in again opens the
          provider’s sign-in page.
        </p>
        <button
          disabled={busy}
          onClick={() =>
            handle(async () => {
              await api.resetPermissions()
              setForgot(true)
              setTimeout(() => setForgot(false), 2200)
            })
          }
        >
          {forgot ? 'Approvals cleared' : 'Clear saved approvals'}
        </button>
      </div>

      {sidebar && (
        <>
          <button
            className="shade"
            aria-label="Close sidebar"
            onClick={toggleHistory}
          />
          <aside id="history" aria-label="Chats">
            <div className="historyTitle">
              Chats <span>{chats.length}</span>
            </div>
            <input
              type="search"
              placeholder="Search projects or chats…"
              aria-label="Search projects or chats"
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
            <div className="historyList">
              {Array.from(groups)
                .sort(([a], [b]) => Number(!a) - Number(!b))
                .map(([id, items]) => {
                  const open = !!query || !folded.has(id)
                  const group = groupName(id)
                  const duplicate =
                    id &&
                    Array.from(groups.keys()).some(
                      (k) => k !== id && groupName(k) === group,
                    )
                  return (
                    <div key={id} className="projectGroup" data-project={id}>
                      <div className="groupHead">
                        <button
                          className="groupToggle"
                          aria-expanded={open}
                          title={paths[id] || group}
                          onClick={() => {
                            if (query) search('')
                            fold((old) => {
                              const next = new Set(old)
                              if (open) next.add(id)
                              else next.delete(id)
                              return next
                            })
                          }}
                        >
                          <span aria-hidden="true">{open ? '⌄' : '›'}</span>
                          <span>
                            {group}
                            {duplicate ? ' · ' + id.slice(0, 4) : ''}
                          </span>
                          <span>{items.length}</span>
                        </button>
                        <button
                          disabled={busy}
                          className="groupNew"
                          title={group + ' · New chat'}
                          aria-label={group + ' · New chat'}
                          onClick={() => newChat(id)}
                        >
                          ＋
                        </button>
                      </div>
                      {open &&
                        items
                          .sort(
                            (a, b) =>
                              Number(!!b.c.pinned) - Number(!!a.c.pinned),
                          )
                          .map(({ c, label }) => (
                            <div
                              className="historyRow"
                              id={'row-' + c.id}
                              key={c.id}
                            >
                              <button
                                className="chatLink"
                                title={label}
                                aria-current={
                                  current === c.id ? 'true' : undefined
                                }
                                disabled={busy}
                                onClick={() => {
                                  if (c.id !== current) reset(c.id)
                                  else if (window.innerWidth < 900)
                                    expand(false)
                                }}
                              >
                                <span>
                                  {c.pinned && (
                                    <span aria-label="Pinned" title="Pinned">
                                      ★{' '}
                                    </span>
                                  )}
                                  {label}
                                </span>
                                <small>
                                  {c.rows.length
                                    ? agents[c.rows.at(-1)!.id] +
                                      ' · ' +
                                      c.rows.length +
                                      ' messages'
                                    : 'No messages yet'}
                                </small>
                              </button>
                              <button
                                className="more"
                                aria-label={label + ' options'}
                                disabled={busy}
                                popoverTarget="chatActions"
                                onClick={(e) => {
                                  focusChat(c.id)
                                  const rect =
                                    e.currentTarget.getBoundingClientRect()
                                  const box = menu.current!
                                  box.style.left =
                                    Math.max(8, rect.right - 182) + 'px'
                                  box.style.top =
                                    (rect.bottom + 154 < window.innerHeight
                                      ? rect.bottom + 3
                                      : rect.top - 150) + 'px'
                                }}
                              >
                                •••
                              </button>
                            </div>
                          ))}
                    </div>
                  )
                })}
              {!groups.size && <p>No chats found</p>}
            </div>
          </aside>
        </>
      )}
      <div id="chatActions" ref={menu} popover="auto" aria-label="Chat options">
        <button onClick={() => openDialog('rename')}>Rename</button>
        <button
          onClick={() => {
            menu.current?.hidePopover()
            set((old) =>
              old.map((c) =>
                c.id === target ? { ...c, pinned: !c.pinned } : c,
              ),
            )
            requestAnimationFrame(() =>
              document
                .getElementById('row-' + target)
                ?.scrollIntoView({ block: 'nearest' }),
            )
          }}
        >
          {chosen?.pinned ? 'Unpin' : 'Pin'}
        </button>
        <button className="danger" onClick={() => openDialog('delete')}>
          Delete
        </button>
      </div>
      <dialog ref={modal} aria-labelledby="dialogTitle">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            applyAction()
          }}
        >
          <h3 id="dialogTitle">
            {action === 'rename' ? 'Rename chat' : 'Delete chat?'}
          </h3>
          {action === 'rename' ? (
            <input
              aria-label="Chat name"
              value={name}
              onChange={(e) => editName(e.target.value)}
              required
              maxLength={120}
            />
          ) : (
            <p>This permanently deletes “{name}” and all its messages.</p>
          )}
          <div>
            <button type="button" onClick={() => modal.current?.close()}>
              Cancel
            </button>
            <button
              type="submit"
              className={action === 'delete' ? 'danger' : ''}
              disabled={busy || (action === 'rename' && !name.trim())}
            >
              {action === 'rename' ? 'Save' : 'Delete'}
            </button>
          </div>
        </form>
      </dialog>
      <dialog
        ref={projectDialog}
        className="projectDialog"
        aria-label="Project memory"
      >
        <h3>Project memory</h3>
        <p>{folder}</p>
        <label>
          Project notes
          <textarea
            maxLength={6000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Decisions, conventions, open tasks…"
          />
        </label>
        <p>
          All chats and agents in this project share notes and recent tasks.
          Deleting a chat keeps the project records.
        </p>
        <details>
          <summary>Recent tasks and results</summary>
          <pre>{project?.history || 'No tasks recorded yet.'}</pre>
        </details>
        <nav>
          <button
            className="danger"
            onClick={() =>
              handle(async () => {
                if (
                  project &&
                  confirm(
                    'Clear project notes and task history? Chats and files will be kept.',
                  )
                ) {
                  loadProject(
                    await api.settings({ id: project.id, erase: true }),
                  )
                  setNotes('')
                }
              })
            }
          >
            Clear memory
          </button>
          <button onClick={() => projectDialog.current?.close()}>Cancel</button>
          <button
            onClick={() =>
              handle(async () => {
                if (project)
                  loadProject(await api.settings({ id: project.id, notes }))
                projectDialog.current?.close()
              })
            }
          >
            Save
          </button>
        </nav>
      </dialog>
      <dialog
        ref={flowDialog}
        className="flowDialog"
        aria-label="Workflow roles"
      >
        <h3>Workflow</h3>
        <p>
          Steps run in order in the same folder. Each agent receives previous
          results. Your choices are saved on this device.
        </p>
        {steps.map(({ role, id, model, enabled }, i) => {
          const patch = (patch: Partial<Step>) =>
            configure((old) =>
              old.map((s, j) => (i === j ? { ...s, ...patch } : s)),
            )
          const available = models[id]?.models || []
          return (
            <div key={role} className="flowStep">
              <label>
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => patch({ enabled: e.target.checked })}
                />{' '}
                {role}
              </label>
              <select
                aria-label={role + ' provider'}
                disabled={!enabled}
                value={id}
                onChange={(e) =>
                  patch({ id: e.target.value as Agent, model: '' })
                }
              >
                {Object.entries(agents).map(([k, name]) => (
                  <option key={k} value={k}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label={role + ' model'}
                disabled={!enabled}
                value={model}
                onChange={(e) => patch({ model: e.target.value })}
              >
                <option value="">Provider default</option>
                {model && !available.some((m) => m.value === model) && (
                  <option disabled value={model}>
                    {model} · Unavailable
                  </option>
                )}
                {available.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                    {summary(models[id]!, m.value)}
                  </option>
                ))}
              </select>
              {enabled &&
                (expired[id] ||
                  status[id] === 'Not installed' ||
                  status[id] === 'Signed out') && (
                  <button
                    className="attention"
                    onClick={() => {
                      flowDialog.current?.close()
                      resolveIssue(id, false)
                    }}
                  >
                    {status[id] === 'Not installed' ? 'Install' : 'Sign in'}
                  </button>
                )}
            </div>
          )
        })}
        {steps[0].enabled && (
          <p>
            Research can send web queries. Claude Code can use WebSearch and
            WebFetch.
          </p>
        )}
        {steps[5].enabled && steps[5].id !== 'codex' && (
          <p>
            This provider may block test commands. Choose Codex to see commands
            and exit codes.
          </p>
        )}
        <nav>
          <button onClick={() => configure(defaultSteps())}>
            Restore defaults
          </button>
          <button onClick={() => flowDialog.current?.close()}>Done</button>
        </nav>
      </dialog>
      <div
        ref={log}
        className="log"
        role="log"
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 45
        }}
      >
        {!rows.length && (
          <section>
            <strong className="welcomeIcon">
              <img src="./nexus.png" width="78" height="78" alt="" />
            </strong>
            <h1>What should we work on?</h1>
            <p>
              Choose a project or send a message. Chat history stays on this
              device.
            </p>
          </section>
        )}
        {rows.map((r) => (
          <article key={r.key} className={r.stage === 'You' ? '' : 'reply'}>
            <p>
              {r.stage !== 'You' &&
                agents[r.id] +
                  ' · ' +
                  (r.modelLabel || r.model || 'Default') +
                  ' · '}
              {r.stage}{' '}
              {r.usage && ' · ' + r.usage.join(' / ') + ' tokens (in / out)'}{' '}
              {r.limit === 'allowed' ? '' : r.limit} {r.dir}
            </p>
            <div className="bubble">
              {r.executions?.map((e, i) => (
                <code key={i}>
                  {e.exit === null ? '?' : e.exit} · {e.command}
                </code>
              ))}
              {r.stage === 'You' ? r.text : <Answer text={r.text} />}
              {!r.done && ' …'}
              {r.error && ' ⚠ ' + r.error}
            </div>
          </article>
        ))}
      </div>
      <footer>
        {error && <p role="alert">{error}</p>}
        <nav className="options tools" aria-label="Chat tools">
          <select
            aria-label="Mode"
            disabled={busy}
            value={mode}
            onChange={(e) => {
              choose(e.target.value)
              if (e.target.value === 'Workflow') flowDialog.current?.showModal()
            }}
          >
            {['Single', 'Parallel', 'Team', 'Workflow'].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <button
            disabled={busy}
            className="folderTool"
            title={folder}
            onClick={() =>
              handle(async () => {
                const p = await api.folder()
                if (p) bind(p)
              })
            }
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 5a1 1 0 0 1 1-1h6l3 3h7a1 1 0 0 1 1 1v11H3Z" />
              <path d="M3 10h18" />
            </svg>
            <span>
              {folder ? folder.split('/').pop() || folder : 'Choose folder'}
            </span>
          </button>
          {project && (
            <button
              disabled={busy}
              onClick={() => {
                setNotes(project.notes)
                projectDialog.current?.showModal()
              }}
            >
              Project memory
            </button>
          )}
          {project && !project.available && (
            <span role="alert">Folder changed. Select it again.</span>
          )}
          {project && project.trees.length > 0 && (
            <select
              aria-label="Working folder"
              title={project.trees[project.slot - 1]?.path || folder}
              disabled={busy}
              value={project.slot}
              onChange={(e) => {
                const slot = Number(e.target.value)
                handle(async () => {
                  loadProject(await api.settings({ id: project.id, slot }))
                  allow(false)
                })
              }}
            >
              <option value={0}>Main folder</option>
              {project.trees.map((tree, i) => (
                <option
                  key={tree.path}
                  value={i + 1}
                  disabled={!tree.available}
                  title={tree.path}
                >
                  Worktree {i + 1}
                  {tree.available ? '' : ' · Unavailable'}
                </option>
              ))}
            </select>
          )}
          {projectId && (
            <>
              <button
                disabled={busy}
                onClick={() => {
                  bind()
                }}
              >
                Detach
              </button>
              <label title="Allow file changes in a Git worktree">
                <input
                  disabled={busy}
                  type="checkbox"
                  checked={edit}
                  onChange={(e) => allow(e.target.checked)}
                />
                Edit files
              </label>
            </>
          )}
          <button
            className="fileTool"
            disabled={busy}
            onClick={() =>
              handle(async () => {
                const next = await api.attach()
                if (next) attach(next)
              })
            }
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M20 11 11 20a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8L14 6" />
            </svg>
            Attach file
          </button>
          {files.length > 0 && (
            <button onClick={() => attach([])}>
              {files.map((f) => f.split('\n')[0]).join(', ')} ×
            </button>
          )}
          {scoped.some((r) => r.stage === 'You') && (
            <button disabled={busy || !!flowError} onClick={() => send(true)}>
              Retry last request
            </button>
          )}
        </nav>
        <div className="composer">
          <textarea
            aria-label="Message"
            placeholder="Write a message…"
            value={draft}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault()
                submit()
              }
            }}
          />
          {flow && (
            <>
              <nav className="flowBar">
                <button
                  disabled={busy}
                  onClick={() => flowDialog.current?.showModal()}
                >
                  Edit roles
                </button>
                <span>
                  {running
                    ? 'Running · ' + running
                    : enabled
                        .map((s) => s.role + ' · ' + agents[s.id])
                        .join(' → ')}
                </span>
                {busy ? (
                  <button onClick={() => api.stop()}>Stop</button>
                ) : (
                  <button
                    className="send"
                    disabled={!draft.trim() || !!flowError}
                    onClick={submit}
                    aria-label="Send"
                  >
                    ↑
                  </button>
                )}
              </nav>
              {flowError && <p role="alert">{flowError}</p>}
              {!edit &&
                enabled.some(
                  (s) => s.role === 'Development' || s.role === 'Fixes',
                ) && (
                  <p>
                    Select a Git project and enable Edit files to apply changes.
                    Until then, agents can only suggest code.
                  </p>
                )}
            </>
          )}
          {!flow &&
            team.map(({ id, model }, i) => {
              const patch = (p: Partial<Member>) =>
                change(members.map((m, j) => (j === i ? { ...m, ...p } : m)))
              const data = models[id]
              return (
                <nav key={i}>
                  <select
                    disabled={busy}
                    aria-label="Agent"
                    value={id}
                    onChange={(e) =>
                      patch({ id: e.target.value as Agent, model: '' })
                    }
                  >
                    {Object.entries(agents).map(([k, name]) => (
                      <option key={k} value={k}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <select
                    disabled={busy}
                    aria-label="Model"
                    value={model}
                    onChange={(e) => patch({ model: e.target.value })}
                  >
                    <option value="">Provider default</option>
                    {data?.models.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                        {summary(data, m.value)}
                      </option>
                    ))}
                  </select>
                  {i === 0 &&
                    (busy ? (
                      <button onClick={() => api.stop()}>Stop</button>
                    ) : (
                      <button
                        className="send"
                        disabled={!draft.trim()}
                        onClick={submit}
                        aria-label="Send"
                      >
                        ↑
                      </button>
                    ))}
                </nav>
              )
            })}
        </div>
      </footer>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Chat />)
