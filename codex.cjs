const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
module.exports = function codex(
  file,
  env,
  { cwd, signal, model, write, prompt, emit, role, query },
) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Error('Stopped'))
    const child = spawn(file, ['app-server', '--listen', 'stdio://'], {
      env,
      cwd,
      detached: true,
    })
    const send = (message) => child.stdin.write(JSON.stringify(message) + '\n')
    const call = (id, method, params) => send({ id, method, params })
    let text = '',
      finished = false,
      last = ''
    const timer = setTimeout(
      () => end(null, 'Timed out'),
      query ? 25000 : 1800000,
    )
    const cancel = () => end(null, 'Stopped')
    function end(value, error) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      child.stdin.end()
      const kill = setTimeout(
        () => {
          try {
            process.kill(-child.pid, 'SIGKILL')
          } catch {}
        },
        error ? 0 : 1500,
      )
      child.once('close', () => clearTimeout(kill))
      if (error) reject(Error(error))
      else resolve(value)
    }
    signal?.addEventListener('abort', cancel, { once: true })
    child.on('error', (e) => end(null, e.message))
    child.on('close', () => end(null, 'Codex disconnected'))
    child.stdin.on('error', () => end(null, 'Codex input error'))
    child.stderr.resume()
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (finished) return
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        return
      }
      try {
        const { id, method, result, error, params: p } = msg
        if (error) return end(null, error.message || 'Codex RPC error')
        if (method && id != null)
          return send({
            id,
            error: { code: -32601, message: 'Permission denied' },
          })
        if (id === 1) {
          send({ method: 'initialized' })
          if (query) return call(4, query, {})
          call(2, 'thread/start', {
            cwd,
            model: model || null,
            ephemeral: true,
            approvalPolicy: 'never',
            sandbox: write ? 'workspace-write' : 'read-only',
          })
        }
        if (id === 4) return end(result)
        if (id === 2)
          call(3, 'turn/start', {
            threadId: result.thread.id,
            input: [{ type: 'text', text: prompt, text_elements: [] }],
          })
        if (
          role === 'Test' &&
          method === 'item/completed' &&
          p.item?.type === 'commandExecution'
        ) {
          emit({
            execution: {
              command: String(p.item.command).slice(0, 300),
              exit: p.item.exitCode ?? null,
            },
          })
        }
        if (method === 'item/agentMessage/delta') {
          const delta = (last && last !== p.itemId ? '\n' : '') + p.delta
          last = p.itemId
          text += delta
          emit({ delta })
        }
        if (method === 'thread/tokenUsage/updated') {
          const u = p.tokenUsage.total
          emit({ usage: [u.inputTokens, u.outputTokens] })
        }
        if (method === 'turn/completed')
          end(
            text,
            p.turn.error?.message ||
              (p.turn.status !== 'completed' || !text
                ? 'No response from Codex'
                : ''),
          )
      } catch (e) {
        end(null, e.message)
      }
    })
    call(1, 'initialize', {
      clientInfo: { name: 'nexus_ai', version: '0.1.0' },
    })
  })
}
