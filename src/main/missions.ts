import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { MissionResult } from '../shared/api'
import { isCampaignId } from '../shared/campaign'
import { isWorldName } from '../shared/maps'
import { MissionService, type MissionIo } from './missionService'
import type { CampaignStore } from './storage/campaignStore'
import type { MapStore } from './storage/mapStore'
import { WorldStore } from './storage/worldStore'

// The mod itself is never written to, whatever folder or file is picked.
export const insideRw2 =(path: string) => resolve(path).split(sep).some((part) => part.toLowerCase() === 'rw_2')

// The disk side of the manual loop. The only file this app ever writes outside its own data folder is
// rw_import.txt, into a mission folder the user chose or as a file the user picked in a save dialog.
export function missionIo(snapshotDir: string): MissionIo {
  return {
    folderProblem(folder) {
      if (!existsSync(folder) || !statSync(folder).isDirectory()) return 'That mission folder does not exist any more. Choose it again.'
      if (insideRw2(folder)) return 'That folder is inside the RW_2 mod, which this app never writes to. Choose your mission folder.'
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
  ipcMain.handle('missions:export', (_event, id: unknown, text: unknown) => (isCampaignId(id) ? service.acceptExport(id, text) : bad))
  ipcMain.handle('missions:close', (_event, id: unknown, debrief: unknown) => (isCampaignId(id) ? service.close(id, debrief) : bad))
  ipcMain.handle('missions:end', (_event, id: unknown, date: unknown) => (isCampaignId(id) ? service.setEndDate(id, date) : bad))
  ipcMain.handle('missions:workingTeam', (_event, id: unknown, team: unknown) => (isCampaignId(id) ? service.setWorkingTeam(id, team) : bad))
  ipcMain.handle('missions:party', (_event, id: unknown, team: unknown, people: unknown, support: unknown) => (isCampaignId(id) ? service.setParty(id, team, people, new Date(), support ?? []) : bad))
  ipcMain.handle('missions:ron', (_event, id: unknown, report: unknown) => (isCampaignId(id) ? service.remainOvernight(id, report) : bad))
  ipcMain.handle('missions:takeCallOut', (_event, id: unknown) => (isCampaignId(id) ? service.takeCallOut(id) : bad))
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
