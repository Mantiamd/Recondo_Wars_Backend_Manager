import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AiCall, AiProvider, AiReply } from '../src/main/ai/provider'
import { AiService } from '../src/main/aiService'
import { seedMaps } from './seededMaps'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import { checkProposal, type ProposedChange } from '../src/shared/aiJobs'
import { advanceWorldRequest, findOpportunitiesRequest, opforTurnRequest } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { issueBlocked, type MissionItem } from '../src/shared/briefing'
import { teamOnAnswer, chainNow, chainProgress, chainStage, detectedNear, goneFromLead, handClosed, readHandSteps, documentClasses, fixesObjective, holdsObjectiveMove, isOutsideChain, mayMoveObjective, movedBefore, sparesObjective, yieldOf, yieldReport, yieldSources, type ChainStep, type ClosedStep, offerableWays, passedLeads, runningObjective, stageProblem, stageWays, staffChainView, type ChainNow } from '../src/shared/chain'
import { getGuidance } from '../src/shared/guidance'
import { emptyMission, newInstruction } from '../src/shared/mission'
import { draftMissionRequest } from '../src/shared/aiDraft'
import { CONFIRMED_BY_PHOTO } from '../src/shared/reconPhotos'
import { readExport } from '../src/shared/rw2/exportDocument'
import { reportIsOwn } from '../src/shared/squares'
import type { WorldEvent } from '../src/shared/world'
import { gmObjectiveView, objectiveProblem, type CampaignObjective } from '../src/shared/objective'
import { getProfile } from '../src/shared/profiles'
import { prepareMission } from '../src/shared/runThrough'
import { targetKind } from '../src/shared/recipes'
import { emptyWorld, type WorldState } from '../src/shared/world'

const MAP = 'rtbf_tien_giang'
const WORDS = 'Find the district finance cadre who runs the canal tax, and take him alive.'
const OBJECTIVE: CampaignObjective = { entity: 1, entityName: 'Tu Lanh', words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' }, yieldsNeeded: 1, by: 'user' }

const item = (over: Partial<MissionItem>): MissionItem => ({ id: 1, kind: 'leads', cycle: 1, missionType: 'ambush', target: 'x', summary: 'x', status: 'open', createdAt: '', updatedAt: '', ...over })

function world(status = 'active'): WorldState {
  const state = emptyWorld()
  state.entity.push({ id: 1, values: { name: 'Tu Lanh', kind: 'character', side: 'opfor', theater: null, map: MAP, grid: '0300 0400', status }, createdAt: '', updatedAt: '' })
  return state
}

describe('the chain’s stages, as data', () => {
  it.each(['seal', 'sog'] as const)('%s: every way is a type of the profile with that kind in its recipe', (profile) => {
    const guidance = getGuidance(profile)
    const chain = guidance.chain!
    for (const stage of ['find', 'fix'] as const) {
      expect(chain.stages[stage].length).toBeGreaterThan(0)
      for (const way of chain.stages[stage]) {
        const type = guidance.missionTypes.find((t) => t.id === way.missionType)
        expect(type, way.missionType).toBeDefined()
        expect(type!.noLead || type!.callOutOnly, way.missionType).toBeFalsy()
        for (const kind of way.targetKinds) {
          expect(targetKind(kind), kind).toBeDefined()
          expect(type!.targets?.some((t) => t.kind === kind), `${way.missionType}/${kind}`).toBe(true)
        }
      }
    }
    for (const type of chain.outside) expect(guidance.missionTypes.some((t) => t.id === type), type).toBe(true)
    expect(chain.maxActive).toBe(profile === 'seal' ? 2 : 1)
    // The guidance's own limit is left as it was: a campaign with no chain runs as before.
    expect(guidance.rules.maxActive).toBe(profile === 'seal' ? 2 : 1)
  })
})

describe('where the chain stands', () => {
  it('runs only while on, with an objective whose target is in the world and standing', () => {
    expect(runningObjective(undefined, world())).toBeUndefined()
    expect(runningObjective({ on: false, objective: OBJECTIVE }, world())).toBeUndefined()
    expect(runningObjective({ on: true }, world())).toBeUndefined()
    expect(runningObjective({ on: true, objective: { ...OBJECTIVE, entity: null } }, world())).toBeUndefined()
    expect(runningObjective({ on: true, objective: OBJECTIVE }, world('destroyed'))).toBeUndefined()
    expect(runningObjective({ on: true, objective: OBJECTIVE }, world())).toBe(OBJECTIVE)
  })

  const closed = (n: number, step: Partial<ChainStep>, since?: string): ClosedStep => ({ closedAt: `2026-12-${String(n).padStart(2, '0')}T00:00:00Z`, chainStep: { item: n, stage: 'find', ...(since ? { since } : {}), ...step } })

  it('passes find on the yields the objective needs, fix on a fix confirmed, finish on the finish, in the order they closed', () => {
    const one = { yieldsNeeded: 1 }
    expect(chainStage([], one)).toBe('find')
    // A find that brought nothing home, or a step of a stage not reached yet: nothing passes.
    expect(chainStage([closed(1, {}), closed(2, { stage: 'fix', fixed: true })], one)).toBe('find')
    expect(chainStage([closed(1, { yielded: 'prisoner' })], one)).toBe('fix')
    expect(chainProgress([closed(1, { yielded: 'prisoner', report: 7 })], { yieldsNeeded: 2 })).toMatchObject({ stage: 'find', yields: 1, needed: 2, reports: [7], moved: false })
    expect(chainStage([closed(2, { yielded: 'complete' }), closed(1, { yielded: 'documents' })], { yieldsNeeded: 2 })).toBe('fix')
    // A fix needs a report confirmed near the place; the finish, the mission judged complete.
    expect(chainStage([closed(1, { yielded: 'prisoner' }), closed(2, { stage: 'fix' })], one)).toBe('fix')
    expect(chainStage([closed(3, { stage: 'finish', finished: true }), closed(2, { stage: 'fix', fixed: true }), closed(1, { yielded: 'prisoner' })], one)).toBe('done')
    // A fix closed before the find passed does not count.
    expect(chainStage([closed(1, { stage: 'fix', fixed: true }), closed(2, { yielded: 'prisoner' })], one)).toBe('fix')
    // Only the steps of this target: a new target starts a new chain.
    expect(chainStage([closed(1, { yielded: 'prisoner' }, 'old')], { ...one, since: 'new' })).toBe('find')
    expect(chainStage([closed(1, { yielded: 'prisoner' }, 'new')], { ...one, since: 'new' })).toBe('fix')
  })

  it('goes back to find, needing one yield, when a fix or finish found the objective moved; stays for another try when not', () => {
    const two = { yieldsNeeded: 2 }
    const found = [closed(1, { yielded: 'prisoner', report: 4 }), closed(2, { yielded: 'documents', report: 5 })]
    expect(chainProgress(found, two)).toMatchObject({ stage: 'fix', reports: [4, 5], moved: false })
    // A fix that confirmed nothing, the objective still there: another try at fix.
    expect(chainProgress([...found, closed(3, { stage: 'fix' })], two)).toMatchObject({ stage: 'fix' })
    // It had moved: back to find, one yield needed, the old reports no longer the chain's.
    const gone = chainProgress([...found, closed(3, { stage: 'fix', moved: true })], two)
    expect(gone).toMatchObject({ stage: 'find', yields: 0, needed: 1, reports: [], moved: true })
    const again = chainProgress([...found, closed(3, { stage: 'fix', moved: true }), closed(4, { yielded: 'complete', report: 9 })], two)
    expect(again).toMatchObject({ stage: 'fix', yields: 1, reports: [9], moved: false })
    expect(again.counted.map((c) => c.last)).toEqual([false, true, true])
    // The same from the finish.
    const atFinish = [...found, closed(3, { stage: 'fix', fixed: true })]
    expect(chainProgress([...atFinish, closed(4, { stage: 'finish' })], two)).toMatchObject({ stage: 'finish' })
    expect(chainProgress([...atFinish, closed(4, { stage: 'finish', moved: true })], two)).toMatchObject({ stage: 'find', needed: 1, moved: true })
    // The staff hear that it moved, never where to.
    const seal = getGuidance('seal')
    const now = chainNow(seal, { on: true, objective: OBJECTIVE }, world(), [closed(1, { yielded: 'prisoner' }), closed(2, { stage: 'fix', moved: true })])!
    expect(now).toMatchObject({ stage: 'find', moved: true })
    expect(staffChainView(seal, now, WORDS).theObjectiveHasMoved).toMatch(/has moved/)
    expect(JSON.stringify(staffChainView(seal, now, WORDS))).not.toContain('0300')
  })

  it('reads steps counted by hand like closed missions’ steps, and ends the chain on the finish at any stage', () => {
    const hand = readHandSteps(JSON.stringify([
      { id: 1, stage: 'find', result: 'yield', at: '2026-12-01T00:00:00Z', note: 'The rallier.', report: 3 },
      { id: 2, stage: 'fix', result: 'fixed', at: '2026-12-02T00:00:00Z', note: 'The house photo.' },
      { id: 3, stage: 'nonsense', result: 'yield', at: 'x', note: '' }
    ]))
    expect(hand.map((h) => h.id)).toEqual([1, 2])
    expect(chainProgress(handClosed(hand), { yieldsNeeded: 1 })).toMatchObject({ stage: 'finish', reports: [3] })
    // A finish judged complete ends the chain from find (a plan's last step); one not complete does nothing there.
    expect(chainStage([closed(1, { stage: 'finish', finished: true })], { yieldsNeeded: 1 })).toBe('done')
    expect(chainStage([closed(1, { stage: 'finish', moved: true })], { yieldsNeeded: 1 })).toBe('find')
  })

  it('knows the objective has left a lead’s place when it stands outside the lead’s square and the eight around it', () => {
    const at = (grid: string) => ({ ...world().entity[0]!, values: { ...world().entity[0]!.values, grid } })
    expect(goneFromLead({ grid: '0280 0250' }, at('0180 0098'))).toBe(true)
    expect(goneFromLead({ grid: '0184 0088' }, at('0180 0098'))).toBe(false)
    expect(goneFromLead({ grid: '0290 0490' }, at('0300 0400'))).toBe(false)
    expect(goneFromLead({ map: 'rtbf_u_minh_forest', grid: '0300 0400' }, at('0300 0400'))).toBe(true)
    expect(goneFromLead({}, at('0300 0400'))).toBe(false)
  })

  it('withdraws the open leads of a stage passed or of an earlier target, never one selected', () => {
    const since = '2026-11-15T00:00:00Z'
    const setting = { on: true, objective: { ...OBJECTIVE, since } }
    const steps = [closed(21, { item: 1, yielded: 'complete' }, since)]
    const otherFind = item({ id: 2, stage: 'find', createdAt: '2026-11-20T00:00:00Z' })
    const selected = item({ id: 3, stage: 'find', status: 'accepted', createdAt: '2026-11-20T00:00:00Z' })
    const fix = item({ id: 4, stage: 'fix', createdAt: '2026-11-22T00:00:00Z' })
    const earlier = item({ id: 5, stage: 'fix', createdAt: '2026-11-01T00:00:00Z' })
    const unstaged = item({ id: 6 })
    expect(passedLeads(setting, world(), [otherFind, selected, fix, earlier, unstaged], steps).map((m) => m.id)).toEqual([2, 5])
    expect(passedLeads({ ...setting, on: false }, world(), [otherFind], steps)).toEqual([])
    // A plan step's lead waits for its session.
    expect(passedLeads(setting, world(), [{ ...fix, planStep: 1 }], steps)).toEqual([])
  })

  it('offers only the stage’s ways, the objective’s own finish last, and anything outside the chain', () => {
    const seal = getGuidance('seal')
    expect(stageWays(seal, 'finish', OBJECTIVE)).toEqual([{ missionType: 'raid', targetKinds: ['namedManAlive'] }])
    const chain = chainNow(seal, { on: true, objective: OBJECTIVE }, world(), [])!
    expect(chain).toMatchObject({ stage: 'find', limit: 2 })
    const offer = offerableWays(seal, chain.ways, startingCampaignAssets('vc'))
    expect(stageProblem(seal, chain, offer, 'ambush', 'party')).toBeUndefined()
    expect(stageProblem(seal, chain, offer, 'area-recon', 'area')).toMatch(/at the find stage, which offers only: .*Ambush/)
    expect(stageProblem(seal, chain, offer, 'raid', 'namedManAlive')).toMatch(/find stage/)
    expect(isOutsideChain(seal, 'recover-remains')).toBe(true)
    expect(stageProblem(seal, chain, offer, 'recover-remains', 'fallen')).toBeUndefined()
    // A stage the enemy can be given nothing of holds nothing back.
    expect(stageProblem(seal, chain, [], 'area-recon', 'area')).toBeUndefined()
    // Done, off, or no objective: no chain.
    const done = [closed(1, { yielded: 'prisoner' }), closed(2, { stage: 'fix', fixed: true }), closed(3, { stage: 'finish', finished: true })]
    expect(chainNow(seal, { on: true, objective: OBJECTIVE }, world(), done)).toBeUndefined()
    expect(chainNow(seal, { on: false, objective: OBJECTIVE }, world(), [])).toBeUndefined()
  })
})

describe('what a find mission brings home', () => {
  const target = () => world().entity[0]!

  it('is one yield however much came home: documents, else a prisoner, else the mission judged complete', () => {
    expect(yieldOf({ documents: 2, prisoners: 1, complete: true })).toBe('documents')
    expect(yieldOf({ documents: 0, prisoners: 1, complete: false })).toBe('prisoner')
    expect(yieldOf({ documents: 0, prisoners: 0, complete: true })).toBe('complete')
    expect(yieldOf({ documents: 0, prisoners: 0, complete: false })).toBeUndefined()
    // The documents are those the profile's recipes give a party or a cargo.
    expect(documentClasses(getGuidance('seal'))).toContain('rw_inv_ledger')
  })

  it.each(['seal', 'sog'] as const)('%s: every yield has a source of the profile, and every find way that yields on completion has one', (profile) => {
    const guidance = getGuidance(profile)
    const sources = guidance.intelSources.map((s) => s.id)
    for (const source of yieldSources(guidance)) expect(sources, source).toContain(source)
    for (const way of guidance.chain!.stages.find) expect(sources, way.missionType).toContain(way.source)
    // A yield report is the staff's kind of report, never the team's own: the players get its square, never its grid.
    for (const source of [...yieldSources(guidance), ...guidance.chain!.stages.find.map((w) => w.source!)]) expect(reportIsOwn(source, guidance.enablers), source).toBe(false)
  })

  it('files the last yield at the objective’s square, an earlier one at the block around it with no grid', () => {
    const seal = getGuidance('seal')
    const last = yieldReport(seal, 'prisoner', 'pow-snatch', target(), true)!
    expect(last).toMatchObject({ source: 'pow', reliability: 'C', credibility: 3, map: MAP, grid: '03000400' })
    expect(last.body).toContain('grid square 0304')
    expect(last.body).not.toContain('0300')
    const earlier = yieldReport(seal, 'complete', 'source-meet', target(), false)!
    expect(earlier).toMatchObject({ source: 'agent-net' })
    expect(earlier.grid).toBeUndefined()
    // The 2 x 2 block the place lies in the middle of, never its own square or grid.
    expect(earlier.body).toContain('grid squares 0203 to 0304')
    expect(earlier.body).not.toMatch(/grid square 0304|\d{8}|0300 0400/)
    // No place yet: nothing to point at.
    const nowhere = { ...target(), values: { ...target().values, grid: '' } }
    expect(yieldReport(seal, 'prisoner', 'pow-snatch', nowhere, true)).toBeUndefined()
  })

  it('fixes the objective with a report within 300 m of its place, on its map', () => {
    expect(fixesObjective({ map: MAP, grid: '0310 0420' }, target())).toBe(true)
    expect(fixesObjective({ map: MAP, grid: '0340 0400' }, target())).toBe(false)
    expect(fixesObjective({ map: 'rtbf_u_minh_forest', grid: '0300 0400' }, target())).toBe(false)
    expect(fixesObjective({ grid: '' }, target())).toBe(false)
  })
})

describe('the objective between missions', () => {
  const setting = { on: true, objective: OBJECTIVE }

  it('is given to the game master’s world turn, never to the enemy commander', () => {
    const input = { campaign: { name: 'Game Warden', cycle: 1, gameTime: '1968-01-26T06:00', blufor: 'SEAL Teams', enemy: 'Viet Cong' }, hours: 24, assets: startingCampaignAssets('vc'), state: world(), profileId: 'seal' as const }
    const gmObjective = gmObjectiveView(setting, world(), getGuidance('seal'))!
    expect(gmObjective).toMatchObject({ entityId: 1, grid: '0300 0400', thePlayersAreTold: WORDS })
    const opfor = { assessment: 'x', intents: [] }
    expect(advanceWorldRequest({ ...input, gmObjective }, opfor).user).toContain('theCampaignObjective')
    expect(advanceWorldRequest(input, opfor).user).not.toContain('theCampaignObjective')
    expect(opforTurnRequest({ ...input, gmObjective }).user).not.toContain('theCampaignObjective')
    expect(opforTurnRequest({ ...input, gmObjective }).user).not.toContain(WORDS)
  })

  it('says when the target has no place, so the game master gives it one', () => {
    expect(objectiveProblem(setting, world())).toBeUndefined()
    const nowhere = world()
    nowhere.entity[0]!.values.grid = ''
    expect(objectiveProblem(setting, nowhere)).toMatch(/no place on the map yet/)
  })

  it('refuses a proposal that would end the objective, and leaves one that gives it a place', () => {
    const p = (change: { op: string; table: string; id: number; values?: Record<string, unknown> }) => ({ change, summary: '', reason: '' })
    const out = sparesObjective([p({ op: 'update', table: 'entity', id: 1, values: { status: 'destroyed' } }), p({ op: 'remove', table: 'entity', id: 1 }), p({ op: 'update', table: 'entity', id: 1, values: { grid: '0310 0410' } }), p({ op: 'update', table: 'entity', id: 2, values: { status: 'destroyed' } })], OBJECTIVE)
    expect(out.map((x) => Boolean((x as { problem?: string }).problem))).toEqual([true, true, false, false])
    expect(sparesObjective([p({ op: 'remove', table: 'entity', id: 1 })], undefined)[0]).not.toHaveProperty('problem')
  })

  it('shows the staff the yield reports past find, as far as the request shows them', () => {
    const seal = getGuidance('seal')
    const base = chainNow(seal, setting, world(), [])!
    expect(staffChainView(seal, { ...base, reports: [4] }, WORDS)).not.toHaveProperty('whatTheTeamBroughtHome')
    const fix = { ...base, stage: 'fix' as const, reports: [4, 9] }
    expect(staffChainView(seal, fix, WORDS).whatTheTeamBroughtHome).toEqual(['R4', 'R9'])
    expect(staffChainView(seal, fix, WORDS, new Set([9])).whatTheTeamBroughtHome).toEqual(['R9'])
  })
})

describe('the enemy moving the objective', () => {
  it('tells the planner the objective is no longer at a lead’s place, in place of what to place there', () => {
    const lead = item({ id: 9, missionType: 'raid', targetKind: 'namedManAlive', stage: 'finish', status: 'accepted', grid: '0300 0400' })
    const base = { campaign: { name: 'x', cycle: 2, gameTime: '1968-01-26T06:00', blufor: 'SEAL Teams', enemy: 'Viet Cong' }, mission: emptyMission(2, MAP), assets: startingCampaignAssets('vc'), state: emptyWorld(), profileId: 'seal' as const, items: [lead] }
    const plain = draftMissionRequest(base).user
    expect(plain).toContain('"whatItIsAbout"')
    expect(plain).not.toContain('theObjectiveIsNoLongerHere')
    const gone = draftMissionRequest({ ...base, goneFrom: [9] }).user
    expect(gone).toContain('theObjectiveIsNoLongerHere')
    expect(gone).not.toContain('"whatItIsAbout"')
  })

  const doc = (rows: string) => readExport(`[["header",[["type","export"],["campaignId","X"],["map","${MAP}"],["cycle",1],["formatVersion",1]]],["results",[${rows}]]]`).doc!
  const detectedAt = (grid: string) => `["fp_1",[["type","footPatrol"],["kia",0],["groupSize",4],["contacts",[[["kind","detected"],["clock","09:01"],["seconds",62],["grid","${grid}"]]]]]]`

  it('counts a detection within 1 km of the objective, by the contact’s grid or else the unit’s', () => {
    expect(detectedNear(doc(detectedAt('03500450')), new Map(), '0300 0400')).toBe(true)
    expect(detectedNear(doc(detectedAt('04200400')), new Map(), '0300 0400')).toBe(false)
    const flagged = '["fp_2",[["type","footPatrol"],["detected",true]]]'
    expect(detectedNear(doc(flagged), new Map([['fp_2', '0310 0410']]), '0300 0400')).toBe(true)
    expect(detectedNear(doc(flagged), new Map([['fp_2', '0900 0900']]), '0300 0400')).toBe(false)
    expect(detectedNear(doc('["fp_3",[["type","footPatrol"],["kia",0]]]'), new Map([['fp_3', '0300 0400']]), '0300 0400')).toBe(false)
  })

  it('knows a move from a first place, and holds the enemy to one move after a detection', () => {
    const event = (over: Partial<WorldEvent>): WorldEvent => ({ id: 1, at: '2026-12-02T00:00:00Z', cycle: 1, kind: 'update', actor: 'llm', table: 'entity', recordId: 1, scope: 'opfor', summary: '', reason: '', before: { grid: '0300 0400' }, after: { grid: '0500 0600' }, corrects: null, correctedBy: null, needsReview: false, ...over }) as WorldEvent
    expect(movedBefore([event({})], 1, '2026-12-01T00:00:00Z')).toBe(true)
    expect(movedBefore([event({ before: { grid: '' } })], 1, undefined)).toBe(false)
    expect(movedBefore([event({ at: '2026-11-01T00:00:00Z' })], 1, '2026-12-01T00:00:00Z')).toBe(false)
    expect(movedBefore([event({ actor: 'human' })], 1, undefined)).toBe(false)
    expect(movedBefore([event({ correctedBy: 7 })], 1, undefined)).toBe(false)
    const target = world().entity[0]!
    const move = [{ change: { op: 'update', table: 'entity', id: 1, values: { grid: '0500 0600' } } }]
    const problemOf = (allowed: { movedBefore: boolean; detectedNear: boolean; underWay?: boolean }, night = false) => (holdsObjectiveMove(move, OBJECTIVE, target, { underWay: false, ...allowed }, night)[0] as { problem?: string }).problem
    expect(problemOf({ movedBefore: false, detectedNear: true })).toBeUndefined()
    expect(problemOf({ movedBefore: false, detectedNear: false })).toMatch(/only after the team was detected/)
    expect(problemOf({ movedBefore: true, detectedNear: true })).toMatch(/already been moved once/)
    // Never while a team is out, or on the night after a day.
    expect(problemOf({ movedBefore: false, detectedNear: true, underWay: true })).toMatch(/only between missions/)
    expect(problemOf({ movedBefore: false, detectedNear: true }, true)).toMatch(/only between missions/)
    expect(mayMoveObjective({ movedBefore: false, detectedNear: true, underWay: false })).toBe(true)
    expect(mayMoveObjective({ movedBefore: false, detectedNear: true, underWay: false }, true)).toBe(false)
    // One move in an answer, and a move to another map counts.
    const two = holdsObjectiveMove([...move, { change: { op: 'update', table: 'entity', id: 1, values: { grid: '0700 0800' } } }], OBJECTIVE, target, { movedBefore: false, detectedNear: true, underWay: false }) as { problem?: string }[]
    expect(two.map((p) => Boolean(p.problem))).toEqual([false, true])
    const otherMap = holdsObjectiveMove([{ change: { op: 'update', table: 'entity', id: 1, values: { map: 'rtbf_u_minh_forest', grid: '0300 0400' } } }], OBJECTIVE, target, { movedBefore: true, detectedNear: true, underWay: false })[0] as { problem?: string }
    expect(otherMap.problem).toMatch(/already been moved once/)
    // Its first place, or another entity, is no move.
    const first = holdsObjectiveMove(move, OBJECTIVE, { ...target, values: { ...target.values, grid: '' } }, { movedBefore: true, detectedNear: false, underWay: false })[0] as { problem?: string }
    expect(first.problem).toBeUndefined()
  })
})

describe('the staff’s request while the chain runs', () => {
  const seal = getGuidance('seal')
  const base = {
    campaign: { name: 'Game Warden', cycle: 1, gameTime: '1968-01-26T06:00', blufor: 'SEAL Teams', enemy: 'Viet Cong' },
    hours: 0,
    assets: startingCampaignAssets('vc'),
    state: world(),
    profileId: 'seal' as const,
    guidance: seal,
    briefer: getProfile('seal').briefer,
    reports: [],
    items: [],
    room: 2
  }
  const typesOf = (request: { user: string }) => (JSON.parse(request.user.slice(request.user.indexOf('{'))) as { missionTypes: { id: string; targetKinds?: { kind: string }[] }[] }).missionTypes

  it('lists only the stage’s ways and tells the goal and the stage, never where the target is', () => {
    const chain = chainNow(seal, { on: true, objective: OBJECTIVE }, world(), []) as ChainNow
    const ways = offerableWays(seal, chain.ways, base.assets)
    const request = findOpportunitiesRequest({ ...base, chain: { view: staffChainView(seal, chain, WORDS), ways, keep: ['recover-remains'] } })
    const types = typesOf(request)
    expect(types.map((t) => t.id).sort()).toEqual(ways.map((w) => w.missionType).sort())
    expect(types.find((t) => t.id === 'pow-snatch')!.targetKinds!.map((k) => k.kind).every((k) => ['anySoldier', 'namedManAlive'].includes(k))).toBe(true)
    const view = (JSON.parse(request.user.slice(request.user.indexOf('{'))) as { theCampaignObjective: Record<string, unknown> }).theCampaignObjective
    expect(view).toMatchObject({ theGoalAsHigherGivesIt: WORDS, stageNow: 'find' })
    expect(JSON.stringify(view)).not.toContain('0300')
    expect(JSON.stringify(view)).not.toContain('Tu Lanh')
    // The sources only a yield files are the app's while the chain runs.
    const sources = (r: typeof request) => (JSON.parse(r.user.slice(r.user.indexOf('{'))) as { intelSources: { id: string }[] }).intelSources.map((s) => s.id)
    const enumOf = (r: typeof request) => ((r.schema as { properties: { reports: { items: { properties: { source: { enum: string[] } } } } } }).properties.reports.items.properties.source.enum)
    for (const held of ['pow', 'captured-documents']) {
      expect(sources(request)).not.toContain(held)
      expect(enumOf(request)).not.toContain(held)
    }
    // With no chain, as before.
    const plain = findOpportunitiesRequest(base)
    expect(sources(plain)).toContain('pow')
    expect(enumOf(plain)).toContain('captured-documents')
    expect(plain.user).not.toContain('theCampaignObjective')
    expect(typesOf(plain).map((t) => t.id)).toContain('area-recon')
  })
})

describe('the chain in the staff’s job', () => {
  let dir: string
  let maps: MapStore
  let campaigns: CampaignStore
  let worldStore: WorldStore
  let missions: MissionService
  let service: AiService
  let id: string
  let calls: AiCall[]
  let staffAnswer: unknown

  const lead = (missionType: string, targetKind: string, target: string, grid: string) => ({ missionType, targetKind, target, grid, summary: 'This is the next step toward the objective.', basedOn: [], replaces: 0, reason: 'x' })
  const itemOf = (p: { change: unknown }): { item: MissionItem } => p.change as { item: MissionItem }
  const proposals = () => service.view(id)!.proposals.filter((p) => p.change.op === 'lead')

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-chain-'))
    maps = new MapStore(join(dir, 'maps'))
    seedMaps(maps)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  beforeEach(() => {
    const run = mkdtempSync(join(dir, 'run-'))
    campaigns = new CampaignStore(join(run, 'campaigns'))
    worldStore = new WorldStore(campaigns)
    missions = new MissionService(campaigns, worldStore, maps, missionIo(join(run, 'snapshots')))
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    worldStore.apply(id, { op: 'create', table: 'entity', values: { name: 'Tu Lanh', kind: 'character', side: 'opfor', theater: 1, map: MAP, grid: '0300 0400', status: 'active' } }, { actor: 'human' })
    calls = []
    staffAnswer = { reports: [], items: [] }
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call): Promise<AiReply> => {
        calls.push(call)
        const answer = typeof staffAnswer === 'function' ? (staffAnswer as (c: AiCall) => unknown)(call) : staffAnswer
        return { text: JSON.stringify(answer), model: 'claude-opus-5-5', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
      }
    }
    service = new AiService(campaigns, worldStore, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
  })

  const ANSWER = {
    reports: [],
    items: [
      lead('source-meet', 'informant', 'A boatman at the market', '05000600'),
      lead('area-recon', 'area', 'The cadre’s house', '05200620'),
      lead('raid', 'namedManAlive', 'The cadre’s house', '05200620'),
      lead('pow-snatch', 'anySoldier', 'Tax party at the canal', '05400640'),
      lead('cache-search', 'cache', 'Rice store', '05600660')
    ]
  }

  it('runs as before with no chain: no stage, the guidance’s room', async () => {
    staffAnswer = ANSWER
    expect(await service.findOpportunities(id)).toMatchObject({ ok: true })
    expect(calls[0]!.request.user).not.toContain('theCampaignObjective')
    const leads = proposals()
    expect(leads.every((p) => !('stage' in itemOf(p).item))).toBe(true)
    expect(leads.filter((p) => p.problem?.includes('stage'))).toEqual([])
  })

  it('stamps the stage, sets aside a lead of another stage, holds to two, and moves on when a stage passes', async () => {
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } })).toMatchObject({ ok: true, stage: 'find' })
    staffAnswer = ANSWER
    expect(await service.findOpportunities(id)).toMatchObject({ ok: true })
    expect(calls[0]!.request.user).toContain('theCampaignObjective')
    const byTarget = Object.fromEntries(proposals().map((p) => [itemOf(p).item.missionType, p]))
    expect(itemOf(byTarget['source-meet']!).item.stage).toBe('find')
    expect(byTarget['source-meet']!.problem).toBeFalsy()
    expect(byTarget['area-recon']!.problem).toMatch(/find stage/)
    expect(byTarget['raid']!.problem).toMatch(/find stage/)
    expect(byTarget['pow-snatch']!.problem).toBeFalsy()
    expect(byTarget['cache-search']!.problem).toMatch(/room for only 2/)

    // The two leads go out; a mission to the source meet brings a yield home: the chain is at fix.
    service.settle(id)
    const briefing = new BriefingStore(campaigns)
    const issued = briefing.get(id).missions
    expect(issued.map((m) => m.stage)).toEqual(['find', 'find'])
    const meet = issued.find((m) => m.missionType === 'source-meet')!
    briefing.updateMission(id, meet.id, { status: 'complete', updatedAt: new Date().toISOString() })
    // A lead marked complete is not a yield: only what a closed mission brought home counts.
    expect(missions.chain(id)).toMatchObject({ stage: 'find' })
    const since = missions.objectiveSetting(id)!.objective!.since
    const step: ChainStep = { item: meet.id, stage: 'find', since, yielded: 'complete' }
    campaigns.withDb(id, (db) => db.prepare('INSERT INTO mission (cycle, status, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(90, 'closed', JSON.stringify({ cycle: 90, status: 'closed', map: MAP, closedAt: new Date().toISOString(), instructions: [], chainStep: step }), '', ''))
    expect(missions.chain(id)).toMatchObject({ stage: 'fix' })
    expect(missions.objective(id)).toMatchObject({ stage: 'fix' })

    calls = []
    staffAnswer = { reports: [], items: [lead('area-recon', 'area', 'The cadre’s house', '05200620'), lead('ambush', 'party', 'Tax party', '05400640')] }
    expect(await service.findOpportunities(id)).toMatchObject({ ok: true })
    const second = proposals().filter((p) => p.status === 'pending')
    const recon = second.find((p) => itemOf(p).item.missionType === 'area-recon')!
    expect(recon.problem).toBeFalsy()
    expect(itemOf(recon).item.stage).toBe('fix')
    expect(second.find((p) => itemOf(p).item.missionType === 'ambush')!.problem).toMatch(/fix stage/)
    // The other find lead, still open, is no longer the next step: withdrawn.
    expect(briefing.get(id).missions.find((m) => m.missionType === 'pow-snatch')).toMatchObject({ status: 'cancelled', response: expect.stringContaining('next step toward the objective') })

    // New words keep the chain where it is; a new target starts it again at find.
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: 'Take the cadre alive.', finish: { missionType: 'raid', targetKind: 'namedManAlive' } } })).toMatchObject({ ok: true, stage: 'fix' })
    worldStore.apply(id, { op: 'create', table: 'entity', values: { name: 'Canal camp', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '0310 0410', status: 'active' } }, { actor: 'human' })
    const camp = worldStore.state(id)!.entity.find((e) => e.values.name === 'Canal camp')!.id
    expect(missions.setObjective(id, { on: true, objective: { entity: camp, words: 'Destroy the canal camp.', finish: { missionType: 'raid', targetKind: 'site' } } }, new Date(Date.now() + 1000))).toMatchObject({ ok: true, stage: 'find' })
  })

  it('holds the campaign to two leads over every team, and makes them no team’s', async () => {
    for (const name of ['Alfa Squad', 'Bravo Squad']) worldStore.apply(id, { op: 'create', table: 'team', values: { name, status: 'active' } }, { actor: 'human' })
    expect(missions.setWorkingTeam(id, 1)).toMatchObject({ ok: true })
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } })).toMatchObject({ ok: true })
    // Bravo already selected a lead of the chain: one place left for the whole campaign.
    const briefing = new BriefingStore(campaigns)
    const at = new Date(Date.now() + 1000).toISOString()
    briefing.addMission(id, { kind: 'leads', cycle: 1, team: 2, missionType: 'source-meet', targetKind: 'informant', stage: 'find', target: 'Bravo’s source', map: MAP, grid: '0900 0900', summary: 'x', status: 'accepted', createdAt: at, updatedAt: at })
    staffAnswer = { reports: [], items: [lead('source-meet', 'informant', 'A boatman at the market', '05000600'), lead('pow-snatch', 'anySoldier', 'Tax party at the canal', '05400640')] }
    expect(await service.findOpportunities(id)).toMatchObject({ ok: true })
    const [meet, snatch] = proposals()
    expect(meet!.problem).toBeFalsy()
    expect(snatch!.problem).toMatch(/room for only 1/)
    // The lead the staff give is every team's: no team on it.
    expect(itemOf(meet!).item.team).toBeUndefined()
    service.settle(id)
    expect(briefing.get(id).missions.find((m) => m.target === 'A boatman at the market')!.team).toBeUndefined()
    // A team's mission going out adopts the leads from before teams were told apart, never a chain lead.
    briefing.addMission(id, { kind: 'leads', cycle: 1, missionType: 'ambush', target: 'An old lead', map: MAP, grid: '0100 0100', summary: 'x', status: 'open', createdAt: at, updatedAt: at })
    campaigns.withDb(id, (db) => (missions as unknown as { adoptItems: (db: unknown, team: number) => void }).adoptItems(db, 1))
    const after = briefing.get(id).missions
    expect(after.find((m) => m.target === 'An old lead')!.team).toBe(1)
    expect(after.find((m) => m.target === 'A boatman at the market')!.team).toBeUndefined()
  })

  it('holds the world turn to the enemy’s one move, and tells the game master when it may', async () => {
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } })).toMatchObject({ ok: true })
    const blank = { entityId: null, name: null, kind: null, areaId: null, grid: null, description: null, status: null, strength: null, number: null, resultId: null, side: null, belief: null, beliefStatus: null, source: null }
    staffAnswer = (call: AiCall) =>
      call.request.job === 'opforTurn'
        ? { assessment: 'They came close.', intents: [] }
        : { summary: 'The cadre moves.', changes: [{ ...blank, action: 'update_entity', entityId: 1, grid: '0600 0700', reason: 'Seen near the house.' }, { ...blank, action: 'update_entity', entityId: 1, status: 'destroyed', reason: 'Struck.' }] }
    expect(await service.advanceWorld(id)).toMatchObject({ ok: true })
    const gm = calls.find((c) => c.request.job === 'advanceWorld')!
    expect(gm.request.user).toContain('"mayMoveNow": false')
    expect(calls.find((c) => c.request.job === 'opforTurn')!.request.user).not.toContain('theCampaignObjective')
    const [move, end] = service.view(id)!.proposals.filter((p) => p.job === 'advanceWorld')
    // No detection near him yet: no move. Never ended between missions.
    expect(move!.problem).toMatch(/only after the team was detected/)
    expect(end!.problem).toMatch(/end the campaign objective/)
  })

  it('gives no extra room without the chain when the team’s leads lie on another map', async () => {
    const two = campaigns.create({ name: 'Two maps', profileId: 'seal', aggressorId: 'vc', maps: [MAP, 'rtbf_u_minh_forest'] }).id
    const briefing = new BriefingStore(campaigns)
    const at = new Date(Date.now() + 1000).toISOString()
    for (const n of [1, 2]) briefing.addMission(two, { kind: 'leads', cycle: 1, missionType: 'source-meet', targetKind: 'informant', target: `Source ${n}`, map: 'rtbf_u_minh_forest', grid: '0500 0600', summary: 'x', status: 'open', createdAt: at, updatedAt: at })
    // The team holds its two (the guidance's limit), both on the other map: none more is asked of the model.
    expect(await service.findOpportunities(two)).toMatchObject({ ok: false, message: expect.stringContaining('The team already has its 2 leads, on another map') })
    expect(calls).toHaveLength(0)
    // One here and one there: nothing more is wanted, so the staff are not asked.
    briefing.updateMission(two, briefing.get(two).missions[0]!.id, { status: 'cancelled', updatedAt: at })
    briefing.addMission(two, { kind: 'leads', cycle: 1, missionType: 'source-meet', targetKind: 'informant', target: 'Source here', map: MAP, grid: '0500 0600', summary: 'x', status: 'open', createdAt: at, updatedAt: at })
    expect(missions.view(two)!.choice).toMatchObject({ live: 1, wanted: 0 })
  })

  it('asks nothing of the model, and plans nothing, when other teams have every lead the chain allows', async () => {
    const sog = campaigns.create({ name: 'Two teams', profileId: 'sog', aggressorId: 'nva', maps: [MAP] }).id
    for (const name of ['RT Python', 'RT Alabama']) worldStore.apply(sog, { op: 'create', table: 'team', values: { name, status: 'active' } }, { actor: 'human' })
    worldStore.apply(sog, { op: 'create', table: 'entity', values: { name: 'Binh Tram 14', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '0300 0400', status: 'active' } }, { actor: 'human' })
    expect(missions.setObjective(sog, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'target-acquisition', targetKind: 'strikeTarget' } } })).toMatchObject({ ok: true })
    expect(missions.setWorkingTeam(sog, 2)).toMatchObject({ ok: true })
    const briefing = new BriefingStore(campaigns)
    const at = new Date(Date.now() + 1000).toISOString()
    briefing.addMission(sog, { kind: 'tasking', cycle: 1, team: 1, missionType: 'recon', stage: 'find', target: 'The way station', map: MAP, grid: '0500 0600', summary: 'x', status: 'accepted', createdAt: at, updatedAt: at })
    const reply = await service.findOpportunities(sog)
    expect(reply).toMatchObject({ ok: false, message: expect.stringMatching(/^RT Python has the one tasking .* choose Go on Patrol Instead/) })
    expect(calls).toHaveLength(0)
    // Getting the mission stops there too, with that reason.
    const api = {
      aiView: async () => service.view(sog),
      mission: async () => missions.view(sog),
      aiSettle: async () => service.settle(sog),
      aiAdvanceWorld: async () => ({ ok: true, view: service.view(sog)! }),
      aiFindOpportunities: async () => service.findOpportunities(sog),
      aiDraftMission: async () => { throw new Error('planned to no tasking') }
    }
    expect(await prepareMission(api as never, sog, { briefer: 'S-3', order: 'order' } as never, () => {})).toMatchObject({ ok: false, message: expect.stringContaining('RT Python has the one tasking') })
    expect(calls).toHaveLength(0)
  })

  it('never plans to no lead when the team’s leads lie on another map', async () => {
    const two = campaigns.create({ name: 'Two maps', profileId: 'seal', aggressorId: 'vc', maps: [MAP, 'rtbf_u_minh_forest'] }).id
    worldStore.apply(two, { op: 'create', table: 'entity', values: { name: 'Tu Lanh', kind: 'character', side: 'opfor', theater: 1, map: MAP, grid: '0300 0400', status: 'active' } }, { actor: 'human' })
    expect(missions.setObjective(two, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } })).toMatchObject({ ok: true })
    const briefing = new BriefingStore(campaigns)
    const at = new Date(Date.now() + 1000).toISOString()
    for (const n of [1, 2]) briefing.addMission(two, { kind: 'leads', cycle: 1, missionType: 'source-meet', targetKind: 'informant', stage: 'find', target: `Source ${n}`, map: 'rtbf_u_minh_forest', grid: '0500 0600', summary: 'x', status: 'open', createdAt: at, updatedAt: at })
    // The mission is on the first map: no lead there, so the staff are asked, and stop without the model.
    expect(missions.view(two)!.mission.map).toBe(MAP)
    expect(missions.view(two)!.choice).toMatchObject({ live: 0, wanted: 2 })
    expect(await service.findOpportunities(two)).toMatchObject({ ok: false, message: expect.stringContaining('on another map') })
    expect(calls).toHaveLength(0)
  })
})

describe('a chain lead is the whole campaign’s', () => {
  it('belongs to the team that selects it, and to nobody again when put back', () => {
    expect(teamOnAnswer({ stage: 'find' }, 'accepted', 2)).toBe(2)
    expect(teamOnAnswer({ stage: 'find', team: 1 }, 'accepted', 2)).toBe(1)
    expect(teamOnAnswer({ stage: 'find', team: 2 }, 'open', 2)).toBeNull()
    expect(teamOnAnswer({ stage: 'fix', team: 2 }, 'declined', 2)).toBe(2)
    // A lead outside the chain keeps its own team.
    expect(teamOnAnswer({ team: 1 }, 'open', 2)).toBe(1)
    expect(teamOnAnswer({}, 'accepted', 2)).toBeNull()
  })

  it('counts every team’s leads against the chain’s limit', () => {
    const campaign = { id: 'x', name: 'x', profileId: 'seal', aggressorId: 'vc', maps: [MAP], cycle: 1 } as never
    const items = [item({ id: 1, team: 2, stage: 'find', status: 'accepted' }), item({ id: 2, stage: 'find', status: 'open' })]
    expect(issueBlocked(campaign, items, 1, 1)).toBeUndefined()
    expect(issueBlocked(campaign, items, 1, 1, 2)).toMatch(/campaign chain allows 2/)
  })
})

describe('yields at close', { timeout: 30_000 }, () => {
  let dir: string
  let maps: MapStore
  let campaigns: CampaignStore
  let missions: MissionService
  let worldStore: WorldStore
  let id: string
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 12, minute))
  const briefing = () => new BriefingStore(campaigns)

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-yields-'))
    maps = new MapStore(join(dir, 'maps'))
    seedMaps(maps)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  beforeEach(() => {
    const base = mkdtempSync(join(dir, 'run-'))
    const folder = join(base, `Recon.${MAP}`)
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    campaigns = new CampaignStore(join(base, 'campaigns'))
    worldStore = new WorldStore(campaigns)
    missions = new MissionService(campaigns, worldStore, maps, missionIo(join(base, 'snapshots')))
    id = campaigns.create({ name: 'Yields', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    expect(missions.setFolder(id, MAP, folder)).toMatchObject({ ok: true })
    worldStore.apply(id, { op: 'create', table: 'entity', values: { name: 'Tu Lanh', kind: 'character', side: 'opfor', theater: 1, map: MAP, grid: '0300 0400', status: 'active' } }, { actor: 'human' })
  })

  // A prisoner snatch lead of the find stage, played one day and closed with a prisoner brought back.
  function snatch(minute: number, brought: number, results = ''): void {
    const stamp = at(minute).toISOString()
    briefing().addMission(id, { kind: 'leads', cycle: 1, missionType: 'pow-snatch', targetKind: 'anySoldier', stage: 'find', target: 'A man of the tax party', grid: '0900 0200', summary: 's', status: 'accepted', createdAt: stamp, updatedAt: stamp })
    const mission = missions.view(id)!.mission
    const party = { ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'vc')!, label: 'Tax party', grid: '0905 0205' }
    expect(missions.saveDraft(id, { ...mission, instructions: [party] })).toMatchObject({ ok: true })
    expect(missions.issue(id, at(minute + 1))).toMatchObject({ ok: true })
    const cycle = missions.view(id)!.mission.cycle
    expect(missions.acceptExport(id, `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results}]]]`, at(minute + 2))).toMatchObject({ ok: true })
    expect(missions.close(id, { notes: '', hours: 12, people: [], entities: [], answers: { prisoners: { counts: { brought } } } }, at(minute + 3))).toMatchObject({ ok: true })
  }
  const yieldReports = () => briefing().get(id).reports.filter((r) => r.subject.includes('the objective'))

  it('files a report for each yield, the last at the objective’s square, and moves the chain to fix', () => {
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' }, yieldsNeeded: 2 } }, at(0))).toMatchObject({ ok: true, stage: 'find' })
    snatch(1, 1)
    expect(missions.chain(id)).toMatchObject({ stage: 'find', yields: 1 })
    const first = yieldReports()
    expect(first).toHaveLength(1)
    expect(first[0]).toMatchObject({ source: 'pow' })
    expect(first[0]!.grid ?? '').toBe('')
    snatch(10, 1)
    expect(missions.chain(id)).toMatchObject({ stage: 'fix' })
    const second = yieldReports()
    expect(second).toHaveLength(2)
    expect(second.find((r) => r.grid)).toMatchObject({ grid: '03000400' })
  })

  it('takes documents of the recipes turned in, as RW_2 reports a turn-in, before a prisoner', () => {
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } }, at(0))).toMatchObject({ ok: true })
    // fn_itTurnIn.sqf: each visit's items as [class, count], the class in lower case, in the Home Base's row.
    const visit = '[["player","PO2 Miller"],["uid","0"],["group","Alpha"],["items",[["rw_inv_ledger",1],["rw_inv_page",2]]],["photographs",[]],["reconPhotos",[]],["soilSamples",[]],["blackboxes",[]],["at",[["clock","10:15"],["seconds",900]]]]'
    snatch(1, 1, `["hb_1",[["type","homeBase"],["grid","01000100"],["exclusionRadius",200],["hasIntelTurnIn",true],["turnIns",[${visit}]]]]`)
    expect(missions.chain(id)).toMatchObject({ stage: 'fix', yields: 1 })
    expect(yieldReports()).toEqual([expect.objectContaining({ source: 'captured-documents', reliability: 'B', credibility: 2, grid: '03000400' })])
  })

  // A closed mission's step put in by hand, to bring the chain to a later stage.
  function stepDone(cycle: number, step: Partial<ChainStep>): void {
    const since = missions.objectiveSetting(id)!.objective!.since
    const kept = { cycle, status: 'closed', map: MAP, closedAt: at(cycle).toISOString(), instructions: [], chainStep: { item: 0, stage: 'find', since, ...step } }
    campaigns.withDb(id, (db) => db.prepare('INSERT INTO mission (cycle, status, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(cycle, 'closed', JSON.stringify(kept), '', ''))
  }

  // One lead of the stage now, played one day with the given instruction and result row, then closed.
  function playLead(minute: number, lead: { missionType: string; targetKind: string; stage: 'fix' | 'finish'; grid: string }, type: string, grid: string, row: (insId: string) => string, during?: () => void): void {
    const stamp = at(minute).toISOString()
    briefing().addMission(id, { kind: 'leads', cycle: 1, target: 'The cadre', summary: 's', status: 'accepted', createdAt: stamp, updatedAt: stamp, ...lead })
    const mission = missions.view(id)!.mission
    const ins = { ...newInstruction(type, mission, campaigns.assets(id)!, 'vc')!, label: 'The cadre', grid }
    expect(missions.saveDraft(id, { ...mission, instructions: [ins] })).toMatchObject({ ok: true })
    expect(missions.issue(id, at(minute + 1))).toMatchObject({ ok: true })
    during?.()
    const saved = missions.view(id)!.mission
    const insId = saved.instructions[0]!.id
    expect(missions.acceptExport(id, `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",${saved.cycle}],["formatVersion",1]]],["results",[${row(insId)}]]]`, at(minute + 2))).toMatchObject({ ok: true })
    expect(missions.close(id, { notes: '', hours: 12, people: [], entities: [] }, at(minute + 3))).toMatchObject({ ok: true })
  }

  it('fixes the objective with the team’s report confirmed by a recon photo near it, and finishes it with the raid judged complete', () => {
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } }, at(0))).toMatchObject({ ok: true })
    stepDone(40, { yielded: 'prisoner' })
    expect(missions.chain(id)).toMatchObject({ stage: 'fix' })
    // A listening post whose spot report, sent while out and confirmed by a photo, lies 200 m from the cadre's house.
    const report = (grid: string) => () => worldStore.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'Armed men at a house by the canal.', status: 'reported', source: `Spot report; ${CONFIRMED_BY_PHOTO}`, map: MAP, grid } }, { actor: 'player' })
    playLead(41, { missionType: 'listening-post', targetKind: 'watchPoint', stage: 'fix', grid: '0300 0420' }, 'footPatrol', '0300 0425', () => '', report('0320 0400'))
    expect(missions.chain(id)).toMatchObject({ stage: 'finish' })
    playLead(50, { missionType: 'raid', targetKind: 'namedManAlive', stage: 'finish', grid: '0300 0400' }, 'hvt', '0300 0400', (ins) => `["${ins}",[["type","hvt"],["hvtState","extracted"]]]`)
    // The chain is done: no stage, no limit of its own.
    expect(missions.chain(id)).toBeUndefined()
  })

  it('leaves the chain at fix when the confirmed report lies too far from the objective', () => {
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } }, at(0))).toMatchObject({ ok: true })
    stepDone(40, { yielded: 'prisoner' })
    const far = () => worldStore.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'Armed men.', status: 'reported', source: `Spot report; ${CONFIRMED_BY_PHOTO}`, map: MAP, grid: '0400 0400' } }, { actor: 'player' })
    playLead(41, { missionType: 'listening-post', targetKind: 'watchPoint', stage: 'fix', grid: '0300 0420' }, 'footPatrol', '0300 0425', () => '', far)
    expect(missions.chain(id)).toMatchObject({ stage: 'fix' })
  })

  it('lets the enemy move it once after a detection near it; the next fix finds it gone, and a new find points to the new place', () => {
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } }, at(0))).toMatchObject({ ok: true })
    snatch(1, 1)
    expect(missions.chain(id)).toMatchObject({ stage: 'fix' })
    expect(missions.objectiveMoves(id)).toEqual({ movedBefore: false, detectedNear: false, underWay: false })
    // A listening post seen 140 m from the house: it confirms nothing, and the cadre is still there.
    const seen = (ins: string) => `["${ins}",[["type","footPatrol"],["kia",0],["groupSize",4],["contacts",[[["kind","detected"],["clock","09:01"],["seconds",62],["grid","03100410"]]]]]]`
    playLead(10, { missionType: 'listening-post', targetKind: 'watchPoint', stage: 'fix', grid: '0300 0420' }, 'footPatrol', '0300 0425', seen)
    expect(missions.chain(id)).toMatchObject({ stage: 'fix', moved: false })
    expect(missions.objectiveMoves(id)).toEqual({ movedBefore: false, detectedNear: true, underWay: false })
    // The enemy moves him, once.
    worldStore.apply(id, { op: 'update', table: 'entity', id: 1, values: { grid: '0600 0700' } }, { actor: 'llm' })
    expect(missions.objectiveMoves(id)).toMatchObject({ movedBefore: true })
    // The next fix goes to the old place and finds him gone: back to find, one yield.
    playLead(20, { missionType: 'listening-post', targetKind: 'watchPoint', stage: 'fix', grid: '0300 0420' }, 'footPatrol', '0300 0425', () => '')
    expect(missions.chain(id)).toMatchObject({ stage: 'find', moved: true, needed: 1, yields: 0 })
    expect(missions.objective(id)).toMatchObject({ stage: 'find', moved: true, needed: 1 })
    snatch(30, 1)
    expect(missions.chain(id)).toMatchObject({ stage: 'fix', moved: false })
    expect(yieldReports().map((r) => r.grid)).toEqual(expect.arrayContaining(['03000400', '06000700']))
  })

  it('plans the finish without the man once he has moved, and never finishes him there', () => {
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } }, at(0))).toMatchObject({ ok: true })
    snatch(1, 1)
    stepDone(40, { stage: 'fix', fixed: true })
    expect(missions.chain(id)).toMatchObject({ stage: 'finish' })
    worldStore.apply(id, { op: 'update', table: 'entity', id: 1, values: { grid: '0600 0700' } }, { actor: 'llm' })
    const raid = { missionType: 'raid', targetKind: 'namedManAlive', stage: 'finish' as const, grid: '0300 0400' }
    expect(missions.objectiveGoneFrom(id, [{ ...item({ id: 99 }), ...raid }])).toEqual([99])
    // A man the game master placed at the old house anyway is not the lead's target, and nothing is missing.
    playLead(50, raid, 'hvt', '0300 0400', (ins) => `["${ins}",[["type","hvt"],["hvtState","extracted"]]]`, () => {
      const out = missions.view(id)!.mission
      expect(out.instructions[0]!.leadTarget).toBeUndefined()
    })
    expect(missions.chain(id)).toMatchObject({ stage: 'find', moved: true, needed: 1 })
  })

  it('counts steps by the game master’s word at the stage now, and takes them back', () => {
    expect(missions.countByHand(id, { result: 'yield', note: 'x' })).toMatchObject({ ok: false, message: expect.stringContaining('not running') })
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManEither' } } }, at(0))).toMatchObject({ ok: true })
    expect(missions.objective(id)).toMatchObject({ stage: 'find', mayCount: ['yield'], byHand: [] })
    expect(missions.countByHand(id, { result: 'fixed', note: 'x' })).toMatchObject({ ok: false, message: expect.stringContaining('only: yield') })
    expect(missions.countByHand(id, { result: 'yield', note: '' })).toMatchObject({ ok: false })
    expect(missions.countByHand(id, { result: 'yield', note: 'x', report: 99 })).toMatchObject({ ok: false, message: 'There is no report R99.' })
    expect(missions.countByHand(id, { result: 'yield', note: 'The rallier came in.' }, at(1))).toEqual({ ok: true })
    expect(missions.chain(id)).toMatchObject({ stage: 'fix' })
    // No report is made up for a step counted by hand.
    expect(missions.fileYieldReports(id, at(2))).toBe(0)
    expect(missions.countByHand(id, { result: 'fixed', note: 'The team photographed the house; the camera check lost it.' }, at(3))).toEqual({ ok: true })
    expect(missions.objective(id)).toMatchObject({ stage: 'finish', mayCount: ['finished', 'moved'] })
    const steps = missions.handSteps(id)
    expect(steps.map((s) => [s.stage, s.result])).toEqual([['find', 'yield'], ['fix', 'fixed']])
    expect(missions.uncountByHand(id, steps[1]!.id, at(4))).toEqual({ ok: true })
    expect(missions.chain(id)).toMatchObject({ stage: 'fix' })
    expect(missions.uncountByHand(id, 99)).toMatchObject({ ok: false })
  })

  it('stamps a lead made by hand with the stage it fits', () => {
    expect(missions.stageFor(id, { missionType: 'raid', targetKind: 'namedManEither' })).toBeUndefined()
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManEither' } } }, at(0))).toMatchObject({ ok: true })
    expect(missions.stageFor(id, { missionType: 'source-meet', targetKind: 'informant' })).toBe('find')
    // The plan's step that is the objective's finish is the finish at find too, as from the staff.
    expect(missions.stageFor(id, { missionType: 'raid', targetKind: 'namedManEither', planStep: 1 })).toBe('finish')
    expect(missions.stageFor(id, { missionType: 'raid', targetKind: 'site', planStep: 1 })).toBeUndefined()
    // The finish only once the chain is there: one stamped earlier would be withdrawn at the next step counted.
    expect(missions.stageFor(id, { missionType: 'raid', targetKind: 'namedManEither' })).toBeUndefined()
    expect(missions.countByHand(id, { result: 'yield', note: 'x' }, at(1))).toEqual({ ok: true })
    expect(missions.countByHand(id, { result: 'fixed', note: 'x' }, at(2))).toEqual({ ok: true })
    expect(missions.stageFor(id, { missionType: 'raid', targetKind: 'namedManEither' })).toBe('finish')
    expect(missions.stageFor(id, { missionType: 'area-recon', targetKind: 'area' })).toBeUndefined()
    expect(missions.stageFor(id, { missionType: 'recover-remains' })).toBeUndefined()
  })

  it('ends the chain with the plan’s finish judged complete, wherever it stands', () => {
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } }, at(0))).toMatchObject({ ok: true })
    expect(missions.chain(id)).toMatchObject({ stage: 'find' })
    playLead(10, { missionType: 'raid', targetKind: 'namedManAlive', stage: 'finish', grid: '0300 0400' }, 'hvt', '0300 0400', (ins) => `["${ins}",[["type","hvt"],["hvtState","extracted"]]]`)
    expect(missions.chain(id)).toBeUndefined()
  })

  it('withdraws the open leads from before the chain, save those kept', () => {
    const stamp = at(1).toISOString()
    for (const target of ['Trader', 'Tax post', 'Search party']) briefing().addMission(id, { kind: 'leads', cycle: 1, missionType: 'source-meet', targetKind: 'informant', target, grid: '0500 0600', summary: 's', status: 'open', createdAt: stamp, updatedAt: stamp })
    expect(missions.withdrawUnstaged(id, [])).toMatchObject({ ok: false })
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManEither' } } }, at(2))).toMatchObject({ ok: true })
    const before = missions.objective(id)!.fromBefore!
    expect(before.map((m) => m.target).sort()).toEqual(['Search party', 'Tax post', 'Trader'])
    const trader = before.find((m) => m.target === 'Trader')!.id
    expect(missions.withdrawUnstaged(id, [trader], at(3))).toEqual({ ok: true, withdrawn: 2 })
    const items = briefing().get(id).missions
    expect(items.filter((m) => m.status === 'open').map((m) => m.target)).toEqual(['Trader'])
    expect(items.find((m) => m.target === 'Tax post')!.response).toBe('Withdrawn: the detachment is now working one objective.')
  })

  it('files the report late when the yield came home before the objective had a place', () => {
    worldStore.apply(id, { op: 'update', table: 'entity', id: 1, values: { grid: '' } }, { actor: 'human' })
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } }, at(0))).toMatchObject({ ok: true })
    expect(missions.objective(id)!.problem).toMatch(/no place on the map yet/)
    snatch(1, 1)
    // The yield counts; there is nothing yet to point to.
    expect(missions.chain(id)).toMatchObject({ stage: 'fix', yields: 1 })
    expect(yieldReports()).toEqual([])
    worldStore.apply(id, { op: 'update', table: 'entity', id: 1, values: { grid: '0300 0400' } }, { actor: 'llm' })
    expect(missions.fileYieldReports(id, at(20))).toBe(1)
    expect(yieldReports()).toEqual([expect.objectContaining({ grid: '03000400', source: 'pow' })])
    // Once only.
    expect(missions.fileYieldReports(id, at(21))).toBe(0)
    expect(missions.chain(id)!.reports).toHaveLength(1)
  })

  it('lets the game master’s world turn give the objective a place, and never end it', () => {
    worldStore.apply(id, { op: 'update', table: 'entity', id: 1, values: { grid: '' } }, { actor: 'human' })
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } }, at(0))).toMatchObject({ ok: true })
    const blank: Omit<ProposedChange, 'action' | 'reason'> = { entityId: null, name: null, kind: null, areaId: null, grid: null, description: null, status: null, strength: null, number: null, resultId: null, side: null, belief: null, beliefStatus: null, source: null }
    const data = worldStore.data(id, at(1))!
    const campaign = campaigns.get(id)!
    const objective = missions.objectiveSetting(id)!.objective
    const placed = sparesObjective([checkProposal({ ...blank, action: 'update_entity', entityId: 1, grid: '0300 0400', reason: 'r' }, data, campaign, MAP, [], 24)], objective)[0]!
    expect(placed.problem).toBeUndefined()
    expect(placed.change).toMatchObject({ op: 'update', id: 1, values: { grid: '0300 0400' } })
    const killed = sparesObjective([checkProposal({ ...blank, action: 'update_entity', entityId: 1, status: 'destroyed', reason: 'r' }, data, campaign, MAP, [], 24)], objective)[0]!
    expect(killed.problem).toMatch(/end the campaign objective/)
  })

  it('counts nothing for a find that brought nothing home, and nothing with the chain off', () => {
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } }, at(0))).toMatchObject({ ok: true })
    snatch(1, 0)
    expect(missions.chain(id)).toMatchObject({ stage: 'find', yields: 0 })
    expect(yieldReports()).toEqual([])
    expect(missions.setObjective(id, { on: false, objective: { entity: 1, words: WORDS, finish: { missionType: 'raid', targetKind: 'namedManAlive' } } }, at(5))).toMatchObject({ ok: true })
    snatch(10, 1)
    expect(yieldReports()).toEqual([])
  })
})
