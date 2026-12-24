function sessionPermissions(show) {
  const allowed = new Set()
  return {
    clear() {
      allowed.clear()
    },
    async request({
      chatId,
      projectId,
      selected,
      mode,
      members,
      write,
      detail,
    }) {
      const canRemember =
        !write && typeof chatId === 'string' && chatId.length > 0
      const key = JSON.stringify([
        chatId,
        projectId,
        selected,
        mode,
        members.map((m) => [m.id, m.model, m.role]),
      ])
      if (canRemember && allowed.has(key)) return true
      const result = await show({
        message: write ? 'Allow edits in the worktree?' : 'Send this message?',
        detail,
        buttons: ['Cancel', write ? 'Allow edits' : 'Send'],
        defaultId: 0,
        cancelId: 0,
        ...(canRemember
          ? {
              checkboxLabel:
                'Remember these settings for this chat until the window closes',
              checkboxChecked: false,
            }
          : {}),
      })
      if (result.response !== 1) return false
      if (canRemember && result.checkboxChecked) allowed.add(key)
      return true
    },
  }
}
module.exports = { sessionPermissions }
