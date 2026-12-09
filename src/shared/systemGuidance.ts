import { isExcluded } from './assets'
import type { CampaignAssets } from './assets/campaign'
import data from './guidance/systems.json'
import catalog from './missionCatalog.json'
import type { ProfileId } from './profiles'
import { forbiddenSystems, type RuleHistory } from './rules'
import { REGISTRY } from './rw2/registry'

// The campaign author's guidance on each RW_2 system (guidance/systems.json): what it stands for, when and when
// not to use it, and the mod settings the author wants on it. Two views are made from it:
//
//   the game master's   everything but enemyKnows, for the jobs that place things and move the world on
//   the enemy's         enemyKnows alone, as the enemy commander's own knowledge of its means and of what the
//                       Americans come for. Nothing about a mission or a team is in it.

export type SettingValue = string | number | boolean | string[]
type Scoped<T> = Partial<Record<'overall' | ProfileId, T>>

export interface SystemGuidance {
  standsFor?: string
  use?: string
  avoid?: string
  notes?: string
  enemyKnows?: string
  sog?: string
  seal?: string
  settings?: Scoped<Record<string, SettingValue>>
  // Settings over those for every instruction of the system after the mission's first (Static Defense in MACV-SOG:
  // the guns that come up once the team is detected, supplementing the AA already manned).
  supplement?: Scoped<Record<string, SettingValue>>
  // Placed by the user by hand; the AI never uses it.
  manualOnly?: boolean
}

export const SYSTEM_GUIDANCE = data.systems as Record<string, SystemGuidance>

const labelOf = (id: string) => REGISTRY.systems.find((s) => s.id === id)?.label ?? id
const DRAFTABLE_IDS = new Set(catalog.systems.map((s) => s.id))
const PLAYER_TASKS = new Set(Object.keys(catalog.playerTasks))

// The game master's guidance on one system, for this profile. Empty fields are left out.
export function guidanceFor(id: string, profileId?: ProfileId): Record<string, string> {
  const g = SYSTEM_GUIDANCE[id]
  if (!g || g.manualOnly) return {}
  const forProfile = profileId ? g[profileId] : undefined
  const out: Record<string, string> = {}
  if (g.standsFor) out.whatItStandsFor = g.standsFor
  if (g.use) out.whenToUse = g.use
  if (g.avoid) out.whenNotToUse = g.avoid
  if (g.notes) out.authorsNotes = g.notes
  if (forProfile) out.inThisKindOfCampaign = forProfile
  return out
}

// The settings the author wants on an instruction of this system: the overall ones, then the profile's own.
export function authorSettings(id: string, profileId?: ProfileId): Record<string, SettingValue> {
  const s = SYSTEM_GUIDANCE[id]?.settings
  return { ...(s?.overall ?? {}), ...((profileId && s?.[profileId]) || {}) }
}

// The settings the author wants on a later instruction of this system in one mission, over authorSettings; undefined
// when the system has none for this profile, so a later one is built like the first.
export function supplementSettings(id: string, profileId?: ProfileId): Record<string, SettingValue> | undefined {
  const s = SYSTEM_GUIDANCE[id]?.supplement
  if (!s?.overall && !(profileId && s?.[profileId])) return undefined
  return { ...(s.overall ?? {}), ...((profileId && s[profileId]) || {}) }
}

// Systems no campaign of this profile ever uses: those the user places by hand, those the app leaves out, and
// those the author's rules forbid outright. A system that only waits on a detection is not counted here.
function neverUsed(profileId?: ProfileId): Set<string> {
  const forbidden = profileId ? forbiddenSystems(profileId, { playersDetected: true } satisfies RuleHistory) : []
  return new Set([...Object.entries(SYSTEM_GUIDANCE).filter(([, g]) => g.manualOnly).map(([id]) => id), ...forbidden, ...REGISTRY.systems.map((s) => s.id).filter(isExcluded)])
}

// For the game master's world jobs: every system this campaign may use, with the author's guidance, and whether the
// AI can put it into a mission today (the rest are built by hand for now).
export function gmSystemsView(profileId?: ProfileId) {
  const never = neverUsed(profileId)
  return Object.keys(SYSTEM_GUIDANCE)
    .filter((id) => !never.has(id) && Object.keys(guidanceFor(id, profileId)).length > 0)
    .map((id) => ({ system: id, name: labelOf(id), aiCanPlaceItInAMission: DRAFTABLE_IDS.has(id), ...guidanceFor(id, profileId) }))
}

// For the enemy commander: what it knows, in its own terms, of its means and of what the Americans come for. Only
// the author's enemyKnows text is used, and only for systems this campaign uses and the enemy has not switched off.
export function enemyKnowledge(profileId?: ProfileId, assets?: CampaignAssets): { yourMeans: { name: string; whatYouKnow: string }[]; whatTheAmericansComeFor: { name: string; whatYouKnow: string }[] } {
  const never = neverUsed(profileId)
  const switchedOff = (id: string) => (assets ?? []).length > 0 && assets!.every((f) => f.unusedSystems.includes(id))
  const known = Object.entries(SYSTEM_GUIDANCE).filter(([id, g]) => g.enemyKnows && !never.has(id) && !switchedOff(id))
  const entry = ([id, g]: [string, SystemGuidance]) => ({ name: labelOf(id), whatYouKnow: g.enemyKnows! })
  return { yourMeans: known.filter(([id]) => !PLAYER_TASKS.has(id)).map(entry), whatTheAmericansComeFor: known.filter(([id]) => PLAYER_TASKS.has(id)).map(entry) }
}
