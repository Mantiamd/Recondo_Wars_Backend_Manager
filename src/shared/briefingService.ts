import { ENDED_TEXT } from './ending'
import type { RwbmApi } from './api'
import { prepareMission, prepareReport, prepareResponse, type BriefingData, type BriefingResult, type IntelReport, type MissionItem } from './briefing'
import { isCampaignId, type CampaignSummary } from './campaign'
import type { LeadPerson } from './leadMan'

// The briefing part of the API, written once over a storage interface so the Electron main process (SQLite) and the
// browser preview (memory) behave the same. Every input is checked here; storage only reads and writes.

export interface BriefingRepo {
  campaign(id: string): CampaignSummary | undefined
  get(campaignId: string): BriefingData
  // The cycle a lead is judged at for the team the user is working as (see isStale in briefing.ts).
  leadCycle(campaignId: string): number
  addReport(campaignId: string, report: Omit<IntelReport, 'id'>): BriefingData
  addMission(campaignId: string, item: Omit<MissionItem, 'id'>): BriefingData
  updateMission(campaignId: string, id: number, change: Pick<MissionItem, 'status' | 'response' | 'updatedAt'>): BriefingData
  remove(campaignId: string, kind: 'report' | 'mission', id: number): BriefingData
  // The man each lead about a campaign character is about (leadMan.ts); none in the browser preview.
  people?(campaignId: string, items: MissionItem[]): Record<number, LeadPerson>
}

export type BriefingApi = Pick<RwbmApi, 'getBriefing' | 'addIntelReport' | 'addMissionItem' | 'respondToMission' | 'removeBriefingItem'>

const fail = (message: string): BriefingResult => ({ ok: false, message })

export function briefingApi(repo: BriefingRepo): BriefingApi {
  // Runs fn against an existing campaign, turning storage errors into a message rather than a crash.
  // Reading always works; anything else is refused once the campaign has ended (ending.ts).
  const withCampaign = async (id: unknown, fn: (campaign: CampaignSummary) => BriefingResult, reads = false): Promise<BriefingResult> => {
    if (!isCampaignId(id)) return fail('That is not a campaign ID.')
    try {
      const campaign = repo.campaign(id)
      if (campaign?.ended && !reads) return fail(ENDED_TEXT)
      return campaign ? fn(campaign) : fail(`Campaign ${id} was not found.`)
    } catch (e) {
      return fail(`Could not read or save the campaign: ${(e as Error).message}`)
    }
  }
  const ok = (campaignId: string, briefing: BriefingData): BriefingResult => {
    const people = repo.people?.(campaignId, briefing.missions)
    return { ok: true, briefing: { ...briefing, leadCycle: repo.leadCycle(campaignId), ...(people && Object.keys(people).length > 0 ? { people } : {}) } }
  }

  return {
    getBriefing: (id) => withCampaign(id, (c) => ok(c.id, repo.get(c.id)), true),

    addIntelReport: (id, report) =>
      withCampaign(id, (c) => {
        const checked = prepareReport(report, c)
        return 'problem' in checked ? fail(checked.problem) : ok(c.id, repo.addReport(c.id, checked.value))
      }),

    addMissionItem: (id, item) =>
      withCampaign(id, (c) => {
        const checked = prepareMission(item, c, repo.get(c.id).missions, repo.leadCycle(c.id))
        return 'problem' in checked ? fail(checked.problem) : ok(c.id, repo.addMission(c.id, checked.value))
      }),

    respondToMission: (id, itemId, status, note) =>
      withCampaign(id, (c) => {
        const item = repo.get(c.id).missions.find((m) => m.id === itemId)
        if (!item) return fail('That item no longer exists.')
        const checked = prepareResponse(item, status, note, repo.leadCycle(c.id))
        return 'problem' in checked ? fail(checked.problem) : ok(c.id, repo.updateMission(c.id, item.id, checked.value))
      }),

    removeBriefingItem: (id, kind, itemId) =>
      withCampaign(id, (c) => {
        if ((kind !== 'report' && kind !== 'mission') || !Number.isInteger(itemId)) return fail('Nothing to remove.')
        return ok(c.id, repo.remove(c.id, kind, itemId))
      })
  }
}
