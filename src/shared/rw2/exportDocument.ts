import { parseSqf, SqfParseError, type SqfValue } from '../sqf/codec'
import { toPairs, type SqfPairs } from '../sqf/pairs'
import { FIXED_RESULT_IDS, FORMAT_VERSION } from './contract'
import type { ReadResult } from './importDocument'
import { error, warning, type Issue } from './issues'

// The text an admin copies from RW_2's #rwexport dialog. RW_2's export carries no package ID or timestamp, so
// the backend identifies it by its header, by matching result IDs to the import it wrote, and by content hash.

export interface ExportHeader {
  campaignId: string
  map: string
  // -1 when the mission loaded no import.
  cycle: number
  formatVersion: number
}

export interface ExportDocument {
  header: ExportHeader
  // Result ID -> that system's result fields.
  results: Map<string, SqfPairs>
}

export function readExport(text: string): ReadResult<ExportDocument> {
  const issues: Issue[] = []
  let root: SqfValue
  try {
    root = parseSqf(text.trim())
  } catch (e) {
    return {
      issues: [error(e instanceof SqfParseError ? `This is not complete #rwexport text: ${e.message}` : String(e))]
    }
  }

  const top = toPairs(root)
  const header = toPairs(top?.get('header'))
  if (!top || !header) return { issues: [error('This does not look like #rwexport text: no header section.')] }

  if (header.get('type') !== 'export') {
    return { issues: [error(`Header type is '${String(header.get('type'))}', expected 'export'.`)] }
  }

  const formatVersion = header.get('formatVersion')
  if (formatVersion !== FORMAT_VERSION) {
    issues.push(error(`Format version is '${String(formatVersion)}', this app supports ${FORMAT_VERSION}.`))
  }

  const results = new Map<string, SqfPairs>()
  const rawResults = top.get('results') ?? []
  if (!Array.isArray(rawResults)) {
    issues.push(error('The results section is malformed.'))
  } else {
    rawResults.forEach((entry, index) => {
      const id = Array.isArray(entry) ? entry[0] : undefined
      const fields = Array.isArray(entry) && entry.length === 2 ? toPairs(entry[1]) : undefined
      if (typeof id !== 'string' || !fields) {
        issues.push(warning(`Result ${index + 1} is malformed and was ignored.`))
        return
      }
      results.set(id, fields)
    })
  }

  const str = (v: SqfValue | undefined): string => (typeof v === 'string' ? v : '')
  const cycle = header.get('cycle')
  const doc: ExportDocument = {
    header: {
      campaignId: str(header.get('campaignId')),
      map: str(header.get('map')),
      cycle: typeof cycle === 'number' ? cycle : -1,
      formatVersion: typeof formatVersion === 'number' ? formatVersion : -1
    },
    results
  }
  return { doc, issues }
}

export interface ExportExpectations {
  campaignId: string
  map: string
  // The cycle that was delivered to the mission and is now in play.
  cycle: number
  // IDs of the instructions in that cycle's import.
  instructionIds?: readonly string[]
}

export interface ExportCheck {
  issues: Issue[]
  // Result IDs that belong to that cycle's import (or a fixed ID).
  matched: string[]
  // Result IDs the import never asked for.
  unexpected: string[]
}

// The rows of modules the players place in Eden themselves, never in an import.
const PLAYERS_OWN = new Set(['homeBase', 'intelTurnIn'])

export function checkExport(doc: ExportDocument, expect: ExportExpectations): ExportCheck {
  const issues: Issue[] = []
  const { header } = doc

  if (header.campaignId !== expect.campaignId) {
    issues.push(error(`This export is from campaign '${header.campaignId}', not '${expect.campaignId}'.`))
  }
  if (header.map !== expect.map) issues.push(error(`This export is from map '${header.map}', not '${expect.map}'.`))
  if (header.cycle === -1) {
    issues.push(error('The mission loaded no rw_import.txt (cycle -1), so these results belong to no cycle.'))
  } else if (header.cycle !== expect.cycle) {
    issues.push(error(`This export is from cycle ${header.cycle}, but cycle ${expect.cycle} is in play.`))
  }

  const fixed = new Set<string>(FIXED_RESULT_IDS)
  const known = new Set(expect.instructionIds ?? [])
  const matched: string[] = []
  const unexpected: string[] = []
  for (const [id, fields] of doc.results) {
    // The players' own Home Base modules and Intel Turn-Ins (placed in the editor, never sent by the app) report on
    // every export. A turn-in not attached to a base has a row of its own (RW_fnc_itReport).
    if (!known.has(id) && PLAYERS_OWN.has(String(fields.get('type')))) continue
    if (fixed.has(id) || known.has(id)) matched.push(id)
    else unexpected.push(id)
  }

  if (expect.instructionIds && unexpected.length > 0) {
    const instructionMatches = matched.filter((id) => !fixed.has(id)).length
    if (instructionMatches === 0 && known.size > 0) {
      // Same cycle number but none of our IDs: the mission most likely loaded a different rw_import.txt.
      issues.push(error(`None of the result IDs match the import written for cycle ${expect.cycle}; the mission probably loaded a different file.`))
    } else {
      issues.push(warning(`${unexpected.length} result ID(s) were not in the import: ${unexpected.join(', ')}.`))
    }
  }

  return { issues, matched, unexpected }
}

export interface ResultSummary {
  id: string
  type: string
  status?: string
  kia?: number
  enemyKilled?: number
}

export function summarizeResults(doc: ExportDocument): ResultSummary[] {
  return [...doc.results].map(([id, fields]) => {
    const num = (key: string): number | undefined => {
      const v = fields.get(key)
      return typeof v === 'number' ? v : undefined
    }
    const status = fields.get('status')
    return {
      id,
      type: String(fields.get('type') ?? ''),
      status: typeof status === 'string' ? status : undefined,
      kia: num('kia'),
      enemyKilled: num('enemyKilled')
    }
  })
}
