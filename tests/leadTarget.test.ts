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
import { draftableFor, roadKindsOf } from '../src/shared/aiDraft'
import { MapTools } from '../src/main/mapTools'
import { gridOf, type Point } from '../src/shared/mapSearch'
import { systemFor } from '../src/shared/rw2/registry'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import type { MissionItem } from '../src/shared/briefing'
import { getGuidance } from '../src/shared/guidance'
import { inLeadBox, markTargets, missingTargets, missingText, pointsOf, targetForPlanner, wantedTargets, withRecipe } from '../src/shared/leadTarget'
import { checkImport, emptyMission, newInstruction, type Mission, type MissionInstruction } from '../src/shared/mission'
import type { ProfileId } from '../src/shared/profiles'

// Build step 3 of docs/MISSION_RECIPES_PROPOSAL.md: the lead's target. The app finds it in the plan, marks it and lays
// the recipe over it; a plan without it is planned once more, then warned of, and stops the player's flow.

const MAP = 'rtbf_tien_giang'

const item = (over: Partial<MissionItem>): MissionItem => ({
  id: 7,
  kind: 'leads',
  cycle: 1,
  missionType: 'ambush',
  targetKind: 'party',
  target: 'The tax party on the dike trail',
  grid: '0450 0850',
  summary: 's',
  status: 'accepted',
  createdAt: '',
  updatedAt: '',
  ...over
})

function missionWith(profileId: ProfileId, types: [string, string][]): Mission {
  const mission = emptyMission(1, MAP)
  const assets = startingCampaignAssets(profileId === 'seal' ? 'vc' : 'nva_vc')
  // One after another, so each takes an id of its own.
  return types.reduce<Mission>((m, [type, grid], n) => ({ ...m, instructions: [...m.instructions, { ...newInstruction(type, m, assets, profileId === 'seal' ? 'vc' : 'nva')!, label: `${type} ${n}`, grid }] }), mission)
}

describe('the lead’s target, as pure rules', () => {
  it('marks the nearest party in the lead’s box, with the ledger on its leader', () => {
    const mission = missionWith('seal', [['footPatrol', '0800 0850'], ['footPatrol', '0520 0860'], ['footPatrol', '0460 0855']])
    const wanted = wantedTargets('seal', mission, [item({})])
    expect(wanted).toHaveLength(1)
    const marked = markTargets(mission, wanted)
    const target = marked.instructions.find((i) => i.leadTarget === 7)!
    expect(target.label).toBe('footPatrol 2')
    // The party is sent with the faction's own riflemen, and the first of them leads it (RW_2's fn_fpSpawn).
    const party = mission.instructions[2]!.overrides.unitClassnames as string[]
    expect(party.length).toBeGreaterThan(0)
    expect(target.overrides).toMatchObject({ repeat: false, intelChance: 100, intelItems: ['rw_inv_ledger'], intelCarriers: [party[0]] })
    expect(marked.instructions.filter((i) => i.leadTarget !== undefined)).toHaveLength(1)
    expect(missingTargets(marked, wanted)).toEqual([])
  })

  it('never marks again, so an edit to the target after marking stands', () => {
    const mission = missionWith('seal', [['footPatrol', '0460 0855']])
    const wanted = wantedTargets('seal', mission, [item({})])
    const marked = markTargets(mission, wanted)
    const edited = { ...marked, instructions: marked.instructions.map((i) => ({ ...i, overrides: { ...i.overrides, intelChance: 40 } })) }
    expect(markTargets(edited, wanted).instructions[0]!.overrides.intelChance).toBe(40)
  })

  it('puts a boat target’s documents in its cargo', () => {
    const mission = missionWith('seal', [['boatRoute', '0450 0850']])
    const marked = markTargets(mission, wantedTargets('seal', mission, [item({ missionType: 'river-interdiction', targetKind: 'boats' })]))
    expect(marked.instructions[0]).toMatchObject({ leadTarget: 7, overrides: expect.objectContaining({ cargoItems: ['rw_inv_ledger'] }) })
  })

  it('finds none outside the box, and says so in the game master’s words', () => {
    const mission = missionWith('seal', [['footPatrol', '0800 0850']])
    const wanted = wantedTargets('seal', mission, [item({})])
    expect(markTargets(mission, wanted).instructions[0]!.leadTarget).toBeUndefined()
    const missing = missingTargets(mission, wanted)
    expect(missing).toHaveLength(1)
    expect(missingText(missing[0]!)).toMatch(/Foot Patrol.*04500850/)
    expect(inLeadBox('0599 0999', '0450 0850')).toBe(true)
    expect(inLeadBox('0600 0850', '0450 0850')).toBe(false)
  })

  it('wants nothing of a patrol, an older lead with no kind, a kind with nothing to place, or a later day', () => {
    const mission = missionWith('seal', [])
    expect(wantedTargets('seal', { ...mission, missionType: 'patrol' }, [item({})])).toEqual([])
    expect(wantedTargets('seal', mission, [item({ targetKind: undefined })])).toEqual([])
    expect(wantedTargets('seal', mission, [item({ missionType: 'area-recon', targetKind: 'area' })])).toEqual([])
    expect(wantedTargets('seal', { ...mission, day: 2, firstCycle: 1, cycle: 2 }, [item({})])).toEqual([])
    // Two accepted for the team: the mission is not built to one, so none is required.
    expect(wantedTargets('seal', mission, [item({}), item({ id: 8 })])).toEqual([])
    // Already marked on an earlier day (a party wiped out then is left off).
    expect(wantedTargets('seal', mission, [item({})], new Set([7]))).toEqual([])
  })

  it('takes a follow-on’s target only among the day’s new instructions', () => {
    const base = missionWith('sog', [['wiretap', '0450 0850'], ['wiretap', '0460 0860']])
    const mission: Mission = { ...base, cycle: 2, day: 2, firstCycle: 1 }
    const follow = item({ id: 9, kind: 'tasking', missionType: 'wiretap', targetKind: 'phoneLine', followOn: { mission: 1, day: 2 } })
    const wanted = wantedTargets('sog', mission, [follow])
    expect(wanted).toEqual([expect.objectContaining({ item: 9, followOn: true })])
    const fresh = mission.instructions[1]!.id
    const marked = markTargets(mission, wanted, new Set([fresh]))
    expect(marked.instructions.find((i) => i.leadTarget === 9)?.id).toBe(fresh)
  })

  it('finds a route by any point along it, not only where it sets off', () => {
    const mission = missionWith('seal', [['boatRoute', '0900 0100']])
    const boat = { ...mission.instructions[0]!, extra: { ...mission.instructions[0]!.extra, waypointGrids: '["08000300","05000800","04500850"]' } }
    expect(pointsOf(boat)).toContain('04500850')
    const marked = markTargets({ ...mission, instructions: [boat] }, wantedTargets('seal', mission, [item({ missionType: 'river-interdiction', targetKind: 'boats' })]))
    expect(marked.instructions[0]!.leadTarget).toBe(7)
  })

  it('writes only settings each system has, and nothing the mission check refuses', () => {
    for (const profileId of ['sog', 'seal'] as ProfileId[]) {
      const faction = profileId === 'seal' ? 'vc' : 'nva'
      const assets = startingCampaignAssets(profileId === 'seal' ? 'vc' : 'nva_vc')
      for (const type of getGuidance(profileId).missionTypes)
        for (const target of type.targets ?? [])
          for (const system of target.systems) {
            const what = `${profileId} ${type.id} ${target.kind} ${system}`
            const plain = newInstruction(system, emptyMission(1, MAP), assets, faction)
            expect(plain, what).toBeDefined()
            const done = withRecipe({ ...plain!, grid: '0450 0850' }, target)
            const keys = new Set(systemFor('instruction', system)!.settings.map((s) => s.key))
            for (const key of Object.keys(done.overrides)) expect(keys.has(key), `${what}: ${key}`).toBe(true)
            if (target.documents?.on === 'leader') expect(done.overrides.intelItems, what).toEqual(target.documents.items)
            if (target.documents?.on === 'cargo') expect(done.overrides.cargoItems, what).toEqual(target.documents.items)
            const ctx = { campaign: { id: 'c', maps: [MAP] }, assets }
            const errors = (m: MissionInstruction) => checkImport({ ...emptyMission(1, MAP), instructions: [m] }, ctx).filter((i) => i.level === 'error').map((i) => i.message)
            expect(errors(done), what).toEqual(errors({ ...plain!, grid: '0450 0850' }))
          }
    }
  })

  it('tells the planner the kind, only systems it may draft, the task and where, never more', () => {
    const told = targetForPlanner('seal', item({}), draftableFor('seal').map((s) => s.id))!
    expect(told).toMatchObject({ kind: expect.any(String), buildItWith: ['footPatrol'], placeIt: expect.stringMatching(/1 km square/) })
    expect(JSON.stringify(told)).not.toContain('rw_inv_ledger')
    expect(JSON.stringify(told)).not.toContain('judges')
  })

  it('builds every recipe from systems the planner may draft in its profile', () => {
    for (const profileId of ['sog', 'seal'] as ProfileId[]) {
      const draftable = draftableFor(profileId).map((s) => s.id)
      for (const type of getGuidance(profileId).missionTypes)
        for (const target of type.targets ?? []) for (const system of target.systems) expect(draftable, `${profileId} ${type.id} ${target.kind}`).toContain(system)
    }
  })
})

describe('the lead’s target in a campaign', { timeout: 30_000 }, () => {
  let dir: string
  let maps: MapStore
  let campaigns: CampaignStore
  let missions: MissionService
  let service: AiService
  let id: string
  let calls: AiCall[]
  let plans: string[]
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 16, 12, minute))

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-lead-target-'))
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
    const world = new WorldStore(campaigns)
    missions = new MissionService(campaigns, world, maps, missionIo(join(base, 'snapshots')))
    id = campaigns.create({ name: 'Target', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    expect(missions.setFolder(id, MAP, folder)).toMatchObject({ ok: true })
    calls = []
    plans = []
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call): Promise<AiReply> => {
        calls.push(call)
        const text = plans.shift()
        if (text === undefined) throw new Error('No recorded plan left.')
        return { text, model: 'claude-opus-5-5', usage: { inputTokens: 1000, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
      }
    }
    service = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
    new BriefingStore(campaigns).addMission(id, { kind: 'leads', cycle: 1, missionType: 'raid', targetKind: 'site', target: 'The depot by the canal', grid: '0450 0850', summary: 's', status: 'accepted', createdAt: '', updatedAt: '' })
  })

  const leadId = () => new BriefingStore(campaigns).get(id).missions[0]!.id
  const place = (type: string, grid: string): MissionInstruction => {
    const mission = missions.view(id)!.mission
    return { ...newInstruction(type, mission, campaigns.assets(id)!, 'vc')!, label: type, grid }
  }
  const plan = (system: string, grid: string) =>
    JSON.stringify({ title: 'Raid', concept: 'c', instructions: [{ system, name: `The ${system}`, grid, targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'r' }] })

  it('marks a target placed by hand, warns while there is none, and counts it for players', () => {
    const mission = missions.view(id)!.mission
    const away = missions.saveDraft(id, { ...mission, instructions: [place('destroy', '0900 0200')] })
    expect(away).toMatchObject({ ok: true, targetsMissing: 1 })
    if (away.ok) expect(away.issues).toContainEqual({ level: 'warning', message: expect.stringMatching(/The depot by the canal/) })
    const near = missions.saveDraft(id, { ...mission, instructions: [place('destroy', '0900 0200'), place('destroy', '0455 0845')] })
    expect(near.ok && near.targetsMissing).toBeFalsy()
    const saved = missions.view(id)!.mission
    expect(saved.instructions.find((i) => i.leadTarget === leadId())?.grid.replace(/\s/g, '')).toBe('04550845')
    expect(missions.view(id)!.issues.some((i) => /The depot by the canal/.test(i.message))).toBe(false)
  })

  it('keeps the mark over the next day and asks for none then', () => {
    const mission = missions.view(id)!.mission
    expect(missions.saveDraft(id, { ...mission, instructions: [place('destroy', '0455 0845')] })).toMatchObject({ ok: true })
    expect(missions.issue(id, at(1))).toMatchObject({ ok: true })
    const header = `["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",1],["formatVersion",1]]]`
    expect(missions.acceptExport(id, `[${header},["results",[]]]`, at(2))).toMatchObject({ ok: true })
    expect(missions.remainOvernight(id, { people: [], hours: 12 }, at(3))).toMatchObject({ ok: true })
    const day2 = missions.view(id)!
    expect(day2.mission.instructions[0]!.leadTarget).toBe(leadId())
    expect(day2.targetsMissing).toBeUndefined()
  })

  it('marks a party and a boat route the planner placed, after the app has placed them', async () => {
    const tools = new MapTools(maps)
    const routeTypes = systemFor('instruction', 'footPatrol')!.settings.find((s) => s.key === 'routeTypes')!.default as string[]
    const trail = tools.nearRoad(MAP, [4500, 8500], roadKindsOf(routeTypes), 1000)!
    const water = tools.edgeWater(MAP, [4500, 5500])!
    const onWater: Point = water.path[Math.floor(water.path.length / 2)]!
    const briefing = new BriefingStore(campaigns)
    briefing.updateMission(id, leadId(), { status: 'cancelled', updatedAt: '' })
    briefing.addMission(id, { kind: 'leads', cycle: 1, missionType: 'ambush', targetKind: 'party', target: 'The tax party', grid: gridOf(trail.pos), summary: 's', status: 'accepted', createdAt: '', updatedAt: '' })
    plans.push(plan('footPatrol', gridOf(trail.pos)))
    expect(await service.draftMission(id, at(1))).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
    const party = missions.view(id)!.mission.instructions.find((i) => i.leadTarget !== undefined)!
    expect(party.type).toBe('footPatrol')
    expect(party.overrides).toMatchObject({ intelChance: 100, intelItems: ['rw_inv_ledger'], intelCarriers: [(party.overrides.unitClassnames as string[])[0]] })

    const ambush = new BriefingStore(campaigns).get(id).missions.find((m) => m.missionType === 'ambush')!
    briefing.updateMission(id, ambush.id, { status: 'cancelled', updatedAt: '' })
    briefing.addMission(id, { kind: 'leads', cycle: 1, missionType: 'river-interdiction', targetKind: 'boats', target: 'The night boats', grid: gridOf(onWater), summary: 's', status: 'accepted', createdAt: '', updatedAt: '' })
    const way = water.path.filter((_, n) => n % 3 === 0).slice(0, 6).map(gridOf)
    plans.push(JSON.stringify({ title: 'Boats', concept: 'c', instructions: [{ system: 'boatRoute', name: 'The boats', grid: gridOf(onWater), targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'r', startGrid: '', endGrid: '', waypoints: way, haltAt: [] }] }))
    calls = []
    expect(await service.draftMission(id, at(2))).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
    const boats = missions.view(id)!.mission.instructions.find((i) => i.type === 'boatRoute')!
    expect(boats.leadTarget).toBeDefined()
    expect(boats.overrides).toMatchObject({ repeat: false, cargoItems: ['rw_inv_ledger'] })
    expect(missions.view(id)!.targetsMissing).toBeUndefined()
  })

  it('plans once more when the first plan misses the target, and no more', async () => {
    plans.push(plan('destroy', '0900 0200'), plan('destroy', '0455 0845'))
    const done = await service.draftMission(id, at(1))
    expect(done).toMatchObject({ ok: true, message: expect.stringMatching(/planned once more/) })
    expect(calls).toHaveLength(2)
    expect(calls[0]!.request.user).toContain('"whatItIsAbout"')
    expect(calls[0]!.request.user).not.toContain('yourFirstPlanMissed')
    expect(calls[1]!.request.user).toContain('yourFirstPlanMissed')
    expect(missions.view(id)!.targetsMissing).toBeUndefined()

    calls = []
    plans.push(plan('destroy', '0900 0200'), plan('destroy', '0900 0200'))
    const again = await service.draftMission(id, at(2))
    expect(again).toMatchObject({ ok: true, message: expect.stringMatching(/the first is kept.*still does not hold/) })
    expect(calls).toHaveLength(2)
    expect(missions.view(id)!.targetsMissing).toBe(1)
  })

  it('tells the planner asked again why the app left out what it placed for the target', async () => {
    // E2E 22 December 2026: a road watch's only traffic, a Logistics Route, was left out for a carry leg too long, and
    // the second plan was never told so.
    const briefing = new BriefingStore(campaigns)
    briefing.updateMission(id, leadId(), { status: 'cancelled', updatedAt: '' })
    briefing.addMission(id, { kind: 'leads', cycle: 1, missionType: 'pow-snatch', targetKind: 'anySoldier', target: 'A porter from the night file', grid: '0450 0850', summary: 's', status: 'accepted', createdAt: '', updatedAt: '' })
    const line = JSON.stringify({ title: 'Snatch', concept: 'c', instructions: [{ system: 'logisticsRoute', name: 'The night file', grid: '0450 0850', targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'r', stages: [{ type: 'carry', from: 'edge', to: 'edge', grid: '', waypoints: [], composition: '', waitSeconds: 0 }] }, { system: 'footPatrol', name: 'A patrol far off', grid: '0900 0200', targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'r' }] })
    plans.push(line, line)
    expect(await service.draftMission(id, at(1))).toMatchObject({ ok: true })
    expect(calls).toHaveLength(2)
    expect(calls[0]!.request.user).not.toContain('left it out of the plan')
    expect(calls[1]!.request.user).toMatch(/You placed “The night file” for it, but the app left it out of the plan, because its supply line will not run: it must start with a boat or truck leg from the map edge/)
  })

  it('keeps the first plan when the second call fails, and never asks again over an empty plan', async () => {
    plans.push(plan('destroy', '0900 0200'))
    expect(await service.draftMission(id, at(1))).toMatchObject({ ok: true, message: expect.stringMatching(/the first is kept/) })
    expect(calls).toHaveLength(2)
    expect(missions.view(id)!.mission.instructions.filter((i) => !i.background)).toHaveLength(1)

    calls = []
    plans.push(JSON.stringify({ title: 'Nothing', concept: 'c', instructions: [] }))
    await service.draftMission(id, at(2))
    expect(calls).toHaveLength(1)
  })
})
