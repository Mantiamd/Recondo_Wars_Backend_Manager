import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { MissionResult } from '../shared/api'
import { isCampaignId } from '../shared/campaign'
import { isWorldName } from '../shared/maps'
import { pickRptExport, RptExportReader } from '../shared/rw2/rptExport'
import { SpawnLineReader, summarizeSpawns } from '../shared/rw2/spawnLines'
import { MissionService, type MissionIo } from './missionService'
import { postWebhookFiles } from './discord'
import type { CampaignStore } from './storage/campaignStore'
import type { MapStore } from './storage/mapStore'
import { WorldStore } from './storage/worldStore'

// Where a path really leads: a Windows junction or link anywhere along it followed. Of a path not all there yet, as
// far as it is there.
function realPath(path: string): string {
  const missing: string[] = []
  for (let at = resolve(path); ; at = dirname(at)) {
    try {
      return join(realpathSync.native(at), ...missing)
    } catch {
      if (dirname(at) === at) return resolve(path)
      missing.unshift(basename(at))
    }
  }
}

// The mod itself is never written to, whatever folder or file is picked, by its own name or through a link to it.
export const insideRw2 = (path: string): boolean => [resolve(path), realPath(path)].some((p) => p.split(sep).some((part) => part.toLowerCase() === 'rw_2'))

// How many of a campaign's snapshots are kept, the newest ones: a mission makes two or three.
export const SNAPSHOTS_KEPT = 20

// Drops a campaign's oldest snapshots past the number kept, never the one just made. Only files named as `snapshot`
// names them are touched. A copy keeps its campaign file's time, so the order is that of the campaign's own changes.
function pruneSnapshots(dir: string, justMade: string): void {
  const others = readdirSync(dir)
    .filter((name) => /^cycle-\d+-before-(issue|debrief|ron)\.sqlite$/.test(name) && name !== justMade)
    .map((name) => ({ name, time: statSync(join(dir, name)).mtimeMs }))
    .sort((a, b) => b.time - a.time)
  for (const { name } of others.slice(SNAPSHOTS_KEPT - 1)) {
    try {
      rmSync(join(dir, name))
    } catch {
      // One held open is left for next time: an old copy never stops a mission.
    }
  }
}

// The disk side of the manual loop. The only file this app ever writes outside its own data folder is
// rw_import.txt, into a mission folder the user chose or as a file the user picked in a save dialog.
export function missionIo(snapshotDir: string): MissionIo {
  return {
    folderProblem(folder) {
      if (!existsSync(folder) || !statSync(folder).isDirectory()) return 'That mission folder does not exist any more. Choose it again.'
      if (insideRw2(folder) || insideRw2(join(folder, 'rw_import.txt'))) return 'That folder is inside the RW_2 mod, which this app never writes to. Choose your mission folder.'
      if (!existsSync(join(folder, 'mission.sqm'))) return 'That folder has no mission.sqm, so it is not a mission folder.'
      return undefined
    },
    readMissionFile(folder) {
      try {
        const file = join(folder, 'mission.sqm')
        // A mission file is text of a few hundred KB; anything far larger is not worth reading for one value.
        return statSync(file).size > 50 * 1024 * 1024 ? undefined : readFileSync(file, 'utf8')
      } catch {
        return undefined
      }
    },
    writeImport(folder, text) {
      writeFileSync(join(folder, 'rw_import.txt'), text, 'utf8')
    },
    fileProblem(file) {
      const folder = dirname(file)
      if (!existsSync(folder) || !statSync(folder).isDirectory()) return 'That folder does not exist. Choose another place to save the file.'
      if (insideRw2(file)) return 'That place is inside the RW_2 mod, which this app never writes to. Choose another place to save the file.'
      if (existsSync(file) && statSync(file).isDirectory()) return 'That is a folder, not a file name.'
      return undefined
    },
    writeImportFile(file, text) {
      writeFileSync(file, text, 'utf8')
    },
    snapshot(campaignFile, label) {
      const dir = join(snapshotDir, basename(campaignFile, '.sqlite'))
      mkdirSync(dir, { recursive: true })
      copyFileSync(campaignFile, join(dir, `${label}.sqlite`))
      pruneSnapshots(dir, `${label}.sqlite`)
    }
  }
}

export function registerMissionIpc(campaigns: CampaignStore, maps: MapStore, snapshotDir: string): MissionService {
  const service = new MissionService(campaigns, new WorldStore(campaigns), maps, missionIo(snapshotDir))
  const bad: MissionResult = { ok: false, message: 'That campaign was not found.' }

  ipcMain.handle('missions:view', (_event, id: unknown) => (isCampaignId(id) ? service.view(id) : undefined))
  ipcMain.handle('missions:save', (_event, id: unknown, mission: unknown) => (isCampaignId(id) ? service.saveDraft(id, mission) : bad))
  // A save dialog for rw_import.txt, starting in the mission folder when one is chosen. Undefined when cancelled.
  const pickImportFile = async (event: IpcMainInvokeEvent, id: string, title: string): Promise<string | undefined> => {
    const pick = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender)!, {
      title,
      defaultPath: join(service.view(id)?.folder ?? app.getPath('documents'), 'rw_import.txt'),
      filters: [{ name: 'Text', extensions: ['txt'] }]
    })
    return pick.canceled || !pick.filePath ? undefined : pick.filePath
  }
  const canceled: MissionResult = { ok: false, message: 'Nothing was saved.', canceled: true }

  ipcMain.handle('missions:issue', async (event, id: unknown, saveAs: unknown): Promise<MissionResult> => {
    if (!isCampaignId(id)) return bad
    if (saveAs !== true) return service.issue(id)
    const file = await pickImportFile(event, id, 'Save rw_import.txt (the game reads it from the mission folder under that name)')
    return file === undefined ? canceled : service.issue(id, new Date(), file)
  })
  ipcMain.handle('missions:saveCopy', async (event, id: unknown): Promise<MissionResult> => {
    if (!isCampaignId(id)) return bad
    const file = await pickImportFile(event, id, 'Save a copy of rw_import.txt')
    return file === undefined ? canceled : service.saveImportCopy(id, file)
  })
  ipcMain.handle('missions:brief', (_event, id: unknown, brief: unknown) => (isCampaignId(id) ? service.setBrief(id, brief) : bad))
  ipcMain.handle('missions:reopen', (_event, id: unknown) => (isCampaignId(id) ? service.reopen(id) : bad))
  // A single mission's order to its Discord channel, as a text file with the order's file photos.
  ipcMain.handle('single:discord', (_event, id: unknown) => (isCampaignId(id) ? service.singleDiscord(id) : {}))
  ipcMain.handle('single:setDiscord', (_event, id: unknown, url: unknown) => (isCampaignId(id) ? service.setSingleDiscord(id, url) : bad))
  ipcMain.handle('single:postOrder', async (_event, id: unknown) => {
    if (!isCampaignId(id)) return bad
    const post = service.singleDiscordPost(id)
    if (!post.ok) return post
    const sent = await postWebhookFiles(post.webhook, post.content, post.files)
    return sent.ok ? { ok: true, message: `Posted to Discord: the order${post.files.length > 1 ? ` and ${post.files.length - 1} file photo${post.files.length > 2 ? 's' : ''}` : ''}.`, ...service.singleDiscord(id) } : sent
  })
  ipcMain.handle('missions:export', (_event, id: unknown, text: unknown) => (isCampaignId(id) ? service.acceptExport(id, text) : bad))
  // The results from the server's RPT log instead of pasted text (RW_2 0.9.20 writes them there): the newest complete
  // copy for this campaign and the mission in play. The log is only read, line by line, so a large one is fine.
  ipcMain.handle('missions:exportFromRpt', async (event, id: unknown): Promise<MissionResult> => {
    if (!isCampaignId(id)) return bad
    const view = service.view(id)
    if (!view) return bad
    if (view.mission.status !== 'issued' && view.mission.status !== 'results') return { ok: false, message: 'There is no mission in play to take results for.' }
    const local = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Arma 3') : undefined
    const pick = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender)!, {
      title: "Choose the host's RPT log from this session",
      ...(local && existsSync(local) ? { defaultPath: local } : {}),
      filters: [
        { name: 'Arma log', extensions: ['rpt', 'log', 'txt'] },
        { name: 'All files', extensions: ['*'] }
      ],
      properties: ['openFile']
    })
    const file = pick.filePaths[0]
    if (pick.canceled || !file) return { ok: false, message: 'No log was chosen.', canceled: true }
    const reader = new RptExportReader()
    // RW_2's spawn lines for this mission's day, read in the same pass: what it actually put on the ground.
    const spawnReader = new SpawnLineReader(id, view.mission.cycle)
    try {
      const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })
      for await (const line of lines) {
        reader.push(line)
        spawnReader.push(line)
      }
    } catch (e) {
      return { ok: false, message: `That log could not be read: ${(e as Error).message}` }
    }
    const found = pickRptExport(reader, id, view.mission.cycle)
    if (!found.ok) return found
    const spawned = summarizeSpawns(spawnReader.result())
    const spawns = spawned.length > 0 ? { at: new Date().toISOString(), instructions: spawned.map((s) => ({ id: s.instructionId, spawned: s.spawned, remaining: s.remaining, reasons: s.reasons })) } : undefined
    const result = service.acceptExport(id, found.copy.text, new Date(), spawns)
    if (!result.ok) return result
    const what =
      found.copy.source === 'end'
        ? 'written at mission end'
        : found.copy.source === 'admin'
          ? 'written on #rwexport'
          : found.copy.source === 'leave'
            ? 'written when a player left'
            : 'written during play'
    const note = `Read the newest export in ${basename(file)} (copy ${found.copy.n}, ${what}).`
    return { ...result, message: [note, result.message].filter(Boolean).join(' ') }
  })
  ipcMain.handle('missions:close', (_event, id: unknown, debrief: unknown) => (isCampaignId(id) ? service.close(id, debrief) : bad))
  ipcMain.handle('missions:end', (_event, id: unknown, date: unknown) => (isCampaignId(id) ? service.setEndDate(id, date) : bad))
  ipcMain.handle('plan:view', (_event, id: unknown) => (isCampaignId(id) ? service.plan(id) : undefined))
  ipcMain.handle('plan:set', (_event, id: unknown, plan: unknown) => (isCampaignId(id) ? service.setPlan(id, plan) : bad))
  ipcMain.handle('plan:discardDraft', (_event, id: unknown) => (isCampaignId(id) ? service.discardPlanDraft(id) : bad))
  ipcMain.handle('objective:view', (_event, id: unknown) => (isCampaignId(id) ? service.objective(id) : undefined))
  ipcMain.handle('objective:set', (_event, id: unknown, value: unknown) => (isCampaignId(id) ? service.setObjective(id, value) : bad))
  ipcMain.handle('objective:count', (_event, id: unknown, value: unknown) => (isCampaignId(id) && typeof value === 'object' && value !== null ? service.countByHand(id, value as Record<string, unknown>) : bad))
  ipcMain.handle('objective:uncount', (_event, id: unknown, stepId: unknown) => (isCampaignId(id) ? service.uncountByHand(id, stepId) : bad))
  ipcMain.handle('objective:withdrawBefore', (_event, id: unknown, keep: unknown) => (isCampaignId(id) ? service.withdrawUnstaged(id, keep) : bad))
  ipcMain.handle('missions:workingTeam', (_event, id: unknown, team: unknown) => (isCampaignId(id) ? service.setWorkingTeam(id, team) : bad))
  ipcMain.handle('missions:party', (_event, id: unknown, team: unknown, people: unknown, support: unknown) => (isCampaignId(id) ? service.setParty(id, team, people, new Date(), support ?? []) : bad))
  ipcMain.handle('missions:ron', (_event, id: unknown, report: unknown) => (isCampaignId(id) ? service.remainOvernight(id, report) : bad))
  ipcMain.handle('missions:takeCallOut', (_event, id: unknown) => (isCampaignId(id) ? service.takeCallOut(id) : bad))
  ipcMain.handle('missions:followOn', (_event, id: unknown, followOn: unknown) => (isCampaignId(id) ? service.giveFollowOn(id, followOn) : bad))
  ipcMain.handle('missions:notTonight', (_event, id: unknown) => (isCampaignId(id) ? service.notTonight(id) : bad))
  ipcMain.handle('missions:void', (_event, id: unknown, reason: unknown) => (isCampaignId(id) ? service.voidMission(id, reason) : bad))

  ipcMain.handle('missions:folder', async (event, id: unknown, map: unknown): Promise<MissionResult> => {
    if (!isCampaignId(id) || !isWorldName(map)) return bad
    const pick = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender)!, {
      title: `Choose the mission folder for ${map} (the folder that holds mission.sqm)`,
      properties: ['openDirectory']
    })
    const view = service.view(id)
    if (pick.canceled || !pick.filePaths[0]) return view ? { ok: true, ...view } : bad
    return service.setFolder(id, map, pick.filePaths[0])
  })
  return service
}
