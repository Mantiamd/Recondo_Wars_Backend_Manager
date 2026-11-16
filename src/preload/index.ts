import { contextBridge, ipcRenderer } from 'electron'
import type { RwbmApi } from '../shared/api'

const api: RwbmApi = {
  appVersion: () => ipcRenderer.invoke('app:version'),
  checkExport: (text, expect) => ipcRenderer.invoke('exchange:checkExport', text, expect),
  inspectImportFile: () => ipcRenderer.invoke('exchange:inspectImportFile')
}

contextBridge.exposeInMainWorld('rwbm', api)
