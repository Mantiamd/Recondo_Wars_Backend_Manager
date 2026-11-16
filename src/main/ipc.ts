import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { CampaignResult, DeleteResult, ExportExpectationInput } from '../shared/api'
import { cleanNewCampaign, deleteConfirmed, isCampaignId } from '../shared/campaign'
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

  ipcMain.handle('campaigns:create', (_event, input: unknown): CampaignResult => {
    const checked = cleanNewCampaign(input)
    if ('problem' in checked) return failure(checked.problem)
    try {
      return { ok: true, campaign: campaigns.create(checked.campaign) }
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
