import type { ResultSummary } from './rw2/exportDocument'
import type { Issue } from './rw2/issues'

// The only surface the renderer has into the main process (exposed as window.rwbm by the preload script).

export interface ExportExpectationInput {
  campaignId: string
  map: string
  cycle: number
  instructionIds?: string[]
}

export interface ExportCheckResult {
  ok: boolean
  issues: Issue[]
  header?: { campaignId: string; map: string; cycle: number; formatVersion: number }
  results: ResultSummary[]
  // SHA-256 of the pasted text without surrounding whitespace; identical pastes share it.
  contentHash?: string
}

export interface ImportInspectResult {
  status: 'ok' | 'cancelled' | 'error'
  fileName?: string
  issues: Issue[]
  header?: { campaignId: string; map: string; cycle: number }
  instructions: { type: string; id: string }[]
  settingsSections: string[]
}

export interface RwbmApi {
  appVersion: () => Promise<string>
  checkExport: (text: string, expect?: ExportExpectationInput) => Promise<ExportCheckResult>
  // Opens a file picker and validates an rw_import.txt. Only reads the file.
  inspectImportFile: () => Promise<ImportInspectResult>
}
