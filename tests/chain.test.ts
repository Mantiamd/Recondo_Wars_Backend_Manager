import { mkdtempSync, rmSync } from 'node:fs'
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
import { findOpportunitiesRequest } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import type { MissionItem } from '../src/shared/briefing'
import { chainNow, chainStage, isOutsideChain, offerableWays, passedLeads, runningObjective, stageProblem, stageWays, staffChainView, STAGES, type ChainNow } from '../src/shared/chain'
import { getGuidance } from '../src/shared/guidance'
import type { CampaignObjective } from '../src/shared/objective'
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

  it('passes a stage when a lead of that stage closes complete, in the order they closed', () => {
    expect(chainStage([])).toBe('find')
    // Not complete, of no stage, or of a stage not reached yet: nothing passes.
    expect(chainStage([item({ stage: 'find', status: 'cancelled' }), item({ status: 'complete' }), item({ stage: 'fix', status: 'complete' })])).toBe('find')
    const find = item({ id: 1, stage: 'find', status: 'complete', updatedAt: '2026-12-01T00:00:00Z' })
    const fix = item({ id: 2, stage: 'fix', status: 'complete', updatedAt: '2026-12-02T00:00:00Z' })
    const finish = item({ id: 3, stage: 'finish', status: 'complete', updatedAt: '2026-12-03T00:00:00Z' })
    expect(chainStage([find])).toBe('fix')
    expect(chainStage([fix, find])).toBe('finish')
    expect(chainStage([finish, fix, find])).toBe('done')
    // A fix closed before the find passed does not count.
    expect(chainStage([{ ...fix, updatedAt: '2026-11-30T00:00:00Z' }, find])).toBe('fix')
    // Only leads given since the target was set: a new target starts a new chain.
    const given = (m: MissionItem, at: string) => ({ ...m, createdAt: at })
    expect(chainStage([given(find, '2026-11-01T00:00:00Z')], '2026-11-15T00:00:00Z')).toBe('find')
    expect(chainStage([given(find, '2026-11-20T00:00:00Z')], '2026-11-15T00:00:00Z')).toBe('fix')
  })

  it('withdraws the open leads of a stage passed or of an earlier target, never one selected', () => {
    const setting = { on: true, objective: { ...OBJECTIVE, since: '2026-11-15T00:00:00Z' } }
    const done = item({ id: 1, stage: 'find', status: 'complete', createdAt: '2026-11-20T00:00:00Z', updatedAt: '2026-11-21T00:00:00Z' })
    const otherFind = item({ id: 2, stage: 'find', createdAt: '2026-11-20T00:00:00Z' })
    const selected = item({ id: 3, stage: 'find', status: 'accepted', createdAt: '2026-11-20T00:00:00Z' })
    const fix = item({ id: 4, stage: 'fix', createdAt: '2026-11-22T00:00:00Z' })
    const earlier = item({ id: 5, stage: 'fix', createdAt: '2026-11-01T00:00:00Z' })
    const unstaged = item({ id: 6 })
    expect(passedLeads(setting, world(), [done, otherFind, selected, fix, earlier, unstaged]).map((m) => m.id)).toEqual([2, 5])
    expect(passedLeads({ ...setting, on: false }, world(), [otherFind])).toEqual([])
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
    const done = [1, 2, 3].map((id) => item({ id, stage: STAGES[id - 1], status: 'complete', updatedAt: `2026-12-0${id}T00:00:00Z` }))
    expect(chainNow(seal, { on: true, objective: OBJECTIVE }, world(), done)).toBeUndefined()
    expect(chainNow(seal, { on: false, objective: OBJECTIVE }, world(), [])).toBeUndefined()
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
    // With no chain, as before.
    const plain = findOpportunitiesRequest(base)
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

    // The two leads go out; the source meet closes complete: the chain is at fix.
    service.settle(id)
    const briefing = new BriefingStore(campaigns)
    const issued = briefing.get(id).missions
    expect(issued.map((m) => m.stage)).toEqual(['find', 'find'])
    const meet = issued.find((m) => m.missionType === 'source-meet')!
    briefing.updateMission(id, meet.id, { status: 'complete', updatedAt: new Date().toISOString() })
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
