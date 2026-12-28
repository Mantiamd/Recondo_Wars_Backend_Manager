import { mkdtempSync, rmSync } from 'node:fs'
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
import type { CheckedProposal, ProposedChange } from '../src/shared/aiJobs'
import { cleanAutonomy, responsibilityOf } from '../src/shared/autonomy'
import { getGuidance } from '../src/shared/guidance'
import { kindMapProblem } from '../src/shared/recipes'
import { ruleTexts } from '../src/shared/rules'
import { singleKinds } from '../src/shared/single'
import { anyStruck, assessedKind, calledNear, isStrike, onlyOnAStrike, strikeLimits, strikeReport, wreckNear } from '../src/shared/strikes'
import { emptyWorld, type WorldRecord, type WorldState } from '../src/shared/world'

// Build step 6 of docs/MISSION_RECIPES_PROPOSAL.md, section 6: the strike the game master records, the report the
// team hears of it, and the bomb damage assessment kept only where a site was struck.

const MAP = 'rtbf_oscar_eight'
const record = (id: number, values: WorldRecord['values']): WorldRecord => ({ id, values, createdAt: '', updatedAt: '' })

function world(): WorldState {
  const state = emptyWorld()
  state.entity.push(record(1, { name: 'SECRET BIVOUAC 7', kind: 'camp', side: 'opfor', map: MAP, grid: '10000800', status: 'active', description: 'SECRET NOTES' }))
  state.entity.push(record(2, { name: 'Truck park', kind: 'installation', side: 'opfor', map: MAP, grid: '12000900', status: 'active' }))
  state.entity.push(record(3, { name: 'Take the valley', kind: 'goal', side: 'opfor', map: MAP, status: 'active' }))
  state.entity.push(record(4, { name: 'FOB 2', kind: 'base', side: 'blufor', map: MAP, grid: '05000500', status: 'active' }))
  return state
}
const destroy = (id: number): CheckedProposal => ({ change: { op: 'update', table: 'entity', id, values: { status: 'destroyed' } }, summary: 's', reason: 'Struck from the air.' })

describe('a strike from the air', () => {
  it('is an enemy site or force destroyed in a world turn of a campaign that has strikes', () => {
    const state = world()
    expect(isStrike('sog', 'advanceWorld', destroy(1).change, state)).toBe(true)
    expect(isStrike('seal', 'advanceWorld', destroy(1).change, state)).toBe(false)
    expect(isStrike('sog', 'evaluateResults', destroy(1).change, state)).toBe(false)
    expect(isStrike('sog', 'advanceWorld', destroy(3).change, state)).toBe(false)
    expect(isStrike('sog', 'advanceWorld', destroy(4).change, state)).toBe(false)
    expect(responsibilityOf({ job: 'advanceWorld', change: destroy(1).change }, state)).toBe('strikes')
  })

  it('is held where enemy routine was held, until the game master says otherwise', () => {
    expect(cleanAutonomy({ enemyRoutine: 'hold' })).toMatchObject({ enemyRoutine: 'hold', strikes: 'hold' })
    expect(cleanAutonomy({ enemyRoutine: 'hold', strikes: 'auto' })).toMatchObject({ strikes: 'auto' })
    expect(cleanAutonomy({})).toMatchObject({ strikes: 'auto' })
  })

  it('holds the bomb damage assessment back until something has been struck', () => {
    const bda = getGuidance('sog').missionTypes.find((t) => t.id === 'bda')!
    expect(onlyOnAStrike(bda)).toBe(true)
    expect(onlyOnAStrike(getGuidance('sog').missionTypes.find((t) => t.id === 'wiretap')!)).toBe(false)
    const state = world()
    expect(anyStruck(state)).toBe(false)
    state.entity[1]!.values.status = 'destroyed'
    expect(anyStruck(state)).toBe(true)
  })

  it('is one a turn, never on a night’s turn or a site a mission in play is built on', () => {
    const state = world()
    const two = strikeLimits('sog', [destroy(1), destroy(2)], state, { night: false, inPlay: new Set() })
    expect(two.map((p) => p.problem)).toEqual([undefined, expect.stringMatching(/Only one strike/)])
    expect(strikeLimits('sog', [destroy(1)], state, { night: true, inPlay: new Set() })[0]!.problem).toMatch(/night/)
    expect(strikeLimits('sog', [destroy(1), destroy(2)], state, { night: false, inPlay: new Set([1]) }).map((p) => p.problem)).toEqual([expect.stringMatching(/mission still in play/), undefined])
    // Elsewhere, a site destroyed between missions is applied as before.
    expect(strikeLimits('seal', [destroy(1), destroy(2)], state, { night: true, inPlay: new Set([1]) }).map((p) => p.problem)).toEqual([undefined, undefined])
  })

  it('is reported where it was, never what was struck', () => {
    const report = strikeReport('sog', world().entity[0]!)!
    expect(report).toMatchObject({ source: 'covey', map: MAP, grid: '10000800', subject: 'Air strike' })
    expect(JSON.stringify(report)).not.toMatch(/SECRET|camp|bivouac/i)
    expect(strikeReport('seal', world().entity[0]!)).toBeUndefined()
  })

  it('lets a bomb damage assessment stand only within 300 m of a struck site', () => {
    const state = world()
    state.entity[0]!.values.status = 'destroyed'
    expect(wreckNear(state, MAP, '10200800')).toBe(true)
    expect(wreckNear(state, MAP, '10400800')).toBe(false)
    expect(wreckNear(state, 'rtbf_tien_giang', '10000800')).toBe(false)
    expect(wreckNear(state, MAP, '12000900')).toBe(false)
    state.entity.push(record(5, { name: 'What is left', kind: 'wreck', side: 'opfor', map: MAP, grid: '12000900', status: 'destroyed' }))
    expect(wreckNear(state, MAP, '12100900')).toBe(true)
    const lookups = (near: boolean) => ({ trail: () => undefined, waterway: () => undefined, wreck: () => near })
    expect(kindMapProblem('wreck', '10200800', lookups(true))).toBeUndefined()
    expect(kindMapProblem('wreck', '10200800', lookups(false))).toMatch(/struck from the air within 300 m/)
  })
})

describe('a strike the team called in', () => {
  const targets = getGuidance('sog').missionTypes.find((t) => t.id === 'bda')!.targets!
  const lookups = (wreck: boolean, strike: boolean) => ({ trail: () => undefined, waterway: () => undefined, wreck: () => wreck, strike: () => strike })

  it('is near a grid within 300 m on its own map', () => {
    const called = [{ map: MAP, grid: '10000800' }]
    expect(calledNear(called, MAP, '1020 0800')).toBe(true)
    expect(calledNear(called, MAP, '10400800')).toBe(false)
    expect(calledNear(called, 'rtbf_tien_giang', '10000800')).toBe(false)
  })

  it('is assessed as an air strike whether or not it left a wreck, so its kind never tells', () => {
    for (const said of ['wreck', 'airStrike']) for (const hit of [true, false]) expect(assessedKind(said, targets, '10000800', lookups(hit, true)), `${said}, ${hit}`).toBe('airStrike')
    // Where only the game master struck, it is a struck site; where nobody did, it is left to be refused.
    expect(assessedKind('airStrike', targets, '10000800', lookups(true, false))).toBe('wreck')
    expect(assessedKind('airStrike', targets, '10000800', lookups(false, false))).toBe('airStrike')
    expect(kindMapProblem('airStrike', '10000800', lookups(false, false))).toMatch(/air strike called in within 300 m/)
    expect(assessedKind('phoneLine', targets, '10000800', lookups(true, true))).toBe('phoneLine')
  })

  it('is never what a single mission is about', () => {
    expect(singleKinds('sog', 'bda').map((k) => k.kind)).toEqual(['wreck'])
  })
})

describe('a strike, through the AI service', () => {
  let dir: string
  let maps: MapStore
  let campaigns: CampaignStore
  let worldStore: WorldStore
  let service: AiService
  let missions: MissionService
  let id: string
  let calls: AiCall[]
  let answers: Record<string, (call: AiCall) => string>
  const usage = { inputTokens: 1_000, outputTokens: 1_000, cacheReadTokens: 0, cacheWriteTokens: 0 }
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 16, 12, minute))
  const blank: Omit<ProposedChange, 'action' | 'reason'> = { entityId: null, name: null, kind: null, areaId: null, grid: null, description: null, status: null, strength: null, number: null, resultId: null, side: null, belief: null, beliefStatus: null, source: null }
  const bda = (grid: string) => ({ missionType: 'bda', targetKind: 'wreck', target: 'The struck position', grid, summary: 'Assess the damage.', basedOn: [], reason: 'r' })

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-strikes-'))
    maps = new MapStore(join(dir, 'maps'))
    seedMaps(maps)
  }), 60_000
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  beforeEach(() => {
    const base = mkdtempSync(join(dir, 'run-'))
    campaigns = new CampaignStore(join(base, 'campaigns'))
    worldStore = new WorldStore(campaigns)
    missions = new MissionService(campaigns, worldStore, maps, missionIo(join(base, 'snapshots')))
    id = campaigns.create({ name: 'Rhino', profileId: 'sog', aggressorId: 'nva', maps: [MAP] }).id
    worldStore.apply(id, { op: 'create', table: 'entity', values: { name: 'SECRET BIVOUAC 7', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '10910805', status: 'active', strength: 'light' } }, { actor: 'human' })
    worldStore.apply(id, { op: 'create', table: 'entity', values: { name: 'Truck park', kind: 'installation', side: 'opfor', theater: 1, map: MAP, grid: '11600812', status: 'active', strength: 'light' } }, { actor: 'human' })
    calls = []
    answers = {
      opforTurn: () => JSON.stringify({ assessment: 'Quiet.', intents: [] }),
      advanceWorld: () =>
        JSON.stringify({
          summary: 'Covey caught the bivouac in the open.',
          changes: [
            { ...blank, action: 'update_entity', entityId: 1, status: 'destroyed', reason: 'Struck from the air: smoke from cooking fires.' },
            { ...blank, action: 'update_entity', entityId: 2, status: 'destroyed', reason: 'Struck from the air as well.' }
          ]
        })
    }
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call): Promise<AiReply> => {
        calls.push(call)
        return { text: answers[call.request.job]!(call), model: 'claude-opus-5-5', usage, refused: false, toolCalls: [] }
      }
    }
    service = new AiService(campaigns, worldStore, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
  })

  it('strikes one site, files the Covey report once, and keeps a BDA only where it struck', async () => {
    // Before anything is struck the staff are not offered a bomb damage assessment.
    answers.findOpportunities = () => JSON.stringify({ reports: [], items: [] })
    await service.findOpportunities(id, at(0))
    expect(calls.find((c) => c.request.job === 'findOpportunities')!.request.user).not.toContain('"id": "bda"')
    calls.length = 0
    expect(await service.advanceWorld(id, at(1))).toMatchObject({ ok: true })
    const pending = service.view(id)!.proposals.filter((p) => p.status === 'pending')
    expect(pending.map((p) => p.problem || undefined)).toEqual([undefined, expect.stringMatching(/Only one strike/)])
    expect(service.settle(id, at(2))).toMatchObject({ ok: true })
    const state = worldStore.state(id)!
    expect(state.entity.map((e) => e.values.status)).toEqual(['destroyed', 'active'])

    const reports = new BriefingStore(campaigns).get(id).reports
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({ source: 'covey', grid: '10910805', subject: 'Air strike' })
    expect(JSON.stringify(reports)).not.toMatch(/SECRET|bivouac|cooking/i)

    // A BDA far from the struck site is set aside, and the staff are told why; one beside it is kept.
    answers.findOpportunities = (call) => JSON.stringify({ reports: [], items: [bda(call.request.user.includes('struck from the air within 300 m') ? '10950810' : '11600812')] })
    expect(await service.findOpportunities(id, at(3))).toMatchObject({ ok: true })
    const asked = calls.filter((c) => c.request.job === 'findOpportunities')
    expect(asked).toHaveLength(2)
    expect(asked[0]!.request.user).toContain('"id": "bda"')
    const leads = service.view(id)!.proposals.filter((p) => p.job === 'findOpportunities' && p.status === 'pending' && !p.problem)
    expect(leads).toHaveLength(1)
    expect(JSON.stringify(leads[0]!.change)).toContain('10950810')

    // The strike is the team's news, never the enemy commander's.
    expect(calls.find((c) => c.request.job === 'opforTurn')!.request.user).not.toContain('Air strike')

    // The BDA is planned on what is left of a site never in a mission: a Photograph on the wreckage, marked as the
    // lead's target, so nothing is missing.
    expect(service.settle(id, at(4))).toMatchObject({ ok: true })
    answers.draftMission = () => JSON.stringify({ title: 'BDA', concept: 'c', instructions: [{ system: 'photograph', name: 'The struck position', grid: '10910805', targetGrid: null, faction: 'nva', tier: null, entityId: 1, reason: 'r' }] })
    expect(await service.draftMission(id, at(5))).toMatchObject({ ok: true })
    const view = missions.view(id)!
    const photo = view.mission.instructions.find((i) => i.type === 'photograph')
    expect(photo).toMatchObject({ entity: 1, leadTarget: expect.any(Number) })
    expect(view.targetsMissing).toBeUndefined()
    // What a site never in a mission leaves: burned ground and a crater, the crater the photograph's target.
    expect(photo!.extra.composition).toContain('crater')
    expect(photo!.overrides.targetClass).toMatch(/crater/)
  })
})

describe('the staff and a strike', () => {
  it('the game master is told a player belief rests on the team\'s own word, never on what a photo showed (both profiles)', () => {
    for (const profile of ['sog', 'seal'] as const) expect(ruleTexts(profile, 'gameMaster').some((t) => t.includes('a photograph the team took is not the team\'s report'))).toBe(true)
  })

  it('MACV-SOG staff are told to leave a struck site\'s damage to a BDA; SEAL staff are not', () => {
    const said = (texts: string[]) => texts.some((t) => t.includes('Struck from the air') && t.includes('bomb damage assessment'))
    expect(said(ruleTexts('sog', 'bluforToc'))).toBe(true)
    expect(said(ruleTexts('seal', 'bluforToc'))).toBe(false)
  })
})
