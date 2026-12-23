import { normalizeGrid } from './rw2/contract'

// The campaign's world: theaters and areas, the things in them, the BLUFOR roster, and what each side believes.
//
// Every kind of record is described here as data (its fields, their types and choices), and that one description
// drives the checks, the storage and the edit forms. A new field is a line in this file, not a schema change.
//
// Records are only ever changed through a Change, applied by the change service in the main process, which writes
// the record and a history event together. That is true for a person at the keyboard now and for the AI later.

export const SIDES = ['blufor', 'opfor', 'civilian'] as const
export type Side = (typeof SIDES)[number]

// The loose picture of strength (decision B7): a band, with an optional rough number beside it.
export const STRENGTHS = ['none', 'light', 'moderate', 'heavy'] as const

export const WORLD_TABLES = ['theater', 'area', 'entity', 'team', 'person', 'knowledge'] as const
export type WorldTable = (typeof WORLD_TABLES)[number]

export type FieldValue = string | number | null | string[]

export interface FieldDef {
  key: string
  label: string
  // text: one line. long: free text. choice: one of `choices`. number: zero or more, or empty. ref: another
  // record. grid: an 8-digit grid. map: one of the campaign's maps. maps: several of them. list: several short
  // words (a wreck site's remains). time: a game time, "1968-03-01T06:00".
  type: 'text' | 'long' | 'choice' | 'number' | 'ref' | 'grid' | 'map' | 'maps' | 'list' | 'time'
  choices?: readonly string[]
  ref?: WorldTable
  required?: boolean
  help?: string
  // Shown as a column in lists.
  list?: boolean
  // Only for entities of these kinds: left empty, and off the form, for any other.
  kinds?: readonly string[]
  // Kept by the app itself (the roster's links, docs/ROSTER_PROPOSAL.md; when a belief was learned): never on a form or
  // in a list, and refused from a person's edit (world:apply).
  app?: true
}

// The fields of a table a person may see and edit.
export const editableFields = (table: WorldTable): FieldDef[] => WORLD[table].fields.filter((f) => !f.app)

export interface TableDef {
  label: string
  plural: string
  fields: FieldDef[]
}

const NAME: FieldDef = { key: 'name', label: 'Name', type: 'text', required: true, list: true }

// A wreck site's fields are only for entities of kind wreck. How it was destroyed decides its craters (aftermath.ts).
const WRECK = ['wreck'] as const
export const HOWS = ['demolition', 'airStrike', 'artillery', 'smallArms', 'fire', 'unknown'] as const

// Entity kinds the app makes itself and the AI may never propose or change: wreck sites (wreckSites.ts) and the
// players' sensors (sensors.ts).
export const APP_ENTITY_KINDS: readonly string[] = [...WRECK, 'sensor']

// The enemy's goals (the user, 2026-12-04): what the enemy is working toward, a sentence with a count. The game master
// writes them by hand (Aggressor); the AI may only move a goal's count (`number`) or give it up, never make one. The
// sentence is the description, the count so far is `number`, and its own fields say what is counted, the target and
// by when. They are the enemy's side: never on a player screen or board.
export const GOAL = 'goal'
const GOALS = [GOAL] as const
export const isGoal = (e: { values: Record<string, FieldValue> }): boolean => e.values.kind === GOAL
// Kinds no AI job may propose a new one of.
export const NOT_PROPOSED_KINDS: readonly string[] = [...APP_ENTITY_KINDS, GOAL]
const GAME_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
export const MAX_LIST = 200

export const WORLD: Record<WorldTable, TableDef> = {
  theater: {
    label: 'Theater',
    plural: 'Theaters',
    fields: [
      NAME,
      { key: 'status', label: 'Status', type: 'choice', choices: ['active', 'quiet', 'closed'], required: true, list: true },
      { key: 'maps', label: 'Maps', type: 'maps', list: true, help: 'A theater is a named group of one or more of the campaign’s maps.' },
      { key: 'description', label: 'Description', type: 'long' }
    ]
  },
  area: {
    label: 'Area',
    plural: 'Areas',
    fields: [
      NAME,
      { key: 'theater', label: 'Theater', type: 'ref', ref: 'theater', required: true, list: true },
      { key: 'map', label: 'Map', type: 'map', required: true, list: true },
      { key: 'sw', label: 'South-west corner', type: 'grid', help: 'Optional. With the north-east corner it boxes the area on the map.' },
      { key: 'ne', label: 'North-east corner', type: 'grid' },
      { key: 'description', label: 'Description', type: 'long' }
    ]
  },
  entity: {
    label: 'World entity',
    plural: 'World entities',
    fields: [
      NAME,
      {
        key: 'kind',
        label: 'Kind',
        type: 'choice',
        choices: ['force', 'camp', 'cache', 'base', 'installation', 'route', 'village', 'character', 'wreck', 'sensor', 'goal', 'other'],
        required: true,
        list: true
      },
      { key: 'side', label: 'Side', type: 'choice', choices: SIDES, required: true, list: true },
      { key: 'theater', label: 'Theater', type: 'ref', ref: 'theater', required: true },
      { key: 'area', label: 'Area', type: 'ref', ref: 'area', list: true },
      { key: 'map', label: 'Map', type: 'map' },
      { key: 'grid', label: 'Grid', type: 'grid', help: 'Optional. Leave empty for something known only by area.' },
      { key: 'status', label: 'Status', type: 'choice', choices: ['active', 'damaged', 'destroyed', 'withdrawn', 'unknown'], required: true, list: true },
      { key: 'strength', label: 'Strength', type: 'choice', choices: STRENGTHS, list: true, help: 'For forces and manned sites.' },
      { key: 'number', label: 'Rough number', type: 'number', help: 'Optional head count to go with the strength band.' },
      { key: 'faction', label: 'Faction', type: 'text', help: 'For an enemy force or site: whose it is, such as nva or vc. Leave empty if it does not matter.' },
      { key: 'tier', label: 'Tier', type: 'text', help: 'The grade of troops, where the faction has grades, such as localForce or mainForce.' },
      { key: 'instructionId', label: 'RW_2 ID', type: 'text', help: 'The instruction ID it used the last time it was put into a mission.' },
      { key: 'description', label: 'Description', type: 'long' },
      // A wreck site (docs/AFTERMATH_AND_DEBRIEF.md): what is left where something was destroyed. The app writes them
      // from a day's results and builds their objects from the wreck table (aftermath.ts).
      { key: 'destroyedAt', label: 'Destroyed at', type: 'time', kinds: WRECK, help: 'The game time it was destroyed, such as 1968-03-01T06:00. The wreckage ages from it: smouldering the first day, cold the second, old after that.' },
      { key: 'how', label: 'How', type: 'choice', choices: HOWS, kinds: WRECK, help: 'A strike leaves craters by everything; demolition only where something blew up.' },
      { key: 'layout', label: 'Layout', type: 'choice', choices: ['site', 'roadside'], kinds: WRECK, help: 'site: scattered over the place. roadside: beside the road or at the bank where each was lost.' },
      { key: 'composition', label: 'Composition', type: 'text', kinds: WRECK, help: 'The composition that stood there, when it is known. Its vehicles and buildings are what is left.' },
      { key: 'destroyedObjects', label: 'Objects destroyed', type: 'list', kinds: WRECK, help: 'Only part of the composition was destroyed: the numbers of its objects that were. Empty: all of it.' },
      { key: 'remains', label: 'Remains', type: 'list', kinds: WRECK, help: 'What is there, one word from the wreck table each: fuelTruck, cargoTruck, hut, cache... Used when there is no composition.' },
      { key: 'radius', label: 'Radius (m)', type: 'number', kinds: WRECK, help: 'How far the wreckage spreads.' },
      { key: 'from', label: 'Remains of', type: 'ref', ref: 'entity', kinds: WRECK, help: 'The world entity it was.' },
      // An enemy goal: the sentence goes in Description, the count so far in Rough number.
      { key: 'measure', label: 'What is counted', type: 'text', kinds: GOALS, help: 'An enemy goal: what its count measures, such as "loads delivered" or "recruits sent north". Write the goal itself in Description and the count so far in Rough number.' },
      { key: 'target', label: 'Target', type: 'number', kinds: GOALS, help: 'The count the enemy is working toward.' },
      { key: 'byTime', label: 'By', type: 'time', kinds: GOALS, help: 'When the enemy means to reach the target, as a game time such as 1968-03-01T06:00. Optional.' }
    ]
  },
  team: {
    label: 'Team',
    plural: 'Teams',
    fields: [
      NAME,
      { key: 'status', label: 'Status', type: 'choice', choices: ['active', 'standing down', 'disbanded'], required: true, list: true },
      { key: 'kind', label: 'Kind', type: 'choice', choices: ['patrol', 'support'], list: true, help: 'patrol (or empty): a team that goes out on missions of its own. support: pilots or boat crews who fly or run support for the patrols, named in their orders and after action reports, never given a mission of their own.' },
      { key: 'notes', label: 'Notes', type: 'long' },
      { key: 'rosterTeam', label: 'Roster team', type: 'text', app: true }
    ]
  },
  person: {
    label: 'Person',
    plural: 'People',
    fields: [
      NAME,
      { key: 'rank', label: 'Rank', type: 'text', list: true },
      { key: 'role', label: 'Position', type: 'text', list: true, help: 'Their place in this campaign’s team (team leader, 1-0, RTO). Roles, the tags on their page, are kept on the roster.' },
      { key: 'team', label: 'Team', type: 'ref', ref: 'team', list: true },
      { key: 'status', label: 'Status', type: 'choice', choices: ['active', 'wounded', 'KIA', 'MIA', 'rotated out'], required: true, list: true },
      { key: 'notes', label: 'Notes', type: 'long' },
      { key: 'member', label: 'Roster member', type: 'text', app: true }
    ]
  },
  knowledge: {
    label: 'Belief',
    plural: 'Beliefs',
    fields: [
      { key: 'side', label: 'Held by', type: 'choice', choices: ['blufor', 'opfor'], required: true },
      { key: 'belief', label: 'Belief', type: 'long', required: true, list: true, help: 'What this side thinks is true. It may be stale or wrong.' },
      { key: 'subject', label: 'About', type: 'ref', ref: 'entity', list: true, help: 'The world entity it concerns, if there is one.' },
      { key: 'grid', label: 'Grid', type: 'grid', list: true, help: 'Optional. Where it is about. One of your own side’s with a grid is pinned on the Operations Map.' },
      { key: 'map', label: 'Map', type: 'map', help: 'The map the grid is on. Needed only when the campaign has more than one.' },
      { key: 'status', label: 'Status', type: 'choice', choices: ['confirmed', 'reported', 'estimated', 'assumed', 'superseded'], required: true, list: true },
      { key: 'source', label: 'Source', type: 'text', list: true },
      { key: 'reliability', label: 'Source reliability', type: 'choice', choices: ['A', 'B', 'C', 'D', 'E', 'F'] },
      { key: 'credibility', label: 'Credibility', type: 'choice', choices: ['1', '2', '3', '4', '5', '6'] },
      { key: 'replacedBy', label: 'Replaced by', type: 'ref', ref: 'knowledge', help: 'The newer belief that took this one’s place.' },
      // The game time its side came to hold it, or last had it borne out: stamped by applyChange, never typed. Empty when
      // it is not known.
      { key: 'learned', label: 'Learned', type: 'time', app: true }
    ]
  }
}

// Whether a record may be named on a screen the players see. The world holds the truth, so the enemy's entities, what the
// enemy believes and the game master's areas never are; the players' own side is.
export function playersMayName(table: WorldTable, record: { values: Record<string, FieldValue> }): boolean {
  if (table === 'entity' || table === 'knowledge') return record.values.side === 'blufor'
  return table !== 'area'
}

export interface WorldRecord {
  id: number
  values: Record<string, FieldValue>
  createdAt: string
  updatedAt: string
}

export type WorldState = Record<WorldTable, WorldRecord[]>

export const emptyWorld = (): WorldState => ({ theater: [], area: [], entity: [], team: [], person: [], knowledge: [] })

// The only ways a record changes.
export type Change =
  | { op: 'create'; table: WorldTable; values: Record<string, unknown> }
  | { op: 'update'; table: WorldTable; id: number; values: Record<string, unknown> }
  | { op: 'remove'; table: WorldTable; id: number }

// player: a report a player sent from their team board (Player Access), taken in by the app.
// agent: a Claude agent acting as game master through the app's agent entry (src/main/agent).
export const ACTORS = ['human', 'app', 'llm', 'player', 'agent'] as const
export type Actor = (typeof ACTORS)[number]

// Who may see an event. "all" is common ground (theaters, areas); the rest belong to one side's picture.
export type Scope = 'all' | Side

export interface WorldEvent {
  id: number
  at: string
  cycle: number
  // What happened to the record. A correction also says which event it undoes. A "note" records something that
  // happened to the campaign as a whole (a mission issued, time advanced) and changes no record.
  kind: 'create' | 'update' | 'remove' | 'note'
  actor: Actor
  table: WorldTable | 'campaign'
  recordId: number
  scope: Scope
  summary: string
  reason: string
  before: Record<string, FieldValue> | null
  after: Record<string, FieldValue> | null
  corrects: number | null
  // Worked out when events are read, never stored: the record of what happened is only ever added to.
  correctedBy: number | null
  // A later change to the same record was made on top of something since corrected.
  needsReview: boolean
}

export const MAX_TEXT = 120
export const MAX_LONG = 4000
export const MAX_REASON = 500

export function isWorldTable(value: unknown): value is WorldTable {
  return typeof value === 'string' && (WORLD_TABLES as readonly string[]).includes(value)
}

export function nameOf(table: WorldTable, values: Record<string, FieldValue>): string {
  const text = String(table === 'knowledge' ? (values.belief ?? '') : (values.name ?? ''))
  return text.length > 60 ? `${text.slice(0, 57)}...` : text
}

// A team that goes out on missions of its own: active and not a support team (pilots, boat crews). Only these can be
// worked as, sent out, or given leads; a support team's people go along in support (Mission.support).
export const isSupportTeam = (team: Pick<WorldRecord, 'values'> | undefined): boolean => team?.values.kind === 'support'
export const isPatrolTeam = (team: Pick<WorldRecord, 'values'>): boolean => team.values.status === 'active' && !isSupportTeam(team)

export function find(state: WorldState, table: WorldTable, id: FieldValue | undefined): WorldRecord | undefined {
  return typeof id === 'number' ? state[table].find((r) => r.id === id) : undefined
}

export function scopeOf(table: WorldTable, values: Record<string, FieldValue>): Scope {
  if (table === 'theater' || table === 'area') return 'all'
  if (table === 'team' || table === 'person') return 'blufor'
  return (SIDES as readonly string[]).includes(String(values.side)) ? (values.side as Side) : 'all'
}

// What a side may see: its own picture and the common ground. Dev mode passes no side and sees everything.
// The theater a map belongs to (decision B8: a theater is a named group of maps).
export function theaterOfMap(state: WorldState, map: string): WorldRecord | undefined {
  return state.theater.find((t) => (Array.isArray(t.values.maps) ? t.values.maps : []).some((m) => m.toLowerCase() === map.toLowerCase()))
}

// The world as one theater sees it (proposal section 13): its own areas and entities, and the beliefs about them.
// A belief about no entity is kept when it names a map of the theater or names none. Teams and people belong to
// the unit, not to a theater, and are kept whole. A campaign with one theater is returned as it is, so a small
// campaign is never narrowed.
export function scopeToTheater(state: WorldState, theaterId: number | undefined): WorldState {
  const theater = theaterId === undefined ? undefined : find(state, 'theater', theaterId)
  if (!theater || state.theater.length <= 1) return state
  const maps = (Array.isArray(theater.values.maps) ? theater.values.maps : []).map((m) => m.toLowerCase())
  const entity = state.entity.filter((e) => e.values.theater === theater.id)
  const mine = new Set(entity.map((e) => e.id))
  const known = new Set(state.entity.map((e) => e.id))
  const knowledge = state.knowledge.filter((k) => {
    const subject = k.values.subject
    if (typeof subject === 'number' && known.has(subject)) return mine.has(subject)
    const map = k.values.map
    return typeof map !== 'string' || map === '' || maps.includes(map.toLowerCase())
  })
  return { ...state, area: state.area.filter((a) => a.values.theater === theater.id), entity, knowledge }
}

export const visibleTo = (scope: Scope, side?: Side): boolean => side === undefined || scope === 'all' || scope === side

const sameMap = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function cleanField(field: FieldDef, raw: unknown, state: WorldState, maps: string[]): { value: FieldValue } | { problem: string } {
  const empty = raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0)
  if (empty) {
    if (field.required) return { problem: `${field.label} is needed.` }
    return { value: field.type === 'maps' || field.type === 'list' ? [] : field.type === 'number' || field.type === 'ref' ? null : '' }
  }
  switch (field.type) {
    case 'text':
    case 'long': {
      const max = field.type === 'text' ? MAX_TEXT : MAX_LONG
      if (typeof raw !== 'string') return { problem: `${field.label} must be text.` }
      const text = field.type === 'text' ? raw.trim().replace(/\s+/g, ' ') : raw.trim()
      if (text.length > max) return { problem: `${field.label} can be up to ${max} characters.` }
      if (text === '' && field.required) return { problem: `${field.label} is needed.` }
      return { value: text }
    }
    case 'choice':
      return typeof raw === 'string' && field.choices!.includes(raw) ? { value: raw } : { problem: `${field.label} must be one of: ${field.choices!.join(', ')}.` }
    case 'number':
      return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? { value: raw } : { problem: `${field.label} must be a number, zero or more.` }
    case 'ref':
      return find(state, field.ref!, raw as FieldValue) ? { value: raw as number } : { problem: `${field.label}: that ${WORLD[field.ref!].label.toLowerCase()} does not exist.` }
    case 'grid': {
      const grid = typeof raw === 'string' ? normalizeGrid(raw) : undefined
      return grid ? { value: grid } : { problem: `${field.label} must be an 8-digit grid, such as 0452 1873.` }
    }
    case 'map': {
      const map = typeof raw === 'string' ? maps.find((m) => sameMap(m, raw)) : undefined
      return map ? { value: map } : { problem: `${field.label} must be one of this campaign's maps.` }
    }
    case 'list': {
      const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : undefined
      if (!items || !items.every((i) => typeof i === 'string' || typeof i === 'number')) return { problem: `${field.label} must be a list of words.` }
      const words = items.map((i) => String(i).trim()).filter((i) => i !== '')
      if (words.length > MAX_LIST || words.some((w) => w.length > 60)) return { problem: `${field.label} can hold up to ${MAX_LIST} words of up to 60 characters.` }
      return { value: words }
    }
    case 'time':
      return typeof raw === 'string' && GAME_TIME.test(raw.trim()) ? { value: raw.trim() } : { problem: `${field.label} must be a game time, such as 1968-03-01T06:00.` }
    case 'maps': {
      if (!Array.isArray(raw)) return { problem: `${field.label} must be a list of maps.` }
      const chosen = maps.filter((m) => raw.some((r) => typeof r === 'string' && sameMap(r, m)))
      return chosen.length === raw.length ? { value: chosen } : { problem: `${field.label} must all be this campaign's maps.` }
    }
  }
}

// Checks a record's values against its table. `current` holds the values it has now, when it is being changed:
// fields the change leaves out keep them. Returns every field, cleaned, or the first problem.
export function cleanValues(
  table: WorldTable,
  input: Record<string, unknown>,
  state: WorldState,
  maps: string[],
  current?: { id: number; values: Record<string, FieldValue> }
): { values: Record<string, FieldValue> } | { problem: string } {
  const values: Record<string, FieldValue> = {}
  for (const field of WORLD[table].fields) {
    const raw = field.key in input ? input[field.key] : current?.values[field.key]
    const cleaned = cleanField(field, raw, state, maps)
    if ('problem' in cleaned) return cleaned
    values[field.key] = cleaned.value
  }
  // Fields only for some kinds of entity are left empty on any other.
  for (const field of WORLD[table].fields) if (field.kinds && !field.kinds.includes(String(values.kind))) values[field.key] = field.type === 'list' ? [] : field.type === 'number' || field.type === 'ref' ? null : ''
  const unknown = Object.keys(input).find((key) => !WORLD[table].fields.some((f) => f.key === key))
  if (unknown) return { problem: `'${unknown}' is not a field of a ${WORLD[table].label.toLowerCase()}.` }

  // Checks that span more than one field.
  if (table === 'area') {
    const theaterMaps = (find(state, 'theater', values.theater)?.values.maps ?? []) as string[]
    if (theaterMaps.length > 0 && !theaterMaps.some((m) => sameMap(m, String(values.map)))) return { problem: 'That map is not part of the area’s theater.' }
    if ((values.sw === '') !== (values.ne === '')) return { problem: 'Give both corners of the area, or neither.' }
    if (values.sw !== '' && !(String(values.sw).slice(0, 4) < String(values.ne).slice(0, 4) && String(values.sw).slice(4) < String(values.ne).slice(4))) {
      return { problem: 'The north-east corner must be north and east of the south-west corner.' }
    }
  }
  if (table === 'entity') {
    const area = find(state, 'area', values.area)
    if (area && area.values.theater !== values.theater) return { problem: 'That area is in a different theater.' }
    if (area && values.map === '') values.map = area.values.map ?? ''
    if (area && values.map !== '' && !sameMap(String(values.map), String(area.values.map))) return { problem: 'That area is on a different map.' }
    if (values.grid !== '' && values.map === '') return { problem: 'A grid needs a map.' }
  }
  if (table === 'knowledge' && current && values.replacedBy === current.id) return { problem: 'A belief cannot replace itself.' }
  return { values }
}

// The records that point at this one. A record others depend on is not removed from under them.
export function dependents(state: WorldState, table: WorldTable, id: number): { table: WorldTable; record: WorldRecord }[] {
  const found: { table: WorldTable; record: WorldRecord }[] = []
  for (const other of WORLD_TABLES) {
    const refs = WORLD[other].fields.filter((f) => f.type === 'ref' && f.ref === table)
    for (const record of state[other]) {
      if (other === table && record.id === id) continue
      if (refs.some((f) => record.values[f.key] === id)) found.push({ table: other, record })
    }
  }
  return found
}

const shown = (field: FieldDef, value: FieldValue | undefined, state: WorldState): string => {
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) return 'none'
  if (field.type === 'ref') {
    const record = find(state, field.ref!, value)
    return record ? nameOf(field.ref!, record.values) : `#${String(value)}`
  }
  if (Array.isArray(value)) return value.join(', ')
  const text = String(value)
  return text.length > 40 ? `${text.slice(0, 37)}...` : text
}

// One plain sentence for the history: what was done to which record.
export function describe(
  table: WorldTable,
  before: Record<string, FieldValue> | null,
  after: Record<string, FieldValue> | null,
  state: WorldState
): string {
  const label = WORLD[table].label.toLowerCase()
  if (!before && after) return `Added ${label} "${nameOf(table, after)}".`
  if (before && !after) return `Removed ${label} "${nameOf(table, before)}".`
  if (!before || !after) return `Changed a ${label}.`
  const changes = WORLD[table].fields
    .filter((f) => JSON.stringify(before[f.key] ?? null) !== JSON.stringify(after[f.key] ?? null))
    .map((f) => (f.type === 'long' ? f.label.toLowerCase() : `${f.label.toLowerCase()} ${shown(f, before[f.key], state)} → ${shown(f, after[f.key], state)}`))
  return changes.length === 0 ? `Saved ${label} "${nameOf(table, after)}" unchanged.` : `${WORLD[table].label} "${nameOf(table, after)}": ${changes.join('; ')}.`
}

// The change that puts a record back the way it was before an event.
export function undoOf(event: { table: WorldTable; recordId: number; before: Record<string, FieldValue> | null; after: Record<string, FieldValue> | null }): Change & {
  restoreId?: number
} {
  if (!event.before) return { op: 'remove', table: event.table, id: event.recordId }
  if (!event.after) return { op: 'create', table: event.table, values: event.before, restoreId: event.recordId }
  return { op: 'update', table: event.table, id: event.recordId, values: event.before }
}

// Fills in what is worked out from the whole record of events rather than stored: which events were corrected,
// and which later changes to the same record were built on something since corrected.
export function annotate(events: Omit<WorldEvent, 'correctedBy' | 'needsReview'>[]): WorldEvent[] {
  const correctedBy = new Map<number, number>()
  for (const e of events) if (e.corrects !== null) correctedBy.set(e.corrects, e.id)
  // Few events are ever corrected, so only those are looked through for each of a long history's.
  const corrected = events.filter((e) => correctedBy.has(e.id))
  return events.map((e) => {
    const builtOnCorrected = corrected.some(
      (earlier) =>
        earlier.table === e.table &&
        earlier.recordId === e.recordId &&
        earlier.id < e.id &&
        e.id < correctedBy.get(earlier.id)! &&
        e.corrects === null
    )
    return { ...e, correctedBy: correctedBy.get(e.id) ?? null, needsReview: builtOnCorrected && !correctedBy.has(e.id) }
  })
}

// --- Applying changes ---------------------------------------------------------------------------------------------
// The rules of the change service, free of any storage so the main process, the browser preview and the tests all
// run the same code. The caller keeps the data: the main process in the campaign file, the preview in memory.

export type StoredEvent = Omit<WorldEvent, 'correctedBy' | 'needsReview'>

export interface WorldData {
  state: WorldState
  events: StoredEvent[]
  // The next ID to give out per table. IDs are never reused, so an old event can never point at a new record.
  next: Partial<Record<WorldTable, number>>
}

export const emptyWorldData = (): WorldData => ({ state: emptyWorld(), events: [], next: {} })

export interface ChangeMeta {
  actor: Actor
  // Why the change was made. Optional for a person's own edits, required for a correction.
  reason?: string
}

export interface Applied {
  data: WorldData
  event: StoredEvent
  // The record as it now stands; null when the change removed it.
  record: WorldRecord | null
}

// Thrown when a change is not allowed. The message is written for the person at the screen.
export class ChangeRefused extends Error {}

// When a side learned a belief: the game time it is first held at, and again when it is graded anew (a photo confirms a
// report). Setting one aside as superseded is no news of it, and a correction puts back the time it had.
function stampLearned(values: Record<string, FieldValue>, before: Record<string, FieldValue> | null, gameTime: string | undefined): Record<string, FieldValue> {
  if (gameTime === undefined || (before && (values.status === before.status || values.status === 'superseded'))) return values
  return { ...values, learned: gameTime }
}

// What a change needs to know of the campaign. Its game time dates what a side learns.
export interface ChangeCampaign {
  maps: string[]
  cycle: number
  gameTime?: string
}

export function applyChange(
  data: WorldData,
  campaign: ChangeCampaign,
  change: Change,
  meta: ChangeMeta,
  now: Date,
  extra: { corrects?: number; restoreId?: number } = {}
): Applied {
  const table = change.table
  if (!isWorldTable(table)) throw new ChangeRefused('That is not a kind of record.')
  const reason = (meta.reason ?? '').trim()
  if (reason.length > MAX_REASON) throw new ChangeRefused(`A reason can be up to ${MAX_REASON} characters.`)
  const stamp = now.toISOString()
  const { state } = data
  const next = { ...data.next }
  let record: WorldRecord | null
  let before: Record<string, FieldValue> | null = null
  const dated = (values: Record<string, FieldValue>) => (table === 'knowledge' && extra.corrects === undefined ? stampLearned(values, before, campaign.gameTime) : values)

  if (change.op === 'create') {
    const cleaned = cleanValues(table, change.values, state, campaign.maps)
    if ('problem' in cleaned) throw new ChangeRefused(cleaned.problem)
    let id = extra.restoreId
    if (id !== undefined) {
      if (find(state, table, id)) throw new ChangeRefused('That record already exists again.')
    } else {
      id = next[table] ?? 1
      next[table] = id + 1
    }
    record = { id, values: dated(cleaned.values), createdAt: stamp, updatedAt: stamp }
  } else {
    const current = find(state, table, change.id)
    if (!current) throw new ChangeRefused(`That ${WORLD[table].label.toLowerCase()} no longer exists.`)
    before = current.values
    if (change.op === 'update') {
      const cleaned = cleanValues(table, change.values, state, campaign.maps, current)
      if ('problem' in cleaned) throw new ChangeRefused(cleaned.problem)
      record = { ...current, values: dated(cleaned.values), updatedAt: stamp }
    } else {
      const used = dependents(state, table, current.id)
      if (used.length > 0) {
        const names = used.slice(0, 3).map((u) => `${WORLD[u.table].label.toLowerCase()} "${nameOf(u.table, u.record.values)}"`)
        throw new ChangeRefused(`It is still used by ${names.join(', ')}${used.length > 3 ? ` and ${used.length - 3} more` : ''}. Change or remove those first.`)
      }
      record = null
    }
  }

  const recordId = record?.id ?? (change as { id: number }).id
  const rows = state[table].filter((r) => r.id !== recordId)
  const newState: WorldState = { ...state, [table]: record ? [...rows, record].sort((a, b) => a.id - b.id) : rows }
  const after = record?.values ?? null
  const event: StoredEvent = {
    id: (data.events[data.events.length - 1]?.id ?? 0) + 1,
    at: stamp,
    cycle: campaign.cycle,
    kind: change.op,
    actor: meta.actor,
    table,
    recordId,
    scope: scopeOf(table, (after ?? before)!),
    summary: describe(table, before, after, newState),
    reason,
    before,
    after,
    corrects: extra.corrects ?? null
  }
  return { data: { state: newState, events: [...data.events, event], next }, event, record }
}

// Undoes one event: puts the record back as it was before it. The corrected event stays in the history; the
// correction is a new event that points at it and carries the reason.
export function applyCorrection(data: WorldData, campaign: ChangeCampaign, eventId: number, meta: ChangeMeta, now: Date): Applied {
  if ((meta.reason ?? '').trim() === '') throw new ChangeRefused('A correction needs a reason.')
  const target = annotate(data.events).find((e) => e.id === eventId)
  if (!target) throw new ChangeRefused('That event was not found.')
  if (target.correctedBy !== null) throw new ChangeRefused('That event has already been corrected.')
  if (target.table === 'campaign') throw new ChangeRefused('That event records something that happened to the campaign, so there is no record to put back.')
  const { restoreId, ...undo } = undoOf({ ...target, table: target.table })
  return applyChange(data, campaign, undo as Change, meta, now, { corrects: eventId, restoreId })
}

// A campaign with no theater yet is given one holding all its maps, so a small campaign never has to think about
// theaters. Returns undefined when there is already a theater.
export function defaultTheater(data: WorldData, campaign: { name: string; maps: string[]; cycle: number }, now: Date): Applied | undefined {
  if (data.state.theater.length > 0) return undefined
  return applyChange(
    data,
    campaign,
    { op: 'create', table: 'theater', values: { name: campaign.name, status: 'active', maps: campaign.maps, description: '' } },
    { actor: 'app', reason: 'Every campaign starts with one theater holding all its maps.' },
    now
  )
}

// Records something that happened to the campaign as a whole. It changes no record and cannot be undone.
export function addNote(data: WorldData, cycle: number, summary: string, meta: ChangeMeta, now: Date): Applied {
  const event: StoredEvent = {
    id: (data.events[data.events.length - 1]?.id ?? 0) + 1,
    at: now.toISOString(),
    cycle,
    kind: 'note',
    actor: meta.actor,
    table: 'campaign',
    recordId: 0,
    scope: 'all',
    summary,
    reason: (meta.reason ?? '').trim(),
    before: null,
    after: null,
    corrects: null
  }
  return { data: { ...data, events: [...data.events, event] }, event, record: null }
}

// How a side's beliefs are put to the team, in the words of the period (decision B21): each is an item S-2 holds,
// graded the way US order-of-battle work graded them. The stored values are unchanged; this is how they are shown
// and chosen. "estimated" and "assumed" are both Possible; a new item can be Possible only as "estimated".
export const BELIEF_STATUS_LABELS: Record<string, string> = {
  confirmed: 'Confirmed',
  reported: 'Probable',
  estimated: 'Possible',
  assumed: 'Possible',
  superseded: 'Superseded'
}
export const BELIEF_STATUS_CHOICES = ['confirmed', 'reported', 'estimated', 'superseded'] as const
export const BELIEF_STATUS_HELP = 'Confirmed: seen by the team, photographed or captured. Probable: from a reliable source, not yet confirmed. Possible: one weak source, or deduced. Superseded: replaced by a newer item.'

// The spot report form: SALUTE, the six things a team reported about what it saw.
export const SALUTE = [
  ['S', 'Size', 'how many'],
  ['A', 'Activity', 'what they were doing'],
  ['L', 'Location', 'grid, or where'],
  ['U', 'Unit', 'uniform, insignia, who they are'],
  ['T', 'Time', 'when seen'],
  ['E', 'Equipment', 'weapons and gear']
] as const
