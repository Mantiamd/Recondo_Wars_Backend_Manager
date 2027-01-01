import { formatGameTime } from './gameTime'
import type { ChainStep } from './chain'
import type { CastPerson } from './cast'
import type { Landing } from './habits'
import type { CalledStrike } from './strikes'
import type { AnsweredQuestion, DebriefAnswers } from './debrief'
import catalog from './missionCatalog.json'
import { assetsFor, isExcluded, roleFor } from './assets'
import { campaignClassnames, type CampaignAssets } from './assets/campaign'
import { gridInMap, normalizeGrid } from './rw2/contract'
import { validateImport, type ImportDocument } from './rw2/importDocument'
import { error, warning, type Issue } from './rw2/issues'
import { systemFor, type RegistrySetting, type RegistrySystem, type SettingValue } from './rw2/registry'
import type { ProfileId } from './profiles'
import { ruleIssues, type RuleHistory } from './rules'
import { fieldProblems } from './answers'
import { sitesStanding, STATIC_DEFENSE } from './staticDefense'
import type { ExportDocument } from './rw2/exportDocument'
import { parseSqf, writeSqf, type SqfValue } from './sqf/codec'
import { find, nameOf, type WorldState } from './world'
import { cleanBroughtHome, cleanLeft, REMAINS_KEY, REMAINS_SECTION, takesRemains, type LeftInField } from './remains'
import { SENSOR_KEY, SENSOR_SECTION, takesSensors } from './sensors'

// One mission per cycle: what the user asked for, the instructions that will be written to rw_import.txt, and what
// came back. This file holds the rules, free of storage: building an instruction from the campaign's enemy
// assets, checking a mission before it is written, turning it into the import document, and the game clock.

export const MISSION_STATUSES = ['draft', 'issued', 'results', 'closed', 'void'] as const
// draft: being built. issued: rw_import.txt written, mission in play. results: export pasted, debrief open.
// closed: debrief done and time advanced. void: abandoned; the world is left as it was.
export type MissionStatus = (typeof MISSION_STATUSES)[number]

export interface MissionInstruction {
  // An RW_2 instruction type from the registry.
  type: string
  // The ID RW_2 reports results under. Unique within the mission.
  id: string
  // The user's own name for it, e.g. "Camp on the ridge".
  label: string
  // The world entity this stands for, if any, so its results find their way back.
  entity: number | null
  // Whose troops it uses ("vc", "nva") and which tier, or empty for a system that has no enemy in it.
  faction: string
  tier: string
  // 8-digit grid, for systems that are placed at one.
  grid: string
  // Settings that differ from the mod's defaults. Anything not listed is left to the mod.
  overrides: Record<string, SettingValue>
  // Other fields the instruction carries (composition, waypointGrids, sites, ...), as SQF array text.
  extra: Record<string, string>
  // Why it is in the mission, when the AI drafted it. For the user's eyes; never sent to the game.
  note?: string
  // The composition from the library that is its site (compositions/), when one was chosen. Its object list is in
  // extra.composition; this only remembers which it was. Never sent to the game.
  composition?: string
  // A Generic Composition: a composition placed with no defenders and no task (missionCatalog.json). It is sent to
  // the game as a Generic objective but is not an objective or a player task anywhere in the app.
  scenery?: boolean
  // An enemy system that is the team's task in this mission (`huntedTasks` in missionCatalog.json: a call-out's
  // mortar hunt). Ask `playerTask` in tasks.ts. Never sent to the game.
  hunted?: boolean
  // The people it holds who have a character face (cast.ts): a POW camp's prisoners, a Bright Light's airman, an HVT,
  // a Kit Carson informant. Their name, face and voice are in the instruction's own settings; this remembers who
  // each one is in the campaign. Never sent to the game.
  people?: CastPerson[]
  // A task drafted for a follow-on given in the field (briefing.ts `MissionItem.followOn`), by the follow-on's id: it
  // is judged with that follow-on, not with the mission's own tasking. Set by the app, never by the planner. Never
  // sent to the game.
  followOn?: number
  // Civilian Activity the app placed in a village across the map, not the planner (missionCatalog.json
  // backgroundVillages; the user, 13 December 2026): the people of the map, there on every mission. Never sent to the game.
  background?: boolean
  // The lead, tasking, call-out or follow-on (MissionItem id; 0 for a single mission's own) this instruction is the
  // target of: what the team is sent against (leadTarget.ts, mission recipes step 3). Set by the app when the plan is
  // saved, never by the planner. Never sent to the game.
  leadTarget?: number
}

// A fragmentary order: what the TOC sent the team in the field with a follow-on, for the next day. The order itself
// (Mission.brief) stands; this adds to it.
export interface Frago {
  // The follow-on it gives (MissionItem id) and the day it is for.
  item: number
  day: number
  brief: MissionBrief
}

export interface Mission {
  cycle: number
  status: MissionStatus
  title: string
  map: string
  // What the user wants from this mission, in their own words.
  guidance: string
  // The type of mission asked for, as an id from the profile's mission types (guidance/<profile>.json). Set on a
  // single mission. It is the players' own choice, so the order may name it.
  missionType?: string
  // With missionType (a single mission): the target kind of that type it is about (recipes.ts). Its target is marked
  // with leadTarget 0.
  targetKind?: string
  // The call-out this mission answers (briefing.ts `MissionItem.callOut`), by its id: it replaces the team's planned
  // mission, and the planner, the order and the close work to it alone. Set by `MissionService.takeCallOut`.
  callOut?: number
  // The AI's account of the draft it wrote, when it wrote one. For the user's eyes; never sent to the game.
  concept?: string
  // The mission brief written for the players. It is not part of what is sent to the game.
  brief?: MissionBrief
  // The FRAGOs the team was sent in the field, oldest first, kept across the days. Shown to the players beside the order.
  fragos?: Frago[]
  // The day the staff were last asked whether to give the team a follow-on during the night before it, so a resumed
  // night out does not ask (or pay) again.
  followOnAsked?: number
  instructions: MissionInstruction[]
  // Settings sections written with the mission. Only the ones in WRITABLE_SECTIONS are ever written.
  sections: Record<string, Record<string, SettingValue>>
  // Turns on RW_2's debug for every instruction in the mission: each system logs to the server RPT and draws its
  // map markers for admins (#rwdebug). Without it, or a Debug module placed in Eden, #rwdebug has nothing to show.
  debug?: boolean
  // Debrief notes.
  notes: string
  // The team's answers to the debrief's questions (debrief.ts), as question and answer in plain words. Set when the
  // mission closes. The team's own account.
  debriefAnswers?: AnsweredQuestion[]
  // Where, when and how the team went in and came out, and the feints flown, from the debrief (habits.ts), each with who
  // noticed it (landings.ts). Set when the mission closes, and on a day ended by a RON with every landing so far.
  // The game master counts the unit's habits from them; they are never given to the enemy commander.
  landings?: Landing[]
  // The air strikes the team said it called in that day, hit or not, each with the report the app filed for it
  // (strikes.ts). Set when the mission closes or its day ends with a RON: that day's only.
  strikes?: CalledStrike[]
  // Set when the cycle closed with the team's tasks not all done: what is left, for the briefing officer's
  // follow-up.
  unfinished?: string[]
  // Set when the mission closed: how each target it was built to was judged (judges.ts), as lines of the after action
  // report. A target that is a player task changes that task's outcome (`replaces`: its name and grid in the report);
  // one that is not is a line of its own, named by the lead's words at the lead's square. Players read them.
  judged?: JudgedLine[]
  // Set when the mission closed, built to a lead or tasking of the campaign chain's stage then (chain.ts): what it did
  // for the chain. Where the chain stands is worked out from these.
  chainStep?: ChainStep
  // The campaign plan's steps (campaignPlan.ts) the leads or taskings this mission was judged on were issued for, set
  // when it closed, so a step a mission went out to and did not finish is known to be settled.
  planSteps?: number[]
  // A mission may run over several days, the team remaining overnight (RON) between them. Each day is its own
  // cycle and its own file for the game. day counts from 1; firstCycle is the cycle of day 1, the same on every
  // day of the mission. ron marks a day that ended with the team still in the field.
  day?: number
  firstCycle?: number
  ron?: boolean
  // The mission's own clock (decision B22): the game time its current day starts. Several teams can be out at once,
  // each on its own days, so a mission counts its own time from when it went out; the campaign's clock is the
  // furthest any of them has reached. Not set until the mission is first sent to the game.
  time?: string
  // The hour day 1 starts at in the game ("HH:MM"), chosen by the planner to suit the mission (a night insertion
  // starts in the dark) or set by hand. Issuing day 1 starts the clock at its next occurrence at or after the clock
  // the mission would otherwise start at (startClock), so the clock never runs backwards. Later days start at dawn.
  startTime?: string
  // On a day after the first: how many hours the night before took, and whether the enemy's turn for that night
  // has been run.
  nightHours?: number
  nightWorked?: boolean
  // The team that goes out (one per mission) and the people of it who actually go, as record ids. Chosen before
  // the mission; the people can be corrected after it, for someone who did not make the session.
  team?: number
  party?: number[]
  // The people flying or running support for this mission (pilots, boat crews, from a support team): not on the
  // ground with the team, so never counted in the party. Named in the order and the after action report.
  support?: number[]
  // The weather for five days from day 1, given to the team in the order. Each day is played in its day's weather.
  forecast?: ForecastDay[]
  // The mines and claymores the team left in place at the end of the day before, as RW_2's Emplaced Munitions
  // export gave them (SQF array text of rows, passed through untouched). Set by nextDay, sent back to the game in
  // the emplacedMunitions settings section. The app never reads or edits the rows (docs/EMPLACED_MUNITIONS.md).
  emplaced?: string
  // Where each player was when their group leader set a RON last session, as RW_2's RON System export gave them (SQF
  // array text of save rows: uid, name, side, group, pos, dir, loadout; passed through untouched). Set by nextDay,
  // sent back in the ron settings section so the leader can move the team to it. The app never reads or edits the rows.
  ronSaves?: string
  // The players' sensors in the ground on the mission's map when it was issued, as the rows RW_2's Sensor System
  // reported them (SQF array text, untouched; sensors.ts). Stamped by MissionService.issue from the campaign's
  // sensors and sent in the sensorSystem settings section; it also records which sensors this import carried.
  sensors?: string
  // The players' fallen left in the field on the mission's map when it was issued (bodies and body bags), as the rows
  // RW_2's Remains system reported them (SQF array text, untouched; remains.ts). Stamped by MissionService.issue from
  // the campaign's remains and sent in the remains settings section. The truth: never shown to players.
  remains?: string
  // What RW_2 actually put on the ground this day, from its spawn lines in the host's RPT (spawnLines.ts), set when
  // the results are read from the log (missions:exportFromRpt). Per instruction: men and vehicles made, how many were
  // still there when the log ends, and why the rest went. An instruction with none made nothing. The enemy's side:
  // shown in the Mission Builder and given to the game master's evaluation, never to a player view.
  spawns?: MissionSpawns
  issuedAt?: string
  resultsAt?: string
  closedAt?: string
}

export interface MissionSpawns {
  // When the log was read.
  at: string
  instructions: { id: string; spawned: number; remaining: number; reasons: Record<string, number> }[]
}

export interface ForecastDay {
  // One of the weather section's defaultWeather values.
  weather: string
  // A few words from the forecaster.
  note: string
}

// Who goes out: one team, and the people who go. The ids are checked against the world when they are saved.
export function cleanParty(value: unknown): number[] | undefined {
  if (!Array.isArray(value) || value.length > 60 || !value.every((n) => Number.isInteger(n) && n > 0)) return undefined
  return [...new Set(value as number[])]
}

// The people who went, as the world has them: the party if one was chosen, otherwise everyone active or wounded.
export function partyOf<P extends { id: number; values: Record<string, unknown> }>(mission: Mission, people: P[]): P[] {
  if (mission.party) return people.filter((p) => mission.party!.includes(p.id))
  return people.filter((p) => p.values.status === 'active' || p.values.status === 'wounded')
}

// The people in support of the mission, as the world has them.
export function supportOf<P extends { id: number }>(mission: Mission, people: P[]): P[] {
  return people.filter((p) => mission.support?.includes(p.id))
}

export const FORECAST_DAYS = 5
export const WEATHER_LABELS: Record<string, string> = catalog.weatherLabels
const WEATHER_VALUES = systemFor('section', 'weather')?.settings.find((s) => s.key === 'defaultWeather')?.allowed ?? []

export function cleanForecast(value: unknown): ForecastDay[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > FORECAST_DAYS) return undefined
  const days: ForecastDay[] = []
  for (const day of value as unknown[]) {
    const d = day as Partial<ForecastDay> | null
    if (typeof d !== 'object' || d === null || typeof d.weather !== 'string' || !WEATHER_VALUES.includes(d.weather)) return undefined
    days.push({ weather: d.weather, note: typeof d.note === 'string' ? d.note.trim().slice(0, 200) : '' })
  }
  return days
}

export const dayOf = (mission: Mission): number => mission.day ?? 1
export const firstCycleOf = (mission: Mission): number => mission.firstCycle ?? mission.cycle

// The later of two game times.
export const laterOf = (a: string, b: string): string => (hoursBetween(a, b) > 0 ? b : a)

// The weather of one day of the mission. Past the end of the forecast the last day's weather holds.
export const weatherOn = (forecast: ForecastDay[] | undefined, day: number): ForecastDay | undefined => forecast?.[Math.min(day, forecast.length) - 1]

// Puts a day's forecast weather into the mission's weather section and, given the mission's own clock, the calendar
// date and time of day the game is to start at. Without a clock the date and time are left as they are set. A
// mission with no forecast and no weather section is left alone: writing the section replaces the mission's own
// weather settings in Eden, which the user has not asked for.
export function withWeather(mission: Mission, clock?: string): Mission {
  const today = weatherOn(mission.forecast, dayOf(mission))
  const have = mission.sections.weather
  if (!today && !have) return mission
  const weather: Record<string, SettingValue> = { ...have, defaultTime: have?.defaultTime ?? 'none' }
  if (today) weather.defaultWeather = today.weather
  if (clock !== undefined && isGameTime(clock)) {
    weather.defaultDate = clock.slice(0, 10)
    weather.defaultTime = clock.slice(11, 16)
  }
  return { ...mission, sections: { ...mission.sections, weather } }
}

const CARRIED: string[] = catalog.carriedState

// Emplaced Munitions (docs/EMPLACED_MUNITIONS.md): the player-placed mines and claymores RW_2 reports under the
// fixed result ID and takes back in the settings section, both as a list under `munitions`.
export const EMPLACED_RESULT_ID = 'emplaced'
export const EMPLACED_SECTION = 'emplacedMunitions'
export const EMPLACED_KEY = 'munitions'
const MAX_EMPLACED_TEXT = 200_000

// The munitions a day's export left in place, as SQF array text, or undefined when there are none.
export function emplacedFrom(doc: ExportDocument | undefined): string | undefined {
  const rows = doc?.results.get(EMPLACED_RESULT_ID)?.get(EMPLACED_KEY)
  if (!Array.isArray(rows) || rows.length === 0) return undefined
  const text = writeSqf(rows)
  return text.length <= MAX_EMPLACED_TEXT ? text : undefined
}

export const emplacedCount = (mission: Mission): number => {
  if (!mission.emplaced) return 0
  try {
    const rows = parseSqf(mission.emplaced)
    return Array.isArray(rows) ? rows.length : 0
  } catch {
    return 0
  }
}

// Whether the RW_2 this app was built against takes the section (the registry is generated from the mod).
const takesEmplaced = (): boolean => systemFor('section', EMPLACED_SECTION) !== undefined

// The RON System (RW_2 0.9.14, in place of Player Persistence): the saves a group leader made with "RON Here?" are
// reported under the fixed result ID and taken back in the settings section, both as a list under `players`. A save
// is exported only in the session it was made, so the next import carries only the last day's.
export const RON_RESULT_ID = 'ron'
export const RON_SECTION = 'ron'
export const RON_KEY = 'players'
const MAX_RON_TEXT = 400_000

// The RON saves a day's export holds, as SQF array text, or undefined when there are none.
export function ronSavesFrom(doc: ExportDocument | undefined): string | undefined {
  const rows = doc?.results.get(RON_RESULT_ID)?.get(RON_KEY)
  if (!Array.isArray(rows) || rows.length === 0) return undefined
  const text = writeSqf(rows)
  return text.length <= MAX_RON_TEXT ? text : undefined
}

export const ronSaveCount = (mission: Mission): number => {
  if (!mission.ronSaves) return 0
  try {
    const rows = parseSqf(mission.ronSaves)
    return Array.isArray(rows) ? rows.length : 0
  } catch {
    return 0
  }
}

const takesRon = (): boolean => systemFor('section', RON_SECTION) !== undefined

// The next day of a mission whose team remains in the field: the same mission under the next cycle, every
// instruction sent again under its own ID with what was done kept done, in the next day's weather, at the date and
// time the mission's own clock has reached. A group the day's results show wiped out is not sent again, nor an
// anti-aircraft gun they show destroyed. The order and the tasking stand.
export function nextDay(mission: Mission, doc: ExportDocument | undefined, cycle = mission.cycle + 1, night?: { hours: number; time: string }): Mission {
  const instructions = mission.instructions.flatMap((ins) => {
    const result = doc?.results.get(ins.id)
    if (!result) return [ins]
    if (wipedOut(result)) return []
    const system = systemFor('instruction', ins.type)
    const overrides = { ...ins.overrides }
    for (const key of CARRIED) {
      const setting = system?.settings.find((s) => s.key === key)
      const value = result.get(key)
      if (!setting || value === undefined) continue
      if (setting.type === 'bool' ? typeof value === 'boolean' : typeof value === 'string' && (!setting.allowed || setting.allowed.includes(value))) overrides[key] = value as SettingValue
    }
    if (ins.type === STATIC_DEFENSE && ins.extra.sites) {
      const sites = sitesStanding(ins.extra.sites, result.get('guns'))
      return sites === undefined ? [] : [{ ...ins, overrides, extra: { ...ins.extra, sites } }]
    }
    return [{ ...ins, overrides }]
  })
  // The munitions still in place come from this day's export alone: what went off or was lifted is not in it, and a
  // day that recorded none ends the record.
  const emplaced = emplacedFrom(doc)
  // Likewise the RON saves: only the ones made that day are in its export, and RW_2 never exports a save again.
  const ronSaves = ronSavesFrom(doc)
  const { issuedAt: _i, resultsAt: _r, closedAt: _c, ron: _ron, unfinished: _u, judged: _jd, nightWorked: _n, emplaced: _e, ronSaves: _s, sensors: _sn, remains: _rm, spawns: _sp, followOnAsked: _f, landings: _l, strikes: _st, ...rest } = mission
  return withWeather({ ...rest, cycle, status: 'draft', day: dayOf(mission) + 1, firstCycle: firstCycleOf(mission), notes: '', instructions, ...(emplaced ? { emplaced } : {}), ...(ronSaves ? { ronSaves } : {}), ...(night ? { time: night.time, nightHours: night.hours } : {}) }, night?.time)
}

// A target's outcome as the after action report shows it (Mission.judged).
export interface JudgedLine {
  task: string
  name: string
  grid: string
  outcome: 'done' | 'notDone'
  outcomeText: string
  replaces?: { name: string; grid: string }
  // The replaced task keeps its own outcome (a recipe judged by the task alone): only its name becomes the lead's.
  keepOutcome?: boolean
}

// Whether a day's result shows a group wiped out: every man killed (`kia` reaching `groupSize`), or status `wiped`.
// nextDay leaves such a group off the next day, and the ambush's judge (judges.ts) counts it done, by this one test.
export function wipedOut(result: ReadonlyMap<string, unknown>): boolean {
  const size = result.get('groupSize')
  const lost = result.get('kia')
  return result.get('status') === 'wiped' || (typeof size === 'number' && size > 0 && typeof lost === 'number' && lost >= size)
}

// What the user says when the team remains overnight: who was lost that day, and how long until play resumes.
export interface RonReport {
  // `left`: the team left him in the field (remains.ts): he is recorded MIA until his remains are brought home.
  people: { id: number; status: string; left?: LeftInField }[]
  hours: number
  // The landings so far, as answers to the debrief's landing questions: the enemy acts on what it saw this very night,
  // long before the debrief. Every landing of the mission, not only this day's. Not given: none are recorded. With them,
  // the air strikes called in that day (strikes.ts STRIKE_QUESTION), whose damage the team assesses the next.
  landings?: DebriefAnswers
}

// A day: the next day starts at the same time of day as this one did.
export const RON_HOURS = 24

export function cleanRon(value: unknown): RonReport | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  if (typeof v.hours !== 'number' || !(v.hours >= 1 && v.hours <= MAX_HOURS)) return undefined
  if (!Array.isArray(v.people) || !v.people.every((p) => typeof p === 'object' && p !== null && Number.isInteger((p as { id: unknown }).id) && typeof (p as { status: unknown }).status === 'string')) return undefined
  const people = cleanPeople(v.people as RonReport['people'])
  // The answers themselves are cleaned against the questions by the service (cleanAnswers).
  const landings = typeof v.landings === 'object' && v.landings !== null ? (v.landings as DebriefAnswers) : undefined
  return people ? { hours: v.hours, people, ...(landings ? { landings } : {}) } : undefined
}

// The people of a RON report or a debrief with each `left` cleaned: undefined when one cannot be read.
function cleanPeople<P extends { left?: LeftInField }>(people: P[]): P[] | undefined {
  const out: P[] = []
  for (const p of people) {
    if (p.left === undefined) {
      out.push(p)
      continue
    }
    const left = cleanLeft(p.left)
    if (!left) return undefined
    out.push({ ...p, left })
  }
  return out
}

// Decision B14: the app writes the weather section when asked and no other settings section. Player Options and
// AI Tweaks are set in the mission by the user (B10).
// The mission brief (the OPORD): what the players read before they go. The sections are shown to the players in
// order; the director's notes never are.
export interface MissionBrief {
  title: string
  sections: { heading: string; body: string }[]
  directorNotes: string
  writtenAt: string
}

// An order of the period is headed with several lines (operation, team, date-time of issue, map, who issues it),
// so the title has room for them.
export const MAX_BRIEF_TITLE = 1000

export function cleanBrief(value: unknown): MissionBrief | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Partial<MissionBrief>
  const text = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max
  if (!text(v.title, MAX_BRIEF_TITLE) || !text(v.directorNotes, 8000) || !text(v.writtenAt, 40) || !Array.isArray(v.sections) || v.sections.length > 12) return undefined
  if (!v.sections.every((s) => typeof s === 'object' && s !== null && text(s.heading, 120) && text(s.body, 12_000))) return undefined
  return { title: v.title, sections: v.sections.map((s) => ({ heading: s.heading, body: s.body })), directorNotes: v.directorNotes, writtenAt: v.writtenAt }
}

// weather: the day's weather (withWeather). eldestSon: the supply chance RW_2's Eldest Son carries from one session to the
// next, sent back as the last export left it (MissionService.withEldestSon).
export const WRITABLE_SECTIONS = ['weather', 'eldestSon'] as const

export const MAX_INSTRUCTIONS = 200
export const MAX_GUIDANCE = 4000
const ID_PATTERN = /^[A-Za-z0-9_]{1,40}$/

export const emptyMission = (cycle: number, map: string): Mission => ({ cycle, status: 'draft', title: '', map, guidance: '', instructions: [], sections: {}, notes: '' })

// Fields an instruction carries besides its ID, grid and settings.
export const extraFields = (system: RegistrySystem): string[] => system.fields.filter((f) => f !== 'id' && f !== 'grid')
export const needsGrid = (system: RegistrySystem): boolean => system.fields.includes('grid')

// The classname settings of a system filled from one faction's assets: every setting that has a role takes that
// role's classnames for the tier. Roles the faction leaves empty are left to the mod's default.
export function factionOverrides(system: RegistrySystem, assets: CampaignAssets, faction: string, tier: string): Record<string, SettingValue> {
  const mine = assets.find((f) => f.faction === faction)
  const overrides: Record<string, SettingValue> = {}
  if (!mine) return overrides
  for (const setting of system.settings) {
    // Where the mod names the troops who carry intel, they must be the troops this faction actually fields, or
    // nobody would carry any.
    if (setting.key === 'intelCarriers' && Array.isArray(setting.default) && setting.default.length > 0) {
      const carriers = campaignClassnames(mine, 'infantry', tier || undefined)
      if (carriers.length > 0) overrides[setting.key] = carriers
      continue
    }
    const role = roleFor(`${system.id}.${setting.key}`)
    if (!role) continue
    const names = campaignClassnames(mine, role.id, tier || undefined)
    if (names.length > 0) overrides[setting.key] = setting.type === 'text' ? names[0]! : names
  }
  return overrides
}

// Whether a system has settings that depend on the faction.
export const usesFaction = (system: RegistrySystem): boolean => system.settings.some((s) => roleFor(`${system.id}.${s.key}`) !== undefined)

// A fresh ID such as "camp_3_2": the type, the cycle and a counter, so IDs differ across cycles as well.
export function nextId(type: string, mission: Mission): string {
  for (let n = 1; ; n++) {
    const id = `${type}_${mission.cycle}_${n}`
    if (!mission.instructions.some((i) => i.id === id)) return id
  }
}

// Systems whose grid is not a place in the mission: Land Animals follow the players across the whole map, and the
// grid is only where the mod files them. Civilian boats (Waterway Ambience) pass through, and their grid is where they
// come in from the map edge (edgeLane in aiDraft.ts), which would stretch the area to the edge.
const NOT_A_PLACE = ['landAnimals', 'waterwayAmbience']

// The 1 km squares the mission's instructions fall in, as one box (south-west corner and the corner past the
// north-east square). It tells the players roughly where they are going without saying where anything is: the
// order is given it, and the Operations Map draws it.
export function operatingArea(mission: Mission): { southWest: string; northEast: string } | undefined {
  // The villages the app peopled across the map (background) are no part of where the team is sent.
  const grids = mission.instructions.filter((i) => !NOT_A_PLACE.includes(i.type) && !i.background).flatMap((i) => normalizeGrid(i.grid) ?? [])
  if (grids.length === 0) return undefined
  const east = grids.map((g) => Number(g.slice(0, 2)))
  const north = grids.map((g) => Number(g.slice(4, 6)))
  const square = (e: number, n: number) => `${String(e).padStart(2, '0')}${String(n).padStart(2, '0')}`
  return { southWest: square(Math.min(...east), Math.min(...north)), northEast: square(Math.max(...east) + 1, Math.max(...north) + 1) }
}

// Whether a Civilian Activity the app placed in a village across the map (background) had anything happen in a day's
// results: a resident killed, talked to, refusing to talk, or telling something. A quiet one is left out of the AI's
// view of the results and only counted.
// The fields are a result row's (resultRows: each value as SQF text).
export function backgroundStirred(fields: readonly [string, string][]): boolean {
  const value = (k: string) => fields.find(([key]) => key === k)?.[1]?.trim() ?? ''
  const n = (k: string) => Number(value(k)) || 0
  const given = value('intelGiven')
  return n('civiliansKilled') > 0 || n('conversations') > 0 || n('refused') > 0 || (given !== '' && given !== '[]')
}

export function newInstruction(type: string, mission: Mission, assets: CampaignAssets, faction = '', tier = ''): MissionInstruction | undefined {
  const system = systemFor('instruction', type)
  if (!system) return undefined
  const useFaction = usesFaction(system) ? faction || (assets.find((f) => !f.unusedSystems.includes(type))?.faction ?? '') : ''
  return {
    type,
    id: nextId(type, mission),
    label: '',
    entity: null,
    faction: useFaction,
    tier: useFaction ? tier : '',
    grid: '',
    overrides: useFaction ? factionOverrides(system, assets, useFaction, tier) : {},
    extra: {}
  }
}

function checkSetting(setting: RegistrySetting, value: unknown): string | undefined {
  switch (setting.type) {
    case 'bool':
      return typeof value === 'boolean' ? undefined : 'must be on or off'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? undefined : 'must be a number'
    case 'list':
      return Array.isArray(value) && value.every((v) => typeof v === 'string') ? undefined : 'must be a list of text'
    default:
      if (typeof value !== 'string') return 'must be text'
      return setting.allowed && !setting.allowed.some((a) => a.toLowerCase() === value.toLowerCase()) ? `must be one of: ${setting.allowed.join(', ')}` : undefined
  }
}

function checkOverrides(system: RegistrySystem, overrides: Record<string, unknown>, label: string, issues: Issue[]): void {
  for (const [key, value] of Object.entries(overrides)) {
    const setting = system.settings.find((s) => s.key === key)
    if (!setting) issues.push(error(`${label}: '${key}' is not a setting of ${system.label}.`))
    else {
      const problem = checkSetting(setting, value)
      if (problem) issues.push(error(`${label}: ${setting.label || key} ${problem}.`))
    }
  }
}

export interface MissionContext {
  campaign: { id: string; maps: string[] }
  assets: CampaignAssets
  // Metres across each map, where the map library has it, to check that grids are on the map.
  worldSizes?: Record<string, number>
  // The campaign's BLUFOR profile, so the author's rules for it are checked.
  profileId?: ProfileId
  // What earlier missions showed, for the rules that depend on it.
  history?: RuleHistory
}

const sameMap = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

// Everything wrong with a mission, in plain words. An error stops the file being written; a warning does not.
export function checkMission(mission: Mission, ctx: MissionContext): Issue[] {
  const issues: Issue[] = []
  if (!ctx.campaign.maps.some((m) => sameMap(m, mission.map))) issues.push(error('Choose one of the campaign’s maps for this mission.'))
  if (mission.instructions.length === 0) issues.push(error('The mission has no instructions yet, so there is nothing to send.'))
  if (mission.instructions.length > MAX_INSTRUCTIONS) issues.push(error(`A mission can hold up to ${MAX_INSTRUCTIONS} instructions.`))
  const worldSize = Object.entries(ctx.worldSizes ?? {}).find(([m]) => sameMap(m, mission.map))?.[1]
  if (worldSize === undefined && mission.instructions.some((i) => i.grid !== '')) {
    issues.push(warning('This map is not in the Map Library, so grids cannot be checked against its edges.'))
  }

  const seen = new Set<string>()
  mission.instructions.forEach((ins, index) => {
    const system = systemFor('instruction', ins.type)
    const label = ins.label || ins.id || `Instruction ${index + 1}`
    if (!system) {
      issues.push(error(`${label}: '${ins.type}' is not something RW_2 can do.`))
      return
    }
    if (isExcluded(ins.type)) issues.push(error(`${label}: the app never places ${system.label}. Set it up in Eden by hand if the mission needs it.`))
    if (!ID_PATTERN.test(ins.id)) issues.push(error(`${label}: the ID must be 1 to 40 letters, digits or underscores.`))
    else if (seen.has(ins.id.toLowerCase())) issues.push(error(`${label}: the ID '${ins.id}' is used more than once.`))
    seen.add(ins.id.toLowerCase())

    if (needsGrid(system)) {
      const grid = normalizeGrid(ins.grid)
      if (!grid) issues.push(error(`${label}: ${system.label} needs an 8-digit grid.`))
      else if (worldSize !== undefined && !gridInMap(grid, worldSize)) issues.push(error(`${label}: grid ${ins.grid} is off the map.`))
    } else if (ins.grid !== '') issues.push(warning(`${label}: ${system.label} is not placed at a grid, so the grid is not sent.`))

    checkOverrides(system, ins.overrides, label, issues)

    for (const [field, text] of Object.entries(ins.extra)) {
      if (text.trim() === '') continue
      if (!extraFields(system).includes(field)) issues.push(error(`${label}: ${system.label} does not take '${field}'.`))
      else {
        try {
          parseSqf(text)
        } catch (e) {
          issues.push(error(`${label}: ${field} is not valid SQF array text (${(e as Error).message}).`))
        }
      }
    }

    for (const problem of fieldProblems(ins)) issues.push(error(`${label}: ${problem}.`))

    if (ins.faction !== '') {
      const mine = ctx.assets.find((f) => f.faction === ins.faction)
      const name = assetsFor(ins.faction)?.label ?? ins.faction
      if (!mine) issues.push(error(`${label}: ${name} are not this campaign's enemy.`))
      else if (mine.unusedSystems.includes(ins.type)) issues.push(error(`${label}: ${name} do not use ${system.label} in this campaign.`))
      else if (ins.tier !== '' && !mine.tiers.some((t) => t.id === ins.tier)) issues.push(error(`${label}: that tier is not one ${name} have.`))
    }
  })

  if (ctx.profileId) issues.push(...ruleIssues(mission.instructions, ctx.profileId, ctx.history))

  for (const [section, overrides] of Object.entries(mission.sections)) {
    const system = systemFor('section', section)
    if (!(WRITABLE_SECTIONS as readonly string[]).includes(section) || !system || isExcluded(section)) issues.push(error(`The app does not write the '${section}' settings section.`))
    else checkOverrides(system, overrides, system.label, issues)
  }

  const left = emplacedCount(mission)
  const saves = ronSaveCount(mission)
  if (saves > 0 && !takesRon()) issues.push(warning(`${saves} player${saves === 1 ? '' : 's'} set a RON last session, but this RW_2 has no RON System, so the saves are not sent to the game.`))
  if (left > 0 && !takesEmplaced()) issues.push(warning(`The team left ${left} mine${left === 1 ? '' : 's'} or claymore${left === 1 ? '' : 's'} in place, but this RW_2 has no Emplaced Munitions system, so they are not sent to the game.`))
  return issues
}

const toSqf = (value: SettingValue): SqfValue => value

// The import document RW_2 will read. Call checkMission first: this assumes the mission is sound.
export function buildImport(campaignId: string, mission: Mission): ImportDocument {
  return {
    header: { campaignId, map: mission.map, cycle: mission.cycle },
    state: [],
    instructions: mission.instructions.map((ins) => {
      const system = systemFor('instruction', ins.type)
      const params = new Map<string, SqfValue>()
      if (system && needsGrid(system)) params.set('grid', normalizeGrid(ins.grid) ?? ins.grid)
      for (const [field, text] of Object.entries(ins.extra)) if (text.trim() !== '') params.set(field, parseSqf(text))
      if (mission.debug && system?.settings.some((s) => s.key === 'debug')) params.set('debug', true)
      for (const [key, value] of Object.entries(ins.overrides)) params.set(key, toSqf(value))
      return { type: ins.type, id: ins.id, params }
    }),
    settings: new Map([
      ...Object.entries(mission.sections).map(([section, overrides]): [string, Map<string, SqfValue>] => [section, new Map(Object.entries(overrides).map(([k, v]) => [k, toSqf(v)]))]),
      ...(mission.emplaced && takesEmplaced() ? [emplacedSection(mission, mission.emplaced)] : []),
      ...(mission.ronSaves && takesRon() ? [ronSection(mission, mission.ronSaves)] : []),
      ...(mission.sensors && takesSensors() ? [sensorSection(mission, mission.sensors)] : []),
      ...(mission.remains && takesRemains() ? [remainsSection(mission, mission.remains)] : [])
    ])
  }
}

function emplacedSection(mission: Mission, text: string): [string, Map<string, SqfValue>] {
  const pairs = new Map<string, SqfValue>()
  if (mission.debug) pairs.set('debug', true)
  pairs.set(EMPLACED_KEY, parseSqf(text))
  return [EMPLACED_SECTION, pairs]
}

function sensorSection(mission: Mission, text: string): [string, Map<string, SqfValue>] {
  const pairs = new Map<string, SqfValue>()
  if (mission.debug) pairs.set('debug', true)
  pairs.set(SENSOR_KEY, parseSqf(text))
  return [SENSOR_SECTION, pairs]
}

function remainsSection(mission: Mission, text: string): [string, Map<string, SqfValue>] {
  const pairs = new Map<string, SqfValue>()
  if (mission.debug) pairs.set('debug', true)
  pairs.set(REMAINS_KEY, parseSqf(text))
  return [REMAINS_SECTION, pairs]
}

function ronSection(mission: Mission, text: string): [string, Map<string, SqfValue>] {
  const pairs = new Map<string, SqfValue>()
  if (mission.debug) pairs.set('debug', true)
  pairs.set(RON_KEY, parseSqf(text))
  return [RON_SECTION, pairs]
}

// checkMission plus the checks on the document itself, as the mod would make them.
export function checkImport(mission: Mission, ctx: MissionContext): Issue[] {
  const issues = checkMission(mission, ctx)
  if (issues.some((i) => i.level === 'error')) return issues
  const worldSize = Object.entries(ctx.worldSizes ?? {}).find(([m]) => sameMap(m, mission.map))?.[1]
  const fromDocument = validateImport(buildImport(ctx.campaign.id, mission), { campaignId: ctx.campaign.id, map: mission.map, cycle: mission.cycle, worldSize })
  return [...issues, ...fromDocument.filter((i) => !issues.some((have) => have.message === i.message))]
}

// Checks a mission that has crossed into the main process: the right shape and nothing oversized. The rules of
// what it may contain are checkMission's.
const CAST_AS: CastPerson['as'][] = ['prisoner', 'pilot', 'hvt', 'informant']

export function cleanMission(value: unknown, cycle: number): Mission | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  const text = (x: unknown, max: number): string | undefined => (typeof x === 'string' && x.length <= max ? x : undefined)
  const record = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
  const isValue = (x: unknown): x is SettingValue =>
    typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x)) || (typeof x === 'string' && x.length <= 4000) || (Array.isArray(x) && x.length <= 500 && x.every((n) => typeof n === 'string' && n.length <= 200))
  const values = (x: unknown): Record<string, SettingValue> | undefined => (record(x) && Object.values(x).every(isValue) ? (x as Record<string, SettingValue>) : undefined)

  const title = text(v.title, 120)
  const map = text(v.map, 64)
  const guidance = text(v.guidance, MAX_GUIDANCE)
  const notes = text(v.notes ?? '', MAX_GUIDANCE)
  if (title === undefined || map === undefined || guidance === undefined || notes === undefined) return undefined
  if (!Array.isArray(v.instructions) || v.instructions.length > MAX_INSTRUCTIONS || !record(v.sections ?? {})) return undefined

  const instructions: MissionInstruction[] = []
  for (const raw of v.instructions) {
    if (!record(raw)) return undefined
    const overrides = values(raw.overrides)
    const type = text(raw.type, 40)
    const id = text(raw.id, 80)
    const label = text(raw.label ?? '', 120)
    const faction = text(raw.faction ?? '', 20)
    const tier = text(raw.tier ?? '', 40)
    const grid = text(raw.grid ?? '', 20)
    const extra = raw.extra ?? {}
    if (!overrides || type === undefined || id === undefined || label === undefined || faction === undefined || tier === undefined || grid === undefined) return undefined
    if (!record(extra) || !Object.values(extra).every((x) => typeof x === 'string' && x.length <= 200_000)) return undefined
    if (!(raw.entity === null || raw.entity === undefined || (typeof raw.entity === 'number' && Number.isInteger(raw.entity)))) return undefined
    const note = text(raw.note ?? '', MAX_GUIDANCE)
    const composition = text(raw.composition ?? '', 120)
    if (note === undefined || composition === undefined) return undefined
    // Who its character faces are (cast.ts); anything that is not a person is dropped.
    const people = (Array.isArray(raw.people) ? (raw.people as unknown[]) : []).flatMap((p): CastPerson[] => {
      const q = (typeof p === 'object' && p !== null ? p : {}) as Record<string, unknown>
      const [face, name, role] = [text(q.face, 80), text(q.name, 120), text(q.role ?? '', 120)]
      return face && name && role !== undefined && CAST_AS.includes(q.as as CastPerson['as']) ? [{ face, name, role, as: q.as as CastPerson['as'] }] : []
    })
    instructions.push({ type, id: id.trim(), label: label.trim(), entity: (raw.entity as number | null | undefined) ?? null, faction, tier, grid: grid.trim(), overrides, extra: extra as Record<string, string>, ...(note ? { note } : {}), ...(composition ? { composition } : {}), ...(raw.scenery === true ? { scenery: true } : {}), ...(raw.hunted === true ? { hunted: true } : {}), ...(raw.background === true ? { background: true } : {}), ...(people.length > 0 ? { people } : {}), ...(Number.isInteger(raw.followOn) && (raw.followOn as number) > 0 ? { followOn: raw.followOn as number } : {}), ...(Number.isInteger(raw.leadTarget) && (raw.leadTarget as number) >= 0 ? { leadTarget: raw.leadTarget as number } : {}) })
  }
  const sections: Record<string, Record<string, SettingValue>> = {}
  for (const [name, raw] of Object.entries((v.sections ?? {}) as Record<string, unknown>)) {
    const cleaned = values(raw)
    if (!cleaned) return undefined
    sections[name] = cleaned
  }
  const concept = text(v.concept ?? '', MAX_GUIDANCE)
  if (concept === undefined) return undefined
  // A brief already written is kept as it is; an edit to the draft does not throw it away.
  const brief = v.brief === undefined ? undefined : cleanBrief(v.brief)
  const forecast = cleanForecast(v.forecast)
  const whole = (x: unknown): number | undefined => (typeof x === 'number' && Number.isInteger(x) && x >= 1 ? x : undefined)
  const day = whole(v.day)
  const firstCycle = whole(v.firstCycle)
  return {
    cycle,
    status: 'draft',
    title: title.trim(),
    map,
    guidance,
    instructions,
    sections,
    notes,
    ...(v.debug === true ? { debug: true } : {}),
    ...(typeof v.missionType === 'string' && v.missionType !== '' && v.missionType.length <= 40 ? { missionType: v.missionType } : {}),
    ...(typeof v.missionType === 'string' && typeof v.targetKind === 'string' && v.targetKind !== '' && v.targetKind.length <= 40 ? { targetKind: v.targetKind } : {}),
    ...(Number.isInteger(v.callOut) && (v.callOut as number) > 0 ? { callOut: v.callOut as number } : {}),
    ...(concept ? { concept } : {}),
    ...(brief ? { brief } : {}),
    ...(forecast ? { forecast } : {}),
    ...(Number.isInteger(v.team) && (v.team as number) > 0 ? { team: v.team as number } : {}),
    ...(isGameTime(v.time) ? { time: v.time } : {}),
    ...(isClockTime(v.startTime) ? { startTime: v.startTime } : {}),
    ...(typeof v.nightHours === 'number' && v.nightHours >= 1 && v.nightHours <= MAX_HOURS ? { nightHours: v.nightHours } : {}),
    ...(v.nightWorked === true ? { nightWorked: true } : {}),
    ...(cleanParty(v.party) ? { party: cleanParty(v.party)! } : {}),
    ...(cleanParty(v.support)?.length ? { support: cleanParty(v.support)! } : {}),
    ...(day !== undefined && day > 1 && firstCycle !== undefined && firstCycle < cycle ? { day, firstCycle } : {})
  }
}

// --- The game clock ----------------------------------------------------------------------------------------------
// Game time is a date and time in the campaign's world, written "1968-03-01T06:00". It has no time zone: it is
// the time on the wall of the operations room.

const GAME_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

export function isGameTime(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const m = GAME_TIME.exec(value)
  if (!m) return false
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])))
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 16) === value
}

export function advanceGameTime(gameTime: string, hours: number): string {
  const m = GAME_TIME.exec(gameTime)!
  const start = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]))
  return new Date(start + Math.round(hours * 60) * 60_000).toISOString().slice(0, 16)
}

// A time of day, "HH:MM" on the 24-hour clock.
export function isClockTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

// A time of day as a person or the planner writes it on the 24-hour clock: "0300", "300", "3:00" or "03:00" all
// read as "03:00". Undefined when it is not one.
export function readClockTime(text: unknown): string | undefined {
  if (typeof text !== 'string') return undefined
  const t = text.trim().replace(/\s*h(rs?)?$/i, '')
  const m = /^(\d{1,2}):?(\d{2})$/.exec(t)
  const clock = m ? `${m[1]!.padStart(2, '0')}:${m[2]}` : ''
  return isClockTime(clock) ? clock : undefined
}

// When a mission whose day 1 starts at startTime goes out, given the clock it would otherwise start at: that time of
// day on the same date, or the next day when it would be earlier, so the clock never runs backwards. Without a start
// time, the clock as it is.
export function startClock(clock: string, startTime: string | undefined): string {
  if (!isClockTime(startTime) || !isGameTime(clock)) return clock
  const same = `${clock.slice(0, 11)}${startTime}`
  return same >= clock ? same : advanceGameTime(same, 24)
}

// Whole game hours from one time to a later one; 0 when the second is not later.
export function hoursBetween(from: string, to: string): number {
  const ms = (t: string) => {
    const m = GAME_TIME.exec(t)
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) : NaN
  }
  const hours = Math.round((ms(to) - ms(from)) / 3_600_000)
  return Number.isFinite(hours) && hours > 0 ? hours : 0
}

export { formatGameTime }

// A campaign starts at 0600 on the first day of its profile's period.
export const startingGameTime = (periodStart: string): string => `${periodStart}T06:00`

// --- The debrief -------------------------------------------------------------------------------------------------

// What the user reports after a mission: who came back in what state, what happened to the enemy things the
// mission touched, and how much time passes before the next one. Each change goes through the change service.
export interface Debrief {
  notes: string
  people: { id: number; status: string; notes?: string; left?: LeftInField }[]
  entities: { id: number; status?: string; strength?: string; number?: number | null }[]
  // Game hours until the next mission.
  hours: number
  // The answers to the debrief's questions (debrief.ts), as the form holds them. Cleaned against the campaign's own
  // questions when the mission closes.
  answers?: DebriefAnswers
  // The people whose remains the team brought home (remains.ts): each goes from MIA to KIA.
  broughtHome?: number[]
}

export const DEFAULT_HOURS = 24
export const MAX_HOURS = 24 * 365

export function cleanDebrief(value: unknown): Debrief | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  if (typeof v.notes !== 'string' || v.notes.length > MAX_GUIDANCE) return undefined
  if (typeof v.hours !== 'number' || !(v.hours >= 1 && v.hours <= MAX_HOURS)) return undefined
  if (!Array.isArray(v.people) || !Array.isArray(v.entities)) return undefined
  const idOk = (x: unknown): x is { id: number } => typeof x === 'object' && x !== null && Number.isInteger((x as { id: unknown }).id)
  if (!v.people.every(idOk) || !v.entities.every(idOk)) return undefined
  const answers = typeof v.answers === 'object' && v.answers !== null && !Array.isArray(v.answers) ? (v.answers as DebriefAnswers) : undefined
  const people = cleanPeople(v.people as Debrief['people'])
  if (!people) return undefined
  const broughtHome = v.broughtHome === undefined ? [] : cleanBroughtHome(v.broughtHome)
  if (!broughtHome) return undefined
  return { notes: v.notes.trim(), hours: v.hours, people, entities: v.entities as Debrief['entities'], ...(answers ? { answers } : {}), ...(broughtHome.length > 0 ? { broughtHome } : {}) }
}

// --- Results -----------------------------------------------------------------------------------------------------

// One line of a pasted export, matched back to the instruction that asked for it and the world entity it stands for.
export interface ResultRow {
  id: string
  type: string
  label: string
  // false for a result the mission never asked for (a mission-wide system, or something placed in Eden).
  known: boolean
  entity: number | null
  entityName?: string
  status?: string
  detected?: boolean
  // This system's own losses, and how many of its enemies (normally the players) it killed.
  kia?: number
  enemyKilled?: number
  contacts: number
  // Every field as RW_2 reported it, for reading in full.
  fields: [string, string][]
}

const WHOLE_RESULTS = new Set(['air', 'prisoners'])

// A player's Steam UID never leaves the results for a view (an AI request, the Mission Builder). RW_2 puts one on
// every Intel Turn-In visit (turnIns, as a uid pair) and in the players' own rows (RON saves, sensors, emplaced
// munitions, by position). Any [key, value] pair named uid is left out, and any Steam ID left is blanked, at any depth.
const STEAM_ID = /7656119\d{10}/g
export function withoutUids(value: SqfValue): SqfValue {
  if (typeof value === 'string') return value.replace(STEAM_ID, '')
  if (!Array.isArray(value)) return value
  return value.filter((x) => !(Array.isArray(x) && x.length === 2 && typeof x[0] === 'string' && x[0].toLowerCase() === 'uid')).map(withoutUids)
}

export function resultRows(mission: Mission, doc: ExportDocument, state?: WorldState): ResultRow[] {
  return [...doc.results].map(([id, fields]) => {
    const instruction = mission.instructions.find((i) => i.id === id)
    const entity = instruction?.entity ?? null
    const record = state && entity !== null ? find(state, 'entity', entity) : undefined
    const value = fields.get.bind(fields)
    const number = (key: string) => (typeof value(key) === 'number' ? (value(key) as number) : undefined)
    const contacts = value('contacts')
    return {
      id,
      type: String(value('type') ?? instruction?.type ?? ''),
      label: instruction?.label ?? '',
      known: instruction !== undefined,
      entity,
      entityName: record ? nameOf('entity', record.values) : undefined,
      status: typeof value('status') === 'string' ? (value('status') as string) : undefined,
      detected: typeof value('detected') === 'boolean' ? (value('detected') as boolean) : undefined,
      kia: number('kia'),
      enemyKilled: number('enemyKilled'),
      contacts: Array.isArray(contacts) ? contacts.length : 0,
      // The air and prisoners results hold every row of the session, so they are given whole (to a limit).
      fields: [...fields].filter(([key]) => key.toLowerCase() !== 'uid').map(([key, v]): [string, string] => [key, writeSqf(withoutUids(v)).slice(0, WHOLE_RESULTS.has(id) ? 4000 : 300)])
    }
  })
}

// --- The mission file's campaign ID ------------------------------------------------------------------------------

// RW_2 refuses an import whose campaign ID differs from the CampaignId set on the mission's RW Core module, so the
// app reads that value from mission.sqm and says so before the user finds out in the game.
export const DEFAULT_CAMPAIGN_ID = 'RW_Campaign1'

export type MissionFileId =
  // The text could not be read: Eden saved the mission binarized.
  | { state: 'unreadable' }
  // The mission has no RW Core module, so it will load no import at all.
  | { state: 'noCore' }
  // The ID the module will use. `set` is false when the attribute was never changed and the mod's default applies.
  | { state: 'found'; id: string; set: boolean }

export function missionFileCampaignId(sqm: string): MissionFileId {
  if (!/^\s*(version\s*=|class\s)/.test(sqm.slice(0, 200))) return { state: 'unreadable' }
  if (!/type\s*=\s*"RW_Core_Module"/.test(sqm)) return { state: 'noCore' }
  const match = /property\s*=\s*"RW_Core_Module_CampaignId"[\s\S]{0,600}?value\s*=\s*"((?:[^"]|"")*)"/.exec(sqm)
  return match ? { state: 'found', id: match[1]!.split('""').join('"'), set: true } : { state: 'found', id: DEFAULT_CAMPAIGN_ID, set: false }
}

// What is wrong between the mission file and the campaign, in plain words, or undefined when they agree.
export function campaignIdProblem(found: MissionFileId, campaignId: string): string | undefined {
  if (found.state === 'unreadable') return undefined
  if (found.state === 'noCore') return 'This mission has no RW Core module, so it will not load rw_import.txt. Place one in Eden and set its Campaign ID.'
  if (found.id === campaignId) return undefined
  return found.set
    ? `The mission's RW Core module has Campaign ID "${found.id}", so the game will refuse this campaign's file. In Eden, open the RW Core module and set Campaign ID to ${campaignId}.`
    : `The mission's RW Core module still has its default Campaign ID, so the game will refuse this campaign's file. In Eden, open the RW Core module and set Campaign ID to ${campaignId}.`
}
