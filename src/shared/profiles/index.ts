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
  // Where the team's intelligence is kept and who keeps it: "S-2 Shop" and "S-2" for SOG, "Intelligence (NILO)"
  // and "the NILO" for SEAL.
  intelShop: string
  intelOffice: string
}

// Artwork sets in src/renderer/assets/logos (a full logo and a text-free emblem crop for each).
// Used by BLUFOR profiles and by Aggressor profiles (src/shared/aggressors).
export const EMBLEM_IDS = ['recondo-wars', 'seal', 'nva', 'vc', 'nva-vc'] as const
export type EmblemId = (typeof EMBLEM_IDS)[number]

// The officer who brings the team its intel and missions (decision D17). Shown by title only.
//   flow 'leads'   bottom-up: several graded leads on offer, the team picks one and plans it (SEAL / NILO)
//   flow 'tasking' top-down: one assigned target area and mission type, accepted or pushed back (SOG / Ops Officer)
// How intel and missions are decided lives in the profile's briefing guidance (src/shared/guidance).
export interface BrieferRole {
  title: string
  fullTitle: string
  flow: 'leads' | 'tasking'
  // What one mission item is called, e.g. "lead" / "tasking", and its plural.
  item: string
  itemPlural: string
  // The paperwork that goes with it, e.g. "target folder" / "mission brief".
  packet: string
}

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
  briefer: BrieferRole
  // What the two pages of a campaign that has ended are called, as their headings, on their tabs on the players' site and in
  // the Discord posts that link to them (announce.ts): how it ended, and the enemy's side once released. They are
  // also the names of their screens in the app's menu (navigation.ts).
  summaries: { ended: string; otherSide: string }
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
