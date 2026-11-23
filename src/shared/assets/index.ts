import { REGISTRY } from '../rw2/registry'
import catalogue from './roles.json'
import nva from './nva.json'
import vc from './vc.json'

// Faction assets: the classnames an enemy faction fields, by role.
//
// RW_2 has about a hundred settings that take classnames. Most of them ask the same few questions in different
// places ("which riflemen?", "which trucks?"), so a faction answers each question once, as a role, and every
// setting that asks it is filled from that role. roles.json holds the roles and which settings each one fills;
// its `shared` list names the classname settings that do not depend on the faction (civilians, animals, props,
// mission items) and keep the mod's defaults. One file per faction holds the classnames.

export type AssetKind = 'unit' | 'weapon' | 'vehicle' | 'item'

export interface AssetRole {
  id: string
  label: string
  kind: AssetKind
  description: string
  // The settings this role fills, as "system.setting" (for example "footPatrol.unitClassnames").
  settings: string[]
  // Systems that use the role without a setting of its own, because the app names the classname itself (the
  // heavy AA guns on Static Defense sites).
  systems?: string[]
}

export interface FactionAssets {
  faction: string
  label: string
  // "draft": taken from the mod's defaults and not yet confirmed by the user. "confirmed": the user supplied or
  // approved every role.
  status: 'draft' | 'confirmed'
  notes: string
  // Instruction types and settings sections this faction never uses (the Viet Cong run no truck convoys). The
  // campaign engine must not generate these for the faction.
  unusedSystems: string[]
  // Who picks the tier. "mission": the campaign engine picks per target (Viet Cong local force for a village, main
  // force for a hard target). "campaign": it is chosen once when the campaign is set up (NVA '65 or NVA '68).
  tierChoice: 'mission' | 'campaign'
  // Grades or variants of troops within the faction. A tier's roles replace the faction's own for that tier.
  tiers: AssetTier[]
  // Classnames by role id, for every tier that does not give its own. A role may be empty: the faction does not
  // field it. A classname may repeat: the mod picks at random, so repeats make that class more common.
  roles: Record<string, string[]>
}

export interface AssetTier {
  id: string
  label: string
  // When the campaign engine should pick this tier.
  use: string
  roles: Record<string, string[]>
}

export const ASSET_ROLES = catalogue.roles as AssetRole[]

// RW_2 systems the backend never uses (the Radio module): never placed, never written, never offered.
export const EXCLUDED_SYSTEMS: readonly string[] = catalogue.excluded
export const isExcluded = (system: string): boolean => EXCLUDED_SYSTEMS.includes(system)

// Classname settings that are the same whatever the faction.
export const SHARED_CLASSNAME_SETTINGS: readonly string[] = catalogue.shared

export const FACTION_ASSETS: readonly FactionAssets[] = [vc as FactionAssets, nva as FactionAssets]

export function assetsFor(faction: string): FactionAssets | undefined {
  return FACTION_ASSETS.find((f) => f.faction === faction)
}

// The classnames a faction fields in a role, for one tier or for the faction as a whole.
export function classnamesFor(faction: FactionAssets, role: string, tier?: string): string[] {
  const own = faction.tiers.find((t) => t.id === tier)?.roles[role]
  return own && own.length > 0 ? own : (faction.roles[role] ?? [])
}

// Every setting in the registry that takes classnames, as "system.setting".
// The systems the backend never uses are left out.
export function classnameSettings(): string[] {
  return REGISTRY.systems.filter((system) => !isExcluded(system.id)).flatMap((system) =>
    system.settings.filter((s) => (s.type === 'list' || s.type === 'text') && /class/i.test(s.key)).map((s) => `${system.id}.${s.key}`)
  )
}

// The role that fills a setting, if it depends on the faction.
export function roleFor(setting: string): AssetRole | undefined {
  return ASSET_ROLES.find((role) => role.settings.includes(setting))
}
