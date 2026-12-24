import { describe, expect, it } from 'vitest'
import { writeFragoRequest, writeOpordRequest } from '../src/shared/aiBrief'
import { followOnRequest } from '../src/shared/aiFollowOn'
import { callOutRequest } from '../src/shared/aiCallOut'
import { draftMissionRequest } from '../src/shared/aiDraft'
import { draftPlanRequest } from '../src/shared/aiPlan'
import { writeEndingRecordRequest, writeEndingRequest } from '../src/shared/aiEnding'
import { evaluateResultsRequest, SCHEMA_LIMITS, schemaComplexity, type AiRequest } from '../src/shared/aiJobs'
import { setupCampaignRequest } from '../src/shared/aiSetup'
import { writeOtherSideRequest } from '../src/shared/otherSide'
import { writeBackstoryRequest } from '../src/shared/aiStory'
import { advanceWorldRequest, findOpportunitiesRequest, opforTurnRequest } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { getGuidance } from '../src/shared/guidance'
import { emptyMission } from '../src/shared/mission'
import { getProfile, type ProfileId } from '../src/shared/profiles'
import { emptyWorld } from '../src/shared/world'

// The API refuses a request whose answer schema and strict tools together hold more than 16 fields with a union
// (anyOf, or a field that may be null) or more than 24 optional fields. A refused request costs the user a failed
// generation, so every job is measured here.
describe('every AI request stays inside the API’s limits on structured outputs', () => {
  const requests = (profileId: ProfileId): AiRequest[] => {
    const campaign = { name: 'x', cycle: 2, gameTime: '1968-01-26T06:00', blufor: getProfile(profileId).label, enemy: 'NVA / Viet Cong' }
    const assets = startingCampaignAssets('nva_vc')
    const state = emptyWorld()
    const world = { campaign, hours: 24, assets, state, profileId }
    const mission = emptyMission(2, 'rtbf_tien_giang')
    const profile = getProfile(profileId)
    const guidance = getGuidance(profileId)
    const players = { missions: 0, tasks: { given: 0, done: 0 }, days: 0, nights: 0, enemyKilled: 0, prisoners: 0, civiliansKilled: 0, wounded: 0, killed: 0, missing: [], fallen: [] }
    return [
      writeEndingRequest({ campaign, profile, guidance, operations: [], state, outcome: players, journal: { entries: [] }, items: [] }),
      writeEndingRecordRequest({ campaign, record: { missions: [], endings: [], enemyTurns: [] }, outcome: { players, enemy: { goals: [], places: [], counts: { standing: 0, destroyed: 0, withdrawn: 0 } }, verdict: '' } }),
      writeOtherSideRequest({ cycle: 1, title: 'x', map: 'rtbf_tien_giang', days: 1 }, undefined),
      draftMissionRequest({ campaign, mission, assets, state, profileId }),
      evaluateResultsRequest({ campaign, mission, results: [], state }),
      advanceWorldRequest(world, { assessment: '', intents: [] }),
      opforTurnRequest(world),
      findOpportunitiesRequest({ ...world, guidance, briefer: profile.briefer, reports: [], items: [], room: 1 }),
      // With a campaign plan step due, the staff's answer gains planStep.
      findOpportunitiesRequest({ ...world, guidance, briefer: profile.briefer, reports: [], items: [], room: 1, staffPlan: { stepDueNow: { step: 1, type: 'Wiretap', about: 'x' } } }),
      setupCampaignRequest({ campaign, map: { worldName: 'rtbf_tien_giang', label: 'Tien Giang', metresAcross: 10240 }, assets, state, places: [], profileId }),
      writeBackstoryRequest({ campaign: { ...campaign, maps: ['rtbf_tien_giang'] }, profile, assets, state }),
      writeOpordRequest({ campaign, profile, guidance, mission, state, reports: [], items: [], places: [] }),
      callOutRequest({ campaign, guidance, maps: ['rtbf_tien_giang'], bases: [], missionsSinceLastCallOut: 3, justFinished: { map: 'rtbf_tien_giang', title: 'x' }, state, rules: [] }),
      draftPlanRequest({ campaign, profileId, maps: ['rtbf_tien_giang'], assets, words: 'x', rules: [] }),
      followOnRequest({ campaign, profile, guidance, mission: { ...mission, day: 2, firstCycle: 1 }, state, reports: [], items: [], offered: guidance.missionTypes, nights: 1, given: 0, rules: [] }),
      writeFragoRequest({ campaign, profile, guidance, mission: { ...mission, day: 2, firstCycle: 1 }, state, reports: [], items: [], places: [], followOn: { id: 1, kind: 'tasking', cycle: 2, missionType: 'wiretap', target: 'x', summary: 'x', status: 'accepted', createdAt: '', updatedAt: '', followOn: { mission: 1, day: 2 } } })
    ]
  }

  it.each(['sog', 'seal'] as const)('%s', (profileId) => {
    for (const request of requests(profileId)) {
      const { unions, optional } = schemaComplexity(request)
      expect(unions, `${request.job}: fields with a union`).toBeLessThanOrEqual(SCHEMA_LIMITS.unions)
      expect(optional, `${request.job}: optional fields`).toBeLessThanOrEqual(SCHEMA_LIMITS.optional)
    }
  })

  it('counts the way the API does', () => {
    const schema = { type: 'object', required: ['a'], properties: { a: { anyOf: [{ type: 'string' }, { type: 'null' }] }, b: { type: ['string', 'null'] }, c: { type: 'object', required: [], properties: { d: { type: 'string' } } } } }
    expect(schemaComplexity({ schema })).toEqual({ unions: 2, optional: 3 })
  })
})
