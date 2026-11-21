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
import { draftableFor, draftMissionRequest, draftToMission, type DraftReply } from '../src/shared/aiDraft'
import { checkSetup, readSetup, resolveAreaName, type SetupReply } from '../src/shared/aiSetup'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { checkMission, emptyMission, newInstruction, type Mission } from '../src/shared/mission'
import { forbiddenSystems, isObjective, RULE_ROLES, RULES, ruleIssues, rulesFor, ruleTexts } from '../src/shared/rules'
import { systemFor } from '../src/shared/rw2/registry'
import { defaultTheater, emptyWorld, emptyWorldData } from '../src/shared/world'

const assets = startingCampaignAssets('nva_vc')

describe('the author’s rules', () => {
  it('are well formed: a known role and scope, text for the AI, and only real systems', () => {
    expect(RULES.length).toBeGreaterThanOrEqual(2)
    expect(new Set(RULES.map((r) => r.id)).size).toBe(RULES.length)
    for (const rule of RULES) {
      expect(RULE_ROLES, rule.id).toContain(rule.role)
      expect(['overall', 'sog', 'seal'], rule.id).toContain(rule.scope)
      expect(rule.text.length, rule.id).toBeGreaterThan(15)
      for (const id of [...(rule.enforce?.forbidSystems ?? []), ...(rule.enforce?.near?.systems ?? [])]) expect(systemFor('instruction', id), `${rule.id}: ${id}`).toBeDefined()
    }
  })

  it('apply overall or to one profile', () => {
    expect(rulesFor('sog').map((r) => r.id)).toEqual(['patrols-near-objectives', 'sog-no-booby-traps'])
    expect(rulesFor('seal').map((r) => r.id)).toEqual(['patrols-near-objectives'])
    expect(ruleTexts('sog', 'gameMaster')).toHaveLength(2)
    expect(ruleTexts('sog', 'opforCommander')).toEqual([])
    expect(forbiddenSystems('sog')).toEqual(['boobyTrapArea'])
    expect(forbiddenSystems('seal')).toEqual([])
  })

  it('count as objectives what the mod itself groups as objectives', () => {
    for (const id of ['camp', 'destroy', 'wiretap', 'hvt', 'convoy']) expect(isObjective(id), id).toBe(true)
    for (const id of ['footPatrol', 'areaPatrol', 'tracker', 'nearAmbush', 'boobyTrapArea']) expect(isObjective(id), id).toBe(false)
  })
})

describe('rules checked against a mission', () => {
  const ins = (type: string, label: string, grid: string) => ({ type, id: label, label, grid })

  it('SOG: booby traps are flagged; SEAL: they are not', () => {
    const mission = [ins('camp', 'Camp', '1100 0800'), ins('boobyTrapArea', 'Traps', '1101 0800')]
    expect(ruleIssues(mission, 'sog')).toEqual([{ level: 'warning', message: 'Traps: breaks the rule "Do not use booby traps in a MACV-SOG campaign."' }])
    expect(ruleIssues(mission, 'seal')).toEqual([])
  })

  it('patrols must be within 1000 m of an objective', () => {
    const mission = [
      ins('camp', 'Camp', '1100 0800'),
      ins('wiretap', 'Tap', '1400 0800'),
      ins('footPatrol', 'Near the camp', '1150 0850'),
      ins('areaPatrol', 'Near the tap', '1400 0890'),
      ins('footPatrol', 'Out on its own', '1250 1000'),
      // A tracker is not a patrol, so the rule does not touch it.
      ins('tracker', 'Trackers', '0500 0500')
    ]
    const issues = ruleIssues(mission, 'seal')
    expect(issues).toHaveLength(1)
    expect(issues[0]!.message).toMatch(/^Out on its own: it is 2500 m from the nearest objective\. Rule: "Place every patrol within 1000 metres/)
  })

  it('cannot judge the patrol rule in a mission with no objective', () => {
    expect(ruleIssues([ins('footPatrol', 'Patrol', '1100 0800'), ins('areaPatrol', 'Another', '1900 1900')], 'seal')).toEqual([])
  })

  it('shows up under the mission check as warnings, which do not stop the mission being sent', () => {
    const mission: Mission = emptyMission(1, 'rtbf_oscar_eight')
    const add = (type: string, grid: string) => mission.instructions.push({ ...newInstruction(type, mission, assets, 'nva')!, label: type, grid })
    add('camp', '1100 0800')
    add('footPatrol', '1600 1500')
    const ctx = { campaign: { id: 'RW_X', maps: ['rtbf_oscar_eight'] }, assets, worldSizes: { rtbf_oscar_eight: 20480 } }
    expect(checkMission(mission, ctx)).toEqual([])
    const withRules = checkMission(mission, { ...ctx, profileId: 'sog' })
    expect(withRules.map((i) => i.level)).toEqual(['warning'])
    expect(withRules[0]!.message).toContain('from the nearest objective')
  })
})

describe('rules in what the AI is given', () => {
  const mission = { ...emptyMission(2, 'rtbf_oscar_eight'), guidance: 'A recon.' }
  const base = { campaign: { name: 'Rhino', cycle: 2, gameTime: '1964-01-25T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, mission, assets, state: emptyWorld() }

  it('a SOG draft is not offered booby traps and is told the rules', () => {
    expect(draftableFor('sog').map((s) => s.id)).not.toContain('boobyTrapArea')
    expect(draftableFor('seal').map((s) => s.id)).toContain('boobyTrapArea')
    const request = draftMissionRequest({ ...base, profileId: 'sog', rules: ruleTexts('sog', 'gameMaster') })
    expect(request.user).toContain('Place every patrol within 1000 metres of an objective')
    expect(request.user).toContain('Do not use booby traps in a MACV-SOG campaign.')
    expect(request.user).not.toContain('"id": "boobyTrapArea"')
    expect(request.user).toContain('"isAnObjective": true')
    expect(request.system).toContain('outrank your own judgement')
    const schema = request.schema as { properties: { instructions: { items: { properties: { system: { enum: string[] } } } } } }
    expect(schema.properties.instructions.items.properties.system.enum).not.toContain('boobyTrapArea')
  })

  it('a booby trap the AI drafts anyway in a SOG campaign is dropped', () => {
    const reply: DraftReply = { title: 'x', concept: 'y', instructions: [{ system: 'boobyTrapArea', name: 'Traps', grid: '11000800', targetGrid: null, faction: null, tier: null, entityId: null, reason: 'r' }] }
    expect(draftToMission(reply, mission, assets, emptyWorld(), 'sog')).toMatchObject({ mission: { instructions: [] }, dropped: ["Traps: the AI may not draft 'boobyTrapArea'."] })
    expect(draftToMission(reply, mission, assets, emptyWorld(), 'seal').mission.instructions).toHaveLength(1)
  })

  it('the draft is given the open tasking and the intel held, and can work from the tasking alone', () => {
    const request = draftMissionRequest({
      ...base,
      mission: { ...mission, guidance: '' },
      items: [{ id: 1, kind: 'tasking', cycle: 1, missionType: 'wiretap', target: 'Valley trail', grid: '11020811', summary: 'Tap the line on the valley trail.', status: 'open', createdAt: '', updatedAt: '' }],
      reports: [{ id: 1, cycle: 1, source: 'covey', reliability: 'B', credibility: 3, grid: '11000810', subject: 'Smoke in the valley', body: 'Cooking smoke at first light.', createdAt: '' }]
    })
    expect(request.user).toContain('Tap the line on the valley trail.')
    expect(request.user).toContain('Smoke in the valley')
    expect(request.user).toContain('Nothing further. Work from the open tasking or lead.')
    expect(request.system).toContain('it is the mission the briefing officer has handed down')
  })
})

describe('setting up a campaign’s world', () => {
  const campaign = { name: 'Rhino', maps: ['rtbf_oscar_eight'], cycle: 0 }
  const data = defaultTheater(emptyWorldData(), campaign, new Date(0))!.data
  const reply: SetupReply = {
    summary: 'A supply route runs down the valley.',
    areas: [
      { name: 'Banghiang valley', southWestGrid: '1000 0300', northEastGrid: '1500 0700', description: 'The river valley.', reason: 'The river and the trail beside it.' },
      { name: 'Bad box', southWestGrid: '1500 0700', northEastGrid: '1000 0300', description: 'x', reason: 'r' },
      { name: 'banghiang valley', southWestGrid: '1000 0300', northEastGrid: '1500 0700', description: 'Again.', reason: 'r' }
    ],
    entities: [
      { name: 'Way station', kind: 'camp', faction: 'nva', tier: null, areaName: 'Banghiang valley', grid: '11500450', strength: 'light', number: 12, description: 'A rest stop on the route.', reason: 'Flat ground off the trail.' },
      { name: 'Off the map', kind: 'cache', faction: 'nva', tier: null, areaName: null, grid: '12', strength: null, number: null, description: 'x', reason: 'r' }
    ]
  }

  it('turns the answer into proposals, areas first, each tried against the world', () => {
    const proposals = checkSetup(reply, data, campaign, 'rtbf_oscar_eight')
    expect(proposals.map((p) => [p.summary, p.problem])).toEqual([
      ['Added area "Banghiang valley".', undefined],
      ['New area "Bad box"', 'The north-east corner must be north and east of the south-west corner.'],
      ['Added area "banghiang valley".', 'The campaign already has an area of that name.'],
      ['Added world entity "Way station".', undefined],
      ['New world entity "Off the map"', 'Grid must be an 8-digit grid, such as 0452 1873.']
    ])
    expect(proposals[0]!.change).toMatchObject({ op: 'create', table: 'area', values: { theater: 1, map: 'rtbf_oscar_eight', sw: '1000 0300' } })
    expect(proposals[3]!.change).toMatchObject({ op: 'create', table: 'entity', areaName: 'Banghiang valley', values: { side: 'opfor', faction: 'nva', strength: 'light', number: 12, status: 'active' } })
  })

  it('puts an entity in its area once that area exists, and leaves it out of one that was never approved', () => {
    const [, , , entity] = checkSetup(reply, data, campaign, 'rtbf_oscar_eight')
    const change = entity!.change as Parameters<typeof resolveAreaName>[0]
    const state = emptyWorld()
    expect(resolveAreaName(change, state)).not.toHaveProperty('areaName')
    expect((resolveAreaName(change, state) as { values: Record<string, unknown> }).values.area).toBeUndefined()
    state.area.push({ id: 4, values: { name: 'Banghiang Valley' }, createdAt: '', updatedAt: '' })
    expect((resolveAreaName(change, state) as { values: Record<string, unknown> }).values.area).toBe(4)
  })

  it('reads only an answer of the shape asked for', () => {
    expect(readSetup(JSON.stringify(reply))).toMatchObject({ summary: 'A supply route runs down the valley.' })
    expect(readSetup('{"summary":"x","areas":[]}')).toBeUndefined()
    expect(readSetup('The valley is quiet')).toBeUndefined()
  })

  describe('run by the AI service', () => {
    let dir: string
    let maps: MapStore
    let campaigns: CampaignStore
    let world: WorldStore
    let missions: MissionService
    let service: AiService
    let id: string
    let calls: AiCall[]
    let answer: (call: AiCall) => string

    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'rwbm-setup-'))
      maps = new MapStore(join(dir, 'maps'))
      await seedBundledMaps(maps, join(__dirname, '..', 'resources', 'maps'))
    })
    afterAll(() => rmSync(dir, { recursive: true, force: true }))

    beforeEach(() => {
      const base = mkdtempSync(join(dir, 'run-'))
      campaigns = new CampaignStore(join(base, 'campaigns'))
      world = new WorldStore(campaigns)
      missions = new MissionService(campaigns, world, maps, missionIo(join(base, 'snapshots')))
      id = campaigns.create({ name: 'Rhino', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] }).id
      calls = []
      answer = () => JSON.stringify({ ...reply, areas: reply.areas.slice(0, 1), entities: reply.entities.slice(0, 1) })
      const provider: AiProvider = {
        id: 'anthropic',
        label: 'Recorded',
        testConnection: async () => ({ ok: true, message: '' }),
        run: async (call): Promise<AiReply> => {
          calls.push(call)
          return { text: answer(call), model: 'claude-opus-5-5', usage: { inputTokens: 30_000, outputTokens: 4_000, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
        }
      }
      service = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
    })

    it('proposes a starting picture, and approving it builds the world with each entity in its area', async () => {
      const result = await service.setupCampaign(id, 'rtbf_oscar_eight', 'A supply route down the valley.')
      expect(result).toMatchObject({ ok: true, message: expect.stringContaining('1 areas and 1 enemy entities for Oscar Eight (about $0.20)') })
      const request = calls[0]!.request
      expect(request.job).toBe('setupCampaign')
      expect(request.tools).toHaveLength(4)
      expect(request.user).toContain('A supply route down the valley.')
      expect(request.user).toContain('"metresAcross": 20480')
      // The game master's rules for this profile go with it.
      expect(request.user).toContain('Do not use booby traps in a MACV-SOG campaign.')

      expect(world.state(id)!.area).toEqual([])
      expect(service.approveAll(id)).toMatchObject({ ok: true })
      const state = world.state(id)!
      expect(state.area).toMatchObject([{ id: 1, values: { name: 'Banghiang valley', sw: '10000300', ne: '15000700' } }])
      expect(state.entity).toMatchObject([{ values: { name: 'Way station', area: 1, faction: 'nva', side: 'opfor', map: 'rtbf_oscar_eight' } }])
      expect(world.events(id).filter((e) => e.actor === 'llm').map((e) => e.kind)).toEqual(['note', 'create', 'create'])
    })

    it('will not pile a second picture on proposals still waiting', async () => {
      await service.setupCampaign(id, 'rtbf_oscar_eight', '')
      expect(await service.setupCampaign(id, 'rtbf_oscar_eight', '')).toEqual({ ok: false, message: 'Decide the 2 areas and entities already waiting before asking for more.' })
    })

    it('drafts a mission from an open tasking when no guidance is written', async () => {
      const briefing = new BriefingStore(campaigns)
      briefing.addMission(id, { kind: 'tasking', cycle: 0, missionType: 'wiretap', target: 'Valley trail', map: 'rtbf_oscar_eight', grid: '11020811', summary: 'Tap the line on the valley trail.', status: 'open', createdAt: '', updatedAt: '' })
      answer = () => JSON.stringify({ title: 'Wiretap', concept: 'From the tasking.', instructions: [{ system: 'wiretap', name: 'Line on the valley trail', grid: '11020811', targetGrid: null, faction: 'nva', tier: null, entityId: null, reason: 'The tasking names it.' }] })
      expect(await service.draftMission(id)).toMatchObject({ ok: true })
      expect(calls[0]!.request.user).toContain('Tap the line on the valley trail.')
      expect(missions.view(id)!.mission.instructions).toMatchObject([{ type: 'wiretap', grid: '11020811' }])
    })
  })
})
