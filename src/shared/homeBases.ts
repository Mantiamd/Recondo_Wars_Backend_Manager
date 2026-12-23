import { normalizeGrid } from './rw2/contract'
import { readExport, type ExportDocument } from './rw2/exportDocument'
import { systemFor } from './rw2/registry'
import { parseSqf, type SqfValue } from './sqf/codec'
import rulesData from './rules.json'
import { theaterOfMap, type Change, type FieldValue, type WorldEvent, type WorldState } from './world'

// The players' bases. The user builds the base mission in Arma's editor: playable slots, vehicles, and RW_2's Home
// Base module at the main base and at each outpost. An #rwexport from that mission (no import loaded) carries one
// `homeBase` row per module (RW_2 0.9.1), and the app keeps each as a BLUFOR world entity of kind `base`, with the
// module's ID as its `instructionId` so a later export of the same mission updates it. Every mission's results carry
// the same rows, so they keep the bases up to date by themselves (`baseChangesFromResults`).
//
// No enemy system is placed near a base: the rule `clear-of-home-bases` in rules.json holds the distance and the
// systems it does not cover (civilians, ambience, the mod's facilities). The mission planner is told so, the app
// moves or drops what it drafts inside one (`draftToMission`), refuses an enemy entity proposed there
// (`checkProposal`, `checkSetup`), and the mission check flags anything inside one (`ruleIssues`).
//
// The bases belong to the players' side, so they never reach the enemy commander's view.

export interface HomeBase {
  // The module's ID: its HomeBaseId, or its grid when it had none.
  id: string
  grid: string
  hasIntelTurnIn: boolean
}

interface ClearRule {
  minMetres: number
  exceptSystems: string[]
  exceptCategories: string[]
  // Settings that say how far out from its grid a system puts men (patrols round a site, a booby-trap area): the
  // largest is added to the distance its grid must keep.
  spreadSettings: string[]
  // Routes (convoy, boat route, supply line) that may pass a base: measured only where they start and stop.
  passBySystems: string[]
}

const RULE = (rulesData.rules as { id: string; text: string; enforce?: { clearOfBases?: ClearRule } }[]).find((r) => r.enforce?.clearOfBases)
export const BASE_CLEARANCE: ClearRule = RULE?.enforce?.clearOfBases ?? { minMetres: 500, exceptSystems: [], exceptCategories: [], spreadSettings: [], passBySystems: [] }

// The Home Bases one export reports.
export function homeBasesIn(doc: ExportDocument): HomeBase[] {
  const bases: HomeBase[] = []
  for (const [id, fields] of doc.results) {
    if (fields.get('type') !== 'homeBase') continue
    const grid = normalizeGrid(String(fields.get('grid') ?? ''))
    if (grid) bases.push({ id, grid, hasIntelTurnIn: fields.get('hasIntelTurnIn') === true })
  }
  return bases
}

// The base mission's export, pasted: its map (spelled as the campaign spells it) and the bases on it.
export function readHomeBases(text: string, maps: readonly string[]): { map: string; bases: HomeBase[] } | { problem: string } {
  if (text.trim() === '') return { problem: 'Paste the text from #rwexport first.' }
  const read = readExport(text)
  const fatal = read.issues.find((i) => i.level === 'error')
  if (!read.doc || fatal) return { problem: fatal?.message ?? 'This is not #rwexport text.' }
  const map = maps.find((m) => m.toLowerCase() === read.doc!.header.map.toLowerCase())
  if (!map) return { problem: `This export is from the map '${read.doc.header.map}', which is not one of ${maps.length === 1 ? 'this mission’s map' : 'the campaign’s maps'} (${maps.join(', ')}).` }
  const bases = homeBasesIn(read.doc)
  if (bases.length === 0) return { problem: 'This export has no Home Base in it. Place RW_2’s Home Base module at your base (RW_2 0.9.1 or later reports it) and export again.' }
  return { map, bases }
}

const sameMap = (a: FieldValue | undefined, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase()
const isBase = (values: Record<string, FieldValue>) => values.side === 'blufor' && values.kind === 'base'

// A base's name from its module: the ID the user gave it, or "Home Base" and its grid.
export function baseName(base: HomeBase): string {
  return normalizeGrid(base.id) ? `Home Base ${base.grid}` : base.id.replace(/_/g, ' ').trim().slice(0, 80) || `Home Base ${base.grid}`
}

// The changes that bring the campaign's bases on one map into line with an export: a new base is added, one that
// moved is moved, and one no longer in the mission is marked withdrawn. Bases typed in by hand (no instructionId)
// are left alone, and a name the user changed is kept.
export function homeBaseChanges(state: WorldState, map: string, bases: HomeBase[]): Change[] {
  const theater = theaterOfMap(state, map)?.id ?? state.theater[0]?.id ?? null
  const kept = state.entity.filter((e) => isBase(e.values) && sameMap(e.values.map, map) && typeof e.values.instructionId === 'string' && e.values.instructionId !== '')
  const changes: Change[] = []
  for (const base of bases) {
    const had = kept.find((e) => e.values.instructionId === base.id)
    // Seen by the players (the Operations Map, the boards), so in their own words.
    const description = base.hasIntelTurnIn ? 'Captured intelligence is turned in here.' : ''
    if (!had) {
      changes.push({ op: 'create', table: 'entity', values: { name: baseName(base), kind: 'base', side: 'blufor', theater, map, grid: base.grid, status: 'active', instructionId: base.id, description } })
    } else if (had.values.grid !== base.grid || had.values.status === 'withdrawn' || had.values.status === 'destroyed') {
      changes.push({ op: 'update', table: 'entity', id: had.id, values: { grid: base.grid, status: 'active' } })
    }
  }
  for (const gone of kept.filter((e) => !bases.some((b) => b.id === e.values.instructionId) && e.values.status !== 'withdrawn')) {
    changes.push({ op: 'update', table: 'entity', id: gone.id, values: { status: 'withdrawn' } })
  }
  return changes
}

// How near a base typed in by hand a Home Base module must stand to be the same base, in metres.
const SAME_BASE = 150

// The same, from the results of a mission that was played. Nobody asked for the bases here, so it does less than a
// pasted base export does:
// - results with no Home Base in them change nothing (an older RW_2, or a mission without the module);
// - a base a person or a job marked destroyed or withdrawn stays so; only one the app itself withdrew comes back;
// - a module standing on a base typed in by hand is that base, and is not added beside it;
// - with several teams, whose mission files may differ, one team's results never withdraw a base.
export function baseChangesFromResults(state: WorldState, events: () => readonly Pick<WorldEvent, 'table' | 'recordId' | 'actor' | 'before' | 'after'>[], map: string, bases: HomeBase[], severalTeams: boolean): Change[] {
  if (bases.length === 0) return []
  const byHand = state.entity.filter((e) => isBase(e.values) && sameMap(e.values.map, map) && !e.values.instructionId && typeof e.values.grid === 'string')
  const typedAt = byHand.map((e) => ({ name: '', grid: String(e.values.grid), metres: SAME_BASE })).filter((z) => normalizeGrid(z.grid))
  const withdrawnByApp = (id: number) => events().filter((e) => e.table === 'entity' && e.recordId === id && e.before?.status !== e.after?.status).at(-1)?.actor === 'app'
  return homeBaseChanges(state, map, bases).filter((c) => {
    if (c.op === 'create') return !insideBase(String(c.values.grid), typedAt)
    if (c.op !== 'update') return false
    const status = state.entity.find((e) => e.id === c.id)?.values.status
    if (c.values.status === 'withdrawn') return !severalTeams && status !== 'destroyed'
    return (status !== 'destroyed' && status !== 'withdrawn') || (status === 'withdrawn' && withdrawnByApp(c.id))
  })
}

// What the bases' changes come to, for the person who gave the results.
export function baseNews(changes: readonly Change[]): string {
  const added = changes.filter((c) => c.op === 'create').length
  const gone = changes.filter((c) => c.op === 'update' && c.values.status === 'withdrawn').length
  const moved = changes.length - added - gone
  const parts = [added && `${added} added`, moved && `${moved} moved or back in use`, gone && `${gone} withdrawn`].filter(Boolean)
  return parts.length === 0 ? '' : `Home bases brought up to date from these results: ${parts.join(', ')}.`
}

// A pasted export, read and turned into the changes to make. Used by the main process and the browser preview alike.
export function takeHomeBases(text: string, maps: readonly string[], state: WorldState): { map: string; bases: HomeBase[]; changes: Change[] } | { problem: string } {
  const read = readHomeBases(text, maps)
  if ('problem' in read) return read
  return { ...read, changes: homeBaseChanges(state, read.map, read.bases) }
}

// --- Keeping the enemy away -----------------------------------------------------------------------------------------

export interface BaseZone {
  name: string
  grid: string
  metres: number
}

type Point = [number, number]
const pointOf = (grid: string): Point | undefined => {
  const g = normalizeGrid(grid)
  return g ? [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4)) * 10 + 5] : undefined
}
const toGrid = (p: Point): string =>
  `${String(Math.max(0, Math.min(9999, Math.floor(p[0] / 10)))).padStart(4, '0')}${String(Math.max(0, Math.min(9999, Math.floor(p[1] / 10)))).padStart(4, '0')}`

// The players' bases on a map that the enemy keeps away from: every BLUFOR base standing there with a grid. A
// campaign of one map counts a base that names no map.
export function baseZones(state: WorldState, map: string, mapCount = 1): BaseZone[] {
  return state.entity
    .filter((e) => isBase(e.values) && e.values.status !== 'destroyed' && e.values.status !== 'withdrawn')
    .filter((e) => sameMap(e.values.map, map) || (mapCount <= 1 && (e.values.map ?? '') === ''))
    .filter((e) => typeof e.values.grid === 'string' && normalizeGrid(e.values.grid) !== undefined)
    .map((e) => ({ name: String(e.values.name), grid: normalizeGrid(String(e.values.grid))!, metres: BASE_CLEARANCE.minMetres }))
}

// The base a grid lies inside, with how far from it the grid is.
export function insideBase(grid: string, zones: readonly BaseZone[]): { zone: BaseZone; metres: number } | undefined {
  const at = pointOf(grid)
  if (!at) return undefined
  let found: { zone: BaseZone; metres: number } | undefined
  for (const zone of zones) {
    const centre = pointOf(zone.grid)!
    const metres = Math.round(Math.hypot(at[0] - centre[0], at[1] - centre[1]))
    if (metres < zone.metres && (!found || metres < found.metres)) found = { zone, metres }
  }
  return found
}

// How far out from its grid an instruction puts men: the largest of the rule's spread settings, as set on it or the
// mod's default.
export function spreadOf(i: { type: string; overrides?: Record<string, unknown> }): number {
  const system = systemFor('instruction', i.type)
  let most = 0
  for (const key of BASE_CLEARANCE.spreadSettings) {
    const value = i.overrides?.[key] ?? system?.settings.find((s) => s.key === key)?.default
    if (typeof value === 'number' && Number.isFinite(value)) most = Math.max(most, value)
  }
  return most
}

// The grid moved out of every base it lies in, to the edge plus `radius` (how far the site reaches) and a little
// room: straight out if that stays on the map (worldSize, when known), else round the base the shortest way. A grid
// outside every base is returned as it is; undefined when no spot on the map will do.
export function outOfBases(grid: string, zones: readonly BaseZone[], radius = 0, worldSize?: number): string | undefined {
  const start = pointOf(grid)
  if (!start) return grid
  const onMap = (p: Point) => worldSize === undefined || (p[0] >= 0 && p[1] >= 0 && p[0] <= worldSize && p[1] <= worldSize)
  const gap = (p: Point, z: BaseZone) => {
    const c = pointOf(z.grid)!
    return Math.hypot(p[0] - c[0], p[1] - c[1]) - (z.metres + radius)
  }
  const inside = zones.find((z) => gap(start, z) < 0)
  if (!inside) return grid
  const c = pointOf(inside.grid)!
  const away = Math.hypot(start[0] - c[0], start[1] - c[1])
  // Straight on top of the base: out to the east.
  const angle = away < 1 ? 0 : Math.atan2(start[1] - c[1], start[0] - c[0])
  const reach = inside.metres + radius + 20
  for (let step = 0; step <= 12; step++) {
    for (const sign of step === 0 ? [1] : [1, -1]) {
      const a = angle + sign * step * (Math.PI / 12)
      const p: Point = [c[0] + Math.cos(a) * reach, c[1] + Math.sin(a) * reach]
      if (onMap(p) && zones.every((z) => gap(p, z) >= 0)) return toGrid(p)
    }
  }
  return undefined
}

// Whether the rule covers this instruction: it does not cover civilians, ambience, the mod's own facilities, or a
// Generic Composition (scenery: no troops, nothing that fights).
export function keptFromBases(i: { type: string; scenery?: boolean }): boolean {
  if (i.scenery) return false
  if (BASE_CLEARANCE.exceptSystems.includes(i.type)) return false
  const category = systemFor('instruction', i.type)?.category
  return !(category && BASE_CLEARANCE.exceptCategories.includes(category))
}

function gridsIn(value: SqfValue | undefined, out: string[]): void {
  if (typeof value === 'string') {
    const g = normalizeGrid(value)
    if (g) out.push(g)
  } else if (Array.isArray(value)) for (const v of value) gridsIn(v, out)
}

const readField = (text: string | undefined): SqfValue | undefined => {
  if (!text?.trim()) return undefined
  try {
    return parseSqf(text)
  } catch {
    // A field that cannot be read is flagged by the mission check's own field checks.
    return undefined
  }
}

// A Logistics Route's stops (a stash or a drop, at its grid) and where each leg sets out (its from): where its boats,
// trucks and porters appear or wait. Never a leg's waypoints or where it hands over at the end.
function stageStops(value: SqfValue | undefined, out: string[]): void {
  if (!Array.isArray(value)) return
  for (const stage of value) {
    if (!Array.isArray(stage)) continue
    for (const pair of stage) {
      if (Array.isArray(pair) && (pair[0] === 'grid' || pair[0] === 'from')) gridsIn(pair[1], out)
    }
  }
}

// Every grid where an instruction puts something or starts it. A target grid is left out on purpose: a mortar may
// shell a base from outside it. A route (the rule's passBySystems) may pass a base, so only where it starts and
// stops counts: its start, or its own grid when it has a start left empty (RW_2 then starts it nearest the module).
export function gridsOf(i: { type: string; grid: string; extra?: Record<string, string>; overrides?: Record<string, unknown> }): string[] {
  const out: string[] = []
  const start = i.overrides?.startGrid
  if (typeof start === 'string') gridsIn(start, out)
  if (BASE_CLEARANCE.passBySystems.includes(i.type)) {
    const hasStart = systemFor('instruction', i.type)?.settings.some((s) => s.key === 'startGrid') ?? false
    if (hasStart && (typeof start !== 'string' || start.trim() === '') && i.grid) gridsIn(i.grid, out)
    stageStops(readField(i.extra?.stages), out)
  } else {
    if (i.grid) gridsIn(i.grid, out)
    gridsIn(readField(i.extra?.sites), out)
  }
  return [...new Set(out)]
}

// Where an instruction comes inside a base, in plain words; undefined when it keeps clear or is not covered.
export function baseProblem(i: { type: string; scenery?: boolean; grid: string; extra?: Record<string, string>; overrides?: Record<string, unknown> }, zones: readonly BaseZone[]): string | undefined {
  if (zones.length === 0 || !keptFromBases(i)) return undefined
  // Its own grid keeps the distance plus how far out it puts men; the other places it holds, the distance.
  const spread = BASE_CLEARANCE.passBySystems.includes(i.type) ? 0 : spreadOf(i)
  const main = normalizeGrid(i.grid)
  if (main && spread > 0) {
    const hit = insideBase(main, zones.map((z) => ({ ...z, metres: z.metres + spread })))
    if (hit) return `${main} is ${hit.metres} m from ${hit.zone.name}; with its men up to ${spread} m out, that comes inside the ${hit.zone.metres - spread} m kept clear around it`
  }
  for (const grid of gridsOf(i)) {
    const hit = insideBase(grid, zones)
    if (hit) return `${grid} is ${hit.metres} m from ${hit.zone.name}, inside the ${hit.zone.metres} m kept clear around it`
  }
  return undefined
}

// Why an enemy entity may not stand where it is proposed: inside one of the players' bases.
export function entityBaseProblem(values: Record<string, unknown>, state: WorldState, mapCount: number): string | undefined {
  if (values.side !== 'opfor' || typeof values.grid !== 'string' || typeof values.map !== 'string') return undefined
  const hit = insideBase(values.grid, baseZones(state, values.map, mapCount))
  return hit ? `It puts the enemy ${hit.metres} m from ${hit.zone.name}, a base of the players; nothing of the enemy stands within ${hit.zone.metres} m of one.` : undefined
}
