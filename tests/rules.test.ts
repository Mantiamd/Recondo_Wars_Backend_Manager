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
import { forbiddenSystems, isObjective, placesOf, playersDetectedIn, tooCloseToOtherTeams, RULE_ROLES, RULES, ruleIssues, rulesFor, ruleTexts } from '../src/shared/rules'
import { readExport } from '../src/shared/rw2/exportDocument'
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
      for (const id of [...(rule.enforce?.forbidSystems ?? []), ...(rule.enforce?.near?.systems ?? []), ...(rule.enforce?.cover?.systems ?? []), ...(rule.enforce?.onlyAfterDetected ?? []), ...(rule.enforce?.maxCount?.systems ?? []), ...(rule.enforce?.alone ?? [])]) expect(systemFor('instruction', id), `${rule.id}: ${id}`).toBeDefined()
    }
  })

  it('apply overall or to one profile', () => {
    for (const profile of ['sog', 'seal'] as const) {
      const scopes = rulesFor(profile).map((r) => r.scope)
      expect(new Set(scopes), profile).toEqual(new Set(['overall', profile]))
      // Overall rules come first.
      expect(scopes.indexOf(profile)).toBeGreaterThan(scopes.lastIndexOf('overall'))
    }
    expect(rulesFor('sog').map((r) => r.id)).toEqual(expect.arrayContaining(['patrols-near-objectives', 'sog-no-booby-traps', 'sog-trackers-after-detection', 'sog-reinforcements-at-objectives']))
    expect(rulesFor('seal').map((r) => r.id)).not.toContain('sog-no-booby-traps')
    expect(ruleTexts('sog', 'gameMaster').length).toBe(rulesFor('sog', 'gameMaster').length)
    expect(ruleTexts('sog', 'opforCommander')).toEqual(['Your forces in this area are large: platoons and battalions.'])
    // Trackers wait on a detection in SOG: held back until one is known. In SEAL they are never used.
    expect(forbiddenSystems('sog')).toEqual(expect.arrayContaining(['boobyTrapArea', 'camp', 'destroyComms', 'tracker']))
    expect(forbiddenSystems('sog', { playersDetected: false })).toContain('tracker')
    expect(forbiddenSystems('sog', { playersDetected: true })).not.toContain('tracker')
    expect(forbiddenSystems('sog', { playersDetected: true })).toContain('boobyTrapArea')
    expect(forbiddenSystems('seal', { playersDetected: true })).toEqual(expect.arrayContaining(['soilSample', 'tracker', 'wiretap', 'destroyComms']))
    // Photograph was allowed for SEAL by the author on 2026-11-22.
    expect(forbiddenSystems('seal')).not.toContain('photograph')
    expect(forbiddenSystems('seal')).not.toContain('boobyTrapArea')
  })

  it('count as objectives what the mod itself groups as objectives', () => {
    for (const id of ['camp', 'destroy', 'wiretap', 'hvt', 'convoy']) expect(isObjective(id), id).toBe(true)
    for (const id of ['footPatrol', 'areaPatrol', 'tracker', 'nearAmbush', 'boobyTrapArea']) expect(isObjective(id), id).toBe(false)
  })
})

describe('rules checked against a mission', () => {
  const ins = (type: string, label: string, grid: string) => ({ type, id: label, label, grid })

  it('SOG: booby traps are flagged; SEAL: they are not', () => {
    const mission = [ins('destroy', 'Cache', '1100 0800'), ins('boobyTrapArea', 'Traps', '1101 0800'), ins('reinforcements', 'QRF', '1100 0810')]
    expect(ruleIssues(mission, 'sog')).toEqual([{ level: 'warning', message: 'Traps: breaks the rule "Do not use booby traps in a MACV-SOG campaign."' }])
    expect(ruleIssues(mission, 'seal')).toEqual([])
  })

  it('patrols must be within 1000 m of an objective', () => {
    const mission = [
      ins('hvt', 'Hut', '1100 0800'),
      ins('destroy', 'Cache', '1400 0800'),
      ins('footPatrol', 'Near the hut', '1150 0850'),
      ins('areaPatrol', 'Near the cache', '1400 0890'),
      ins('footPatrol', 'Out on its own', '1250 1000'),
      // An ambush is not a patrol, so the rule does not touch it.
      ins('nearAmbush', 'Ambush', '0500 0500')
    ]
    const issues = ruleIssues(mission, 'seal')
    expect(issues).toHaveLength(1)
    expect(issues[0]!.message).toMatch(/^Out on its own: it is 2500 m from the nearest objective\. Rule: "Place every patrol within 1000 metres/)
  })

  it('tell the order writer and the game master that a night out is authorised, never an overrun', () => {
    for (const profile of ['seal', 'sog'] as const) {
      for (const role of ['gameMaster', 'bluforToc'] as const) {
        expect(ruleTexts(profile, role).some((t) => /remain overnight \(RON\).*always authorised.*Never record a night out as an overrun/.test(t))).toBe(true)
      }
    }
    expect(ruleTexts('seal', 'opforCommander').some((t) => /RON/.test(t))).toBe(false)
  })

  it('flags a mission that gives the team no task of its own, such as a mortar crew alone', () => {
    const noTask = (m: (ReturnType<typeof ins> & { scenery?: boolean })[]) => ruleIssues(m, 'seal').filter((i) => /no task of its own/.test(i.message))
    const mortar = [ins('mobileMortar', 'Mortar crew', '1100 0800'), ins('areaPatrol', 'Screen', '1150 0850')]
    expect(noTask(mortar)).toHaveLength(1)
    expect(noTask(mortar)[0]!.message).toMatch(/^The mission gives the team no task of its own \(Mortar crew is not something the team is sent to do\)\. Rule: "Every mission gives the team/)
    expect(noTask([...mortar, ins('destroy', 'Firing site', '1120 0800')])).toEqual([])
    // A Generic Composition placed as scenery is not a task either.
    expect(noTask([...mortar, { ...ins('generic', 'Wreck', '1120 0800'), scenery: true }])).toHaveLength(1)
    expect(ruleIssues([], 'seal')).toEqual([])
  })

  it('cannot judge the patrol rule in a mission with no objective', () => {
    // Only the rule that every mission gives the team a task speaks.
    expect(ruleIssues([ins('footPatrol', 'Patrol', '1100 0800'), ins('areaPatrol', 'Another', '1900 1900')], 'seal').map((i) => i.message)).toEqual([expect.stringMatching(/^The mission gives the team no task of its own\. /)])
  })

  it('asks no other task of a prisoner snatch: bringing back a prisoner is its task (the user, 2026-12-04)', () => {
    const patrol = [ins('footPatrol', 'Patrol', '1100 0800')]
    expect(ruleIssues(patrol, 'sog', { playersDetected: false, judgedWithoutTask: true })).toEqual([])
    expect(ruleIssues(patrol, 'sog', { playersDetected: false })).toHaveLength(1)
  })

  it('shows up under the mission check as warnings, which do not stop the mission being sent', () => {
    const mission: Mission = emptyMission(1, 'rtbf_oscar_eight')
    const add = (type: string, grid: string) => mission.instructions.push({ ...newInstruction(type, mission, assets, 'nva')!, label: type, grid })
    add('destroy', '1100 0800')
    add('footPatrol', '1600 1500')
    add('reinforcements', '1100 0820')
    const ctx = { campaign: { id: 'RW_X', maps: ['rtbf_oscar_eight'] }, assets, worldSizes: { rtbf_oscar_eight: 20480 } }
    expect(checkMission(mission, ctx)).toEqual([])
    const withRules = checkMission(mission, { ...ctx, profileId: 'sog' })
    expect(withRules.map((i) => i.level)).toEqual(['warning'])
    expect(withRules[0]!.message).toContain('from the nearest objective')
  })
})

describe('SOG: trackers only after a recon team has been detected', () => {
  const ins = (type: string, label: string, grid: string) => ({ type, id: label, label, grid })
  const mission = [ins('destroy', 'Cache', '1100 0800'), ins('reinforcements', 'QRF', '1100 0810'), ins('tracker', 'Trackers', '1120 0800')]

  it('are flagged until an earlier mission reported the team spotted', () => {
    expect(ruleIssues(mission, 'sog', { playersDetected: false })).toEqual([
      { level: 'warning', message: expect.stringMatching(/^Trackers: no recon team has been detected in an earlier mission yet\. Rule: "Use trackers only once/) }
    ])
    expect(ruleIssues(mission, 'sog', { playersDetected: true })).toEqual([])
    // Without the campaign's history the rule is not judged. SEAL campaigns never use trackers at all.
    expect(ruleIssues(mission, 'sog')).toEqual([])
    expect(ruleIssues(mission, 'seal', { playersDetected: false }).map((i) => i.message)).toEqual([expect.stringMatching(/^Trackers: breaks the rule "Do not use any of these in a SEAL Teams campaign/)])
  })

  it('need no detection first in a single mission or on a Bright Light (the user, 2026-12-09)', () => {
    expect(ruleIssues(mission, 'sog', { playersDetected: false, single: true })).toEqual([])
    expect(ruleIssues(mission, 'sog', { playersDetected: false, builtTo: 'bright-light' })).toEqual([])
    expect(ruleIssues(mission, 'sog', { playersDetected: false, builtTo: 'road-watch' })).toHaveLength(1)
    expect(forbiddenSystems('sog', { playersDetected: false, single: true })).not.toContain('tracker')
    expect(forbiddenSystems('sog', { playersDetected: false, builtTo: 'bright-light' })).not.toContain('tracker')
    expect(draftableFor('sog', { playersDetected: false, builtTo: 'bright-light' }).map((s) => s.id)).toContain('tracker')
    // SEAL campaigns never use trackers, single mission or not.
    expect(forbiddenSystems('seal', { playersDetected: false, single: true })).toContain('tracker')
  })

  it('reads a detection from any result that says the team was spotted', () => {
    const doc = (fields: string) => readExport(`[["header",[["type","export"],["campaignId","RW_X"],["map","m"],["cycle",1],["formatVersion",1]]],["results",[["x_1",[["type","areaPatrol"],${fields}]]]]]`).doc!
    expect(playersDetectedIn(doc('["detected",false],["contacts",[]]'))).toBe(false)
    expect(playersDetectedIn(doc('["detected",true],["contacts",[]]'))).toBe(true)
    expect(playersDetectedIn(doc('["contacts",[[["kind","detected"],["clock","09:00"],["grid","11000800"]]]]'))).toBe(true)
    expect(playersDetectedIn(doc('["contacts",[[["kind","loss"],["clock","09:00"],["grid","11000800"]]]]'))).toBe(false)
  })

  it('are left out of what the AI may draft until then, and the AI is told why', () => {
    expect(draftableFor('sog', { playersDetected: false }).map((s) => s.id)).not.toContain('tracker')
    expect(draftableFor('sog', { playersDetected: true }).map((s) => s.id)).toContain('tracker')
    const base = { campaign: { name: 'Rhino', cycle: 2, gameTime: '1964-01-25T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, mission: emptyMission(2, 'rtbf_oscar_eight'), assets, state: emptyWorld(), profileId: 'sog' as const }
    expect(draftMissionRequest({ ...base, history: { playersDetected: false } }).user).toContain('"aReconTeamHasBeenDetectedInAnEarlierMission": false')
    const reply: DraftReply = { title: 'x', concept: 'y', instructions: [{ system: 'tracker', name: 'Trackers', grid: '11000800', targetGrid: null, faction: 'nva', tier: null, entityId: null, reason: 'r' }] }
    expect(draftToMission(reply, base.mission, assets, emptyWorld(), 'sog', { playersDetected: false }).dropped).toEqual(["Trackers: the AI may not draft 'tracker'."])
    expect(draftToMission(reply, base.mission, assets, emptyWorld(), 'sog', { playersDetected: true }).mission.instructions).toHaveLength(1)
  })
})

describe('teams are kept apart', () => {
  const ins = (type: string, label: string, grid: string) => ({ type, id: label, label, grid })

  it('flags an objective closer than 3 km to where another team is working', () => {
    const mission = [ins('destroy', 'Cache', '1100 0800'), ins('reinforcements', 'QRF', '1100 0810')]
    expect(ruleIssues(mission, 'sog', { playersDetected: true, otherTeams: ['1500 0800'] })).toEqual([])
    const close = ruleIssues(mission, 'sog', { playersDetected: true, otherTeams: ['1300 0800'] })
    expect(close).toHaveLength(1)
    expect(close[0]!.message).toMatch(/^Cache: it is 2000 m from where another team is working\. Rule: "When more than one team is out/)
    // With no other team out there is nothing to keep clear of.
    expect(ruleIssues(mission, 'sog', { playersDetected: true, otherTeams: [] })).toEqual([])
  })

  it('measures a tasking the same way', () => {
    expect(tooCloseToOtherTeams('11000800', ['13000800'], 'sog', 'bluforToc')).toMatchObject({ metres: 2000 })
    expect(tooCloseToOtherTeams('11000800', ['15000800'], 'sog', 'bluforToc')).toBeUndefined()
    expect(tooCloseToOtherTeams(undefined, ['13000800'], 'sog', 'bluforToc')).toBeUndefined()
  })
})

describe('SOG: reinforcements over every objective area', () => {
  const ins = (type: string, label: string, grid: string) => ({ type, id: label, label, grid })

  it('flags an objective with no reinforcements zone within 500 m', () => {
    const mission = [ins('destroy', 'Cache', '1100 0800'), ins('wiretap', 'Tap', '1400 0800'), ins('reinforcements', 'QRF at the cache', '1120 0830')]
    const issues = ruleIssues(mission, 'sog')
    expect(issues).toHaveLength(1)
    expect(issues[0]!.message).toMatch(/^Tap: the nearest Reinforcements is 2\d{3} m away\. Rule: "Put a reinforcements zone over every objective area/)
  })

  it('says so when the mission has none at all, and is SOG only', () => {
    const mission = [ins('destroy', 'Cache', '1100 0800')]
    expect(ruleIssues(mission, 'sog')[0]!.message).toMatch(/^Cache: the mission has no Reinforcements\. Rule:/)
    expect(ruleIssues(mission, 'seal')).toEqual([])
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

describe('static defense: each gun counts and is measured', () => {
  const sd = (sites: string[]) => ({ type: 'staticDefense', id: 'AA', label: 'AA', grid: '', extra: { sites: `[${sites.map((g) => `["${g}", 0]`).join(', ')}]` } })
  const cache = { type: 'destroy', id: 'Cache', label: 'Cache', grid: '11000800' }

  it('reads one grid per site', () => {
    expect(placesOf(sd(['11100800', '11120800']))).toEqual(['11100800', '11120800'])
    expect(placesOf(cache)).toEqual(['11000800'])
  })

  it('more than 12 guns is flagged, 12 is not', () => {
    const twelve = Array.from({ length: 12 }, (_, n) => `11${String(10 + n).padStart(2, '0')}0800`)
    expect(ruleIssues([cache, sd(twelve)], 'sog').filter((i) => /more than 12/.test(i.message))).toEqual([])
    expect(ruleIssues([cache, sd([...twelve, '11250800'])], 'sog').map((i) => i.message)).toContainEqual(expect.stringMatching(/^The mission has 13 of Static Defense, more than 12/))
  })

  it('a gun beyond 2 km of the objectives is flagged by its site', () => {
    const issues = ruleIssues([cache, sd(['11150800', '13500800'])], 'seal').map((i) => i.message)
    expect(issues).toEqual([expect.stringMatching(/^AA, site 2: it is 2500 m from the nearest objective/)])
  })
})

describe('static defense that appears on detection', () => {
  const cache = { type: 'destroy', id: 'Cache', label: 'Cache', grid: '11000800' }
  const guns = (spawnMode: string | undefined, sites: string[]) => ({ type: 'staticDefense', id: 'AA', label: 'AA', grid: '', overrides: spawnMode ? { spawnMode } : {}, extra: { sites: `[${sites.map((g) => `["${g}", 0]`).join(', ')}]` } })
  const near = (issues: { message: string }[]) => issues.map((i) => i.message).filter((m) => /300 metres/.test(m))

  it('a detected-mode gun closer than 300 m to an objective is flagged; one 300 m or more away is not', () => {
    expect(near(ruleIssues([cache, guns('detected', ['11200800', '11350800'])], 'seal'))).toEqual([expect.stringMatching(/^AA, site 1: it is only 200 m from an objective/)])
  })

  it('a gun that does not wait for detection keeps the plain 100 m rule', () => {
    expect(near(ruleIssues([cache, guns('timer', ['11200800'])], 'sog'))).toEqual([])
    // The mod's own default spawn mode is trigger, so a gun with none set is not measured by this rule either.
    expect(near(ruleIssues([cache, guns(undefined, ['11200800'])], 'seal'))).toEqual([])
  })
})

describe('Civilian Trail Patrol', () => {
  it('is for SEAL campaigns only, and at most one in a mission', () => {
    expect(draftableFor('seal').map((s) => s.id)).toContain('civilianTrailPatrol')
    expect(draftableFor('sog').map((s) => s.id)).not.toContain('civilianTrailPatrol')
    expect(forbiddenSystems('sog')).toContain('civilianTrailPatrol')
    const mission = emptyMission(1, 'rtbf_tien_giang')
    const one = { ...newInstruction('civilianTrailPatrol', mission, assets, '', '')!, grid: '03070712' }
    const two = { ...one, id: 'civilianTrailPatrol_1_2' }
    const flagged = (list: typeof one[]) => ruleIssues(list, 'seal').filter((i) => i.message.includes('Civilian Trail Patrol'))
    expect(flagged([one])).toEqual([])
    expect(flagged([one, two])).toHaveLength(1)
    expect(ruleIssues([one], 'sog').some((i) => i.message.includes('Civilian Trail Patrol'))).toBe(true)
  })
})
