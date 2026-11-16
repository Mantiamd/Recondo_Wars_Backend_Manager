import type { ProfileId } from './profiles'

// What the app knows about a saved campaign before opening it. The campaign's full state will live in its own
// database; this is the part the selection screen lists.
export interface CampaignSummary {
  // Generated, e.g. RW_RECONDO_7Q2. Typed into the mission's RW Core module CampaignId, so it must stay stable.
  id: string
  name: string
  profileId: ProfileId
  // Current cycle; 0 until the first rw_import.txt is written.
  cycle: number
  createdAt: string
  lastOpenedAt: string
}

export const MAX_CAMPAIGN_NAME = 60

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

// RW_<NAME>_<3 random chars>. The suffix keeps two campaigns with the same name from sharing an ID, because RW_2
// identifies a campaign only by this ID and the map (MISSION_EXCHANGE_SPECIFICATION.md §5, G7).
export function makeCampaignId(name: string, random: () => number = Math.random): string {
  const slug =
    name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 16)
      .replace(/_+$/, '') || 'CAMPAIGN'
  let suffix = ''
  for (let i = 0; i < 3; i++) suffix += ID_ALPHABET[Math.floor(random() * ID_ALPHABET.length)]
  return `RW_${slug}_${suffix}`
}

// Campaign IDs become file names, so only this shape is ever accepted from outside.
export function isCampaignId(value: unknown): value is string {
  return typeof value === 'string' && /^RW_[A-Z0-9_]{1,40}$/.test(value)
}

export function cleanCampaignName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const name = value.trim().replace(/\s+/g, ' ')
  return name.length > 0 && name.length <= MAX_CAMPAIGN_NAME ? name : undefined
}
