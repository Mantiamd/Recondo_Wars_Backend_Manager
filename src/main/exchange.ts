import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import type { ExportCheckResult, ExportExpectationInput, ImportInspectResult } from '../shared/api'
import { checkExport, readExport, summarizeResults } from '../shared/rw2/exportDocument'
import { readImport } from '../shared/rw2/importDocument'
import { error, hasErrors } from '../shared/rw2/issues'

// A pasted export is a few hundred KB at most; anything far larger is not #rwexport text.
const MAX_TEXT = 10 * 1024 * 1024

export function checkExportText(text: unknown, expect?: ExportExpectationInput): ExportCheckResult {
  if (typeof text !== 'string' || text.trim() === '') {
    return { ok: false, issues: [error('Paste the text from the #rwexport window first.')], results: [] }
  }
  if (text.length > MAX_TEXT) return { ok: false, issues: [error('This text is too large to be an export.')], results: [] }

  const trimmed = text.trim()
  const contentHash = createHash('sha256').update(trimmed).digest('hex')
  const { doc, issues } = readExport(trimmed)
  if (!doc) return { ok: false, issues, results: [], contentHash }

  const all = expect ? [...issues, ...checkExport(doc, expect).issues] : issues
  return { ok: !hasErrors(all), issues: all, header: doc.header, results: summarizeResults(doc), contentHash }
}

export async function inspectImportFile(path: string): Promise<ImportInspectResult> {
  const empty = { instructions: [], settingsSections: [] }
  try {
    const text = await readFile(path, 'utf8')
    if (text.length > MAX_TEXT) return { status: 'error', issues: [error('This file is too large to be an import.')], ...empty }
    const { doc, issues } = readImport(text)
    return {
      status: 'ok',
      fileName: basename(path),
      issues,
      header: doc?.header,
      instructions: doc?.instructions.map((i) => ({ type: i.type, id: i.id })) ?? [],
      settingsSections: doc ? [...doc.settings.keys()] : []
    }
  } catch (e) {
    return { status: 'error', issues: [error(`Could not read the file: ${(e as Error).message}`)], ...empty }
  }
}
