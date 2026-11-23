import { getAggressor, type AggressorId } from '../aggressors'
import { REGISTRY, type RegistrySystem } from '../rw2/registry'
import { ASSET_ROLES, assetsFor, classnamesFor, isExcluded, type AssetRole, type FactionAssets } from './index'

// A campaign's own copy of its enemy's assets. It starts from the faction files and is then the campaign's to
// change in the Campaign Creation Wizard or on the Enemy Assets screen; later changes to the faction files do not
// reach campaigns that already exist.

export interface CampaignFactionAssets {
  faction: string
  // The variant chosen for the campaign, for a faction whose variant is a campaign choice (NVA '65 or '68). The
  // roles below are then that variant's, and there are no tiers.
  variant?: string
  // Instruction types and settings sections the campaign engine must not use for this faction.
  unusedSystems: string[]
  // Classnames by role id, for every tier that does not give its own.
  roles: Record<string, string[]>
  // Grades the campaign engine chooses between per target (Viet Cong local, regional and main force).
  tiers: { id: string; roles: Record<string, string[]> }[]
}

export type CampaignAssets = CampaignFactionAssets[]

export const MAX_CLASSNAMES_PER_ROLE = 60

const isClassname = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_]{1,80}$/.test(value)

// The faction files an Aggressor profile draws on: "NVA / Viet Cong" uses both.
export function factionsOf(aggressorId: AggressorId): FactionAssets[] {
  return getAggressor(aggressorId).forces.flatMap((force) => {
    const faction = assetsFor(force.toLowerCase())
    return faction ? [faction] : []
  })
}

// The systems whose classnames depend on the faction, so a faction can be said to use them or not.
export const FACTION_SYSTEMS: readonly RegistrySystem[] = REGISTRY.systems.filter((system) =>
  !isExcluded(system.id) && ASSET_ROLES.some((role) => role.settings.some((s) => s.startsWith(`${system.id}.`)))
)

// A role is needed while at least one system that asks for it is in use.
export function roleNeeded(role: AssetRole, unusedSystems: string[]): boolean {
  return [...role.settings.map((s) => s.split('.')[0]!), ...(role.systems ?? [])].some((system) => !unusedSystems.includes(system))
}

// One faction's assets as a campaign starts with them. For a faction whose variant is a campaign choice, the
// chosen variant's classnames become the faction's own.
export function startingAssets(faction: FactionAssets, variant?: string): CampaignFactionAssets {
  if (faction.tierChoice === 'campaign') {
    const chosen = faction.tiers.find((t) => t.id === variant) ?? faction.tiers[0]
    return {
      faction: faction.faction,
      variant: chosen?.id,
      unusedSystems: [...faction.unusedSystems],
      roles: Object.fromEntries(ASSET_ROLES.map((role) => [role.id, [...classnamesFor(faction, role.id, chosen?.id)]])),
      tiers: []
    }
  }
  return {
    faction: faction.faction,
    unusedSystems: [...faction.unusedSystems],
    roles: Object.fromEntries(ASSET_ROLES.map((role) => [role.id, [...(faction.roles[role.id] ?? [])]])),
    tiers: faction.tiers.map((t) => ({ id: t.id, roles: Object.fromEntries(Object.entries(t.roles).map(([role, names]) => [role, [...names]])) }))
  }
}

export function startingCampaignAssets(aggressorId: AggressorId): CampaignAssets {
  return factionsOf(aggressorId).map((faction) => startingAssets(faction))
}

function cleanRoles(value: unknown, allowed: readonly string[]): Record<string, string[]> | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'The classnames are not in the expected form.'
  const roles: Record<string, string[]> = {}
  for (const [role, names] of Object.entries(value)) {
    const label = ASSET_ROLES.find((r) => r.id === role)?.label
    if (!label || !allowed.includes(role)) return `'${role}' is not a role this faction has.`
    if (!Array.isArray(names) || names.length > MAX_CLASSNAMES_PER_ROLE) return `${label} can hold up to ${MAX_CLASSNAMES_PER_ROLE} classnames.`
    const bad = names.find((n) => !isClassname(n))
    if (bad !== undefined) return `${label}: '${String(bad)}' is not a classname (letters, digits and underscores only).`
    roles[role] = names as string[]
  }
  return roles
}

// Checks assets that cross into the main process against the campaign's Aggressor profile. Returns the cleaned
// assets or the first problem. Leaving a faction out is a problem; leaving a role empty is not.
export function cleanCampaignAssets(value: unknown, aggressorId: AggressorId): { assets: CampaignAssets } | { problem: string } {
  if (!Array.isArray(value)) return { problem: 'The enemy assets are not in the expected form.' }
  const systems = REGISTRY.systems.map((s) => s.id)
  const roleIds = ASSET_ROLES.map((r) => r.id)
  const assets: CampaignAssets = []
  for (const faction of factionsOf(aggressorId)) {
    const given = value.find((v) => typeof v === 'object' && v !== null && (v as CampaignFactionAssets).faction === faction.faction) as
      | Partial<CampaignFactionAssets>
      | undefined
    if (!given) return { problem: `The assets for ${faction.label} are missing.` }

    const unused = given.unusedSystems
    if (!Array.isArray(unused) || unused.some((s) => !systems.includes(s))) return { problem: `${faction.label}: the list of unused systems is not valid.` }

    const roles = cleanRoles(given.roles, roleIds)
    if (typeof roles === 'string') return { problem: `${faction.label}: ${roles}` }

    const byCampaign = faction.tierChoice === 'campaign'
    if (byCampaign && !faction.tiers.some((t) => t.id === given.variant)) return { problem: `Choose which ${faction.label} this campaign fights.` }

    const tiers: CampaignFactionAssets['tiers'] = []
    if (!byCampaign) {
      if (!Array.isArray(given.tiers)) return { problem: `${faction.label}: the force tiers are missing.` }
      for (const tier of faction.tiers) {
        const givenTier = given.tiers.find((t) => t?.id === tier.id)
        const tierRoles = cleanRoles(givenTier?.roles ?? {}, Object.keys(tier.roles))
        if (typeof tierRoles === 'string') return { problem: `${faction.label} ${tier.label}: ${tierRoles}` }
        tiers.push({ id: tier.id, roles: tierRoles })
      }
    }
    assets.push({
      faction: faction.faction,
      ...(byCampaign ? { variant: given.variant } : {}),
      unusedSystems: [...new Set(unused as string[])],
      // A role the stored assets do not mention at all is one added since the campaign was made: it starts from the
      // faction file. A role stored empty stays empty.
      roles: Object.fromEntries(roleIds.map((id) => [id, roles[id] ?? [...classnamesFor(faction, id, byCampaign ? given.variant : undefined)]])),
      tiers
    })
  }
  return { assets }
}

// The classnames a campaign's faction fields in a role, for one tier or for the faction as a whole.
export function campaignClassnames(assets: CampaignFactionAssets, role: string, tier?: string): string[] {
  const own = assets.tiers.find((t) => t.id === tier)?.roles[role]
  return own && own.length > 0 ? own : (assets.roles[role] ?? [])
}
