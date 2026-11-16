import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import type { ExportExpectationInput } from '../shared/api'
import { checkExportText, inspectImportFile } from './exchange'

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

export function registerIpc(): void {
  ipcMain.handle('app:version', () => app.getVersion())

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
