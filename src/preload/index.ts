import { contextBridge, ipcRenderer } from 'electron'
import type { RwbmApi } from '../shared/api'

const api: RwbmApi = {
  appVersion: () => ipcRenderer.invoke('app:version'),
  listCampaigns: () => ipcRenderer.invoke('campaigns:list'),
  createCampaign: (campaign) => ipcRenderer.invoke('campaigns:create', campaign),
  openCampaign: (id) => ipcRenderer.invoke('campaigns:open', id),
  deleteCampaign: (id, confirmName) => ipcRenderer.invoke('campaigns:delete', id, confirmName),
  checkExport: (text, expect) => ipcRenderer.invoke('exchange:checkExport', text, expect),
  inspectImportFile: () => ipcRenderer.invoke('exchange:inspectImportFile')
}

contextBridge.exposeInMainWorld('rwbm', api)
