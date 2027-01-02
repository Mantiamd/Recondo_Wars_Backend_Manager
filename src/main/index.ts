import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, dialog, safeStorage } from 'electron'
import { registerAiIpc, registerAiJobsIpc } from './ai/ipc'
import { KeyStore } from './ai/keyStore'
import { AiSettingsStore } from './ai/settingsStore'
import { EndingService, registerEndingIpc } from './ending'
import { WorldStore } from './storage/worldStore'
import { registerIpc, registerSnapshotIpc } from './ipc'
import { seedBundledMaps } from './bundledMaps'
import { registerMapIpc } from './mapLibrary'
import { registerMissionIpc } from './missions'
import { PackService, registerPackingIpc } from './packing'
import { setPortraitFolder } from './portraits'
import { PlayerAccessService, registerPlayerAccessIpc } from './playerAccess'
import { OpenBoardsService, registerOpenBoardsIpc } from './openBoards'
import { SiteStore } from './storage/siteStore'
import workerSource from '../../worker/index.js?raw'
import { registerTocMapIpc } from './tocMap'
import { CampaignStore } from './storage/campaignStore'
import { MapStore } from './storage/mapStore'
import { RosterStore } from './storage/rosterStore'
import { registerRosterIpc, RosterService } from './roster'
import { startFailed } from './startFailure'
import { AGENT_FLAG, SCHEDULED_FLAG, TaskScheduler } from './schedule'

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 1100,
    minHeight: 700,
    title: 'Recondo Wars Backend Manager',
    // The Recondo Wars emblem (resources/icon.ico, made by scripts/make-icons.cjs) on the window and the taskbar.
    icon: join(app.getAppPath(), 'resources', 'icon.ico'),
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

// One copy of the app at a time, so two never write the same campaign file at once. A second start brings the
// window forward. The scheduled run (--scheduled, proposal section 10.2) works with no window and exits; if the Game
// Master opens the app while it runs, that run opens the window and carries on as the app.
let headless = process.argv.includes(SCHEDULED_FLAG)
let startWindowed: (() => void) | undefined
let windowed = false

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_event, argv) => {
    // The hourly task starting while the app is already open, or already running: it has nothing to do. Nor has a Claude
    // agent's tool call (src/main/agent), which is refused while the app runs.
    if (argv.includes(SCHEDULED_FLAG) || argv.includes(AGENT_FLAG)) return
    if (headless) {
      headless = false
      startWindowed?.()
      return
    }
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  // A scheduled run stops after five minutes whatever happens, so it can never hold the lock and block the app.
  if (headless)
    setTimeout(() => {
      if (headless) app.exit(0)
    }, 5 * 60_000)
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => startFailed(error, headless, app.getPath('userData'), { show: (title, text) => dialog.showErrorBox(title, text), exit: (code) => app.exit(code) }))
}

async function start(): Promise<void> {
  const dataDir = app.getPath('userData')
  const campaigns = new CampaignStore(join(dataDir, 'campaigns'), join(dataDir, 'snapshots'))
  const maps = new MapStore(join(dataDir, 'maps'))
  registerMapIpc(maps)
  const missions = registerMissionIpc(campaigns, maps, join(dataDir, 'snapshots'))
  registerPackingIpc(new PackService((id) => missions.issuedFile(id), join(dataDir, 'launch.json'), () => app.getPath('desktop')))
  const sealed = {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain: string) => safeStorage.encryptString(plain),
    decrypt: (encrypted: Buffer) => safeStorage.decryptString(encrypted)
  }
  // The Discord bot's token: app-wide, shared by the slash commands and the roster's invites.
  const discordBotStore = new KeyStore(join(dataDir, 'discord', 'bot.bin'), sealed)
  // The roster: one list of teams and members for every campaign (docs/ROSTER_PROPOSAL.md).
  const roster = new RosterService(campaigns, new RosterStore(join(dataDir, 'roster.sqlite')), { botStore: discordBotStore }, (id) => missions.allMissions(id))
  registerRosterIpc(roster)
  const access = registerIpc(campaigns, (id) => missions.workingTeamOf(id), (id) => missions.leadCycle(id), roster, 'human', (id, item) => missions.stageFor(id, item), (id, items) => missions.leadPeople(id, items))
  registerSnapshotIpc(campaigns, access, (id) => missions.aiWorking(id) !== undefined)
  registerTocMapIpc(campaigns, maps, missions, access)
  void seedBundledMaps(maps, join(app.getAppPath(), 'resources', 'maps'))
  setPortraitFolder(join(app.getAppPath(), 'resources', 'portraits'))
  const keys = new KeyStore(join(dataDir, 'ai', 'api-key.bin'), {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain),
    decrypt: (encrypted) => safeStorage.decryptString(encrypted)
  })
  const aiSettings = new AiSettingsStore(join(dataDir, 'ai', 'settings.json'))
  registerAiIpc(keys, aiSettings)
  const ai = registerAiJobsIpc(campaigns, missions, keys, aiSettings, maps)
  // Discord asks a bot to connect to its gateway once before it may send messages; this remembers it has.
  const gatewayFile = join(dataDir, 'discord', 'gateway-identified')
  // Player Access, the open boards (docs/OPEN_BOARDS_PROPOSAL.md): set up once for the app, in players.sqlite beside
  // the roster.
  const githubTokenStore = new KeyStore(join(dataDir, 'github', 'token.bin'), sealed)
  const cfTokenStore = new KeyStore(join(dataDir, 'cloudflare', 'token.bin'), sealed)
  const siteStore = new SiteStore(join(dataDir, 'players.sqlite'))
  const isGm = (id: string) => access.modeOf(id) === 'dev'
  const site = new OpenBoardsService(campaigns, siteStore, isGm, { tokenStore: githubTokenStore, cfTokenStore, discordBotStore })
  registerOpenBoardsIpc(site)
  const players = new PlayerAccessService(campaigns, maps, missions, site, siteStore, {
    webDir: join(app.getAppPath(), 'out', 'web'),
    tokenStore: githubTokenStore,
    cfTokenStore,
    workerSource,
    discordBotStore,
    roster: () => roster.roster(),
    patches: (id) => roster.patchesFor(id),
    personnel: (id) => roster.personnel(id),
    meLines: () => roster.meLines(undefined),
    gatewayMark: { done: () => existsSync(gatewayFile), mark: () => writeFileSync(gatewayFile, new Date().toISOString()) },
    // The scheduled task starts this same program: the exe when packaged, electron.exe with the app's folder in dev.
    scheduler: new TaskScheduler({ exe: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] }),
    reports: { take: (id, change, summary, reason, now) => ai.takePlayerReport(id, change, summary, reason, now) }
  })
  registerPlayerAccessIpc(players)
  registerEndingIpc(
    new EndingService(campaigns, missions, ai, new WorldStore(campaigns), {
      isGm,
      waiting: (id) => ai.view(id)?.proposals.filter((p) => p.status === 'pending' && !p.problem).length ?? 0,
      collect: (id) => players.collectBeforeEnding(id),
      site: (id) => (site.setup().repo === undefined ? 'none' : site.isShown(id) ? 'shown' : 'hidden')
    })
  )
  startWindowed = () => {
    if (windowed) return
    windowed = true
    // Automatic Publish of the team boards and collecting the inbox, once a minute while the app is open. Only here:
    // the e2e runner never starts it, so a test run cannot publish a real campaign.
    setInterval(() => void players.autoTick().catch(() => undefined), 60_000)
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  }
  if (!headless) return startWindowed()
  // The scheduled run: collect and publish, then exit (the five-minute stop above covers a hung connection).
  await players.scheduledRun().catch(() => undefined)
  if (headless) app.quit()
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
