const { contextBridge, ipcRenderer } = require('electron')
const api = {}
for (const name of [
  'openLink',
  'catalog',
  'upgrade',
  'status',
  'resetPermissions',
  'setup',
  'folder',
  'projectPath',
  'project',
  'settings',
  'attach',
  'start',
  'stop',
])
  api[name] = (data) => ipcRenderer.invoke(name, data)
api.listen = (fn) => ipcRenderer.on('update', (_, data) => fn(data))
contextBridge.exposeInMainWorld('nexus', api)
