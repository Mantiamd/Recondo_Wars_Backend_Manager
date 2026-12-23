import { isAggressorId, type AggressorId } from './aggressors'
import { cleanCampaignAssets, startingCampaignAssets, type CampaignAssets } from './assets/campaign'
import type { CampaignEnded } from './ending'
import { cleanMapList } from './maps'
import { isGameTime } from './mission'
import { isProfileId, type ProfileId } from './profiles'

// What the app knows about a saved campaign before opening it. The campaign's full state will live in its own
// database; this is the part the selection screen lists.
// A save file in the campaigns folder that the app cannot show, and why (CampaignStore.unreadable).
export interface UnreadableSave {
  id: string
  file: string
  reason: string
}

// Why the app made a snapshot of a campaign's save file: before a mission was sent, debriefed or held overnight, before
// the file was brought up to date for a newer version of the app, before another snapshot was put back, or before the
// campaign was ended.
export type SnapshotWhy = 'issue' | 'debrief' | 'ron' | 'upgrade' | 'restore' | 'end'

// One snapshot of a campaign (CampaignStore.snapshots): where the campaign stood in it, and when it was last changed.
export interface CampaignSnapshot {
  name: string
  why: SnapshotWhy
  at: string
  cycle: number
  gameTime: string
}

export interface CampaignSummary {
  // Generated, e.g. RW_RECONDO_7Q2. Typed into the mission's RW Core module CampaignId, so it must stay stable.
  id: string
  name: string
  // BLUFOR profile: who the players portray.
  profileId: ProfileId
  // Aggressor profile: who they fight.
  aggressorId: AggressorId
  // The AO: Arma world names, in the order chosen.
  maps: string[]
  // Current cycle; 0 until the first rw_import.txt is written.
  cycle: number
  // The date and time in the campaign's world, e.g. "1968-03-01T06:00". It moves when a cycle is closed.
  gameTime: string
  createdAt: string
  lastOpenedAt: string
  // Set on a single mission (shared/single.ts): one mission and its order on one map, with no campaign behind it.
  // It is kept in a file of the same kind as a campaign and listed apart from the campaigns.
  kind?: 'single'
  // Set once the game master has ended the campaign (ending.ts): from then on nothing in it changes until it is reopened.
  ended?: CampaignEnded
}

// Everything the Campaign Creation Wizard collects.
export interface NewCampaign {
  name: string
  profileId: ProfileId
  aggressorId: AggressorId
  maps: string[]
  // The enemy's classnames, variants and unused systems. Left out, the campaign starts with the faction files as
  // they are.
  assets?: CampaignAssets
  // A single mission instead of a campaign: exactly one map.
  kind?: 'single'
  // When the game starts: the campaign's first morning, or the single mission's date and time. Left out, it is 0600
  // on the first day of the profile's period.
  gameTime?: string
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

// Deleting needs the campaign's name typed back. Spacing and case are forgiven; the words are not.
export function deleteConfirmed(campaignName: string, typed: unknown): boolean {
  return cleanCampaignName(typed)?.toLowerCase() === cleanCampaignName(campaignName)?.toLowerCase()
}

// Checks wizard input that crosses into the main process. Returns the cleaned campaign or the first problem.
export function cleanNewCampaign(value: unknown): { campaign: NewCampaign } | { problem: string } {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const name = cleanCampaignName(v.name)
  if (!name) return { problem: `Give the campaign a name of 1 to ${MAX_CAMPAIGN_NAME} characters.` }
  if (!isProfileId(v.profileId)) return { problem: 'Choose MACV-SOG or SEAL Teams.' }
  if (!isAggressorId(v.aggressorId)) return { problem: 'Choose NVA, Viet Cong or NVA / Viet Cong.' }
  const maps = cleanMapList(v.maps)
  if (!maps) return { problem: 'Choose at least one map for the AO (letters, digits and underscores only).' }
  const assets = v.assets === undefined ? { assets: startingCampaignAssets(v.aggressorId) } : cleanCampaignAssets(v.assets, v.aggressorId)
  if ('problem' in assets) return assets
  const single = v.kind === 'single'
  if (v.gameTime !== undefined && !isGameTime(v.gameTime)) return { problem: single ? 'Give the date and time of the mission.' : 'Give the date and time the campaign starts.' }
  const campaign: NewCampaign = {
    name,
    profileId: v.profileId,
    aggressorId: v.aggressorId,
    maps,
    assets: assets.assets,
    ...(typeof v.gameTime === 'string' ? { gameTime: v.gameTime } : {})
  }
  if (!single) return { campaign }
  if (maps.length !== 1) return { problem: 'A single mission is played on one map. Choose one.' }
  return { campaign: { ...campaign, kind: 'single' } }
}

// The campaign's end (the user, 2026-12-04): none by default, or a date the game master sets. The tour runs to the end
// of that day: once the campaign's clock is past it, no new mission is got for the team.
// cleanEndDate: "YYYY-MM-DD", "" (no end), or undefined for anything else.
export function cleanEndDate(value: unknown): string | undefined {
  if (value === '' || value === null || value === undefined) return ''
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  return Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? undefined : value
}

export const tourIsOver = (gameTime: string, endDate: string | undefined): boolean => endDate !== undefined && endDate !== '' && gameTime.slice(0, 10) > endDate
