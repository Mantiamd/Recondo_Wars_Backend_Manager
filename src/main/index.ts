import { join } from 'node:path'
import { app, BrowserWindow, safeStorage } from 'electron'
import { registerAiIpc, registerAiJobsIpc } from './ai/ipc'
import { KeyStore } from './ai/keyStore'
import { AiSettingsStore } from './ai/settingsStore'
import { registerIpc } from './ipc'
import { registerMapIpc, seedBundledMaps } from './mapLibrary'
import { registerMissionIpc } from './missions'
import { registerPlayerAccessIpc } from './playerAccess'
import workerSource from '../../worker/index.js?raw'
import { registerTocMapIpc } from './tocMap'
import { CampaignStore } from './storage/campaignStore'
import { MapStore } from './storage/mapStore'

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 1100,
    minHeight: 700,
    title: 'Recondo Wars Backend Manager',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  const dataDir = app.getPath('userData')
  const campaigns = new CampaignStore(join(dataDir, 'campaigns'))
  const maps = new MapStore(join(dataDir, 'maps'))
  registerMapIpc(maps)
  const missions = registerMissionIpc(campaigns, maps, join(dataDir, 'snapshots'))
  const access = registerIpc(campaigns, (id) => missions.workingTeamOf(id), (id) => missions.leadCycle(id))
  registerTocMapIpc(campaigns, maps, missions, access)
  void seedBundledMaps(maps, join(app.getAppPath(), 'resources', 'maps'))
  const keys = new KeyStore(join(dataDir, 'ai', 'api-key.bin'), {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain),
    decrypt: (encrypted) => safeStorage.decryptString(encrypted)
  })
  const aiSettings = new AiSettingsStore(join(dataDir, 'ai', 'settings.json'))
  registerAiIpc(keys, aiSettings)
  const ai = registerAiJobsIpc(campaigns, missions, keys, aiSettings, maps)
  const sealed = {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain: string) => safeStorage.encryptString(plain),
    decrypt: (encrypted: Buffer) => safeStorage.decryptString(encrypted)
  }
  const players = registerPlayerAccessIpc(campaigns, maps, missions, access, {
    webDir: join(app.getAppPath(), 'out', 'web'),
    tokenStore: new KeyStore(join(dataDir, 'github', 'token.bin'), sealed),
    cfTokenStore: new KeyStore(join(dataDir, 'cloudflare', 'token.bin'), sealed),
    workerSource,
    reports: { take: (id, change, summary, reason, now) => ai.takePlayerReport(id, change, summary, reason, now) }
  })
  // Automatic Publish of the team boards and collecting the inbox, once a minute while the app is open. Only here:
  // the e2e runner never starts it, so a test run cannot publish a real campaign.
  setInterval(() => void players.autoTick().catch(() => undefined), 60_000)
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
