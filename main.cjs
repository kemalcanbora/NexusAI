const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron')
const path = require('node:path'),
  fs = require('node:fs'),
  os = require('node:os')
const { run, locate, status, specs, ask } = require('./providers.cjs')
const { workflow, validFlow, edits } = require('./workflow.cjs')
const { selection, sessionContext } = require('./session.cjs')
const ids = Object.keys(specs)
function openWindow() {
  const win = new BrowserWindow({
    width: 1060,
    height: 760,
    minWidth: 640,
    minHeight: 520,
    backgroundColor: '#141518',
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  })
  const wc = win.webContents
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  const memory = require('./memory.cjs').memoryStore(app.getPath('userData'))
  let active
  const notify = (data) => {
    if (!wc.isDestroyed()) wc.send('update', data)
  }
  const confirm = async (message) =>
    (
      await dialog.showMessageBox(win, {
        message,
        buttons: ['Cancel', 'Confirm'],
        defaultId: 0,
        cancelId: 0,
      })
    ).response === 1
  const permissions = require('./permissions.cjs').sessionPermissions(
    (options) => dialog.showMessageBox(win, options),
  )
  const catalogs = {}
  const api = {
    async openLink(value) {
      if (typeof value !== 'string' || value.length > 4096) return
      const url = new URL(value)
      if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username ||
        url.password
      )
        return
      if (await confirm('Open this link in your browser?\n' + url.href))
        await shell.openExternal(url.href)
    },
    resetPermissions() {
      permissions.clear()
    },
    async catalog(id) {
      if (!ids.includes(id)) throw Error('Invalid provider')
      const data = await require('./providers.cjs').catalog(id)
      catalogs[id] = data
      return data
    },
    async upgrade() {
      const file = locate('claude')
      if (
        active ||
        !file ||
        !(await confirm('Run the official Claude Code updater?'))
      )
        return
      active = new AbortController()
      try {
        const r = await run(file, ['update'], {
          timeout: 300000,
          signal: active.signal,
        })
        if (r.code)
          throw Error('Claude update failed. Check your installation method.')
      } finally {
        active = null
      }
    },
    status: async () =>
      Object.fromEntries(
        await Promise.all(ids.map(async (id) => [id, await status(id)])),
      ),
    async setup(id) {
      if (!ids.includes(id)) throw Error('Invalid provider')
      const install = !locate(id)
      const file = install ? locate('brew') : locate(id)
      if (!file) throw Error('Install Homebrew first.')
      const args = install
        ? ['install', '--cask', specs[id][0]]
        : id === 'claude'
          ? ['auth', 'login']
          : ['login']
      if (
        !(await confirm(file + ' ' + args.join(' ') + ' — run this command?'))
      )
        return
      if (active) throw Error('Operation in progress')
      active = new AbortController()
      let r
      try {
        r = await run(file, args, { timeout: 300000, signal: active.signal })
      } finally {
        active = null
      }
      permissions.clear()
      if (r.code)
        throw Error(
          'Operation failed. Check the official CLI installation or browser sign-in.',
        )
      return true
    },
    async folder() {
      if (process.argv.includes('--smoke'))
        return memory.view(
          memory.register(
            fs.mkdtempSync(path.join(app.getPath('userData'), 'sample-')),
          ),
        )
      const r = await dialog.showOpenDialog(win, {
        properties: ['openDirectory'],
      })
      if (!r.canceled) return memory.view(memory.register(r.filePaths[0]))
    },
    projectPath(id) {
      return memory.load(id).path
    },
    project(id) {
      return memory.view(memory.load(id))
    },
    settings({ id, slot, notes, erase }) {
      if (active) throw Error('Task in progress')
      const p = memory.load(id)
      if (slot !== undefined) {
        if (!Number.isInteger(slot) || slot < 0 || slot > p.trees.length)
          throw Error('Invalid selection')
        memory.directory(p, slot)
        p.slot = slot
      }
      if (typeof notes === 'string') p.notes = notes.slice(0, 6000)
      if (erase) {
        p.entries = []
        p.notes = ''
      }
      return memory.view(memory.save(p))
    },
    async attach() {
      const r = await dialog.showOpenDialog(win, {
        properties: ['openFile', 'multiSelections'],
      })
      if (!r.canceled) {
        let size = 0
        const next = r.filePaths.map((f) => {
          const info = fs.lstatSync(f)
          if (
            !info.isFile() ||
            (size += info.size) > 120000 ||
            /^(\.env|id_rsa|id_ed25519)|\.(pem|key|p12)$/i.test(
              path.basename(f),
            )
          )
            throw Error('Only non-sensitive text files up to 120 KB in total')
          const data = fs.readFileSync(f)
          if (data.includes(0) || !require('node:buffer').isUtf8(data))
            throw Error('UTF-8 text required')
          return path.basename(f) + '\n' + data.toString()
        })
        return next
      }
      return null
    },
    stop() {
      active?.abort()
    },
    async start({ members, mode, write, prompt, projectId, request, chatId }) {
      const flow = mode === 'Workflow'
      if (flow && !validFlow(members))
        throw Error('Select at least one workflow role.')
      if (flow) write = !!write && members.some((m) => edits(m.role))
      const project = projectId ? memory.load(projectId) : null
      const selected = project ? memory.directory(project) : ''
      if (
        active ||
        !['Single', 'Parallel', 'Team', 'Workflow'].includes(mode) ||
        (!flow && members.length !== (mode === 'Single' ? 1 : 2)) ||
        members.some(
          ({ id, model }) =>
            !ids.includes(id) ||
            !locate(id) ||
            !/^[-\w. /():+\[\]]{0,100}$/.test(model),
        ) ||
        typeof prompt !== 'string' ||
        prompt.length > 200000
      )
        throw Error('Check the agent, model, and message length.')
      if (write && !project) throw Error('Select a Git project to edit files.')
      const ctrl = (active = new AbortController()),
        signal = ctrl.signal
      try {
        const participants = selection(mode, members, catalogs)
        const detail = [
          participants
            .map(
              (m) =>
                (flow ? m.role + ' · ' : '') +
                m.provider +
                (m.model ? ' (' + m.model + ')' : ''),
            )
            .join(flow ? ' → ' : ' + '),
          selected || 'No project selected. File editing is off.',
          project && !write ? 'File editing is off.' : '',
          'Your message, attachments and recent history go to the selected providers.' +
            (project
              ? ' Project memory and the Git file list are also shared.'
              : ''),
          flow ? 'Each step shares its results with the next agents.' : '',
          flow && members.some((m) => m.role === 'Research')
            ? 'Research may send web queries.'
            : '',
          'CLI tools can read files and run commands within their permissions.',
          write
            ? (project.slot
                ? 'Work continues in the selected worktree.'
                : 'A new worktree will be created from Git HEAD.') +
              (!flow && members.length === 2
                ? ' The second agent will use a separate worktree.'
                : '')
            : '',
        ]
          .filter(Boolean)
          .join('\n')
        if (
          !(await permissions.request({
            chatId,
            projectId,
            selected,
            mode,
            members,
            write,
            detail,
          }))
        )
          throw Error('Cancelled')
        const cwd = selected || fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-'))
        notify({ key: 'accepted' })
        const original = prompt
        if (!flow && project && (!write || mode === 'Team'))
          prompt =
            (await require('./memory.cjs').context(project, signal)) + original
        async function task(i, stage, dir, input, edit = false) {
          const { id, model } = members[i],
            key = stage + i
          const emit = (data) => notify({ key, ...data })
          emit({
            id,
            model,
            modelLabel: participants[i].model,
            stage,
            dir: dir !== cwd ? dir : '',
          })
          const entry =
            project &&
            memory.record(project, {
              agent: id + ' ' + model,
              stage,
              dir,
              request: String(request || '').slice(0, 1200),
              answer: '',
              interrupted: true,
            })
          let answer = ''
          try {
            answer = await ask(
              id,
              model,
              edit,
              sessionContext(mode, participants, i) +
                input +
                (project ? '\nAssigned working directory: ' + dir : '') +
                (edit
                  ? '\nFinish with a brief list of files changed, decisions, tests run and remaining work.'
                  : ''),
              dir,
              signal,
              emit,
              flow ? stage : undefined,
            )
            emit({ done: true })
            return answer
          } catch (e) {
            emit({ error: e.message, done: true })
            throw e
          } finally {
            if (entry && answer) {
              entry.answer = answer.slice(-4000)
              entry.interrupted = false
              memory.save(project)
            }
          }
        }
        if (flow) {
          const dir = write
            ? (await memory.prepare(project, 1, signal))[0]
            : cwd
          const context = project
            ? await require('./memory.cjs').context(project, signal)
            : ''
          await workflow({
            members,
            dir,
            prompt: context + original,
            write,
            signal,
            task,
          })
          return
        }
        const parallel = async (fn) => {
          const results = await Promise.allSettled(members.map((_, i) => fn(i)))
          const fail = results.find((r) => r.status === 'rejected')
          if (fail) throw fail.reason
          return results.map((r) => r.value)
        }
        let plan = ''
        if (mode === 'Team')
          plan = await task(
            0,
            'Plan',
            cwd,
            prompt +
              '\nPlan only. Split the work into two tasks numbered 1 and 2. List the files for each.',
          )
        const dirs = write
          ? await memory.prepare(project, members.length, signal)
          : members.map(() => cwd)
        if (write)
          prompt =
            (await require('./memory.cjs').context(project, signal)) + original
        const answers = await parallel((i) =>
          task(
            i,
            'Response',
            dirs[i],
            prompt +
              (plan
                ? '\nPlan:\n' + plan + '\nOnly perform task ' + (i + 1) + '.'
                : ''),
            write,
          ),
        )
        if (plan && project)
          prompt =
            (await require('./memory.cjs').context(project, signal)) + original
        if (plan)
          await parallel((i) =>
            task(
              i,
              'Review',
              dirs[1 - i],
              prompt +
                '\nDo not edit files. Review the other agent’s response and code changes in its worktree. Report bugs, risks and missing tests.\n' +
                answers[1 - i].slice(-30000),
            ),
          )
      } finally {
        active = null
      }
    },
  }
  for (const [name, fn] of Object.entries(api))
    wc.ipc.handle(name, (_, data) => fn(data))
  win.on('closed', () => active?.abort())
  if (process.argv.includes('--smoke')) {
    wc.once('did-finish-load', async () => {
      try {
        const ok = await wc.executeJavaScript(`(async()=>{
     const q=s=>document.querySelector(s)
     const wait=()=>new Promise(r=>setTimeout(r,80))
     q('.options button').click()
     for(let i=0;i<50&&!q('.folderTool').title.includes('sample-');i++)await wait()
     if(!q('.options button').title.includes('sample-'))throw Error('Project binding')
     q('.options button:nth-of-type(2)').click()
     await wait()
     const notes=q('.projectDialog textarea')
     Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(notes,'Teknik karar')
     notes.dispatchEvent(new Event('input',{bubbles:true}))
     await wait()
     q('.projectDialog nav button:last-child').click()
     await wait()
     q('header button:nth-of-type(2)').click()
     await wait()
     if(q('.options button').title)throw Error('Project leaked to new chat')
     if(document.querySelectorAll('.projectGroup').length!==2)throw Error('Grouping')
     const group=q('.projectGroup[data-project]:not([data-project=""])')
     group.querySelector('.groupToggle').click()
     await wait()
     if(group.querySelector('.chatLink'))throw Error('Collapse')
     group.querySelector('.groupNew').click()
     await wait()
     if(!q('.options button').title.includes('sample-')||q('article'))throw Error('New project chat')
     q('.options button:nth-of-type(2)').click()
     await wait()
     if(notes.value!=='Teknik karar')throw Error('Shared notes')
     q('.projectDialog').close()
     const items=group.querySelectorAll('.chatLink')
     if(items.length!==2)throw Error('History creation')
     items[1].click()
     await wait()
     if(!items[1].hasAttribute('aria-current'))throw Error('History selection')
     if(!q('.options button').title.includes('sample-'))throw Error('Project restore')
     const saved=JSON.parse(localStorage.chats).find(c=>c.projectId)
     if((await window.nexus.project(saved.projectId)).notes!=='Teknik karar')throw Error('Notes')
     const action=async (item,n)=>{
       item.parentElement.querySelector('.more').click()
       await wait()
       if(!q('#chatActions:popover-open'))throw Error('Menu closed')
       q('#chatActions button:nth-child('+n+')').click()
       await wait()
     }
     await action(items[1],1)
     const input=q('dialog[open] input')
     Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Deneme')
     input.dispatchEvent(new Event('input',{bubbles:true}))
     await wait()
     q('dialog button[type=submit]').click()
     await wait()
     if(q('.currentTitle').textContent!=='Deneme')throw Error('Rename')
     await action(items[1],2)
     if(q('.chatLink')!==items[1]||!JSON.parse(localStorage.chats).some(c=>c.pinned&&c.name==='Deneme'))throw Error('Pin')
     await action(items[1],2)
     if(q('.chatLink')!==items[0])throw Error('Unpin')
     await action(items[0],3)
     q('dialog button[type=submit]').click()
     await wait()
     if(group.querySelectorAll('.chatLink').length!==1||q('.currentTitle').textContent!=='Deneme')throw Error('Delete')
     q('header button').click()
     await wait()
     if(q('aside'))throw Error('History toggle')
     q('header button').click()
     await wait()
     const checkTools=()=>{
       const tools=[q('.tools select'),q('.folderTool'),q('.fileTool')]
       if(q('.log section button')||tools.some(t=>t.offsetHeight<32||t.offsetHeight>35||parseFloat(getComputedStyle(t).fontSize)<13||parseFloat(getComputedStyle(t).borderRadius)<17)||new Set(tools.map(t=>getComputedStyle(t).backgroundColor)).size!==3)throw Error('Toolbar')
     }
     checkTools()
     const mode=q('.options select')
     mode.value='Workflow'
     mode.dispatchEvent(new Event('change',{bubbles:true}))
     await wait()
     const steps=document.querySelectorAll('.flowStep')
     if(!q('.flowDialog[open]')||steps.length!==6||document.querySelectorAll('.flowStep input:checked').length!==4)throw Error('Workflow UI')
     steps[1].querySelector('input').click()
     await wait()
     const agent=steps[1].querySelector('select')
     agent.value='codex'
     agent.dispatchEvent(new Event('change',{bubbles:true}))
     await wait()
     if(JSON.parse(localStorage.workflow)[1].id!=='codex'||!JSON.parse(localStorage.workflow)[1].enabled)throw Error('Workflow persistence')
     q('.flowDialog nav button:last-child').click()
     await wait()
     if(!q('.flowBar'))throw Error('Workflow bar')
     mode.value='Team'
     mode.dispatchEvent(new Event('change',{bubbles:true}))
     if(document.querySelectorAll('.quotaRing').length!==3||q('.composer .meter'))throw Error('Compact quota')
     q('.quotaRing.codex').click()
     await wait()
     if(!q('#quota-codex:popover-open'))throw Error('Quota detail')
     q('.accountButton').click()
     await wait()
     if(!q('#account:popover-open')||q('#quota-codex:popover-open')||document.querySelectorAll('.accountRow').length!==3)throw Error('Account menu')
     q('.accountButton').click()
     q('.themeButton').click()
     await new Promise(r=>setTimeout(r,150))
     checkTools()
     const status=await window.nexus.status()
     for(let i=0;i<100&&!q('.meter');i++)await new Promise(r=>setTimeout(r,250))
     const models=await Promise.all(['codex','claude','agy'].map(async id=>(await window.nexus.catalog(id)).models.length))
     return [document.querySelectorAll('.composer select[aria-label=Agent]').length,document.body.classList.contains('light'),Object.keys(status).length,...models,document.querySelectorAll(".meter").length]
    })()`)
        win.setSize(650, 600)
        await new Promise((resolve) => setTimeout(resolve, 200))
        const narrow = await wc.executeJavaScript(
          `document.querySelector('.shade').offsetWidth>0&&document.documentElement.scrollWidth<=innerWidth&&document.querySelector('.tools').scrollWidth<=document.querySelector('.tools').clientWidth`,
        )
        console.log('Smoke', ok, 'Narrow', narrow)
        if (!narrow) throw Error('Narrow layout')
        const sample = [
          '\\*\\*Güncel Claude modelleri\\*\\*\\',
          '\\',
          '\\| Model | ID |\\',
          '\\|---|---|\\',
          '\\| Opus 5.6 | \\`claude-opus-5-6\\` |\\',
          '\\',
          '\\- \\*\\*Opus:\\*\\* \\`/ars-full\\`',
        ].join('\n')
        const fixture = [
          {
            id: 'markdown',
            rows: [
              {
                key: 'md',
                stage: 'Response',
                id: 'claude',
                text: sample,
                done: true,
              },
            ],
          },
        ]
        await wc.executeJavaScript(
          'localStorage.chats=' + JSON.stringify(JSON.stringify(fixture)),
        )
        const loaded = new Promise((resolve) =>
          wc.once('did-finish-load', resolve),
        )
        wc.reload()
        await loaded
        const markdown = await wc.executeJavaScript(
          "document.querySelectorAll('.markdown td').length===2 && document.querySelector('.markdown td code')?.textContent==='claude-opus-5-6' && document.querySelector('.markdown li strong')?.textContent==='Opus:'",
        )
        if (!markdown) throw Error('Markdown rendering')
        console.log('Markdown table, code and list verified')
        app.exit(
          ok[0] === 2 && ok[1] && ok[2] === 3 && ok.slice(3).every((n) => n > 0)
            ? 0
            : 1,
        )
      } catch (e) {
        console.error(e)
        app.exit(1)
      }
    })
  }
  win.loadFile(path.join(__dirname, 'dist/index.html'))
}
if (process.argv.includes('--smoke'))
  app.setPath(
    'userData',
    fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-smoke-')),
  )
app.whenReady().then(openWindow)
app.on('activate', () => {
  if (!BrowserWindow.getAllWindows().length) openWindow()
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
