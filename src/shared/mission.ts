import { assetsFor, roleFor } from './assets'
import { campaignClassnames, type CampaignAssets } from './assets/campaign'
import { gridInMap, normalizeGrid } from './rw2/contract'
import { validateImport, type ImportDocument } from './rw2/importDocument'
import { error, warning, type Issue } from './rw2/issues'
import { systemFor, type RegistrySetting, type RegistrySystem, type SettingValue } from './rw2/registry'
import type { ProfileId } from './profiles'
import { ruleIssues } from './rules'
import type { ExportDocument } from './rw2/exportDocument'
import { parseSqf, writeSqf, type SqfValue } from './sqf/codec'
import { find, nameOf, type WorldState } from './world'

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
}

export interface Mission {
  cycle: number
  status: MissionStatus
  title: string
  map: string
  // What the user wants from this mission, in their own words.
  guidance: string
  // The AI's account of the draft it wrote, when it wrote one. For the user's eyes; never sent to the game.
  concept?: string
  // The mission brief written for the players. It is not part of what is sent to the game.
  brief?: MissionBrief
  instructions: MissionInstruction[]
  // Settings sections written with the mission. Only the ones in WRITABLE_SECTIONS are ever written.
  sections: Record<string, Record<string, SettingValue>>
  // Turns on RW_2's debug for every instruction in the mission: each system logs to the server RPT and draws its
  // map markers for admins (#rwdebug). Without it, or a Debug module placed in Eden, #rwdebug has nothing to show.
  debug?: boolean
  // Debrief notes.
  notes: string
  issuedAt?: string
  resultsAt?: string
  closedAt?: string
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

export function cleanBrief(value: unknown): MissionBrief | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Partial<MissionBrief>
  const text = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max
  if (!text(v.title, 200) || !text(v.directorNotes, 8000) || !text(v.writtenAt, 40) || !Array.isArray(v.sections) || v.sections.length > 12) return undefined
  if (!v.sections.every((s) => typeof s === 'object' && s !== null && text(s.heading, 120) && text(s.body, 12_000))) return undefined
  return { title: v.title, sections: v.sections.map((s) => ({ heading: s.heading, body: s.body })), directorNotes: v.directorNotes, writtenAt: v.writtenAt }
}

export const WRITABLE_SECTIONS = ['weather'] as const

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

    if (ins.faction !== '') {
      const mine = ctx.assets.find((f) => f.faction === ins.faction)
      const name = assetsFor(ins.faction)?.label ?? ins.faction
      if (!mine) issues.push(error(`${label}: ${name} are not this campaign's enemy.`))
      else if (mine.unusedSystems.includes(ins.type)) issues.push(error(`${label}: ${name} do not use ${system.label} in this campaign.`))
      else if (ins.tier !== '' && !mine.tiers.some((t) => t.id === ins.tier)) issues.push(error(`${label}: that tier is not one ${name} have.`))
    }
  })

  if (ctx.profileId) issues.push(...ruleIssues(mission.instructions, ctx.profileId))

  for (const [section, overrides] of Object.entries(mission.sections)) {
    const system = systemFor('section', section)
    if (!(WRITABLE_SECTIONS as readonly string[]).includes(section) || !system) issues.push(error(`The app does not write the '${section}' settings section.`))
    else checkOverrides(system, overrides, system.label, issues)
  }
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
    settings: new Map(Object.entries(mission.sections).map(([section, overrides]) => [section, new Map(Object.entries(overrides).map(([k, v]) => [k, toSqf(v)]))]))
  }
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
    if (note === undefined) return undefined
    instructions.push({ type, id: id.trim(), label: label.trim(), entity: (raw.entity as number | null | undefined) ?? null, faction, tier, grid: grid.trim(), overrides, extra: extra as Record<string, string>, ...(note ? { note } : {}) })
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
  return { cycle, status: 'draft', title: title.trim(), map, guidance, instructions, sections, notes, ...(v.debug === true ? { debug: true } : {}), ...(concept ? { concept } : {}), ...(brief ? { brief } : {}) }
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

// Whole game hours from one time to a later one; 0 when the second is not later.
export function hoursBetween(from: string, to: string): number {
  const ms = (t: string) => {
    const m = GAME_TIME.exec(t)
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) : NaN
  }
  const hours = Math.round((ms(to) - ms(from)) / 3_600_000)
  return Number.isFinite(hours) && hours > 0 ? hours : 0
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "1 Mar 1968, 0600"
export function formatGameTime(gameTime: string): string {
  const m = GAME_TIME.exec(gameTime)
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}, ${m[4]}${m[5]}` : gameTime
}

// A campaign starts at 0600 on the first day of its profile's period.
export const startingGameTime = (periodStart: string): string => `${periodStart}T06:00`

// --- The debrief -------------------------------------------------------------------------------------------------

// What the user reports after a mission: who came back in what state, what happened to the enemy things the
// mission touched, and how much time passes before the next one. Each change goes through the change service.
export interface Debrief {
  notes: string
  people: { id: number; status: string; notes?: string }[]
  entities: { id: number; status?: string; strength?: string; number?: number | null }[]
  // Game hours until the next mission.
  hours: number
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
  return { notes: v.notes.trim(), hours: v.hours, people: v.people as Debrief['people'], entities: v.entities as Debrief['entities'] }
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
      fields: [...fields].map(([key, v]): [string, string] => [key, writeSqf(v).slice(0, 300)])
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
