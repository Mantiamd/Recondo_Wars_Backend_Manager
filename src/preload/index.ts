import { contextBridge, ipcRenderer } from 'electron'
import type { RwbmApi } from '../shared/api'

const api: RwbmApi = {
  appVersion: () => ipcRenderer.invoke('app:version'),
  listCampaigns: () => ipcRenderer.invoke('campaigns:list'),
  createCampaign: (name, profileId) => ipcRenderer.invoke('campaigns:create', name, profileId),
  openCampaign: (id) => ipcRenderer.invoke('campaigns:open', id),
  checkExport: (text, expect) => ipcRenderer.invoke('exchange:checkExport', text, expect),
  inspectImportFile: () => ipcRenderer.invoke('exchange:inspectImportFile')
}

contextBridge.exposeInMainWorld('rwbm', api)
