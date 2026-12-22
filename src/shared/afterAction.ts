import { reconLines, reconPhotosFrom } from './reconPhotos'
import { remainsCounts, remainsFrom } from './remains'
import { countOf, thingOfClass, UNKNOWN } from './aftermath'
import type { Mission } from './mission'
import { normalizeGrid } from './rw2/contract'
import type { ExportDocument } from './rw2/exportDocument'
import type { SqfValue } from './sqf/codec'
import { squareOf } from './squares'
import { playerTask, isPlayerTask } from './tasks'

// The after action report: what the team did and brought back, taken from the game's results for the player to
// read. The user plays in the missions (decision B19), so this reports only what the team itself would know: the
// tasks it was given and how each ended, what it carried back and turned in, what people told it, and the losses
// it inflicted. It is built from a fixed list of fields; anything else in the results (what else was out there,
// what never appeared, what the enemy noticed) stays with the game master.

export type Outcome = 'done' | 'partly' | 'notDone' | 'failed'

export interface TaskReport {
  // "Find and photograph the target".
  task: string
  // The name the task had in the mission, and where it was.
  name: string
  grid: string
  outcome: Outcome
  // "Done", "Partly done (1 of 2)", "Not done", "Failed".
  outcomeText: string
  // What the game confirmed, one fact a line.
  details: string[]
}

export interface AfterActionReport {
  tasks: TaskReport[]
  // What was turned in at an Intel Turn-In, one line a visit.
  broughtBack: string[]
  // What residents told the team.
  told: string[]
  // Enemy and civilians killed, as the game counted them.
  enemyKilled: number
  civiliansKilled: number
  // Enemy soldiers the team brought into a base handcuffed and alive (RW_2's fixed result prisoners, 0.9.19): one
  // line each, and how many. A prisoner snatch counts them.
  prisoners?: string[]
  prisonersBrought?: number
  // What aircraft killed and destroyed among what RW_2 placed (fixed result air, 0.9.19), as counts and kinds of
  // thing only: never the enemy system a thing belonged to.
  air?: string[]
  // Rigged rounds the team planted in the enemy's supplies (RW_2's Eldest Son, fixed result eldestSon), a line a day,
  // and how many. The supply chance and the detonations are the enemy's side and never in it.
  planted?: string[]
  riggedRounds?: number
  // The team's fallen carried home from the field into a base (RW_2's Remains system, fixed result remains;
  // remains.ts): a line a day, and how many. Never where they lay.
  remainsHome?: string[]
  remainsRecovered?: number
  // What the recon photos the team turned in show (RW_2 0.9.29, reconPhotos; reconPhotos.ts): kinds and counts only,
  // never a class, faction or grid. Over a mission of several days it is worked out again from every day's photos.
  recon?: string[]
  // Feint landings the debrief gave (landings.ts): that they were flown, never whether the enemy took them for real.
  feints?: string[]
}


// A list of [key, value] pairs, as RW_2 writes a record inside a result.
const record = (value: SqfValue | undefined): Map<string, SqfValue> => {
  const map = new Map<string, SqfValue>()
  if (Array.isArray(value)) for (const pair of value) if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string') map.set(pair[0], pair[1]!)
  return map
}
const text = (value: SqfValue | undefined): string => (typeof value === 'string' ? value.trim() : '')
const count = (value: SqfValue | undefined): number => (typeof value === 'number' && value > 0 ? Math.round(value) : 0)
const list = (value: SqfValue | undefined): SqfValue[] => (Array.isArray(value) ? value : [])
const clock = (value: SqfValue | undefined): string => text(record(value).get('clock'))
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const by = (who: string, at: string) => `${who ? ` by ${who}` : ''}${at ? ` at ${at}` : ''}`

// Grids as the game writes them: eight digits, no space.
const gridOf = (grid: string | undefined): string => (grid ? (normalizeGrid(grid) ?? grid) : '')

// Each objective names its own finished state.
const DONE = new Set(['completed', 'complete', 'destroyed', 'rescued', 'captured', 'photographed', 'recovered', 'sampled', 'retrieved', 'eliminated'])

function outcomeOf(fields: Map<string, SqfValue>): { outcome: Outcome; outcomeText: string } {
  const status = text(fields.get('status'))
  const progress = list(fields.get('progress'))
  const [got, of] = [count(progress[0]), count(progress[1])]
  if (DONE.has(status) || (of > 0 && got >= of)) return { outcome: 'done', outcomeText: 'Done' }
  if (status === 'failed') return { outcome: 'failed', outcomeText: 'Failed' }
  if (got > 0) return { outcome: 'partly', outcomeText: `Partly done (${got} of ${of})` }
  return { outcome: 'notDone', outcomeText: 'Not done' }
}

const PERSON_STATE: Record<string, string> = { free: 'not recovered', restrained: 'restrained but not brought back', extracted: 'brought back alive', dead: 'killed' }

// What the game confirmed about one task, from the fields that are the team's own doing.
function detailsOf(type: string, fields: Map<string, SqfValue>, done: boolean): string[] {
  const details: string[] = []
  const completedBy = text(fields.get('completedBy'))
  const completedAt = clock(fields.get('completedAt'))
  if (completedBy || completedAt) details.push(`Completed${by(completedBy, completedAt)}.`)

  if (fields.get('photoTaken') === true) {
    details.push(`Photograph taken${by(text(fields.get('photoTakenBy')), clock(fields.get('photoTakenAt')))}.${done ? '' : ' The film counts once it is turned in at an Intel Turn-In.'}`)
  }
  if (fields.get('tapped') === true) {
    const grid = text(fields.get('tapGrid'))
    details.push(`Line tapped${by(text(fields.get('tappedBy')), clock(fields.get('tappedAt')))}${grid ? `, at ${grid}` : ''}.`)
  }
  const samples = count(fields.get('samplesCollected'))
  if (samples > 0) details.push(`${plural(samples, 'soil sample')} taken at the site.${done ? '' : ' They count once turned in at an Intel Turn-In.'}`)
  if (fields.get('boxFound') === true) details.push(`The black box was recovered from the wreck.${done ? '' : ' It counts once turned in at an Intel Turn-In.'}`)

  const hvt = text(fields.get('hvtState'))
  if (type === 'hvt' && hvt) details.push(`The individual was ${PERSON_STATE[hvt] ?? hvt}.`)
  const pilot = text(fields.get('pilotState'))
  if (pilot) details.push(`The aircrew was ${PERSON_STATE[pilot] ?? pilot}.`)
  for (const entry of list(fields.get('prisoners'))) {
    const prisoner = record(entry)
    const state = text(prisoner.get('state'))
    const who = text(prisoner.get('extractedBy'))
    details.push(`${text(prisoner.get('name')) || 'A prisoner'}: ${PERSON_STATE[state] ?? state}${state === 'extracted' && who ? ` by ${who}` : ''}.`)
  }
  return details
}

// RW_2's fixed results, read by their IDs.
// How many items of the given classes (a recipe's documents: a ledger) were turned in at any Intel Turn-In or Home
// Base in one export (each visit's `items`, as class and count). The campaign chain's documents yield (chain.ts).
export function documentsTurnedIn(doc: ExportDocument | undefined, classes: readonly string[]): number {
  if (!doc || classes.length === 0) return 0
  const wanted = new Set(classes.map((c) => c.toLowerCase()))
  let n = 0
  for (const [, fields] of doc.results) {
    for (const entry of list(fields.get('turnIns'))) {
      for (const item of list(record(entry).get('items'))) {
        if (Array.isArray(item) && typeof item[0] === 'string' && wanted.has(item[0].toLowerCase())) n += count(item[1])
      }
    }
  }
  return n
}

export const PRISONERS_RESULT = 'prisoners'
export const AIR_RESULT = 'air'
export const ELDEST_SON_RESULT = 'eldestSon'

// RW_2's Eldest Son result for one session (fixed result eldestSon): whether a round was planted, the rounds planted
// that session (it starts at none each session), and the supply chance it ended on, which the next import sends back.
export interface EldestSonResult {
  status: string
  side: string
  chance: number
  maxChance: number
  itemsPlanted: number
  detonations: number
}

export function eldestSonFrom(doc: ExportDocument | undefined): EldestSonResult | undefined {
  const fields = doc?.results.get(ELDEST_SON_RESULT)
  if (!fields) return undefined
  const num = (v: SqfValue | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return { status: text(fields.get('status')), side: text(fields.get('side')), chance: num(fields.get('chance')), maxChance: num(fields.get('maxChance')), itemsPlanted: count(fields.get('itemsPlanted')), detonations: count(fields.get('detonations')) }
}

export interface PrisonerRow {
  grid: string
  by: string
}

// The enemy soldiers brought into a base, from a day's export. Civilians are never in it (the RW_2 side, 0.9.19), and
// a row naming one is skipped all the same.
export function prisonersFrom(doc: ExportDocument | undefined): PrisonerRow[] {
  const fields = doc?.results.get(PRISONERS_RESULT)
  if (!fields) return []
  return list(fields.get('prisoners')).flatMap((entry) => {
    const row = record(entry)
    if (text(row.get('side')).toLowerCase().startsWith('civ')) return []
    return [{ grid: gridOf(text(row.get('takenGrid'))), by: text(row.get('by')) }]
  })
}

export interface AirKills {
  // Men killed from aircraft, per instruction (or "radio" for the Radio system's hunters).
  men: { from: string; count: number; by: string[] }[]
  // Each vehicle, gun or object destroyed from aircraft.
  destroyed: { from: string; classname: string; grid: string; by: string }[]
}

// What aircraft killed and destroyed in a day, from its export; empty when the result is missing.
export function airKillsFrom(doc: ExportDocument | undefined): AirKills {
  const fields = doc?.results.get(AIR_RESULT)
  if (!fields) return { men: [], destroyed: [] }
  return {
    men: list(fields.get('men')).flatMap((entry) => {
      const row = record(entry)
      const n = count(row.get('count'))
      return n > 0 ? [{ from: text(row.get('from')), count: n, by: list(row.get('by')).map(text).filter(Boolean) }] : []
    }),
    destroyed: list(fields.get('destroyed')).map((entry) => {
      const row = record(entry)
      return { from: text(row.get('from')), classname: text(row.get('class')), grid: gridOf(text(row.get('grid'))), by: text(row.get('by')) }
    })
  }
}

// The systems whose people are civilians, so an air strike's dead among them are counted apart.
const CIVILIAN_SYSTEMS = new Set(['civilianActivity', 'civilianTraffic', 'civilianTrailPatrol'])

function airLines(mission: Mission, air: AirKills): string[] {
  const lines: string[] = []
  const callsigns = (names: string[]) => (names.length > 0 ? ` (${[...new Set(names)].join(', ')})` : '')
  const civilian = (from: string) => CIVILIAN_SYSTEMS.has(mission.instructions.find((i) => i.id === from)?.type ?? '')
  const enemy = air.men.filter((m) => !civilian(m.from))
  const civilians = air.men.filter((m) => civilian(m.from))
  const sum = (rows: { count: number }[]) => rows.reduce((n, r) => n + r.count, 0)
  if (enemy.length > 0) lines.push(`Air support${callsigns(enemy.flatMap((m) => m.by))} killed ${plural(sum(enemy), 'enemy soldier')}.`)
  if (civilians.length > 0) lines.push(`Air support${callsigns(civilians.flatMap((m) => m.by))} killed ${plural(sum(civilians), 'civilian')}.`)
  if (air.destroyed.length > 0) {
    const kinds = air.destroyed.map((d) => (d.classname && thingOfClass(d.classname)) || UNKNOWN)
    // A vehicle or object the wreck table does not know is named only as a target.
    const named = (k: string, n: number) => (k === UNKNOWN ? (n === 1 ? '1 target' : `${n} targets`) : countOf(k, n))
    const what = [...new Set(kinds)].map((k) => named(k, kinds.filter((x) => x === k).length)).join(', ')
    lines.push(`Air support${callsigns(air.destroyed.map((d) => d.by).filter(Boolean))} destroyed ${what}.`)
  }
  return lines
}

export function afterActionReport(mission: Mission, doc: ExportDocument): AfterActionReport {
  const report: AfterActionReport = { tasks: [], broughtBack: [], told: [], enemyKilled: 0, civiliansKilled: 0 }

  const prisoners = prisonersFrom(doc)
  if (prisoners.length > 0) {
    report.prisonersBrought = prisoners.length
    report.prisoners = prisoners.map((p) => `An enemy soldier${p.grid ? ` taken at ${p.grid}` : ''} was brought into base${p.by ? ` by ${p.by}` : ''}.`)
  }
  const air = airLines(mission, airKillsFrom(doc))
  if (air.length > 0) report.air = air
  const planted = eldestSonFrom(doc)?.itemsPlanted ?? 0
  if (planted > 0) {
    report.riggedRounds = planted
    report.planted = [`The team planted ${plural(planted, 'rigged round')} in the enemy's supplies.`]
  }

  const home = remainsCounts(remainsFrom(doc)).recovered
  if (home > 0) {
    report.remainsRecovered = home
    report.remainsHome = [`The team brought home the remains of ${home === 1 ? 'one of its fallen' : `${home} of its fallen`}.`]
  }

  const recon = reconLines(reconPhotosFrom([doc]))
  if (recon.length > 0) report.recon = recon

  for (const [id, fields] of doc.results) {
    const instruction = mission.instructions.find((i) => i.id === id)
    const type = text(fields.get('type')) || instruction?.type || ''

    // A Generic Composition is a place, not something the team was sent to do; a mortar only when it was hunted.
    const task = instruction ? playerTask({ ...instruction, type }) : undefined
    if (task && instruction) {
      const { outcome, outcomeText } = outcomeOf(fields)
      // A hunted target's grid is the enemy's: the team knew only the area it was suspected in.
      report.tasks.push({ task, name: instruction.label, grid: instruction.hunted ? '' : gridOf(instruction.grid) || text(fields.get('grid')), outcome, outcomeText, details: detailsOf(type, fields, outcome === 'done') })
    }

    for (const entry of list(fields.get('turnIns'))) {
      const visit = record(entry)
      const parts = [
        ...(list(visit.get('photographs')).length > 0 ? [`photos of ${plural(list(visit.get('photographs')).length, 'objective')}`] : []),
        ...(list(visit.get('reconPhotos')).length > 0 ? [plural(list(visit.get('reconPhotos')).length, 'recon photo')] : []),
        ...(list(visit.get('soilSamples')).length > 0 ? [plural(list(visit.get('soilSamples')).length, 'soil sample')] : []),
        ...(list(visit.get('blackboxes')).length > 0 ? [plural(list(visit.get('blackboxes')).length, 'black box', 'black boxes')] : [])
      ]
      const intel = list(visit.get('items')).reduce<number>((sum, item) => sum + (Array.isArray(item) ? count(item[1]) : 0), 0)
      if (intel > 0) parts.push(plural(intel, 'captured document or item', 'captured documents or items'))
      if (parts.length === 0) continue
      const who = [text(visit.get('player')), text(visit.get('group'))].filter(Boolean)
      report.broughtBack.push(`${who.length === 2 ? `${who[0]} (${who[1]})` : (who[0] ?? 'Someone')} turned in ${parts.join(', ')}${clock(visit.get('at')) ? ` at ${clock(visit.get('at'))}` : ''}.`)
    }

    for (const entry of list(fields.get('intelGiven'))) {
      const talk = record(entry)
      const about = text(talk.get('topic')) === 'objective' ? 'about what you were sent to find' : 'about enemy activity'
      report.told.push(`A resident told ${text(talk.get('player')) || 'the team'} ${about}${text(talk.get('clock')) ? ` at ${text(talk.get('clock'))}` : ''}.`)
    }

    // A system's own losses are the enemy's, except a village, which counts its dead apart.
    if (type !== 'civilianActivity') report.enemyKilled += count(fields.get('kia'))
    report.civiliansKilled += count(fields.get('civiliansKilled'))
  }
  return report
}

// The enemy brought back alive: RW_2's prisoners, and an HVT brought back, whom RW_2 reports with his objective and
// leaves out of its prisoners (a SEAL snatch may be built on an HVT whose lead names the man).
const HVT_BROUGHT_BACK = `The individual was ${PERSON_STATE.extracted}.`
export const prisonersTaken = (report: AfterActionReport | undefined): number =>
  (report?.prisonersBrought ?? 0) + (report?.tasks.filter((t) => t.details.includes(HVT_BROUGHT_BACK)).length ?? 0)

const RANK: Record<Outcome, number> = { notDone: 0, failed: 1, partly: 2, done: 3 }

// One report for a mission that ran over several days, from each day's own: a task counts as far as it got on
// its best day, with everything the game confirmed of it; what was brought back and told, and the losses, add up.
export function mergeReports(days: AfterActionReport[]): AfterActionReport {
  const merged: AfterActionReport = { tasks: [], broughtBack: [], told: [], enemyKilled: 0, civiliansKilled: 0 }
  for (const day of days) {
    for (const task of day.tasks) {
      const have = merged.tasks.find((t) => t.name === task.name && t.grid === task.grid && t.task === task.task)
      if (!have) {
        merged.tasks.push({ ...task, details: [...task.details] })
        continue
      }
      if (RANK[task.outcome] > RANK[have.outcome]) Object.assign(have, { outcome: task.outcome, outcomeText: task.outcomeText })
      for (const detail of task.details) if (!have.details.includes(detail)) have.details.push(detail)
    }
    merged.broughtBack.push(...day.broughtBack)
    merged.told.push(...day.told)
    merged.enemyKilled += day.enemyKilled
    merged.civiliansKilled += day.civiliansKilled
    if (day.prisoners?.length) merged.prisoners = [...(merged.prisoners ?? []), ...day.prisoners]
    if (day.prisonersBrought) merged.prisonersBrought = (merged.prisonersBrought ?? 0) + day.prisonersBrought
    if (day.air?.length) merged.air = [...(merged.air ?? []), ...day.air]
    if (day.planted?.length) merged.planted = [...(merged.planted ?? []), ...day.planted]
    if (day.riggedRounds) merged.riggedRounds = (merged.riggedRounds ?? 0) + day.riggedRounds
    if (day.remainsHome?.length) merged.remainsHome = [...(merged.remainsHome ?? []), ...day.remainsHome]
    if (day.remainsRecovered) merged.remainsRecovered = (merged.remainsRecovered ?? 0) + day.remainsRecovered
    if (day.recon?.length) merged.recon = [...(merged.recon ?? []), ...day.recon]
  }
  // A task finished on a later day no longer needs the reminder that its film or samples had yet to be turned in.
  for (const task of merged.tasks) if (task.outcome === 'done') task.details = task.details.map((d) => d.replace(/ (The film counts|They count|It counts) once .*$/, ''))
  return merged
}

// Whether the mission finished what the team was sent to do: every task the mission gave it confirmed done by the
// game. Nothing confirmed is not finished, so a mission with no results, or none of its tasks reported, is not.
export interface TaskingOutcome {
  complete: boolean
  // The tasks still to be done, as the follow-up will need them: what, where, and how far it got.
  unfinished: string[]
}

// A prisoner snatch (the user, 2026-12-04) is complete when a prisoner was brought back alive, whatever else the
// mission gave it: by the game's count (RW_2's prisoners result) or the team's own debrief, whichever is more.
export const SNATCH = 'pow-snatch'

// A road watch (the user, 2026-12-08) is complete when the team's debrief reports traffic on the route it watched; with
// none it is judged as any other mission, so one that also had a game-confirmed task is still judged on that.
// An Eldest Son mission is complete when the game counted rigged rounds planted on any of its days. The words go to
// the players and the staff, so they stay in the world: a missing module is the Mission Builder's warning.
export const ROAD_WATCH = 'road-watch'
export const ELDEST_SON = 'eldest-son'
export interface JudgedBy {
  roadWatch?: { sightings: number }
  eldestSon?: true
  // The recovery of the fallen (remains.ts): the remains brought home, the game's count or the team's, whichever is more.
  recovery?: { home: number }
}

export function taskingOutcome(mission: Mission, report: AfterActionReport | undefined, snatch?: { prisoners: number }, judged: JudgedBy = {}): TaskingOutcome {
  if (snatch) return snatch.prisoners > 0 ? { complete: true, unfinished: [] } : { complete: false, unfinished: ['Prisoner snatch: the team brought no prisoner back.'] }
  if (judged.eldestSon) {
    if ((report?.riggedRounds ?? 0) > 0) return { complete: true, unfinished: [] }
    return { complete: false, unfinished: ['Eldest Son: no rigged rounds were counted in the enemy’s supplies.'] }
  }
  if (judged.recovery) {
    if (judged.recovery.home > 0) return { complete: true, unfinished: [] }
    return { complete: false, unfinished: ['Recovery of the fallen: no remains were brought home.'] }
  }
  if (judged.roadWatch && judged.roadWatch.sightings > 0) return { complete: true, unfinished: [] }
  const given = mission.instructions.filter(isPlayerTask)
  const unfinished = given.flatMap((i) => {
    const task = report?.tasks.find((t) => t.name === i.label && t.grid === (i.hunted ? '' : gridOf(i.grid)))
    if (task?.outcome === 'done') return []
    // Read by the players (the lead's response, the journal): the task's 1 km square, never its grid (squares.ts).
    return [`${playerTask(i)}${squareOf(i.grid) && !i.hunted ? ` in grid square ${squareOf(i.grid)}` : ''}: ${task ? task.outcomeText.toLowerCase() : 'no result from the game'}.`]
  })
  if (given.length === 0) return { complete: false, unfinished: [judged.roadWatch ? 'Road watch: the team’s debrief reported no traffic on the route it watched.' : 'The game confirmed no task done.'] }
  return { complete: unfinished.length === 0, unfinished }
}

export const isEmptyReport = (report: AfterActionReport): boolean =>
  report.tasks.length === 0 && report.broughtBack.length === 0 && report.told.length === 0 && report.enemyKilled === 0 && report.civiliansKilled === 0 && !report.prisoners?.length && !report.air?.length && !report.planted?.length && !report.remainsHome?.length && !report.feints?.length
