import seal from './seal.json'
import sog from './sog.json'

// A campaign profile is the BLUFOR "mode" of a campaign: which unit the players portray. It changes wording,
// and will change the maps and mission sets on offer. Profiles are data (the JSON files beside this one) so the
// engine never hard-codes SOG or SEAL assumptions.
//
// "maps" are the terrains the wizard suggests (pre-selected) for this profile; any terrain can still be chosen.
// Still to be defined per profile: missionTypes (RW_2 instruction types the profile offers), and later
// insertion/extraction methods, force templates and doctrine.

export const PROFILE_IDS = ['sog', 'seal'] as const
export type ProfileId = (typeof PROFILE_IDS)[number]

export interface ProfileTerms {
  // The unit the players belong to, e.g. "MACV-SOG".
  force: string
  // One player element, e.g. "Recon Team" / "Squad", and its short and plural forms.
  team: string
  teamShort: string
  teamPlural: string
  // Where teams launch from, e.g. "FOB".
  base: string
  // What a mission is called in orders and lists.
  operation: string
}

// Artwork sets in src/renderer/assets/logos (a full logo and a text-free emblem crop for each).
// Used by BLUFOR profiles and by Aggressor profiles (src/shared/aggressors).
export const EMBLEM_IDS = ['recondo-wars', 'seal', 'nva', 'vc', 'nva-vc'] as const
export type EmblemId = (typeof EMBLEM_IDS)[number]

export interface CampaignProfile {
  id: ProfileId
  label: string
  // Which logo represents campaigns with this profile.
  emblem: EmblemId
  description: string
  // ISO dates bounding when a campaign with this profile can be set.
  period: { start: string; end: string }
  terms: ProfileTerms
  maps: string[]
  missionTypes: string[]
}

export const PROFILES: readonly CampaignProfile[] = [sog as CampaignProfile, seal as CampaignProfile]

export function isProfileId(value: unknown): value is ProfileId {
  return typeof value === 'string' && (PROFILE_IDS as readonly string[]).includes(value)
}

export function getProfile(id: ProfileId): CampaignProfile {
  const profile = PROFILES.find((p) => p.id === id)
  if (!profile) throw new Error(`Unknown campaign profile '${id}'`)
  return profile
}
