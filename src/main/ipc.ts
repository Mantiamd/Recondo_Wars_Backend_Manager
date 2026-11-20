import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { AssetsResult, CampaignResult, DeleteResult, ExportExpectationInput, WorldResult, WorldView } from '../shared/api'
import type { Change } from '../shared/world'
import { cleanCampaignAssets } from '../shared/assets/campaign'
import { cleanNewCampaign, deleteConfirmed, isCampaignId } from '../shared/campaign'
import { checkExportText, inspectImportFile } from './exchange'
import { briefingApi } from '../shared/briefingService'
import { BriefingStore } from './storage/briefingStore'
import type { CampaignStore } from './storage/campaignStore'
import { WorldStore } from './storage/worldStore'

function isExpectation(v: unknown): v is ExportExpectationInput {
  if (typeof v !== 'object' || v === null) return false
  const e = v as Record<string, unknown>
  return (
    typeof e.campaignId === 'string' &&
    typeof e.map === 'string' &&
    typeof e.cycle === 'number' &&
    (e.instructionIds === undefined || (Array.isArray(e.instructionIds) && e.instructionIds.every((id) => typeof id === 'string')))
  )
}

const failure = (message: string): CampaignResult => ({ ok: false, message })

export function registerIpc(campaigns: CampaignStore): void {
  ipcMain.handle('app:version', () => app.getVersion())

  ipcMain.handle('campaigns:list', () => campaigns.list())

  ipcMain.handle('campaigns:create', (_event, input: unknown): CampaignResult => {
    const checked = cleanNewCampaign(input)
    if ('problem' in checked) return failure(checked.problem)
    try {
      return { ok: true, campaign: campaigns.create(checked.campaign) }
    } catch (e) {
      return failure(`Could not create the campaign: ${(e as Error).message}`)
    }
  })

  ipcMain.handle('campaigns:assets', (_event, id: unknown) => (isCampaignId(id) ? campaigns.assets(id) : undefined))

  ipcMain.handle('campaigns:setAssets', (_event, id: unknown, assets: unknown): AssetsResult => {
    const campaign = isCampaignId(id) ? campaigns.get(id) : undefined
    if (!campaign) return { ok: false, message: 'That campaign was not found.' }
    const checked = cleanCampaignAssets(assets, campaign.aggressorId)
    if ('problem' in checked) return { ok: false, message: checked.problem }
    try {
      return { ok: true, assets: campaigns.setAssets(campaign.id, checked.assets)! }
    } catch (e) {
      return { ok: false, message: `Could not save the assets: ${(e as Error).message}` }
    }
  })

  // The campaign's world. Every write goes through the change service and is recorded as made by a person.
  const world = new WorldStore(campaigns)
  const asReason = (reason: unknown) => (typeof reason === 'string' ? reason : '')

  ipcMain.handle('world:state', (_event, id: unknown): WorldView | undefined => {
    if (!isCampaignId(id)) return undefined
    const state = world.state(id)
    return state && { state, events: world.events(id) }
  })

  ipcMain.handle('world:apply', (_event, id: unknown, change: unknown, reason: unknown): WorldResult => {
    if (!isCampaignId(id) || typeof change !== 'object' || change === null) return { ok: false, message: 'That change could not be read.' }
    const result = world.apply(id, change as Change, { actor: 'human', reason: asReason(reason) })
    return result.ok ? { ok: true, state: result.state, events: world.events(id) } : result
  })

  ipcMain.handle('world:correct', (_event, id: unknown, eventId: unknown, reason: unknown): WorldResult => {
    if (!isCampaignId(id) || typeof eventId !== 'number') return { ok: false, message: 'That event could not be found.' }
    const result = world.correct(id, eventId, { actor: 'human', reason: asReason(reason) })
    return result.ok ? { ok: true, state: result.state, events: world.events(id) } : result
  })

  ipcMain.handle('campaigns:open', (_event, id: unknown): CampaignResult => {
    if (!isCampaignId(id)) return failure('That is not a campaign ID.')
    try {
      const campaign = campaigns.markOpened(id)
      return campaign ? { ok: true, campaign } : failure(`Campaign ${id} was not found.`)
    } catch (e) {
      return failure(`Could not open the campaign: ${(e as Error).message}`)
    }
  })

  ipcMain.handle('campaigns:delete', async (_event, id: unknown, confirmName: unknown): Promise<DeleteResult> => {
    if (!isCampaignId(id)) return { ok: false, message: 'That is not a campaign ID.' }
    const campaign = campaigns.get(id)
    const file = campaigns.fileFor(id)
    if (!campaign || !file) return { ok: false, message: `Campaign ${id} was not found.` }
    // Checked here as well as in the window, so nothing can delete a campaign without its name.
    if (!deleteConfirmed(campaign.name, confirmName)) return { ok: false, message: 'The name typed does not match the campaign.' }
    try {
      // Recycle Bin, not a permanent delete, so a mistake can be undone from Windows.
      await shell.trashItem(file)
      return { ok: true }
    } catch (e) {
      return { ok: false, message: `Could not move the campaign to the Recycle Bin: ${(e as Error).message}` }
    }
  })

  // Briefing officer: every argument is checked in briefingApi, since anything can arrive over IPC.
  const store = new BriefingStore(campaigns)
  const briefing = briefingApi({
    campaign: (id) => campaigns.get(id),
    get: (id) => store.get(id),
    addReport: (id, report) => store.addReport(id, report),
    addMission: (id, item) => store.addMission(id, item),
    updateMission: (id, itemId, change) => store.updateMission(id, itemId, change),
    remove: (id, kind, itemId) => store.remove(id, kind, itemId)
  })
  ipcMain.handle('briefing:get', (_e, id) => briefing.getBriefing(id))
  ipcMain.handle('briefing:addReport', (_e, id, report) => briefing.addIntelReport(id, report))
  ipcMain.handle('briefing:addMission', (_e, id, item) => briefing.addMissionItem(id, item))
  ipcMain.handle('briefing:respond', (_e, id, itemId, status, note) => briefing.respondToMission(id, itemId, status, note))
  ipcMain.handle('briefing:remove', (_e, id, kind, itemId) => briefing.removeBriefingItem(id, kind, itemId))

  ipcMain.handle('exchange:checkExport', (_event, text: unknown, expect: unknown) =>
    checkExportText(text, isExpectation(expect) ? expect : undefined)
  )

  ipcMain.handle('exchange:inspectImportFile', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const pick = await dialog.showOpenDialog(win!, {
      title: 'Inspect an rw_import.txt (read only)',
      filters: [{ name: 'RW_2 import', extensions: ['txt'] }],
      properties: ['openFile']
    })
    if (pick.canceled || !pick.filePaths[0]) return { status: 'cancelled', issues: [], instructions: [], settingsSections: [] }
    return inspectImportFile(pick.filePaths[0])
  })
}
