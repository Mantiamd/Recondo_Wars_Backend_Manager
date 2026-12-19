import type { BoardSources } from '../shared/board'
import { getGuidance } from '../shared/guidance'
import { mapLabel } from '../shared/maps'
import { knownSize } from '../shared/mapSets'
import { getProfile } from '../shared/profiles'
import type { MissionService } from './missionService'
import { BriefingStore } from './storage/briefingStore'
import type { CampaignStore } from './storage/campaignStore'
import type { MapStore } from './storage/mapStore'
import { StoryStore } from './storage/storyStore'
import { TocMapStore } from './storage/tocMapStore'
import { WorldStore } from './storage/worldStore'
import { portraitOf } from './portraits'

// A terrain that is not in the map library yet has no known size; the official sheets are both this size.
const DEFAULT_WORLD_SIZE = 20480

// Everything a team board is built from, gathered from the campaign file (docs/PLAYER_ACCESS_PROPOSAL.md section
// 4). The board itself is built and filtered in shared/board.ts; this only reads.
export function boardSources(campaigns: CampaignStore, maps: Pick<MapStore, 'get'>, missions: Pick<MissionService, 'operations' | 'playerObjective'> & Partial<Pick<MissionService, 'leadPeople'>>, campaignId: string): BoardSources | undefined {
  const campaign = campaigns.get(campaignId)
  const state = campaign && new WorldStore(campaigns).state(campaignId)
  if (!campaign || !state) return undefined
  const { reports, missions: items } = new BriefingStore(campaigns).get(campaignId)
  const toc = new TocMapStore(campaigns)
  return {
    campaign,
    profile: getProfile(campaign.profileId),
    guidance: getGuidance(campaign.profileId),
    state,
    reports,
    items,
    operations: missions.operations(campaignId),
    maps: campaign.maps.map((worldName) => ({ worldName, label: mapLabel(worldName), worldSize: maps.get(worldName)?.worldSize ?? knownSize(worldName) ?? DEFAULT_WORLD_SIZE })),
    pins: toc.pins(campaignId),
    strokes: toc.strokes(campaignId),
    strings: toc.strings(campaignId),
    replies: toc.replies(campaignId),
    links: toc.links(campaignId),
    dayOne: toc.dayOne(campaignId, campaign.gameTime),
    archivedDays: toc.archivedDays(campaignId),
    story: new StoryStore(campaigns).all(campaignId),
    portraits: portraitOf,
    ...(missions.leadPeople ? { leadPeople: missions.leadPeople(campaignId, items) } : {}),
    ...(missions.playerObjective(campaignId) ? { objective: missions.playerObjective(campaignId) } : {})
  }
}
