import { contextBridge, ipcRenderer } from 'electron'
import type { RwbmApi } from '../shared/api'

const api: RwbmApi = {
  appVersion: () => ipcRenderer.invoke('app:version'),
  listCampaigns: () => ipcRenderer.invoke('campaigns:list'),
  createCampaign: (campaign) => ipcRenderer.invoke('campaigns:create', campaign),
  campaignAssets: (id) => ipcRenderer.invoke('campaigns:assets', id),
  setCampaignAssets: (id, assets) => ipcRenderer.invoke('campaigns:setAssets', id, assets),
  world: (id) => ipcRenderer.invoke('world:state', id),
  changeWorld: (id, change, reason) => ipcRenderer.invoke('world:apply', id, change, reason),
  correctWorld: (id, eventId, reason) => ipcRenderer.invoke('world:correct', id, eventId, reason),
  openCampaign: (id) => ipcRenderer.invoke('campaigns:open', id),
  deleteCampaign: (id, confirmName) => ipcRenderer.invoke('campaigns:delete', id, confirmName),
  aiStatus: () => ipcRenderer.invoke('ai:status'),
  setAiKey: (key) => ipcRenderer.invoke('ai:setKey', key),
  removeAiKey: () => ipcRenderer.invoke('ai:removeKey'),
  updateAiSettings: (change) => ipcRenderer.invoke('ai:updateSettings', change),
  testAiConnection: () => ipcRenderer.invoke('ai:testConnection'),
  getBriefing: (campaignId) => ipcRenderer.invoke('briefing:get', campaignId),
  addIntelReport: (campaignId, report) => ipcRenderer.invoke('briefing:addReport', campaignId, report),
  addMissionItem: (campaignId, item) => ipcRenderer.invoke('briefing:addMission', campaignId, item),
  respondToMission: (campaignId, itemId, status, note) => ipcRenderer.invoke('briefing:respond', campaignId, itemId, status, note),
  removeBriefingItem: (campaignId, kind, itemId) => ipcRenderer.invoke('briefing:remove', campaignId, kind, itemId),
  checkExport: (text, expect) => ipcRenderer.invoke('exchange:checkExport', text, expect),
  inspectImportFile: () => ipcRenderer.invoke('exchange:inspectImportFile'),
  listMaps: () => ipcRenderer.invoke('maps:list'),
  importMapIndex: () => ipcRenderer.invoke('maps:import'),
  setMapNotes: (worldName, notes) => ipcRenderer.invoke('maps:setNotes', worldName, notes),
  mapLayers: (worldName) => ipcRenderer.invoke('maps:layers', worldName),
  probeMap: (worldName, pos) => ipcRenderer.invoke('maps:probe', worldName, pos),
  routeOnMap: (worldName, from, to, mode) => ipcRenderer.invoke('maps:route', worldName, from, to, mode),
  addMapPlace: (worldName, place) => ipcRenderer.invoke('maps:addPlace', worldName, place),
  removeMapPlace: (worldName, id) => ipcRenderer.invoke('maps:removePlace', worldName, id)
}

contextBridge.exposeInMainWorld('rwbm', api)
