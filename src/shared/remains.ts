import { normalizeGrid } from './rw2/contract'
import type { ExportDocument } from './rw2/exportDocument'
import { systemFor } from './rw2/registry'
import { parseSqf, writeSqf, type SqfValue } from './sqf/codec'

// The players' fallen left in the field (docs/REMAINS_PROPOSAL.md, the user's choices of 11 December 2026; RW_2 side
// asked for in docs/RW2_REMAINS_REQUEST.md). A body bag or a dead player's body left outside every Home Base's area
// stays where it lay for the rest of the campaign, put back in every session on that map, until a team carries it
// into a Home Base's area. RW_2 reports them under the fixed result `remains` (rows still in the field, and `removed`:
// recovered or gone this session) and takes the ones in the field back in the `remains` settings section, each row
// exactly as it was reported.
//
// This store is the truth, the game's own rows. It names no one (RW_2 does not know who the dead man was; the team
// says so on Home's Debrief: `fallen` below). The rows, and the grids in them, go to the game master's AI jobs only:
// never to a player view, a board, the order, the staff or the enemy commander, and no world entity is made from
// them, since a BLUFOR entity at the true grid would show on the Operations Map. The players see the remains only
// where the team said they were (user's choice 4).

export const REMAINS_RESULT_ID = 'remains'
export const REMAINS_SECTION = 'remains'
export const REMAINS_KEY = 'remains'
export const REMAINS_SETTING = 'remains'
// The most sent back on one map: the ones longest in the field first (user's choice 11).
export const REMAINS_PER_MAP = 10
const MAX_KEPT = 300
const MAX_ROW_TEXT = 20000
const MAX_TEXT = 120

export type RemainsKind = 'body' | 'bag'
export type RemainsGone = 'recovered' | 'gone'

export interface KeptRemains {
  id: string
  map: string
  kind: RemainsKind
  // ATL metres on the map.
  pos: [number, number, number]
  // The row as RW_2 reported it last (SQF text), sent back untouched while the remains are in the field.
  row: string
  // The cycle whose export first reported it, and when that export was taken (ISO): the sessions it has lain in the
  // field are the mission days issued since (counted, never stored).
  firstCycle: number
  firstAt: string
  // The cycle whose export reported it last.
  cycle: number
  removed?: { how: RemainsGone; base: string; date: string; time: string; cycle: number }
}

// Who the team said it left behind (the team's word, never the game's): kept beside the game's rows.
export interface Fallen {
  person: number
  map: string
  // The first cycle of the mission he fell on.
  mission: number
  // The grid the team gave, "" when it gave none.
  grid: string
  // When the team said so (ISO).
  at: string
  // The first cycle of the mission that brought him home.
  recovered?: { mission: number; at: string }
  // The spot report filed at the team's grid (a knowledge record), superseded when he is brought home.
  belief?: number
}

export interface RemainsStore {
  remains: KeptRemains[]
  fallen: Fallen[]
}

export const emptyRemains = (): RemainsStore => ({ remains: [], fallen: [] })

// --- Reading an export -------------------------------------------------------------------------------------------

interface ReportedRow {
  id: string
  kind: RemainsKind
  pos: [number, number, number]
  fields: Map<string, SqfValue>
  raw: SqfValue
}

export interface RemainsReport {
  inField: ReportedRow[]
  removed: (ReportedRow & { how: RemainsGone; base: string; date: string; time: string })[]
}

const pairsOf = (row: SqfValue): Map<string, SqfValue> | undefined => {
  if (!Array.isArray(row)) return undefined
  const out = new Map<string, SqfValue>()
  for (const pair of row) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') return undefined
    out.set(pair[0], pair[1]!)
  }
  return out
}

const text = (v: SqfValue | undefined): string => (typeof v === 'string' ? v.trim().slice(0, MAX_TEXT) : '')

const vector = (v: unknown): [number, number, number] | undefined =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (v as [number, number, number]) : undefined

function readRow(row: SqfValue): ReportedRow | undefined {
  const fields = pairsOf(row)
  if (!fields) return undefined
  const id = text(fields.get('id'))
  const pos = vector(fields.get('pos'))
  const kind = text(fields.get('kind'))
  if (!id || id.length > 40 || !pos || (kind !== 'body' && kind !== 'bag')) return undefined
  return { id, kind, pos, fields, raw: row }
}

// The remains a day's export reports, or undefined when it has no `remains` result at all: the module was not in
// that session, which says nothing about the remains (it is not "all of them recovered"). A malformed row is skipped.
export function remainsFrom(doc: ExportDocument | undefined): RemainsReport | undefined {
  const result = doc?.results.get(REMAINS_RESULT_ID)
  if (!result || result.get('type') !== 'remains') return undefined
  const list = (key: string): SqfValue[] => {
    const v = result.get(key)
    return Array.isArray(v) ? v : []
  }
  const inField = list('remains').flatMap((r) => readRow(r) ?? [])
  const removed = list('removed').flatMap((r) => {
    const row = readRow(r)
    if (!row) return []
    const how = text(row.fields.get('how'))
    return [{ ...row, how: how === 'recovered' ? ('recovered' as const) : ('gone' as const), base: text(row.fields.get('base')), date: text(row.fields.get('date')), time: text(row.fields.get('time')) }]
  })
  return { inField, removed }
}

// --- Keeping them ------------------------------------------------------------------------------------------------

const sameMap = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

// The campaign's remains brought into line with one export from `map`, taken at `at` (ISO). Merged by ID, never
// replaced as a list: a session on the same map by another team may have reported remains this one never saw. One
// reported in the field is added or moved to where it lies now; one reported removed is marked so and stays removed,
// so a later export of a session that started before it was recovered cannot put it back.
export function mergeRemains(store: RemainsStore, map: string, report: RemainsReport, cycle: number, at: string): RemainsStore {
  const byId = new Map(store.remains.map((r) => [r.id, r]))
  for (const row of report.inField) {
    const had = byId.get(row.id)
    if (had?.removed) continue
    const rowText = writeSqf(row.raw)
    if (rowText.length > MAX_ROW_TEXT) continue
    byId.set(row.id, { id: row.id, map: had?.map ?? map, kind: row.kind, pos: row.pos, row: rowText, firstCycle: had?.firstCycle ?? cycle, firstAt: had?.firstAt ?? at, cycle })
  }
  for (const row of report.removed) {
    const had = byId.get(row.id)
    if (had?.removed) continue
    byId.set(row.id, {
      id: row.id,
      map: had?.map ?? map,
      kind: row.kind,
      pos: row.pos,
      row: '',
      firstCycle: had?.firstCycle ?? cycle,
      firstAt: had?.firstAt ?? at,
      cycle: had?.cycle ?? cycle,
      removed: { how: row.how, base: row.base, date: row.date, time: row.time, cycle }
    })
  }
  // The oldest removed ones go first if the list ever grows past the limit; remains in the field are never dropped.
  let remains = [...byId.values()]
  if (remains.length > MAX_KEPT) {
    const gone = remains.filter((r) => r.removed).sort((a, b) => a.removed!.cycle - b.removed!.cycle)
    const drop = new Set(gone.slice(0, remains.length - MAX_KEPT).map((r) => r.id))
    remains = remains.filter((r) => !drop.has(r.id))
  }
  return { ...store, remains }
}

export const remainsInField = (store: RemainsStore, map?: string): KeptRemains[] => store.remains.filter((r) => !r.removed && r.row !== '' && (map === undefined || sameMap(r.map, map)))

// The remains in the field on a map, as the rows the import sends back: at most REMAINS_PER_MAP, the ones longest in
// the field first.
export function remainsRowsFor(store: RemainsStore, map: string): SqfValue[] {
  return remainsInField(store, map)
    .sort((a, b) => a.firstAt.localeCompare(b.firstAt) || a.id.localeCompare(b.id))
    .slice(0, REMAINS_PER_MAP)
    .flatMap((r) => {
      try {
        return [parseSqf(r.row)]
      } catch {
        return []
      }
    })
}

// How many remains the export of `cycle` reported recovered (carried into a Home Base's area).
export const recoveredIn = (store: RemainsStore, cycles: readonly number[]): KeptRemains[] => store.remains.filter((r) => r.removed?.how === 'recovered' && cycles.includes(r.removed.cycle))

// Whether the RW_2 this app was built against takes the section (the registry is generated from the mod).
export const takesRemains = (): boolean => systemFor('section', REMAINS_SECTION) !== undefined

const isFallen = (f: unknown): f is Fallen =>
  typeof f === 'object' &&
  f !== null &&
  Number.isInteger((f as Fallen).person) &&
  typeof (f as Fallen).map === 'string' &&
  Number.isInteger((f as Fallen).mission) &&
  typeof (f as Fallen).grid === 'string' &&
  typeof (f as Fallen).at === 'string'

// The store as kept in the campaign file; anything unreadable is left out on its own, never an error.
export function readRemainsStore(value: string | undefined): RemainsStore {
  if (!value) return emptyRemains()
  try {
    const parsed = JSON.parse(value) as { remains?: unknown; fallen?: unknown }
    const remains = (Array.isArray(parsed.remains) ? parsed.remains : []).filter(
      (r): r is KeptRemains =>
        typeof r === 'object' &&
        r !== null &&
        typeof (r as KeptRemains).id === 'string' &&
        typeof (r as KeptRemains).map === 'string' &&
        typeof (r as KeptRemains).row === 'string' &&
        typeof (r as KeptRemains).firstAt === 'string' &&
        ((r as KeptRemains).kind === 'body' || (r as KeptRemains).kind === 'bag') &&
        vector((r as KeptRemains).pos) !== undefined
    )
    const fallen = (Array.isArray(parsed.fallen) ? parsed.fallen : []).filter(isFallen)
    return { remains: remains.slice(0, MAX_KEPT), fallen }
  } catch {
    return emptyRemains()
  }
}

// --- The team's word ---------------------------------------------------------------------------------------------

// On Home's Debrief, a person the team says it left in the field (at a RON or at close): the grid it gives, "" for none.
export interface LeftInField {
  grid: string
}

export function cleanLeft(value: unknown): LeftInField | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const grid = (value as { grid?: unknown }).grid
  if (grid !== undefined && typeof grid !== 'string') return undefined
  return { grid: normalizeGrid(grid ?? '') ?? '' }
}

// The person ids brought home, as Home's Debrief sends them: whole numbers, each once.
export const cleanBroughtHome = (value: unknown): number[] | undefined =>
  Array.isArray(value) && value.every((v) => Number.isInteger(v)) ? [...new Set(value as number[])] : undefined

// The fallen still in the field, on a map or everywhere.
export const fallenOut = (store: RemainsStore, map?: string): Fallen[] => store.fallen.filter((f) => !f.recovered && (map === undefined || sameMap(f.map, map)))

// Ends the reason of the history event that records a man left in the field as MIA: The Wall counts his death there
// (deathsOf in personnel.ts), and not again when his remains come home, whatever his status in between (a player who
// respawns is set back to active).
export const LEFT_REASON = 'Left in the field.'

// The man left in the field is MIA until his remains come home, then KIA (the user's choice 6). One already KIA
// stays KIA, so The Wall (timesBecame) never counts his death twice.
export const leftStatus = (now: string): string => (now === 'KIA' ? 'KIA' : 'MIA')

// The store with the team's word on who it left in the field added: one entry per person, never a second while one is
// out (a later report only gives a grid where there was none).
export function withFallen(store: RemainsStore, map: string, mission: number, left: { person: number; grid: string; belief?: number }[], at: string): RemainsStore {
  const fallen = [...store.fallen]
  for (const l of left) {
    const out = fallen.findIndex((f) => f.person === l.person && !f.recovered)
    if (out >= 0) {
      if (fallen[out]!.grid === '' && l.grid !== '') fallen[out] = { ...fallen[out]!, grid: l.grid, ...(l.belief !== undefined ? { belief: l.belief } : {}) }
      continue
    }
    fallen.push({ person: l.person, map, mission, grid: l.grid, at, ...(l.belief !== undefined ? { belief: l.belief } : {}) })
  }
  return { ...store, fallen }
}

// The store with these people brought home by the mission `mission` (its first cycle): only those out on that map.
export function bringHome(store: RemainsStore, map: string, people: readonly number[], mission: number, at: string): { store: RemainsStore; home: Fallen[] } {
  const home: Fallen[] = []
  const fallen = store.fallen.map((f) => {
    if (f.recovered || !sameMap(f.map, map) || !people.includes(f.person)) return f
    home.push(f)
    return { ...f, recovered: { mission, at } }
  })
  return { store: { ...store, fallen }, home }
}

// Who Home's Debrief ticks as brought home before the team says: everyone out on the map, but only when the game
// reported at least as many remains recovered as there are out, so it is never a guess between them.
export const broughtHomeGuess = (out: readonly Fallen[], recovered: number): number[] => (out.length > 0 && recovered >= out.length ? out.map((f) => f.person) : [])

// The spot report the team's word makes: "Remains left in the field", at the team's grid (the players see the remains
// only where the team said they were). Superseded when he is brought home.
export const fallenBelief = (name: string, grid: string, map: string, source: string): Record<string, unknown> => ({
  side: 'blufor',
  belief: `Remains left in the field: ${name}.`.slice(0, 4000),
  status: 'reported',
  source,
  ...(grid ? { grid, map } : {})
})

// What the export of a day reports of the team's fallen, for Home's Debrief: how many lie in the field from that day,
// and how many were carried home. Counts and kinds only, never a grid: the team knows what it left, not where the
// game has it now.
export function remainsCounts(report: RemainsReport | undefined): { bodies: number; bags: number; recovered: number } {
  if (!report) return { bodies: 0, bags: 0, recovered: 0 }
  return {
    bodies: report.inField.filter((r) => r.kind === 'body').length,
    bags: report.inField.filter((r) => r.kind === 'bag').length,
    recovered: report.removed.filter((r) => r.how === 'recovered').length
  }
}

// --- What the AI jobs are given ----------------------------------------------------------------------------------

// Remains this many sessions in the field or fewer are not yet the enemy's: past it, the enemy has found them and uses
// them for propaganda (the user's choice 5).
export const PROPAGANDA_AFTER = 2

const gridOf = (pos: [number, number, number]): string =>
  `${String(Math.max(0, Math.min(9999, Math.floor(pos[0] / 10)))).padStart(4, '0')}${String(Math.max(0, Math.min(9999, Math.floor(pos[1] / 10)))).padStart(4, '0')}`

// The sessions remains have lain in the field: the mission days issued (any team, any map) since the export that first
// reported them, the session they were left in counted too. Worked out, never stored.
export const sessionsInField = (r: Pick<KeptRemains, 'firstAt'>, issuedAts: readonly string[]): number => 1 + issuedAts.filter((at) => at > r.firstAt).length

// The team's word, as the staff and the order may have it (the players' own picture): who, the map, the grid the team
// gave. Never the game's grid.
export interface FallenSaid {
  name: string
  map: string
  gridTheTeamGave: string
  leftOnMission: number
}

export function fallenSaid(store: RemainsStore, people: readonly { id: number; values: Record<string, unknown> }[], maps?: readonly string[]): FallenSaid[] {
  return fallenOut(store)
    .filter((f) => !maps || maps.some((m) => sameMap(m, f.map)))
    .map((f) => {
      const p = people.find((x) => x.id === f.person)
      const name = p ? [p.values.rank, p.values.name].filter((v) => typeof v === 'string' && v !== '').join(' ') : 'one of the unit'
      return { name, map: f.map, gridTheTeamGave: f.grid, leftOnMission: f.mission }
    })
}

// The truth, for the game master's jobs only: where the bodies and bags lie as the game last reported them, how many
// sessions they have lain there, and whether the enemy has found them by now. Never the row or the loadout.
export interface RemainsTruth {
  kind: RemainsKind
  map: string
  grid: string
  sessionsInField: number
  enemyHasFoundThem: boolean
}

export function remainsTruth(store: RemainsStore, issuedAts: readonly string[], maps?: readonly string[]): RemainsTruth[] {
  return remainsInField(store)
    .filter((r) => !maps || maps.some((m) => sameMap(m, r.map)))
    .map((r) => {
      const sessions = sessionsInField(r, issuedAts)
      return { kind: r.kind, map: r.map, grid: gridOf(r.pos), sessionsInField: sessions, enemyHasFoundThem: sessions > PROPAGANDA_AFTER }
    })
}

// The maps on which the enemy now uses the unit's dead for propaganda: what the staff hear of it (the enemy's radio and
// leaflets), with no grid.
export const propagandaMaps = (truth: readonly RemainsTruth[]): string[] => [...new Set(truth.filter((t) => t.enemyHasFoundThem).map((t) => t.map))]

// The players' fallen as the game master's jobs see them: what the team said, and where they truly lie. Never for the
// staff, the order or the enemy commander.
export function remainsView(remains: { said: FallenSaid[]; truth: RemainsTruth[] } | undefined): Record<string, unknown> {
  if (!remains || (remains.said.length === 0 && remains.truth.length === 0)) return {}
  return { thePlayersFallenInTheField: { whatTheTeamSaid: remains.said, whereTheRemainsTrulyLie: remains.truth } }
}
