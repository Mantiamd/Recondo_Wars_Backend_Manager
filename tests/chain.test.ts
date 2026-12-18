import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AiCall, AiProvider, AiReply } from '../src/main/ai/provider'
import { AiService } from '../src/main/aiService'
import { seedBundledMaps } from '../src/main/mapLibrary'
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
import type { MissionItem } from '../src/shared/briefing'
import { chainNow, chainProgress, chainStage, documentClasses, fixesObjective, isOutsideChain, sparesObjective, yieldOf, yieldReport, yieldSources, type ChainStep, type ClosedStep, offerableWays, passedLeads, runningObjective, stageProblem, stageWays, staffChainView, type ChainNow } from '../src/shared/chain'
import { getGuidance } from '../src/shared/guidance'
import { newInstruction } from '../src/shared/mission'
import { CONFIRMED_BY_PHOTO } from '../src/shared/reconPhotos'
import { reportIsOwn } from '../src/shared/squares'
import { gmObjectiveView, objectiveProblem, type CampaignObjective } from '../src/shared/objective'
import { getProfile } from '../src/shared/profiles'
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
    expect(guidance.rules.maxActive).toBe(profile === 'seal' ? 5 : 1)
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
    expect(chainProgress([closed(1, { yielded: 'prisoner', report: 7 })], { yieldsNeeded: 2 })).toEqual({ stage: 'find', yields: 1, reports: [7] })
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
    await seedBundledMaps(maps, join(__dirname, '..', 'resources', 'maps'))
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
        return { text: JSON.stringify(staffAnswer), model: 'claude-opus-5-5', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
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
  }, 20000)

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
    await seedBundledMaps(maps, join(__dirname, '..', 'resources', 'maps'))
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
