const providers = { claude: 'Claude Code', agy: 'Antigravity', codex: 'Codex' }

function selection(mode, members, catalogs) {
  return members.map(({ id, model, role }, index) => {
    const label = model
      ? catalogs[id]?.models.find((m) => m.value === model)?.label
      : null
    return {
      position: index + 1,
      provider: providers[id],
      model: label || model || 'Provider default',
      selection: model || null,
      ...(mode === 'Workflow' ? { role } : {}),
    }
  })
}

function sessionContext(mode, participants, index) {
  return [
    'NexusAI session for this turn',
    JSON.stringify({ mode, participants, yourPosition: index + 1 }),
    'These are the current agent selections. When asked which models are here, list all current selections by name. That question alone requires no file or catalog search. Never infer an exact version from a default selection.',
    'Use standard Markdown without escaping formatting or wrapping the entire answer in a code block. Respond in the language of the user request unless asked otherwise.',
    '',
  ].join('\n')
}
module.exports = { selection, sessionContext }
