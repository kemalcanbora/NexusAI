import { query } from '@anthropic-ai/claude-agent-sdk'
export async function claudeModels(file, env, cwd) {
  const abortController = new AbortController()
  const timer = setTimeout(() => abortController.abort(), 18000)
  let session
  try {
    session = query({
      prompt: (async function* () {
        await new Promise((resolve) =>
          abortController.signal.addEventListener('abort', resolve, {
            once: true,
          }),
        )
      })(),
      options: {
        abortController,
        pathToClaudeCodeExecutable: file,
        cwd,
        env,
        tools: [],
        strictMcpConfig: true,
        settingSources: ['user'],
        persistSession: false,
      },
    })
    const models = (await session.supportedModels()).map((m) => ({
      value: m.value,
      label: m.displayName,
    }))
    try {
      const usage =
        await session.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(
          { skipBehaviors: true },
        )
      return { models, limits: usage.rate_limits }
    } catch (e) {
      return { models, issue: e.message }
    }
  } finally {
    clearTimeout(timer)
    abortController.abort()
    session?.close()
  }
}
