import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import type { CampaignResult, ExportExpectationInput } from '../shared/api'
import { cleanCampaignName, isCampaignId, MAX_CAMPAIGN_NAME } from '../shared/campaign'
import { isProfileId } from '../shared/profiles'
import { checkExportText, inspectImportFile } from './exchange'
import type { CampaignStore } from './storage/campaignStore'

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

  ipcMain.handle('campaigns:create', (_event, rawName: unknown, profileId: unknown): CampaignResult => {
    const name = cleanCampaignName(rawName)
    if (!name) return failure(`Give the campaign a name of 1 to ${MAX_CAMPAIGN_NAME} characters.`)
    if (!isProfileId(profileId)) return failure('Choose MACV-SOG or SEAL Teams.')
    try {
      return { ok: true, campaign: campaigns.create(name, profileId) }
    } catch (e) {
      return failure(`Could not create the campaign: ${(e as Error).message}`)
    }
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
