import { parseSqf, SqfParseError, writeSqf, type SqfValue } from '../sqf/codec'
import { fromPairs, toPairs, type SqfPairs } from '../sqf/pairs'
import { FORMAT_VERSION, gridInMap, isInstructionType, normalizeGrid, SETTINGS_SECTIONS } from './contract'
import { error, warning, type Issue } from './issues'

// rw_import.txt as the backend models it. The header always carries the current format version; the backend's
// own bookkeeping (package IDs, timestamps) stays in its database, because RW_2 neither needs nor returns it.

export interface ImportHeader {
  campaignId: string
  map: string
  cycle: number
}

export interface Instruction {
  type: string
  id: string
  // Every key except type and id, in the order written.
  params: SqfPairs
}

export interface ImportDocument {
  header: ImportHeader
  state: SqfValue[]
  instructions: Instruction[]
  settings: Map<string, SqfPairs>
}

export function writeImport(doc: ImportDocument): string {
  const value: SqfValue = fromPairs([
    [
      'header',
      fromPairs([
        ['type', 'import'],
        ['campaignId', doc.header.campaignId],
        ['map', doc.header.map],
        ['cycle', doc.header.cycle],
        ['formatVersion', FORMAT_VERSION]
      ])
    ],
    ['state', doc.state],
    [
      'instructions',
      doc.instructions.map((ins) => fromPairs([['type', ins.type], ['id', ins.id], ...ins.params]))
    ],
    ['settings', fromPairs([...doc.settings].map(([section, pairs]) => [section, fromPairs(pairs)]))]
  ])
  return writeSqf(value, { pretty: true }) + '\n'
}

export interface ReadResult<T> {
  doc?: T
  issues: Issue[]
}

// Reads an import file the way RW_fnc_importLoad does, reporting what the mod would refuse or skip.
export function readImport(text: string): ReadResult<ImportDocument> {
  const issues: Issue[] = []
  let root: SqfValue
  try {
    root = parseSqf(text)
  } catch (e) {
    return { issues: [error(e instanceof SqfParseError ? `Not valid SQF array text: ${e.message}` : String(e))] }
  }

  const top = toPairs(root)
  if (!top) return { issues: [error('The file is not a list of ["key", value] sections.')] }

  const header = toPairs(top.get('header'))
  if (!header) return { issues: [error('The header section is missing or malformed.')] }

  if (header.get('type') !== 'import') issues.push(error(`Header type is '${String(header.get('type'))}', expected 'import'.`))
  if (header.get('formatVersion') !== FORMAT_VERSION) {
    issues.push(error(`Format version is '${String(header.get('formatVersion'))}', supported version is ${FORMAT_VERSION}.`))
  }
  const campaignId = header.get('campaignId')
  const map = header.get('map')
  const cycle = header.get('cycle')
  if (typeof campaignId !== 'string') issues.push(error('Header campaignId must be text.'))
  if (typeof map !== 'string') issues.push(error('Header map must be text.'))
  if (typeof cycle !== 'number') issues.push(error('Cycle number is missing.'))

  const rawInstructions = top.get('instructions') ?? []
  const instructions: Instruction[] = []
  if (!Array.isArray(rawInstructions)) {
    issues.push(error('The instructions section is malformed.'))
  } else {
    rawInstructions.forEach((raw, index) => {
      const pairs = toPairs(raw)
      if (!pairs) {
        issues.push(warning(`Instruction ${index + 1} is malformed, so RW_2 skips it.`))
        return
      }
      const { type, id, ...rest } = Object.fromEntries(pairs)
      instructions.push({
        type: typeof type === 'string' ? type : '',
        id: typeof id === 'string' ? id : '',
        params: new Map(Object.entries(rest))
      })
    })
  }

  const settings = new Map<string, SqfPairs>()
  const rawSettings = top.get('settings')
  if (rawSettings !== undefined) {
    const sections = toPairs(rawSettings)
    if (!sections) {
      issues.push(warning('The settings section is malformed, so RW_2 uses the Eden values.'))
    } else {
      for (const [section, value] of sections) {
        const pairs = toPairs(value)
        if (pairs) settings.set(section, pairs)
        else issues.push(warning(`Settings section '${section}' is malformed, so RW_2 uses the Eden values.`))
      }
    }
  }

  const state = top.get('state')
  const doc: ImportDocument = {
    header: {
      campaignId: typeof campaignId === 'string' ? campaignId : '',
      map: typeof map === 'string' ? map : '',
      cycle: typeof cycle === 'number' ? cycle : -1
    },
    state: Array.isArray(state) ? state : [],
    instructions,
    settings
  }
  return { doc, issues: [...issues, ...validateImport(doc)] }
}

export interface ImportExpectations {
  campaignId?: string
  map?: string
  cycle?: number
  // The map's size in metres, to check that grids are on the map.
  worldSize?: number
}

// Checks a document before it is written. Errors are things RW_2 would refuse; warnings are things it would skip
// or that are probably mistakes. Per-key parameter checks come from the Module Registry (not built yet).
export function validateImport(doc: ImportDocument, expect: ImportExpectations = {}): Issue[] {
  const issues: Issue[] = []
  const { header } = doc

  if (header.campaignId === '') issues.push(error('Campaign ID is empty.'))
  if (expect.campaignId !== undefined && header.campaignId !== expect.campaignId) {
    issues.push(error(`Campaign ID is '${header.campaignId}', the campaign is '${expect.campaignId}'.`))
  }
  if (expect.map !== undefined && header.map !== expect.map) {
    issues.push(error(`Map is '${header.map}', the campaign is on '${expect.map}'.`))
  }
  if (expect.cycle !== undefined && header.cycle !== expect.cycle) {
    issues.push(error(`Cycle is ${header.cycle}, expected ${expect.cycle}.`))
  }

  const seen = new Set<string>()
  doc.instructions.forEach((ins, index) => {
    const label = ins.id ? `Instruction '${ins.id}'` : `Instruction ${index + 1}`
    if (!isInstructionType(ins.type)) {
      issues.push(warning(`${label} has type '${ins.type}', which RW_2 does not support, so it would be skipped.`))
    }
    const id = ins.id.trim()
    if (id === '') {
      issues.push(error(`${label} has no id, so RW_2 skips it.`))
    } else if (seen.has(id)) {
      // Every result shares one table in RW_2, so the second one would be refused.
      issues.push(error(`ID '${id}' is used more than once; IDs must be unique across all instructions.`))
    }
    seen.add(id)

    // Only "grid" has one fixed shape for every type. Other grid-like keys vary by type (Convoy's startGrid takes
    // "edge" or [grid, marker]), so they are left to the Module Registry.
    const grid = ins.params.get('grid')
    if (grid !== undefined) {
      if (typeof grid !== 'string' || !normalizeGrid(grid)) {
        issues.push(error(`${label} grid must be an 8-digit grid as text, such as "04521873".`))
      } else if (expect.worldSize !== undefined && !gridInMap(grid, expect.worldSize)) {
        issues.push(error(`${label} grid '${grid}' is outside the map.`))
      }
    }
  })

  for (const section of doc.settings.keys()) {
    if (!(SETTINGS_SECTIONS as readonly string[]).includes(section)) {
      issues.push(warning(`Settings section '${section}' is not read by any RW_2 module.`))
    }
  }

  return issues
}
