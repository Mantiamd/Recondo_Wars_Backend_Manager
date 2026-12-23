// The agent entry (docs/CAMPAIGN_PLAN_PROPOSAL.md, Part 2; `npm run agent`, or Claude Code through .mcp.json): the app's
// main process with no window, as the end-to-end runner sets it up, serving the game master's tools to a Claude agent
// (Model Context Protocol). scripts/agent.cjs speaks it on its stdin and stdout and relays it here over the named pipe
// in RWBM_AGENT_PIPE, since Electron's main process on Windows cannot read stdin. Nothing listens on the network. It uses the app's own data folder and
// saved AI key, and takes the app's single-instance lock for each tool call, so it never works beside the app's window on
// the same campaigns: a call while the app is open is refused; the app opened during a call is told to wait.
//
// Anything the app logs goes to stderr, never into the protocol.
import { AGENT_FLAG, SCHEDULED_FLAG } from '../schedule'
import { connect } from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { app, dialog, ipcMain, safeStorage } from 'electron'
import { registerAiIpc, registerAiJobsIpc } from '../ai/ipc'
import { KeyStore } from '../ai/keyStore'
import { AiSettingsStore } from '../ai/settingsStore'
import { registerIpc } from '../ipc'
import { seedBundledMaps } from '../bundledMaps'
import { registerMapIpc } from '../mapLibrary'
import { registerMissionIpc } from '../missions'
import { setPortraitFolder } from '../portraits'
import { CampaignStore } from '../storage/campaignStore'
import { MapStore } from '../storage/mapStore'
import { makeApi, type Invoke } from '../../shared/apiChannels'
import { McpServer } from './mcp'
import { AGENT_INSTRUCTIONS, agentTools } from './tools'

for (const level of ['log', 'info', 'debug'] as const) console[level] = console.error.bind(console)

const root = join(__dirname, '..', '..')

function serve(): void {
  // The app's main process, as index.ts sets it up, with every IPC handler kept so the tools can call it. Only the
  // campaign, map, mission and AI handlers: never Player Access (publishing) or the scheduled run.
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = ((channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
    handlers.set(channel, fn)
    handle(channel, fn as Parameters<typeof handle>[1])
  }) as typeof ipcMain.handle
  const dataDir = app.getPath('userData')
  const campaigns = new CampaignStore(join(dataDir, 'campaigns'), join(dataDir, 'snapshots'))
  const maps = new MapStore(join(dataDir, 'maps'))
  registerMapIpc(maps)
  const missions = registerMissionIpc(campaigns, maps, join(dataDir, 'snapshots'))
  // The agent's hand edits to the world are recorded as the agent's.
  registerIpc(campaigns, (id) => missions.workingTeamOf(id), (id) => missions.leadCycle(id), undefined, 'agent', (id, item) => missions.stageFor(id, item))
  setPortraitFolder(join(root, 'resources', 'portraits'))
  const keys = new KeyStore(join(dataDir, 'ai', 'api-key.bin'), {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain),
    decrypt: (encrypted) => safeStorage.decryptString(encrypted)
  })
  const aiSettings = new AiSettingsStore(join(dataDir, 'ai', 'settings.json'))
  registerAiIpc(keys, aiSettings)
  registerAiJobsIpc(campaigns, missions, keys, aiSettings, maps)
  const invoke: Invoke = async (channel, ...args) => {
    const fn = handlers.get(channel)
    if (!fn) throw new Error(`No handler for ${channel}`)
    return fn({ sender: undefined }, ...args)
  }

  const pipe = process.env.RWBM_AGENT_PIPE
  if (!pipe) {
    console.error('Start the agent with npm run agent (scripts/agent.cjs), which speaks to Claude Code for it.')
    app.exit(1)
    return
  }
  const socket = connect(pipe)
  socket.on('error', (e) => {
    console.error(`The agent lost its connection: ${e.message}`)
    app.exit(1)
  })
  // The app's single-instance lock is held only while a tool runs. Claude Code keeps the agent started for a whole
  // session, and holding the lock all that time would keep the app, and its hourly scheduled run, from starting.
  const tools = agentTools(makeApi(invoke)).map((tool) => ({
    ...tool,
    run: async (args: Record<string, unknown>) => {
      if (!app.requestSingleInstanceLock()) return { error: 'The Recondo Wars Backend Manager is open (or its scheduled run is working). Close it, or wait, and ask again: the agent never changes a campaign while the app does.' }
      try {
        return await tool.run(args)
      } finally {
        app.releaseSingleInstanceLock()
      }
    }
  }))
  const server = new McpServer(tools, { name: 'recondo-wars-backend-manager', version: app.getVersion(), instructions: AGENT_INSTRUCTIONS }, (line) => socket.write(`${line}\n`))
  // Calls are answered in the order they come, so two never write the same campaign at once. The bundled maps are in
  // the library before the first.
  let queue: Promise<void> = seedBundledMaps(maps, join(root, 'resources', 'maps')).then(
    () => undefined,
    (e) => console.error(e)
  )
  const lines = createInterface({ input: socket })
  lines.on('line', (line) => {
    queue = queue.then(() => server.receive(line)).catch((e) => console.error(e))
  })
  lines.on('close', () => void queue.finally(() => app.exit(0)))
  console.error('Recondo Wars agent ready (game master tools).')
}

// The same data folder as the app, so the saved AI key (encrypted for this Windows user and app) can be read.
app.setPath('userData', join(app.getPath('appData'), 'recondo-wars-backend-manager'))
app.on('window-all-closed', () => {})
// The app opened while a tool runs closes at once (it cannot take the lock): say why, unless it was the scheduled run or
// another agent's call.
app.on('second-instance', (_event, argv) => {
  if (argv.includes(SCHEDULED_FLAG) || argv.includes(AGENT_FLAG)) return
  void dialog.showMessageBox({ type: 'info', title: 'Recondo Wars Backend Manager', message: 'A Claude agent is working on a campaign as game master.', detail: 'Open the app again in a moment, once it has finished.' })
})
app.whenReady().then(serve)
