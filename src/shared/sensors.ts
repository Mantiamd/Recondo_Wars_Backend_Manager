import type { NewIntelReport } from './briefing'
import { normalizeGrid } from './rw2/contract'
import type { ExportDocument } from './rw2/exportDocument'
import { systemFor } from './rw2/registry'
import { parseSqf, writeSqf, type SqfValue } from './sqf/codec'
import { theaterOfMap, type Change, type FieldValue, type WorldEvent, type WorldState } from './world'

// RW_2's Sensor System (0.9.15): the Glass MINISID and relay MINISID sensors players plant. Unlike the mines a team
// leaves overnight (Mission.emplaced), a sensor stays in the ground across missions and teams, so the app keeps
// every one the campaign has, per map, in the campaign file's `setting` table under SENSOR_SETTING. RW_2 reports
// them under the fixed result ID `sensors` (rows still in place, and `removed`: recovered, destroyed or gone this
// session) and takes the ones still in place back in the `sensorSystem` settings section, each row exactly as it
// was reported.
//
// Each row carries the planter's Steam UID, which RW_2 needs back. The row text is therefore kept only here: never
// on a world entity, in a history event, an AI request, a TOC note or a board. What the players may see of a sensor
// is a BLUFOR world entity of kind `sensor` (the app's own kind, which no AI job may make or change) with its name,
// grid, status and who planted it, written through the change service by `sensorEntityChanges`.
//
// RW_2 makes no intelligence from a sensor: the app decides what one picks up (`sensorHits`, the user's choice of
// 30 November 2026). Every enemy force or route the world moves past a sensor in the ground, within its range, is
// an activation, and the activations go straight to the S-2 Shop as intel reports (`sensorReports`). The enemy
// never finds a sensor between missions (for now): only what RW_2 reports in game removes one.

export const SENSOR_RESULT_ID = 'sensors'
export const SENSOR_SECTION = 'sensorSystem'
export const SENSOR_KEY = 'sensors'
export const SENSOR_SETTING = 'sensors'
export const SENSOR_KIND = 'sensor'
const MAX_SENSORS = 500
const MAX_ROW_TEXT = 4000
const MAX_TEXT = 120

export type RemovedHow = 'recovered' | 'destroyed' | 'unknown'

export interface KeptSensor {
  id: string
  map: string
  // The Glass item: gls_sensor_minisid or gls_sensor_relay.
  type: string
  // ATL metres on the map.
  pos: [number, number, number]
  plantedDate: string
  plantedTime: string
  // A player's name, or "zeus" for one placed by Zeus or a script.
  plantedBy: string
  // The row as RW_2 reported it last (SQF text), sent back untouched while the sensor is in place.
  row: string
  // The cycle whose export reported it last.
  cycle: number
  // The last world event when the app first kept it: it picks up only what moves after that.
  since: number
  // `event`: the last world event when it was reported removed; it picks up nothing after that.
  removed?: { how: RemovedHow; by: string; date: string; time: string; cycle: number; event: number }
}

export interface SensorStore {
  sensors: KeptSensor[]
}

export const emptySensors = (): SensorStore => ({ sensors: [] })

// --- Reading an export -------------------------------------------------------------------------------------------

interface ReportedRow {
  id: string
  type: string
  pos: [number, number, number]
  fields: Map<string, SqfValue>
  raw: SqfValue
}

export interface SensorReport {
  inPlace: ReportedRow[]
  removed: (ReportedRow & { how: RemovedHow; by: string; date: string; time: string })[]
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

const vector = (v: SqfValue | undefined): [number, number, number] | undefined =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (v as [number, number, number]) : undefined

function readRow(row: SqfValue): ReportedRow | undefined {
  const fields = pairsOf(row)
  if (!fields) return undefined
  const id = text(fields.get('id'))
  const pos = vector(fields.get('pos'))
  if (!id || id.length > 40 || !pos) return undefined
  return { id, type: text(fields.get('type')), pos, fields, raw: row }
}

const HOWS: readonly RemovedHow[] = ['recovered', 'destroyed', 'unknown']

// The sensors a day's export reports, or undefined when it has no `sensors` result at all: the module was not in
// that session, which says nothing about the sensors (it is not "all of them gone"). A malformed row is skipped.
export function sensorsFrom(doc: ExportDocument | undefined): SensorReport | undefined {
  const result = doc?.results.get(SENSOR_RESULT_ID)
  if (!result || result.get('type') !== 'sensorSystem') return undefined
  const list = (key: string): SqfValue[] => {
    const v = result.get(key)
    return Array.isArray(v) ? v : []
  }
  const inPlace = list('sensors').flatMap((r) => readRow(r) ?? [])
  const removed = list('removed').flatMap((r) => {
    const row = readRow(r)
    if (!row) return []
    const how = text(row.fields.get('how')) as RemovedHow
    return [{ ...row, how: HOWS.includes(how) ? how : 'unknown', by: text(row.fields.get('by')), date: text(row.fields.get('date')), time: text(row.fields.get('time')) }]
  })
  return { inPlace, removed }
}

// --- Keeping them ------------------------------------------------------------------------------------------------

const sameMap = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

// The campaign's sensors brought into line with one export from `map`. Sensors are merged by ID, never replaced as a
// list: another team's session on the same map may have reported sensors this one never saw. A sensor reported in
// place is added or moved to where it is now; one reported removed is marked so, and stays removed, so a later
// export of a session that started before it was lifted cannot put it back.
// `latestEvent` is the world's last event now, which bounds what each sensor picks up.
export function mergeSensors(store: SensorStore, map: string, report: SensorReport, cycle: number, latestEvent = 0): SensorStore {
  const byId = new Map(store.sensors.map((s) => [s.id, s]))
  for (const row of report.inPlace) {
    const had = byId.get(row.id)
    if (had?.removed) continue
    const rowText = writeSqf(row.raw)
    if (rowText.length > MAX_ROW_TEXT) continue
    byId.set(row.id, {
      id: row.id,
      map: had?.map ?? map,
      type: row.type,
      pos: row.pos,
      plantedDate: text(row.fields.get('plantedDate')),
      plantedTime: text(row.fields.get('plantedTime')),
      plantedBy: text(row.fields.get('plantedBy')),
      row: rowText,
      cycle,
      since: had?.since ?? latestEvent
    })
  }
  for (const row of report.removed) {
    const had = byId.get(row.id)
    if (had?.removed) continue
    byId.set(row.id, {
      id: row.id,
      map: had?.map ?? map,
      type: row.type || had?.type || '',
      pos: row.pos,
      plantedDate: had?.plantedDate ?? '',
      plantedTime: had?.plantedTime ?? '',
      plantedBy: had?.plantedBy ?? '',
      row: '',
      cycle: had?.cycle ?? cycle,
      since: had?.since ?? latestEvent,
      removed: { how: row.how, by: row.by, date: row.date, time: row.time, cycle, event: latestEvent }
    })
  }
  // The oldest removed ones go first if the list ever grows past the limit.
  let sensors = [...byId.values()]
  if (sensors.length > MAX_SENSORS) {
    const gone = sensors.filter((s) => s.removed).sort((a, b) => a.removed!.cycle - b.removed!.cycle)
    const drop = new Set(gone.slice(0, sensors.length - MAX_SENSORS).map((s) => s.id))
    sensors = sensors.filter((s) => !drop.has(s.id))
  }
  return { sensors }
}

// The sensors in the ground on a map, as the rows the import sends back.
export function sensorRowsFor(store: SensorStore, map: string): SqfValue[] {
  return store.sensors.filter((s) => !s.removed && s.row !== '' && sameMap(s.map, map)).flatMap((s) => {
    try {
      return [parseSqf(s.row)]
    } catch {
      return []
    }
  })
}

export const sensorsInPlace = (store: SensorStore, map?: string): KeptSensor[] => store.sensors.filter((s) => !s.removed && (map === undefined || sameMap(s.map, map)))

// Whether the RW_2 this app was built against takes the section (the registry is generated from the mod).
export const takesSensors = (): boolean => systemFor('section', SENSOR_SECTION) !== undefined

// The store as kept in the campaign file; anything unreadable is an empty store, never an error.
export function readSensorStore(value: string | undefined): SensorStore {
  if (!value) return emptySensors()
  try {
    const parsed = JSON.parse(value) as { sensors?: unknown }
    if (!Array.isArray(parsed.sensors)) return emptySensors()
    const sensors = parsed.sensors.filter(
      (s): s is KeptSensor =>
        typeof s === 'object' && s !== null && typeof (s as KeptSensor).id === 'string' && typeof (s as KeptSensor).map === 'string' && typeof (s as KeptSensor).row === 'string' && vector((s as KeptSensor).pos as SqfValue) !== undefined
    )
    return { sensors: sensors.slice(0, MAX_SENSORS).map((x) => ({ ...x, since: typeof x.since === 'number' ? x.since : 0 })) }
  } catch {
    return emptySensors()
  }
}

// --- What the players see ----------------------------------------------------------------------------------------

export const sensorTypeName = (type: string): string => (type === 'gls_sensor_relay' ? 'Relay MINISID' : 'MINISID')

const gridOf = (pos: [number, number, number]): string =>
  `${String(Math.max(0, Math.min(9999, Math.floor(pos[0] / 10)))).padStart(4, '0')}${String(Math.max(0, Math.min(9999, Math.floor(pos[1] / 10)))).padStart(4, '0')}`

const who = (by: string): string => (by === '' ? 'someone' : by.toLowerCase() === 'zeus' ? 'the game master' : by)
const when = (date: string, time: string): string => [date, time].filter((t) => t !== '').join(' ')

// In the players' own words: who planted it and when, and what became of it. Never the UID.
export function sensorDescription(s: KeptSensor): string {
  const planted = s.plantedBy !== '' || s.plantedDate !== '' ? `Planted by ${who(s.plantedBy)}${when(s.plantedDate, s.plantedTime) ? ` on ${when(s.plantedDate, s.plantedTime)}` : ''}.` : ''
  const gone = s.removed
    ? s.removed.how === 'recovered'
      ? `Recovered by ${who(s.removed.by)}${when(s.removed.date, s.removed.time) ? ` on ${when(s.removed.date, s.removed.time)}` : ''}.`
      : s.removed.how === 'destroyed'
        ? `Destroyed${when(s.removed.date, s.removed.time) ? ` on ${when(s.removed.date, s.removed.time)}` : ''}.`
        : `Gone${when(s.removed.date, s.removed.time) ? ` since ${when(s.removed.date, s.removed.time)}` : ''}.`
    : ''
  return [planted, gone].filter((t) => t !== '').join(' ')
}

const statusOf = (s: KeptSensor): string => (!s.removed ? 'active' : s.removed.how === 'recovered' ? 'withdrawn' : s.removed.how === 'destroyed' ? 'destroyed' : 'unknown')
const isSensor = (values: Record<string, FieldValue>, map: string) => values.kind === SENSOR_KIND && values.side === 'blufor' && typeof values.map === 'string' && sameMap(values.map, map)

// The changes that bring the campaign's sensor entities on one map into line with the store: one per sensor, keyed
// by its RW_2 ID in `instructionId`. A sensor first seen already removed (planted and lifted in one session) gets
// none. A campaign with no theater keeps no entities (the store still sends the sensors back).
export function sensorEntityChanges(state: WorldState, store: SensorStore, map: string): Change[] {
  const theater = theaterOfMap(state, map)?.id ?? state.theater[0]?.id
  if (theater === undefined) return []
  const kept = state.entity.filter((e) => isSensor(e.values, map))
  const changes: Change[] = []
  for (const s of store.sensors.filter((x) => sameMap(x.map, map))) {
    const had = kept.find((e) => e.values.instructionId === s.id)
    const values = { grid: gridOf(s.pos), status: statusOf(s), description: sensorDescription(s) }
    if (!had) {
      if (s.removed) continue
      changes.push({ op: 'create', table: 'entity', values: { name: `${sensorTypeName(s.type)} ${s.id}`, kind: SENSOR_KIND, side: 'blufor', theater, map, instructionId: s.id, ...values } })
    } else if (had.values.grid !== values.grid || had.values.status !== values.status || had.values.description !== values.description) {
      changes.push({ op: 'update', table: 'entity', id: had.id, values })
    }
  }
  return changes
}

// --- What a sensor picks up ----------------------------------------------------------------------------------------

// The intel source a sensor's report is filed under (guidance/<profile>.json). Only the app files under it: it is
// kept out of what the briefing officer's staff may cite (aiWorld.ts).
export const SENSOR_SOURCE = 'sensor'
// The setting holding the last world event the app has read for sensors.
export const SENSOR_READ_SETTING = 'sensors:readUpTo'
// How close something must pass for a MINISID to pick it up, in metres: men on foot, vehicles.
export const SENSOR_RANGE = { foot: 30, vehicle: 100 } as const
// What moves on foot and what on wheels, by world entity kind. Camps, caches and the rest stand still.
const MOVES: Record<string, keyof typeof SENSOR_RANGE> = { force: 'foot', route: 'vehicle' }

export interface SensorHit {
  sensor: KeptSensor
  mode: keyof typeof SENSOR_RANGE
  metres: number
  // The way it was going, as a compass point, when the world moved it from one grid to another.
  heading?: string
  event: number
}

type Point = [number, number]
const pointOf = (grid: FieldValue | undefined): Point | undefined => {
  const g = typeof grid === 'string' ? normalizeGrid(grid) : undefined
  return g ? [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4)) * 10 + 5] : undefined
}

// The shortest distance from p to the line a-b.
function toSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const length = dx * dx + dy * dy
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west']
const headingOf = (a: Point, b: Point): string => POINTS[Math.round(((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) / 45) % 8]!

// Every activation in the world's history after event `after`: an enemy force (on foot) or route (vehicles) put on
// the map (or moved onto it from a joined map), or moved from one grid to another, passing within range of a sensor that was in the ground then. An
// entity with no map is on the campaign's map when it has only one.
export function sensorHits(events: readonly WorldEvent[], store: SensorStore, after: number, maps: readonly string[]): SensorHit[] {
  const hits: SensorHit[] = []
  for (const event of events) {
    // A move later undone, and the undoing itself, are not movement.
    if (event.id <= after || event.table !== 'entity' || event.correctedBy !== null || event.corrects !== null || (event.kind !== 'create' && event.kind !== 'update')) continue
    const now = event.after
    if (!now || now.side !== 'opfor') continue
    const mode = MOVES[String(now.kind)]
    const to = pointOf(now.grid)
    if (!mode || !to) continue
    const map = typeof now.map === 'string' && now.map !== '' ? now.map : maps.length === 1 ? maps[0]! : ''
    const was = event.before?.map
    const mapBefore = typeof was === 'string' && was !== '' ? was : maps.length === 1 ? maps[0]! : ''
    // Every map has its own grid, so a move from a joined map is an arrival at its new grid, not a line across this one.
    const crossed = event.kind === 'update' && !sameMap(mapBefore, map)
    const from = event.kind === 'update' && !crossed ? pointOf(event.before?.grid) : undefined
    if (event.kind === 'update' && !crossed && (!from || (from[0] === to[0] && from[1] === to[1]))) continue
    for (const sensor of store.sensors) {
      if (!sameMap(sensor.map, map) || sensor.since >= event.id || (sensor.removed && sensor.removed.event < event.id)) continue
      const at: Point = [sensor.pos[0], sensor.pos[1]]
      const metres = Math.round(from ? toSegment(at, from, to) : Math.hypot(at[0] - to[0], at[1] - to[1]))
      if (metres <= SENSOR_RANGE[mode]) hits.push({ sensor, mode, metres, ...(from ? { heading: headingOf(from, to) } : {}), event: event.id })
    }
  }
  return hits
}

const spaced = (grid: string) => `${grid.slice(0, 4)} ${grid.slice(4)}`
const MODE_WORDS = { foot: 'movement on foot', vehicle: 'vehicle movement' }
const capital = (t: string) => `${t[0]!.toUpperCase()}${t.slice(1)}`

// One intel report per sensor that picked something up: what kind of movement, how close and which way, as a seismic
// sensor would give it. Never what it was: the sensor cannot tell a platoon from a pair of scouts.
export function sensorReports(hits: readonly SensorHit[]): NewIntelReport[] {
  const bySensor = new Map<string, SensorHit[]>()
  for (const hit of hits) bySensor.set(hit.sensor.id, [...(bySensor.get(hit.sensor.id) ?? []), hit])
  return [...bySensor.values()].map((list) => {
    const sensor = list[0]!.sensor
    const grid = gridOf(sensor.pos)
    const name = `${sensorTypeName(sensor.type)} ${sensor.id}`
    const lines = list.map((h) => `${capital(MODE_WORDS[h.mode])} about ${Math.max(10, Math.round(h.metres / 10) * 10)} m from the sensor${h.heading ? `, heading ${h.heading}` : ''}.`)
    const modes = [...new Set(list.map((h) => h.mode))]
    const what = list.length === 1 ? MODE_WORDS[list[0]!.mode] : `${list.length} activations (${modes.map((m) => MODE_WORDS[m]).join(', ')})`
    return {
      source: SENSOR_SOURCE,
      reliability: 'A' as const,
      // A seismic sensor also picks up animals and falling trees.
      credibility: 2 as const,
      map: sensor.map,
      grid,
      subject: `${name}: ${what}`.slice(0, 120),
      body: `${name} at grid ${spaced(grid)} registered ${list.length === 1 ? 'an activation' : `${list.length} activations`}. ${lines.join(' ')}`.slice(0, 2000)
    }
  })
}
