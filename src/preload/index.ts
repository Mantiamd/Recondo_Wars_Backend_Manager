import { contextBridge, ipcRenderer } from 'electron'
import { makeApi } from '../shared/apiChannels'

contextBridge.exposeInMainWorld('rwbm', makeApi((channel, ...args) => ipcRenderer.invoke(channel, ...args)))
