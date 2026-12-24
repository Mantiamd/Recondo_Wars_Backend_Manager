import type { AiRequest, CheckedProposal } from './aiJobs'
import { lastDay, LIMITS, type Operation, type StoryEntry } from './aiStory'
import type { CampaignEnded } from './ending'
import type { LandingUse } from './habits'
import { distance, type Point } from './mapSearch'
import { dayOf, firstCycleOf, type Mission, type MissionInstruction } from './mission'
import data from './otherSide.json'
import type { EnemyOutcome, Stood } from './outcome'
import prompts from './prompts.json'
import { placesOf } from './rules'
import { normalizeGrid } from './rw2/contract'
import type { ExportDocument } from './rw2/exportDocument'
import { systemFor } from './rw2/registry'
import { find, nameOf, type FieldValue, type WorldEvent, type WorldRecord, type WorldState } from './world'

// The Other Side (docs/CAMPAIGN_ENDING_PROPOSAL.md sections 7 and 10): what the enemy really had, beside what the players
// believed, mission by mission and for the whole campaign. It is the ONE exception to "three views, kept apart": the
// players may read it once the campaign has ended AND the game master has released it.
//
// Three things hold it to that:
//   otherSideOpen   the only place that decides whether players may see it.
//   buildOtherSide  the page is made field by field, as board.ts is: nothing gets on it that is not named here. Never: Steam
//                   UIDs, Discord accounts, notes on people, debrief answers, the game master's guidance, concept, director's
//                   notes, enemy orders or plan, AI prompts and replies, classnames and settings.
//   Release         what is released is a frozen copy the game master has read; nothing later reaches it.
//
// Pure: used by the main process, the window and the tests.

// --- Who may see it ------------------------------------------------------------------------------------------------------

// Where a release puts the page. Kept with each release, so that one made for the app alone never puts it anywhere else.
export type ReleasePlace = 'app'

export interface Release {
  // Real time, ISO.
  at: string
  // The end it was released at (CampaignEnded.at): once the campaign is reopened and ended again it counts for nothing.
  end: string
  covers: ReleasePlace[]
}

// Whether players may see the page. Player mode asks this, and anything else that would ever show it must.
export const otherSideOpen = (ended: CampaignEnded | undefined, release: Release | undefined, place: ReleasePlace = 'app'): boolean =>
  ended !== undefined && release !== undefined && release.end === ended.at && release.covers.includes(place)

// --- The page ------------------------------------------------------------------------------------------------------------

// What became of something the enemy had on a mission: the team and it met; it was there and never touched; the game never
// brought it up (nobody came near, or it was never called); or the results do not say.
export const FATES = ['met', 'untouched', 'notUp', 'unknown'] as const
export type Fate = (typeof FATES)[number]
export const FATE_WORDS: Record<Fate, string> = {
  met: 'Met the team',
  untouched: 'There, and never touched',
  notUp: 'Never called or brought up',
  unknown: 'Not recorded'
}

export interface EnemyPlacement {
  id: string
  name: string
  // What it was, by the system's own label: "Area Patrol".
  what: string
  // Eight digits each; an enemy with several positions (guns) has several.
  grids: string[]
  fate: Fate
  // Its own men lost and those it killed, when the game counted them.
  lost?: number
  killed?: number
  // The nearest of the team's landings: how far, and which.
  landing?: { use: LandingUse; metres: number }
}

export interface Believed {
  id: string
  text: string
  grid?: string
  status: string
  // Held when the team went out, or brought home from this mission.
  when: 'before' | 'after'
  // How far off it was from the thing it was about, when that thing was on this mission.
  off?: number
}

export interface Spotted {
  by: string
  day: number
  // The game's clock ("09:01") and place, when it gave them.
  clock?: string
  grid?: string
}

export interface PageLanding {
  use: LandingUse
  method: string
  grid: string
  time: string
  day?: number
  // Who was near enough to notice, nearest first; undefined when the app does not judge it (a boat, on foot).
  seenBy?: { name: string; metres: number }[]
}

export interface OtherMission {
  // The mission's first cycle, which names it.
  cycle: number
  title: string
  map: string
  // The map's width in metres, for drawing on its sheet.
  metres?: number
  team?: string
  wentOut?: string
  days: number
  account?: string
  enemy?: EnemyPlacement[]
  believed?: Believed[]
  spotted?: Spotted[]
  landings?: PageLanding[]
  // What the enemy commander made of it, by turn.
  commander?: { title: string; text: string }[]
}

export interface PageCharacter {
  id: string
  name: string
  role: string
  became: string
}

export interface OtherWhole {
  outcome?: EnemyOutcome
  verdict?: string
  background?: string
  plan?: { cycle: number; gameTime: string; text: string }[]
  people?: PageCharacter[]
}

export interface OtherSidePage {
  endedOn: string
  missions: OtherMission[]
  whole: OtherWhole
}

export const MISSION_PARTS = ['account', 'enemy', 'believed', 'spotted', 'landings', 'commander'] as const
export type MissionPart = (typeof MISSION_PARTS)[number]
export const WHOLE_PARTS = ['outcome', 'verdict', 'background', 'plan', 'people'] as const
export type WholePart = (typeof WHOLE_PARTS)[number]
export const PART_WORDS: Record<MissionPart | WholePart, string> = {
  account: 'Both sides of it',
  enemy: 'What the enemy had there',
  believed: 'What you believed',
  spotted: 'Where you were spotted',
  landings: 'Your landings, and who noticed',
  commander: 'What the enemy commander made of it',
  outcome: 'How it came out for the enemy',
  verdict: 'The verdict',
  background: 'What was really behind it',
  plan: 'The enemy’s plan, as it changed',
  people: 'What became of them'
}

// A part of the page by name: "m3" a mission, "m3/enemy" a part of one, "whole/plan" a part of the campaign's.
export const missionKey = (cycle: number): string => `m${cycle}`
export const partKey = (section: string, part: MissionPart | WholePart): string => `${section}/${part}`

// --- Building it -----------------------------------------------------------------------------------------------------------

export interface OtherSideFacts {
  endedOn: string
  // Every mission that was played, oldest first, and each day's results by its cycle.
  operations: readonly Operation[]
  results: ReadonlyMap<number, ExportDocument>
  state: WorldState
  events: readonly WorldEvent[]
  // Metres across, by world name in lower case.
  mapSizes: ReadonlyMap<string, number>
  mapCount: number
  outcome: { enemy: EnemyOutcome; verdict: string }
  story: readonly StoryEntry[]
  // People with a face the missions held (cast.ts), in words.
  cast: readonly { name: string; role: string; now: string; entity?: number }[]
}

const STEAM_ID = /7656119\d{10}/g
const clean = (value: unknown, max: number = LIMITS.text): string => (typeof value === 'string' ? value.replace(STEAM_ID, '').trim().slice(0, max) : '')
const same = (a: unknown, b: unknown) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase()

export const pointOfGrid = (grid: string): Point | undefined => {
  const g = normalizeGrid(grid)
  return g ? [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4)) * 10 + 5] : undefined
}
const between = (a: string, b: string): number | undefined => {
  const from = pointOfGrid(a)
  const to = pointOfGrid(b)
  return from && to ? Math.round(distance(from, to) / 10) * 10 : undefined
}

// Whether a system on a mission is the enemy's: never the villagers, the animals, the players' own, or a place with nobody.
const isEnemys = (i: MissionInstruction): boolean => !i.background && !i.scenery && !data.notEnemySystems.includes(i.type) && (i.faction !== '' || data.enemySystems.includes(i.type))
const nameFor = (i: MissionInstruction): string => clean(i.label, 120) || labelOf(i.type)
const labelOf = (type: string, kind: 'instruction' | 'section' = 'instruction'): string => systemFor(kind, type)?.label ?? 'Enemy'

type Fields = ReadonlyMap<string, unknown>
const says = (value: unknown): boolean => (Array.isArray(value) ? value.length > 0 : typeof value === 'number' ? value > 0 : typeof value === 'string' ? value !== '' : value === true)
const metIn = (fields: Fields): boolean => data.signs.some((key) => (key === 'progress' ? Array.isArray(fields.get(key)) && says((fields.get(key) as unknown[])[0]) : says(fields.get(key))))
const notUpIn = (fields: Fields): boolean => Object.entries(data.notUp).some(([key, value]) => fields.get(key) === value)

// The ids the air support's results name as hit: its kills are not on the system's own count.
function hitFromTheAir(doc: ExportDocument | undefined): Set<string> {
  const ids = new Set<string>()
  const walk = (value: unknown): void => {
    if (!Array.isArray(value)) return
    if (value[0] === 'from' && typeof value[1] === 'string') ids.add(value[1])
    value.forEach(walk)
  }
  const air = doc?.results.get('air')
  walk(air?.get('men'))
  walk(air?.get('destroyed'))
  return ids
}

function fateOn(day: Mission, doc: ExportDocument | undefined, id: string): Fate {
  const fields = doc?.results.get(id)
  if ((fields && metIn(fields)) || hitFromTheAir(doc).has(id)) return 'met'
  const spawn = day.spawns?.instructions.find((s) => s.id === id)
  if ((fields && notUpIn(fields)) || spawn?.spawned === 0) return 'notUp'
  return fields || spawn ? 'untouched' : 'unknown'
}

const countOf = (fields: Fields | undefined, key: string): number => (typeof fields?.get(key) === 'number' ? (fields.get(key) as number) : 0)

// The contacts of one system's results, as the game wrote them, of one kind.
function contactsOf(fields: Fields, kind: string): { clock?: string; grid?: string }[] {
  const contacts = fields.get('contacts')
  if (!Array.isArray(contacts)) return []
  return contacts.flatMap((c) => {
    const pairs = new Map((Array.isArray(c) ? c : []).filter((p): p is [string, unknown] => Array.isArray(p) && typeof p[0] === 'string'))
    if (pairs.get('kind') !== kind) return []
    const clock = pairs.get('clock')
    const grid = normalizeGrid(String(pairs.get('grid') ?? ''))
    return [{ ...(typeof clock === 'string' && /^\d{1,2}:\d{2}$/.test(clock) ? { clock } : {}), ...(grid ? { grid } : {}) }]
  })
}

function enemyOf(operation: Operation, results: OtherSideFacts['results']): EnemyPlacement[] {
  const landings = lastDay(operation).landings ?? []
  const found = new Map<string, EnemyPlacement>()
  for (const day of operation.days) {
    const doc = results.get(day.cycle)
    for (const i of day.instructions.filter(isEnemys)) {
      const grids = placesOf(i).flatMap((g) => normalizeGrid(g) ?? [])
      const fields = doc?.results.get(i.id)
      const fate = fateOn(day, doc, i.id)
      // A camp stands on every day of a mission: it is one thing, and what happened to it on any day happened to it.
      const key = `${i.id} ${grids.join(' ')}`
      const before = found.get(key)
      const lost = (before?.lost ?? 0) + countOf(fields, 'kia')
      const killed = (before?.killed ?? 0) + countOf(fields, 'enemyKilled')
      const near = landings
        .flatMap((l) => grids.flatMap((g) => between(g, l.grid) ?? []).map((metres) => ({ use: l.use, metres })))
        .sort((a, b) => a.metres - b.metres)[0]
      found.set(key, {
        id: before?.id ?? `e${found.size + 1}`,
        name: nameFor(i),
        what: labelOf(i.type),
        grids,
        fate: before && FATES.indexOf(before.fate) < FATES.indexOf(fate) ? before.fate : fate,
        ...(lost > 0 ? { lost } : {}),
        ...(killed > 0 ? { killed } : {}),
        ...(near ? { landing: near } : {})
      })
    }
  }
  return [...found.values()]
}

function spottedOn(operation: Operation, results: OtherSideFacts['results']): Spotted[] {
  return operation.days.flatMap((day) =>
    [...(results.get(day.cycle)?.results ?? [])].flatMap(([id, fields]): Spotted[] => {
      const i = day.instructions.find((x) => x.id === id)
      const by = i ? nameFor(i) : labelOf(String(fields.get('type') ?? id), 'section')
      const seen = contactsOf(fields, 'detected')
      // Detected, and the contact itself no longer among the newest five the game keeps.
      const rows = seen.length > 0 ? seen : fields.get('detected') === true ? [{}] : []
      return rows.map((c) => ({ by, day: dayOf(day), ...c }))
    })
  )
}

// A belief as it stood at a moment, from its history: undefined when it was not held then.
function heldAt(events: readonly WorldEvent[], before: string): Record<string, FieldValue> | undefined {
  const last = events.filter((e) => e.at < before && e.correctedBy === null && e.corrects === null).at(-1)
  return last?.after && last.after.status !== 'superseded' ? last.after : undefined
}

const FAR_FUTURE = '9999'
export const BELIEFS_SHOWN = 16

function believedOn(operation: Operation, facts: OtherSideFacts, placed: readonly MissionInstruction[]): Believed[] {
  const first = operation.days[0]!
  const map = first.map
  const out = first.issuedAt ?? ''
  // What came home from it: everything learned until the same team went out again.
  const next = facts.operations
    .filter((o) => o.days[0]!.team === first.team)
    .map((o) => o.days[0]!.issuedAt ?? '')
    .filter((at) => at > out)
    .sort()[0]
  const rows = facts.state.knowledge
    .filter((k) => k.values.side === 'blufor')
    .flatMap((k): { row: Believed; at: string; learned: string }[] => {
      const history = facts.events.filter((e) => e.table === 'knowledge' && e.recordId === k.id)
      const made = history.find((e) => e.kind === 'create')?.at ?? k.createdAt
      const when = made < out ? 'before' : 'after'
      const values = history.length > 0 ? heldAt(history, when === 'before' ? out : (next ?? FAR_FUTURE)) : k.values.status === 'superseded' ? undefined : k.values
      if (!values) return []
      if (when === 'after' && next !== undefined && made >= next) return []
      const grid = normalizeGrid(String(values.grid ?? ''))
      const here = values.map ? same(values.map, map) : facts.mapCount <= 1
      const subject = values.subject === null || values.subject === undefined ? undefined : placed.find((i) => i.entity === values.subject)
      // One with no place says nothing on this map, unless it came home from this mission or is about something on it.
      if (grid ? !here : when === 'before' && !subject) return []
      const off = grid && subject ? placesOf(subject).flatMap((g) => between(g, grid) ?? []).sort((a, b) => a - b)[0] : undefined
      const text = clean(values.belief, 1000)
      return text === '' ? [] : [{ row: { id: `b${k.id}`, text, ...(grid ? { grid } : {}), status: String(values.status ?? 'reported'), when, ...(off !== undefined ? { off } : {}) }, at: made, learned: String(values.learned ?? '') }]
    })
  return rows
    .sort((a, b) => b.learned.localeCompare(a.learned) || b.at.localeCompare(a.at))
    .slice(0, BELIEFS_SHOWN)
    .reverse()
    .map((r) => r.row)
}

const STOOD_WORDS: Record<Stood, string> = { standing: 'Still there on the last day', withdrawn: 'Gone from the area', destroyed: 'Dead' }

function peopleOf(facts: OtherSideFacts): PageCharacter[] {
  const met = new Map(facts.cast.filter((c) => c.entity !== undefined).map((c) => [c.entity, c.now]))
  const named = facts.state.entity
    .filter((e) => e.values.kind === 'character')
    .map((e): PageCharacter => {
      const stood: Stood = e.values.status === 'destroyed' || e.values.status === 'withdrawn' ? e.values.status : 'standing'
      const now = met.get(e.id)
      return { id: `w${e.id}`, name: clean(nameOf('entity', e.values), 120), role: clean(e.values.description, 1500), became: now ? sentence(now) : STOOD_WORDS[stood] }
    })
  const others = facts.cast
    .filter((c) => c.entity === undefined)
    .map((c, n): PageCharacter => ({ id: `c${n + 1}`, name: clean(c.name, 120), role: clean(c.role, 300), became: sentence(c.now) }))
  return [...named, ...others].filter((p) => p.name !== '')
}
const sentence = (words: string) => words.slice(0, 1).toUpperCase() + words.slice(1)

export function buildOtherSide(facts: OtherSideFacts): OtherSidePage {
  const opfor = facts.story.filter((e) => e.view === 'opfor')
  const missions = facts.operations.map((operation): OtherMission => {
    const last = lastDay(operation)
    const first = operation.days[0]!
    const team = find(facts.state, 'team', last.team)
    const metres = facts.mapSizes.get(last.map.toLowerCase())
    const cycles = new Set(operation.days.map((d) => d.cycle))
    const brief = [...operation.days].reverse().find((d) => d.brief)?.brief
    return {
      cycle: firstCycleOf(last),
      // Never the mission's own title, which may be the game master's: the one on the order.
      title: clean(brief?.title, LIMITS.title) || `Mission, cycle ${firstCycleOf(last)}`,
      map: last.map,
      ...(metres ? { metres } : {}),
      ...(team ? { team: clean(nameOf('team', team.values), 120) } : {}),
      ...(first.time ? { wentOut: first.time } : {}),
      days: operation.days.length,
      enemy: enemyOf(operation, facts.results),
      believed: believedOn(operation, facts, operation.days.flatMap((d) => d.instructions)),
      spotted: spottedOn(operation, facts.results),
      landings: (last.landings ?? []).map((l) => ({
        use: l.use,
        method: clean(l.method, 60),
        grid: l.grid,
        time: clean(l.time, 30),
        ...(l.day !== undefined ? { day: l.day } : {}),
        ...(l.seenBy ? { seenBy: l.seenBy.map((s) => ({ name: clean(s.name, 120), metres: s.metres })) } : {})
      })),
      commander: opfor
        .filter((e) => e.kind === 'turn' && cycles.has(e.cycle))
        .sort((a, b) => a.cycle - b.cycle)
        .map((e) => ({ title: clean(e.title, LIMITS.title), text: clean(e.text) }))
    }
  })
  const { goals, places, counts } = facts.outcome.enemy
  return {
    endedOn: facts.endedOn,
    missions,
    whole: {
      outcome: { goals: goals.map((g) => ({ ...g, goal: clean(g.goal), counting: clean(g.counting, 120) })), places: places.map((p) => ({ ...p, name: clean(p.name, 120) })), counts: { ...counts } },
      verdict: clean(facts.outcome.verdict, 200),
      background: clean(facts.story.find((e) => e.view === 'gm' && e.kind === 'backstory')?.text),
      plan: opfor
        .filter((e) => e.kind === 'plan')
        .sort((a, b) => a.cycle - b.cycle)
        .map((e) => ({ cycle: e.cycle, gameTime: e.gameTime, text: clean(e.text) })),
      people: peopleOf(facts)
    }
  }
}

// --- The words on it, which the game master may change ------------------------------------------------------------------------

export interface Words {
  key: string
  // The part it stands in: "m3/enemy".
  part: string
  label: string
  text: string
  max: number
  long?: true
}

type Slot = Words & { set: (text: string) => void }

// Every piece of writing on the page. Grids, times, counts and distances are the record's, and are left out or left alone.
function slotsOf(page: OtherSidePage): Slot[] {
  const slots: Slot[] = []
  const add = <K extends string>(part: string, key: string, label: string, on: { [P in K]?: string }, field: K, max: number, long = false) =>
    slots.push({ key: `${part}/${key}`, part, label, text: on[field] ?? '', max, ...(long ? { long: true as const } : {}), set: (text) => void (on[field] = text as never) })
  for (const m of page.missions) {
    const section = missionKey(m.cycle)
    add(section, 'title', 'Heading', m, 'title', LIMITS.title)
    if (m.account !== undefined) add(partKey(section, 'account'), 'text', 'The account', m, 'account', LIMITS.text, true)
    for (const e of m.enemy ?? []) add(partKey(section, 'enemy'), e.id, e.what, e, 'name', 120)
    for (const b of m.believed ?? []) add(partKey(section, 'believed'), b.id, b.grid ?? 'No grid', b, 'text', 1000, true)
    m.commander?.forEach((c, n) => add(partKey(section, 'commander'), String(n + 1), c.title, c, 'text', LIMITS.text, true))
  }
  const { whole } = page
  for (const [n, g] of (whole.outcome?.goals ?? []).entries()) add(partKey('whole', 'outcome'), `g${n + 1}`, 'A goal', g, 'goal', 1000, true)
  for (const p of whole.outcome?.places ?? []) add(partKey('whole', 'outcome'), `p${p.id}`, sentence(p.kind), p, 'name', 120)
  if (whole.verdict !== undefined) add(partKey('whole', 'verdict'), 'text', 'The verdict', whole, 'verdict', 200)
  if (whole.background !== undefined) add(partKey('whole', 'background'), 'text', 'The background', whole, 'background', LIMITS.text, true)
  for (const p of whole.plan ?? []) add(partKey('whole', 'plan'), String(p.cycle), `After cycle ${p.cycle}`, p, 'text', LIMITS.text, true)
  for (const p of whole.people ?? []) {
    add(partKey('whole', 'people'), `${p.id}-name`, 'Name', p, 'name', 120)
    add(partKey('whole', 'people'), `${p.id}-role`, `${p.name}: who it was`, p, 'role', 1500, true)
    add(partKey('whole', 'people'), `${p.id}-became`, `${p.name}: what became of them`, p, 'became', 300)
  }
  return slots
}

export const wordsOf = (page: OtherSidePage): Words[] => slotsOf(page).map(({ set: _set, ...words }) => words)

// --- The draft the game master works on --------------------------------------------------------------------------------------

// A word changed by hand: what the record had, so that it is put on again when the page is prepared afresh, unless the
// record itself has changed since.
interface Edit {
  was: string
  now: string
}

interface Account {
  text: string
  // The mission as the page had it when the account was written: once that has changed, the account may no longer hold.
  of: string
  // Written or changed by the game master: never written over by the AI unless it is asked to.
  byHand?: true
}

export interface OtherSideDraft {
  // The end it was prepared at (CampaignEnded.at), and when.
  end: string
  preparedAt: string
  // As the record had it, without the accounts.
  page: OtherSidePage
  accounts: Record<string, Account>
  edits: Record<string, Edit>
  // The missions and parts left out, by name.
  left: string[]
}

// A short mark of a mission's facts, enough to tell that they have changed.
function markOf(mission: OtherMission): string {
  const text = JSON.stringify(mission)
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0
  return `${text.length}:${hash.toString(36)}`
}

// The page prepared afresh. What an earlier draft had that still holds is kept: the accounts, the words changed by hand
// where the record still says what it said, and what was left out.
export function draftFrom(page: OtherSidePage, before: OtherSideDraft | undefined, end: string, now: Date): OtherSideDraft {
  const words = new Map(wordsOf(page).map((w) => [w.key, w.text]))
  return {
    end,
    preparedAt: now.toISOString(),
    page,
    accounts: Object.fromEntries(Object.entries(before?.accounts ?? {}).filter(([key]) => page.missions.some((m) => missionKey(m.cycle) === key))),
    edits: Object.fromEntries(Object.entries(before?.edits ?? {}).filter(([key, e]) => words.get(key) === e.was)),
    left: before?.left ?? []
  }
}

// The page as it stands: with the accounts and the changed words, and with what is left out still on it.
export function draftPage(draft: OtherSideDraft): OtherSidePage {
  const page = structuredClone(draft.page)
  for (const slot of slotsOf(page)) {
    const edit = draft.edits[slot.key]
    if (edit && edit.was === slot.text) slot.set(edit.now)
  }
  for (const m of page.missions) m.account = draft.accounts[missionKey(m.cycle)]?.text ?? ''
  return page
}

const isLeft = (left: readonly string[], section: string, part?: MissionPart | WholePart) => left.includes(section) || (part !== undefined && left.includes(partKey(section, part)))
const empty = (value: unknown): boolean => value === undefined || value === '' || (Array.isArray(value) && value.length === 0)

// The page as players would have it: what is left out is gone, and with it any part there is nothing in and any words
// blanked by hand. The parts the team
// has to know are empty rather than missing (nobody spotted it, nobody noticed it) stay.
const SAID_WHEN_EMPTY: readonly string[] = ['enemy', 'believed', 'spotted']
export function releasable(draft: OtherSideDraft): OtherSidePage {
  const { endedOn, missions, whole } = draftPage(draft)
  const kept: OtherSidePage = { endedOn, missions: missions.filter((m) => !isLeft(draft.left, missionKey(m.cycle))), whole }
  for (const m of kept.missions) for (const part of MISSION_PARTS) if (isLeft(draft.left, missionKey(m.cycle), part) || (empty(m[part]) && !SAID_WHEN_EMPTY.includes(part))) delete m[part]
  for (const part of WHOLE_PARTS) if (isLeft(draft.left, 'whole', part) || empty(whole[part])) delete whole[part]
  for (const m of kept.missions) {
    m.title ||= `Mission, cycle ${m.cycle}`
    for (const e of m.enemy ?? []) {
      e.name ||= e.what
      // How far it was from a landing, and how far off a belief was, would each tell of the part left out.
      if (!m.landings) delete e.landing
    }
    if (m.believed) m.believed = m.believed.filter((b) => b.text !== '')
    if (!m.enemy) for (const b of m.believed ?? []) delete b.off
  }
  if (whole.people) whole.people = whole.people.filter((p) => p.name !== '')
  return kept
}

// The missions the AI has still to write: with no account, or one of its own from before the record changed.
export function accountsWanted(draft: OtherSideDraft): number[] {
  return draft.page.missions
    .filter((m) => {
      const key = missionKey(m.cycle)
      const account = draft.accounts[key]
      return !isLeft(draft.left, key, 'account') && (!account || account.text === '' || (!account.byHand && account.of !== markOf(m)))
    })
    .map((m) => m.cycle)
}

// Accounts by hand of missions whose record has changed since.
export const accountsInDoubt = (draft: OtherSideDraft): number[] => draft.page.missions.filter((m) => draft.accounts[missionKey(m.cycle)]?.byHand && draft.accounts[missionKey(m.cycle)]!.of !== markOf(m)).map((m) => m.cycle)

export function withAccount(draft: OtherSideDraft, cycle: number, text: string, byHand = false): OtherSideDraft {
  const mission = draft.page.missions.find((m) => m.cycle === cycle)
  if (!mission) return draft
  return { ...draft, accounts: { ...draft.accounts, [missionKey(cycle)]: { text: clean(text), of: markOf(mission), ...(byHand ? { byHand: true as const } : {}) } } }
}

// Words changed by the game master, by key. A key the page does not have, or words too long, refuses the lot.
export function withWords(draft: OtherSideDraft, changes: unknown): OtherSideDraft | undefined {
  if (typeof changes !== 'object' || changes === null || Array.isArray(changes)) return undefined
  const now = new Map(wordsOf(draftPage(draft)).map((w) => [w.key, w]))
  const record = new Map(wordsOf(draft.page).map((w) => [w.key, w.text]))
  let next = { ...draft, edits: { ...draft.edits } }
  for (const [key, value] of Object.entries(changes)) {
    const words = now.get(key)
    if (!words || typeof value !== 'string') return undefined
    const text = value.trim()
    if (text.length > words.max) return undefined
    if (text === words.text) continue
    const account = /^m(\d+)\/account\//.exec(key)
    if (account) next = withAccount(next, Number(account[1]), text, true)
    else if (text === record.get(key)) delete next.edits[key]
    else next.edits[key] = { was: record.get(key) ?? '', now: text }
  }
  return next
}

// Leaves a mission or a part of the page out, or puts it back.
export function withLeft(draft: OtherSideDraft, key: unknown, out: boolean): OtherSideDraft | undefined {
  const known = [...draft.page.missions.flatMap((m) => [missionKey(m.cycle), ...MISSION_PARTS.map((p) => partKey(missionKey(m.cycle), p))]), ...WHOLE_PARTS.map((p) => partKey('whole', p))]
  if (typeof key !== 'string' || !known.includes(key)) return undefined
  const others = draft.left.filter((k) => k !== key)
  return { ...draft, left: out ? [...others, key] : others }
}

// --- What a screen is given ---------------------------------------------------------------------------------------------------

export interface OtherSideView {
  // What players may read now: there only while otherSideOpen says so.
  released?: { page: OtherSidePage; at: string }
  // Dev mode only.
  gm?: {
    draft?: {
      page: OtherSidePage
      // As players would have it if it were released now.
      asReleased: OtherSidePage
      preparedAt: string
      left: string[]
      // Missions with no account yet, and those whose account is by hand and older than a change to the record.
      noAccount: number[]
      inDoubt: number[]
      // Whether players already have exactly this.
      isReleased: boolean
    }
    // Prepared at an earlier end: it has to be prepared again.
    outOfDate?: true
  }
}

// --- The account that joins the two sides ----------------------------------------------------------------------------------------

const ACCOUNT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['account'],
  properties: { account: { type: 'string', description: 'What happened on both sides of this mission: 120 to 220 words of plain prose in two or three short paragraphs.' } }
}

const USE_WORDS: Record<LandingUse, string> = { in: 'put in', out: 'picked up', feint: 'feint, nobody got on or off' }

// One mission, and only what the page itself will show of it (what the game master has left out is not in it), beside the
// unit's own journal entry, which the players have read, and the author's rules for the players' side. So the account can give nothing away that the page does not.
export function writeOtherSideRequest(mission: OtherMission, journal: string | undefined, rules: readonly string[] = []): AiRequest {
  const view = {
    rulesFromTheCampaignAuthor: rules,
    mission: mission.title,
    ...(mission.team ? { team: mission.team } : {}),
    daysInTheField: mission.days,
    theUnitsOwnJournalEntry: journal ?? 'None was written.',
    ...(mission.enemy
      ? {
          whatTheEnemyReallyHadThere: mission.enemy.map((e) => ({
            name: e.name,
            kind: e.what,
            grids: e.grids,
            whatBecameOfIt: FATE_WORDS[e.fate],
            ...(e.lost ? { itsOwnLosses: e.lost } : {}),
            ...(e.killed ? { playersItKilled: e.killed } : {}),
            ...(e.landing ? { fromTheNearestLanding: { landing: USE_WORDS[e.landing.use], metres: e.landing.metres } } : {})
          }))
        }
      : {}),
    ...(mission.believed
      ? {
          whatTheTeamBelieved: mission.believed.map((b) => ({
            belief: b.text,
            ...(b.grid ? { grid: b.grid } : {}),
            status: b.status,
            held: b.when === 'before' ? 'before the mission' : 'learned on it',
            ...(b.off !== undefined ? { metresFromTheTruth: b.off } : {})
          }))
        }
      : {}),
    ...(mission.spotted ? { whereTheTeamWasSpotted: mission.spotted.length > 0 ? mission.spotted : 'Nothing in the results shows that it was.' } : {}),
    ...(mission.landings
      ? {
          theTeamsLandings: mission.landings.map((l) => ({
            what: USE_WORDS[l.use],
            how: l.method,
            grid: l.grid,
            time: l.time,
            ...(l.seenBy ? { enemyNearEnoughToNotice: l.seenBy.length > 0 ? l.seenBy : 'none' } : { enemyNearEnoughToNotice: 'not known' })
          }))
        }
      : {}),
    ...(mission.commander ? { whatTheEnemyCommanderMadeOfIt: mission.commander.map((c) => c.text) } : {})
  }
  return { job: 'writeOtherSide', system: prompts.writeOtherSide.system.join('\n'), user: `Write the account of this mission from both sides.\n\n${JSON.stringify(view, null, 1)}`, schema: ACCOUNT_SCHEMA }
}

export function readAccount(reply: string): { account: string } | undefined {
  try {
    const v = JSON.parse(reply) as { account?: unknown } | null
    const account = clean(v?.account)
    return account === '' ? undefined : { account }
  } catch {
    return undefined
  }
}

// --- The enemy moves first ----------------------------------------------------------------------------------------------------------

// Set when a campaign is reopened after a release and the game master let the enemy move first: the world turns that have
// done it, by where each theater's clock is kept (JSON, a list). Gone once every theater's has.
export const ENEMY_FIRST_KEY = 'campaign.enemyMovesFirst'
// How long the enemy is taken to have had, when no game time has passed: the campaign's own clock does not move for it.
export const ENEMY_FIRST_HOURS = 24

export function readEnemyFirst(stored: string | undefined): string[] | undefined {
  if (stored === undefined) return undefined
  try {
    const v = JSON.parse(stored) as unknown
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}

const isFixed = (entity: WorldRecord): boolean => data.fixedKinds.includes(String(entity.values.kind)) || (entity.values.kind !== 'force' && entity.values.kind !== 'character' && data.fixedWords.some((w) => String(entity.values.name ?? '').toLowerCase().includes(w)))

// Words that would tell the enemy commander, who reads its own forces' descriptions and beliefs, why it moved.
const TELLS = /\bplayers? (?:\w+ ){0,3}(?:read|seen|saw|know|knew|shown)\b|\bcampaign (?:\w+ ){0,3}(?:ended|over|reopened)\b|\bweb ?site\b|\bmov(?:es|ed) first\b/i

// Holds that turn's proposals to what it is for. What cannot be moved stays where it is; and when no game time has passed
// (`only`), nothing happens but moves of what the enemy already has.
export function guardEnemyFirst(checked: CheckedProposal[], state: WorldState, only: boolean): CheckedProposal[] {
  return checked.map((p) => {
    const change = p.change
    if (p.problem) return p
    const update = 'table' in change && change.table === 'entity' && change.op === 'update' ? change : undefined
    const entity = update && find(state, 'entity', update.id)
    const moves = update !== undefined && ['grid', 'map', 'area'].some((k) => k in update.values)
    const words = 'values' in change ? [(change.values as Record<string, unknown>).description, (change.values as Record<string, unknown>).belief].filter((v) => typeof v === 'string').join(' ') : ''
    if (TELLS.test(words)) return { ...p, problem: 'It would tell the enemy why it moved. The enemy commander never learns that the campaign ended or that anything was read.' }
    if (entity && moves && isFixed(entity)) return { ...p, problem: 'It would move something that cannot be moved. A village, a base, a route or a tunnel complex stays where it is.' }
    if (!only) return p
    const allowed = entity && moves && entity.values.side === 'opfor' && Object.keys(update.values).every((k) => ['grid', 'map', 'area', 'description'].includes(k))
    return allowed ? p : { ...p, problem: 'No time has passed in the campaign: this turn only moves what the enemy already has to another place.' }
  })
}
