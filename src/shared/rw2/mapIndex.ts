import { isWorldName } from '../maps'
import { parseSqf, SqfParseError, type SqfValue } from '../sqf/codec'
import { isPairList, toPairs } from '../sqf/pairs'
import { error, warning, type Issue } from './issues'

// RW_2's Map Index export (RW_fnc_miBundle): a header followed by one section per index the mod built for the
// terrain. Each section is the export of one indexing module and can also be exported as a file of its own, so
// both shapes are read here. The mod is still growing, so this reader is deliberately loose about what a section
// holds: every list of entries is kept whole, and only the parts the app searches by (id, kind, grid, position)
// are picked out.

// Section name in the bundle, by the header type each section's own export carries.
export const SECTION_BY_TYPE: Record<string, string> = {
  roadNetwork: 'roads',
  waterNetwork: 'water',
  buildings: 'buildings',
  fields: 'fields',
  flatAreas: 'flatAreas'
}

// The newest format version of each section this app has been checked against.
export const KNOWN_SECTION_VERSIONS: Record<string, number> = { roads: 1, water: 3, buildings: 1, fields: 1, flatAreas: 3 }
export const KNOWN_SECTIONS = Object.keys(KNOWN_SECTION_VERSIONS)

// [minX, minY, maxX, maxY] in metres. A point has min equal to max.
export type Box = [number, number, number, number]

export interface MapFeature {
  id?: string
  // The entry's kind, type or role, whichever the section uses (junction, TRAIL, home, ...).
  kind?: string
  grid?: string
  box?: Box
  // The whole entry as the mod wrote it, keyed by name.
  data: Record<string, SqfValue>
}

export interface MapList {
  name: string
  features: MapFeature[]
}

export interface MapSection {
  name: string
  formatVersion: number
  // The section's own header: the settings the index was built with (step, radii, road types, ...).
  header: Record<string, SqfValue>
  lists: MapList[]
}

export interface MapIndexDoc {
  map: string
  worldSize: number
  // true for a full Map Index bundle, false for one section exported on its own.
  complete: boolean
  // The RW_2 version that wrote the file (top-level rwVersion, since RW_2 0.9.4), when it says.
  rwVersion?: string
  sections: MapSection[]
}

// What an engine <null> is read as here: RW_2 has written one into an entry when its own export went wrong (a road
// whose trace ended off a node, 2026-11-26). Only the entry that holds one is skipped, never the whole file.
const NIL = '\u0000<null>'
const hasNil = (v: SqfValue): boolean => v === NIL || (Array.isArray(v) && v.some(hasNil))

const isNumber = (v: SqfValue | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const isPoint = (v: SqfValue | undefined): v is SqfValue[] => Array.isArray(v) && isNumber(v[0]) && isNumber(v[1])

function boxOf(data: Record<string, SqfValue>): Box | undefined {
  if (isPoint(data.pos)) return [data.pos[0] as number, data.pos[1] as number, data.pos[0] as number, data.pos[1] as number]
  const points = Array.isArray(data.points) ? data.points.filter(isPoint) : []
  if (points.length === 0) return undefined
  const xs = points.map((p) => p[0] as number)
  const ys = points.map((p) => p[1] as number)
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

function readFeature(entry: SqfValue): MapFeature | undefined {
  if (!isPairList(entry) || entry.length === 0) return undefined
  const data: Record<string, SqfValue> = Object.fromEntries(entry)
  const kind = [data.kind, data.type, data.role].find((v) => typeof v === 'string')
  return {
    id: typeof data.id === 'string' || isNumber(data.id) ? String(data.id) : undefined,
    kind: typeof kind === 'string' ? kind : undefined,
    grid: typeof data.grid === 'string' ? data.grid : undefined,
    box: boxOf(data),
    data
  }
}

function readSection(name: string, value: SqfValue | undefined, issues: Issue[]): MapSection | undefined {
  const pairs = toPairs(value)
  const header = toPairs(pairs?.get('header'))
  if (!pairs || !header) {
    issues.push(error(`The ${name} section is missing its header or is not a list of ["key", value] pairs.`))
    return undefined
  }
  const formatVersion = header.get('formatVersion')
  if (!isNumber(formatVersion)) {
    issues.push(error(`The ${name} section has no format version.`))
    return undefined
  }
  const known = KNOWN_SECTION_VERSIONS[name]
  if (known === undefined) issues.push(warning(`The ${name} section is new to this app. It is stored, but nothing uses it yet.`))
  else if (formatVersion > known) {
    issues.push(warning(`The ${name} section is format version ${formatVersion}; this app was checked against version ${known}. It is stored as written.`))
  }

  const lists: MapList[] = []
  for (const [listName, listValue] of pairs) {
    if (listName === 'header') continue
    if (!Array.isArray(listValue)) {
      issues.push(warning(`${name}.${listName} is not a list and was skipped.`))
      continue
    }
    const whole = listValue.filter((entry) => !hasNil(entry))
    const empty = listValue.length - whole.length
    if (empty > 0) issues.push(warning(`${empty} of ${listValue.length} entries in ${name}.${listName} had an empty value (RW_2 wrote <null>) and were skipped.`))
    const features = whole.map(readFeature).filter((f) => f !== undefined)
    const skipped = whole.length - features.length
    if (skipped > 0) issues.push(warning(`${skipped} of ${listValue.length} entries in ${name}.${listName} could not be read and were skipped.`))
    lists.push({ name: listName, features })
  }
  return { name, formatVersion, header: Object.fromEntries(header), lists }
}

export interface MapIndexResult {
  doc?: MapIndexDoc
  issues: Issue[]
}

// Reads a Map Index bundle or a single section's export. Errors mean nothing can be imported; warnings describe
// parts that were skipped or are newer than this app knows.
export function readMapIndex(text: string): MapIndexResult {
  const issues: Issue[] = []
  let root: SqfValue
  try {
    root = parseSqf(text, { nil: NIL })
  } catch (e) {
    return { issues: [error(e instanceof SqfParseError ? `Not valid SQF array text: ${e.message}` : String(e))] }
  }

  const top = toPairs(root)
  const header = toPairs(top?.get('header'))
  if (!top || !header) return { issues: [error('This is not an RW_2 map export: it has no header section.')] }

  const type = header.get('type')
  const map = header.get('map')
  const worldSize = header.get('worldSize')
  if (!isWorldName(map)) return { issues: [error('The header has no valid map name.')] }
  if (!isNumber(worldSize) || worldSize <= 0) return { issues: [error('The header has no valid world size.')] }

  // One section exported on its own: the whole file is that section.
  if (typeof type === 'string' && SECTION_BY_TYPE[type]) {
    const section = readSection(SECTION_BY_TYPE[type], root, issues)
    return section ? { doc: { map, worldSize, complete: false, sections: [section] }, issues } : { issues }
  }
  if (type !== 'mapIndex') {
    return { issues: [error(`This is not a map export: its header type is ${JSON.stringify(type ?? null)}, not "mapIndex" or one of the map sections.`)] }
  }

  const sections: MapSection[] = []
  for (const [name, value] of top) {
    // Top-level values that are not lists (rwVersion) describe the file, not a section of the map.
    if (name === 'header' || !Array.isArray(value)) continue
    const section = readSection(name, value, issues)
    if (!section) continue
    const sectionMap = section.header.map
    if (typeof sectionMap === 'string' && sectionMap.toLowerCase() !== map.toLowerCase()) {
      issues.push(error(`The ${name} section is for the map ${sectionMap}, but the file is for ${map}.`))
      continue
    }
    sections.push(section)
  }

  const listed = header.get('sections')
  for (const name of Array.isArray(listed) ? listed : []) {
    if (typeof name === 'string' && !top.has(name)) issues.push(error(`The header lists a ${name} section, but the file does not contain it.`))
  }
  for (const name of KNOWN_SECTIONS) {
    if (!top.has(name)) issues.push(warning(`This file has no ${name} section, so the app will know nothing about ${name} on this map.`))
  }
  if (sections.length === 0) issues.push(error('The file contains no readable sections.'))
  const rwVersion = top.get('rwVersion')
  return { doc: { map, worldSize, complete: true, ...(typeof rwVersion === 'string' ? { rwVersion } : {}), sections }, issues }
}
