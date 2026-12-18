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
import { checkProposal, type ProposedChange } from '../src/shared/aiJobs'
import { advanceWorldRequest, findOpportunitiesRequest, matchNewBasis, newBasisOf, opforTurnRequest, readOpforTurn, readOpportunities, toItem, toReport, type OpforReply, type WorldInput } from '../src/shared/aiWorld'
import { prepareMission } from '../src/shared/runThrough'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { getGuidance } from '../src/shared/guidance'
import { advanceGameTime, hoursBetween } from '../src/shared/mission'
import { getProfile } from '../src/shared/profiles'
import { applyChange, defaultTheater, emptyWorldData, type Change, type WorldData } from '../src/shared/world'

const campaign = { name: 'Rhino', maps: ['rtbf_oscar_eight'], cycle: 1 }
const now = new Date('2026-11-20T12:00:00Z')
const blank: Omit<ProposedChange, 'action' | 'reason'> = { entityId: null, name: null, kind: null, areaId: null, grid: null, description: null, status: null, strength: null, number: null, resultId: null, side: null, belief: null, beliefStatus: null, source: null }

// A small world with something on each side and a secret on each side.
function world(): WorldData {
  const changes: Change[] = [
    { op: 'create', table: 'area', values: { name: 'Target Area Hotel-9', theater: 1, map: 'rtbf_oscar_eight' } },
    { op: 'create', table: 'entity', values: { name: 'K-25 trail patrol', kind: 'force', side: 'opfor', theater: 1, area: 1, grid: '10910805', status: 'damaged', strength: 'light', number: 3 } },
    { op: 'create', table: 'entity', values: { name: 'FOB Kontum launch site', kind: 'base', side: 'blufor', theater: 1, map: 'rtbf_oscar_eight', grid: '17802038', status: 'active' } },
    { op: 'create', table: 'team', values: { name: 'RT Python', status: 'active' } },
    { op: 'create', table: 'person', values: { name: 'SFC Shriver', status: 'active', team: 1 } },
    { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'Enemy commandos were seen on the trail near 1089 0805.', status: 'reported', source: 'patrol report' } },
    { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'Covey reports cooking smoke north of the river bend.', status: 'reported', source: 'Covey' } }
  ]
  return changes.reduce((data, change) => applyChange(data, campaign, change, { actor: 'human' }, now).data, defaultTheater(emptyWorldData(), campaign, now)!.data)
}
const input = (hours = 24): WorldInput => ({ campaign: { name: 'Rhino', cycle: 1, gameTime: '1964-01-25T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, hours, assets: startingCampaignAssets('nva'), state: world().state })

describe('the game clock', () => {
  it('measures whole hours between two game times', () => {
    expect(hoursBetween('1964-01-24T06:00', '1964-01-25T06:00')).toBe(24)
    expect(hoursBetween('1964-01-24T06:00', advanceGameTime('1964-01-24T06:00', 60))).toBe(60)
    expect(hoursBetween('1964-01-25T06:00', '1964-01-24T06:00')).toBe(0)
    expect(hoursBetween('', '1964-01-24T06:00')).toBe(0)
  })
})

describe('what each role is shown', () => {
  it('the enemy commander is given only the enemy’s own forces and beliefs', () => {
    const request = opforTurnRequest(input())
    expect(request.job).toBe('opforTurn')
    expect(request.tools).toBeUndefined()
    expect(request.user).toContain('K-25 trail patrol')
    expect(request.user).toContain('Enemy commandos were seen on the trail')
    expect(request.user).toContain('Target Area Hotel-9')
    // Nothing of the players' side: not their base, their team, their people or what they believe.
    for (const secret of ['FOB Kontum', '17802038', 'RT Python', 'Shriver', 'Covey', 'cooking smoke', 'MACV-SOG', 'Rhino']) expect(request.user, secret).not.toContain(secret)
    expect(request.system).toContain('You know only what you are given')
  })

  it('the game master is given everything, the enemy’s intentions and the map tools', () => {
    const opfor: OpforReply = { assessment: 'They will come back.', intents: [{ entityId: 1, action: 'ambush', areaId: 1, nearGrid: '10890805', description: 'Lay an ambush on the trail.', reason: 'Commandos were seen there.' }] }
    const request = advanceWorldRequest(input(48), opfor)
    expect(request.job).toBe('advanceWorld')
    expect(request.user).toContain('Advance the world by 48 hours.')
    expect(request.user).toContain('Lay an ambush on the trail.')
    expect(request.user).toContain('FOB Kontum launch site')
    expect(request.user).toContain('cooking smoke')
    expect(request.tools!.map((t) => t.name)).toEqual(['map_overview', 'look_at', 'flat_ground', 'route'])
    expect(request.system).toContain('one band for each full day')
  })

  it('offers no mission type the enemy cannot be given for (a prisoner snatch where the enemy fields no party to take a man from)', () => {
    const types = (assets: WorldInput['assets']) => {
      const request = findOpportunitiesRequest({ ...input(0), assets, guidance: getGuidance('seal'), briefer: getProfile('seal').briefer, reports: [], items: [], room: 1 })
      const view = JSON.parse(request.user.replace(/^[^{]*/, ''))
      const schema = request.schema as { properties: { items: { items: { properties: { missionType: { enum: string[] } } } } } }
      expect(schema.properties.items.items.properties.missionType.enum).toEqual(view.missionTypes.map((t: { id: string }) => t.id))
      expect(request.user).not.toContain('needsSystems')
      return view.missionTypes.map((t: { id: string }) => t.id)
    }
    // A prisoner snatch takes any enemy soldier alive (the user, 2026-12-04): the NVA's patrols will do.
    expect(types(startingCampaignAssets('nva'))).toContain('pow-snatch')
    expect(types(startingCampaignAssets('vc'))).toContain('pow-snatch')
    // A patrol has no lead behind it, so it is never offered as one.
    expect(types(startingCampaignAssets('vc'))).not.toContain('patrol')
    const noParties = (assets: WorldInput['assets']) => assets!.map((f) => ({ ...f, unusedSystems: [...f.unusedSystems, 'footPatrol', 'areaPatrol', 'logisticsRoute', 'hvt'] }))
    expect(types(noParties(startingCampaignAssets('nva')))).not.toContain('pow-snatch')
    expect(types(noParties([...startingCampaignAssets('nva'), ...startingCampaignAssets('vc')]))).not.toContain('pow-snatch')
  })

  it('the briefing staff are told what the players have, what is true, and how much room there is', () => {
    const followUp = findOpportunitiesRequest({ ...input(0), guidance: getGuidance('sog'), briefer: getProfile('sog').briefer, reports: [], items: [], room: 1, unfinished: { cycle: 1, unfinished: ['Find and photograph the target at 12510461: partly done (1 of 2).'] } })
    expect(followUp.user).toContain('"unfinishedFromTheLastMission"')
    expect(followUp.user).toContain('partly done (1 of 2)')
    expect(followUp.system).toContain('Make your first lead or tasking the follow-up')
    // Leads follow what the unit knows: the truth never holds back the next step of the team's own intel.
    expect(followUp.system).toContain('What the unit knows, not what is true.')
    const request = findOpportunitiesRequest({ ...input(0), guidance: getGuidance('sog'), briefer: getProfile('sog').briefer, reports: [], items: [], room: 1 })
    expect(request.user).not.toContain('unfinishedFromTheLastMission')
    expect(request.job).toBe('findOpportunities')
    // A lead stale at the lead cycle is shown as stale, so the staff do not take the team to have it still.
    const lead = (target: string, expiresCycle: number) => ({ id: expiresCycle, kind: 'leads' as const, cycle: 0, missionType: 'raid', target, summary: 'x', expiresCycle, status: 'open' as const, createdAt: '', updatedAt: '' })
    const leads = JSON.parse(findOpportunitiesRequest({ ...input(0), guidance: getGuidance('seal'), briefer: getProfile('seal').briefer, reports: [], items: [lead('Old', 2), lead('Fresh', 4)], room: 3, leadCycle: 3 }).user.replace(/^[^{]*/, ''))
    expect(leads.whatThePlayersAlreadyHave.leads).toEqual([
      { id: 2, cycle: 0, type: 'raid', target: 'Old', status: 'stale: expired untaken, no longer on offer' },
      { id: 4, cycle: 0, type: 'raid', target: 'Fresh', status: 'open', openUntilCycle: 4 }
    ])
    expect(request.user).toContain('"taskings": 1')
    expect(request.user).toContain('cooking smoke')
    expect(request.user).toContain('K-25 trail patrol')
    expect(request.system).toContain('Never state the true world outright')
    const schema = request.schema as { properties: { reports: { items: { properties: { source: { enum: string[] } } } }; items: { items: { properties: { missionType: { enum: string[] } } } } } }
    expect(schema.properties.reports.items.properties.source.enum).toContain('covey')
    expect(schema.properties.items.items.properties.missionType.enum).toContain('wiretap')
  })

  it('on joined maps each report and lead names its map (overnight 2026-11-28: Thanh Thoi leads filed on Nhuan Phu Tan)', () => {
    const maps = ['rtbf_thanh_thoi', 'rtbf_nhuan_phu_tan']
    const request = findOpportunitiesRequest({ ...input(0), guidance: getGuidance('seal'), briefer: getProfile('seal').briefer, reports: [], items: [], room: 1, maps, nextMissionMap: 'rtbf_nhuan_phu_tan' })
    const schema = request.schema as { properties: Record<'reports' | 'items', { items: { required: string[]; properties: { map: { enum: string[] } } } }> }
    for (const part of ['reports', 'items'] as const) {
      expect(schema.properties[part].items.required).toContain('map')
      expect(schema.properties[part].items.properties.map.enum).toEqual(maps)
    }
    expect(JSON.parse(request.user.replace(/^[^{]*/, '')).theTeamsNextMission).toEqual({ map: 'rtbf_nhuan_phu_tan' })
    expect(request.system).toContain('theTeamsNextMission')
    // The map named is kept; one that is not the campaign's falls back to the mission's map.
    const item = { missionType: 'raid', target: 'x', grid: '06500540', summary: 's', basedOn: [], reason: 'r' }
    expect(toItem({ ...item, map: 'rtbf_thanh_thoi' }, 'rtbf_nhuan_phu_tan', maps).map).toBe('rtbf_thanh_thoi')
    expect(toItem({ ...item, map: 'rtbf_tien_giang' }, 'rtbf_nhuan_phu_tan', maps).map).toBe('rtbf_nhuan_phu_tan')
    expect(toReport({ source: 'agent-net', reliability: 'C', credibility: 3, map: 'rtbf_thanh_thoi', grid: '06000345', subject: 's', body: 'b', reason: 'r' }, 'rtbf_nhuan_phu_tan', maps).map).toBe('rtbf_thanh_thoi')
    // A campaign on one map is asked nothing new.
    const single = findOpportunitiesRequest({ ...input(0), guidance: getGuidance('seal'), briefer: getProfile('seal').briefer, reports: [], items: [], room: 1 })
    expect(JSON.stringify(single.schema)).not.toContain('"map"')
    expect(single.user).not.toContain('theTeamsNextMission')
  })

  it('reads only answers of the shape asked for', () => {
    expect(readOpforTurn('{"assessment":"Quiet.","intents":[]}')).toEqual({ assessment: 'Quiet.', intents: [] })
    expect(readOpforTurn('{"assessment":"x","intents":[{"action":"move"}]}')).toBeUndefined()
    expect(readOpforTurn('Orders follow')).toBeUndefined()
    expect(readOpportunities('{"reports":[],"items":[]}')).toEqual({ reports: [], items: [] })
    expect(readOpportunities('{"reports":[{"subject":"x"}],"items":[]}')).toBeUndefined()
  })

  it('shows the staff the newest reports by ref, and ties a lead only to reports it was shown', () => {
    const held = Array.from({ length: 14 }, (_, i) => ({ id: 14 - i, cycle: 1, source: 'pru', reliability: 'B' as const, credibility: 2 as const, subject: `Report ${14 - i}`, body: 'b', createdAt: '', gameTime: '1968-03-01T06:00' }))
    const lead = { id: 1, kind: 'leads' as const, cycle: 1, missionType: 'raid', target: 'x', summary: 's', basis: [14], status: 'open' as const, createdAt: '', updatedAt: '' }
    const view = JSON.parse(findOpportunitiesRequest({ ...input(0), guidance: getGuidance('seal'), briefer: getProfile('seal').briefer, reports: [...held].reverse(), items: [lead], room: 3, wantChoice: { live: 1, wanted: 1 } }).user.replace(/^[^{]*/, ''))
    // The twelve newest, whatever order they came in, each with its ref and when it was filed.
    expect(view.whatThePlayersAlreadyHave.recentReports.map((r: { ref: string }) => r.ref)).toEqual(held.slice(0, 12).map((r) => `R${r.id}`))
    expect(view.whatThePlayersAlreadyHave.recentReports[0]).toMatchObject({ filed: '1968-03-01T06:00' })
    expect(view.whatThePlayersAlreadyHave.leads[0].restsOn).toEqual(['R14'])
    expect(view.theTeamWantsAChoice).toEqual({ liveLeadsOnTheNextMissionsMap: 1, offerAtLeast: 1 })
    // R1 was not shown (too old), so it is dropped; N1 is the first report of the same answer.
    const item = { missionType: 'raid', target: 'x', grid: null, summary: 's', basedOn: ['R14', ' r13 ', 'R1', 'N1', 'N5', 'nonsense'], reason: 'r' }
    expect(toItem(item, 'rtbf_tien_giang', [], held).basis).toEqual([14, 13])
    const reports = [{ source: 'pru', reliability: 'B', credibility: 2, grid: null, subject: ' Courier seen ', body: 'At the ferry.', reason: 'r' }]
    expect(newBasisOf(item, reports)).toEqual([{ subject: 'Courier seen', body: 'At the ferry.' }])
    expect(matchNewBasis(newBasisOf(item, reports), [{ ...held[0]!, id: 20, subject: 'Courier seen', body: 'At the ferry.' }])).toEqual([20])
    expect(matchNewBasis(newBasisOf(item, reports), held)).toEqual([])
  })
})

describe('checking a world advance', () => {
  const data = world()
  const check = (proposed: Partial<ProposedChange>, hours: number) => checkProposal({ ...blank, action: 'update_entity', entityId: 1, reason: 'r', ...proposed }, data, campaign, 'rtbf_oscar_eight', [], hours)

  it('lets an entity move to a new grid and area', () => {
    expect(check({ grid: '1160 0812', areaId: 1 }, 24)).toMatchObject({ change: { op: 'update', values: { grid: '1160 0812', area: 1 } } })
    expect(check({ grid: '1160 0812', areaId: 1 }, 24).problem).toBeUndefined()
    expect(check({ areaId: 9 }, 24).problem).toBe('Area: that area does not exist.')
  })

  it('keeps the place a proposed belief is about', () => {
    const at = checkProposal({ ...blank, action: 'add_belief', side: 'blufor', belief: 'Trucks under the canopy.', beliefStatus: 'reported', source: 'team debrief', grid: '1160 0812', reason: 'r' }, data, campaign, 'rtbf_oscar_eight')
    expect(at.problem).toBeUndefined()
    expect(at.change).toMatchObject({ op: 'create', table: 'knowledge', values: { side: 'blufor', grid: '1160 0812', map: 'rtbf_oscar_eight' } })
    const nowhere = checkProposal({ ...blank, action: 'add_belief', side: 'opfor', belief: 'They use helicopters.', reason: 'r' }, data, campaign, 'rtbf_oscar_eight')
    expect((nowhere.change as { values: Record<string, unknown> }).values).not.toHaveProperty('grid')
    expect((nowhere.change as { values: Record<string, unknown> }).values).not.toHaveProperty('map')
  })

  it('holds strength to one band a day', () => {
    expect(check({ strength: 'moderate' }, 24).problem).toBeUndefined()
    expect(check({ strength: 'heavy' }, 24).problem).toBe('It moves strength 2 bands in 24 hours; one band a day is the most.')
    expect(check({ strength: 'heavy' }, 48).problem).toBeUndefined()
    expect(check({ strength: 'none' }, 6).problem).toBeUndefined()
    // A results evaluation covers no span of time, so the rule does not apply there.
    expect(checkProposal({ ...blank, action: 'update_entity', entityId: 1, strength: 'heavy', reason: 'r' }, data, campaign, 'rtbf_oscar_eight').problem).toBeUndefined()
  })
})

describe('the living world, run by the AI service', () => {
  let dir: string
  let maps: MapStore
  let campaigns: CampaignStore
  let worldStore: WorldStore
  let missions: MissionService
  let service: AiService
  let id: string
  let calls: AiCall[]
  let answers: Record<string, (call: AiCall) => string>
  const usage = { inputTokens: 5_000, outputTokens: 1_000, cacheReadTokens: 0, cacheWriteTokens: 0 }
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 20, 12, minute))

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-living-'))
    maps = new MapStore(join(dir, 'maps'))
    await seedBundledMaps(maps, join(__dirname, '..', 'resources', 'maps'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  beforeEach(() => {
    const base = mkdtempSync(join(dir, 'run-'))
    campaigns = new CampaignStore(join(base, 'campaigns'))
    worldStore = new WorldStore(campaigns)
    missions = new MissionService(campaigns, worldStore, maps, missionIo(join(base, 'snapshots')))
    id = campaigns.create({ name: 'Rhino', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] }).id
    worldStore.apply(id, { op: 'create', table: 'entity', values: { name: 'K-25 trail patrol', kind: 'force', side: 'opfor', theater: 1, map: 'rtbf_oscar_eight', grid: '10910805', status: 'damaged', strength: 'light', number: 3 } }, { actor: 'human' })
    worldStore.apply(id, { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'Enemy commandos were seen on the trail near 1089 0805.', status: 'reported' } }, { actor: 'human' })

    calls = []
    answers = {
      opforTurn: () => JSON.stringify({ assessment: 'The Americans will return to the trail.', intents: [{ entityId: 1, action: 'ambush', areaId: null, nearGrid: '10890805', description: 'Move east and lay an ambush.', reason: 'Commandos were seen there.' }] }),
      advanceWorld: (call) => {
        call.runTool!('look_at', { grid: '11600812' })
        return JSON.stringify({
          summary: 'The patrol moved east along the trail and was brought back up to strength.',
          changes: [
            { ...blank, action: 'update_entity', entityId: 1, grid: '11600812', status: 'active', strength: 'moderate', reason: 'The commander ordered an ambush east of the contact.' },
            { ...blank, action: 'update_entity', entityId: 1, strength: 'heavy', reason: 'Too far in a day.' }
          ]
        })
      },
      findOpportunities: () =>
        JSON.stringify({
          reports: [{ source: 'covey', reliability: 'B', credibility: 3, grid: '11600812', subject: 'Movement on the trail', body: 'Covey saw fresh tracks east of the river.', reason: 'The patrol moved there; the count is a guess.' }],
          items: [
            { missionType: 'area-recon', target: 'Trail east of the river', grid: '11600812', summary: 'Confirm the movement Covey reported.', basedOn: ['N1'], reason: 'Rests on the Covey report.' },
            { missionType: 'wiretap', target: 'Trail junction', grid: null, summary: 'Tap the line.', basedOn: ['R99'], reason: 'A second one.' }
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

  it('keeps the enemy commander’s own record and hands it back on its next turn, and only to it', async () => {
    answers.opforTurn = () => JSON.stringify({ assessment: 'The Americans will return to the trail.', standingPlan: 'Bleed them on the trail, then move the cache north.', intents: [{ entityId: 1, action: 'ambush', areaId: null, nearGrid: '10890805', description: 'Move east and lay an ambush.', reason: 'Commandos were seen there.' }] })
    expect(await service.advanceWorld(id, at(1))).toMatchObject({ ok: true })
    // The first turn has no record to be handed, and the game master is told the plan.
    expect(calls[0]!.request.user).not.toContain('yourOwnRecord')
    expect(calls[1]!.request.user).toContain('Bleed them on the trail')
    const record = service.campaignRecord(id)!
    expect(record.enemyPlan).toMatchObject({ kind: 'plan', view: 'opfor', text: 'Bleed them on the trail, then move the cache north.' })
    expect(record.enemyTurns).toMatchObject([{ kind: 'turn', view: 'opfor', text: 'The Americans will return to the trail.\n\n- Move east and lay an ambush.' }])
    // It is the enemy's, so the players' journal has none of it.
    expect(JSON.stringify(service.journal(id))).not.toContain('Bleed them')

    // A day later comes the next turn: the commander gets its own words back, and nothing else new.
    service.settle(id, at(2))
    campaigns.withDb(id, (db) => db.prepare("UPDATE campaign SET cycle = 1, game_time = '1968-06-02T06:00'").run())
    expect(await service.advanceWorld(id, at(3))).toMatchObject({ ok: true })
    const second = calls.filter((c) => c.request.job === 'opforTurn')[1]!.request
    expect(second.user).toContain('yourOwnRecord')
    expect(second.user).toContain('Bleed them on the trail, then move the cache north.')
    expect(second.user).toContain('The Americans will return to the trail.')
    expect(second.user).not.toContain('MACV-SOG')
    expect(second.user).not.toContain('theCampaignSoFar')
    expect(second.system).toContain('yourOwnRecord')
    // One plan is kept current; each turn is kept.
    expect(service.campaignRecord(id)!.enemyPlan).toBeDefined()
  })

  it('gives the enemy commander the orders from higher only once the game master writes them (the user, 2026-12-04: optional, off by default)', async () => {
    // None by default: neither the commander nor the game master is told of any.
    expect(service.campaignRecord(id)!.enemyOrders).toBeUndefined()
    expect(await service.advanceWorld(id, at(1))).toMatchObject({ ok: true })
    expect(calls[0]!.request.user).not.toContain('yourOrdersFromHigher')
    expect(calls[1]!.request.user).not.toContain('theEnemysOrdersFromHigher')

    expect(service.setEnemyOrders(id, '  Keep the trail open until the rains.  ')).toEqual({ ok: true })
    expect(service.campaignRecord(id)!.enemyOrders).toBe('Keep the trail open until the rains.')
    service.settle(id, at(2))
    campaigns.withDb(id, (db) => db.prepare("UPDATE campaign SET cycle = 1, game_time = '1968-06-02T06:00'").run())
    expect(await service.advanceWorld(id, at(3))).toMatchObject({ ok: true })
    const turn = calls.filter((c) => c.request.job === 'opforTurn')[1]!.request
    expect(turn.user).toContain('"yourOrdersFromHigher": "Keep the trail open until the rains."')
    expect(turn.system).toContain('yourOrdersFromHigher')
    expect(turn.user).not.toContain('MACV-SOG')
    const world = calls.filter((c) => c.request.job === 'advanceWorld')[1]!.request
    expect(world.user).toContain('"theEnemysOrdersFromHigher": "Keep the trail open until the rains."')
    expect(world.system).toContain('theEnemysOrdersFromHigher')
    // The enemy's orders never reach the players' journal.
    expect(JSON.stringify(service.journal(id))).not.toContain('until the rains')

    // Too long is refused; empty removes them.
    expect(service.setEnemyOrders(id, 'x'.repeat(2001))).toMatchObject({ ok: false })
    expect(service.setEnemyOrders(id, '')).toEqual({ ok: true })
    expect(service.campaignRecord(id)!.enemyOrders).toBeUndefined()
  })

  it('has no end by default; with an end date the game master is told it, the enemy never, and past it no mission is got (the user, 2026-12-04)', async () => {
    expect(missions.view(id)).not.toHaveProperty('endDate')
    expect(missions.setEndDate(id, '1968-13-40')).toMatchObject({ ok: false })
    expect(missions.setEndDate(id, '1968-06-01')).toMatchObject({ ok: true, endDate: '1968-06-01', tourOver: false })
    expect(await service.advanceWorld(id, at(1))).toMatchObject({ ok: true })
    expect(calls[0]!.request.user).not.toContain('1968-06-01')
    expect(calls[0]!.request.user).not.toContain('campaignEndsOn')
    expect(calls[1]!.request.user).toContain('"campaignEndsOn": "1968-06-01"')

    // The clock moves past the end: the player's flow refuses a new mission, and says why.
    campaigns.withDb(id, (db) => db.prepare("UPDATE campaign SET cycle = 1, game_time = '1968-06-02T06:00'").run())
    expect(missions.view(id)).toMatchObject({ endDate: '1968-06-01', tourOver: true })
    const api = { aiView: async () => ({ ...service.view(id)!, ready: true }), mission: async () => missions.view(id) } as unknown as Parameters<typeof prepareMission>[0]
    expect(await prepareMission(api, id, { briefer: 'Ops Officer', order: 'OPORD' }, () => {})).toMatchObject({ ok: false, message: 'The campaign ended on 1968-06-01. No new missions are given.' })
    expect(missions.setEndDate(id, '')).toMatchObject({ ok: true })
    expect(missions.view(id)).not.toHaveProperty('tourOver')
  })

  it('holds what the game master asked to decide, and goes on without it', async () => {
    expect(service.setAutonomy(id, { enemyMajor: 'hold' })).toMatchObject({ ok: true, autonomy: { enemyMajor: 'hold', enemyRoutine: 'auto' }, held: 0 })
    expect(await service.advanceWorld(id, at(1))).toMatchObject({ ok: true })
    // The patrol is brought up to strength: a reinforcement, so it waits. The other proposal the app refuses anyway.
    expect(service.settle(id, at(2))).toMatchObject({ ok: true, message: '0 applied, 1 set aside, 1 held for the game master.', held: 1 })
    expect(worldStore.state(id)!.entity[0]!.values).toMatchObject({ strength: 'light', grid: '10910805' })
    expect(service.view(id)!.proposals.filter((p) => p.status === 'pending')).toHaveLength(1)

    // The held change does not stop the next turn from being asked for.
    campaigns.withDb(id, (db) => db.prepare("UPDATE campaign SET cycle = 1, game_time = '1968-06-02T06:00'").run())
    answers.advanceWorld = () => JSON.stringify({ summary: 'The patrol shifted west.', changes: [{ ...blank, action: 'update_entity', entityId: 1, grid: '10700805', reason: 'Routine movement.' }] })
    expect(await service.advanceWorld(id, at(3))).toMatchObject({ ok: true })
    // Routine movement applies on its own; the reinforcement is still waiting.
    expect(service.settle(id, at(4))).toMatchObject({ ok: true, message: '1 applied, 1 held for the game master.', held: 1 })
    expect(worldStore.state(id)!.entity[0]!.values).toMatchObject({ strength: 'light', grid: '10700805' })

    // The game master decides it in the end, by hand.
    const waiting = service.view(id)!.proposals.find((p) => p.status === 'pending')!
    expect(service.decide(id, waiting.id, true, '', at(5))).toMatchObject({ ok: true, held: 0 })
    expect(worldStore.state(id)!.entity[0]!.values).toMatchObject({ strength: 'moderate' })
    // With nothing held, everything applies as it always did.
    expect(service.setAutonomy(id, {})).toMatchObject({ ok: true, autonomy: { enemyMajor: 'auto' } })
  })

  it('gives a job only its own theater, and moves each theater on by its own clock', async () => {
    const two = campaigns.create({ name: 'Two wars', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight', 'rtbf_tien_giang'] }).id
    const human = { actor: 'human' as const }
    worldStore.apply(two, { op: 'update', table: 'theater', id: 1, values: { name: 'Laos', maps: ['rtbf_oscar_eight'] } }, human)
    worldStore.apply(two, { op: 'create', table: 'theater', values: { name: 'Delta', status: 'active', maps: ['rtbf_tien_giang'] } }, human)
    worldStore.apply(two, { op: 'create', table: 'entity', values: { name: 'Way station nine', kind: 'camp', side: 'opfor', theater: 1, map: 'rtbf_oscar_eight', grid: '10910805', status: 'active' } }, human)
    worldStore.apply(two, { op: 'create', table: 'entity', values: { name: 'Canal tax post', kind: 'camp', side: 'opfor', theater: 2, map: 'rtbf_tien_giang', grid: '04520873', status: 'active' } }, human)
    answers.advanceWorld = () => JSON.stringify({ summary: 'Quiet.', changes: [] })

    // The mission in hand is on the first map, so the turn is Laos's.
    expect(await service.advanceWorld(two, at(1))).toMatchObject({ ok: true })
    for (const call of calls) {
      expect(call.request.user, call.request.job).toContain('Way station nine')
      expect(call.request.user, call.request.job).not.toContain('Canal tax post')
      expect(call.request.user, call.request.job).toContain('Laos')
    }
    expect(await service.advanceWorld(two, at(2))).toMatchObject({ ok: false, message: expect.stringContaining('No game time has passed') })

    // The next mission is in the Delta: its world has not been moved on, whatever happened in Laos.
    const mission = missions.view(two)!.mission
    expect(missions.saveDraft(two, { ...mission, map: 'rtbf_tien_giang' })).toMatchObject({ ok: true })
    calls.length = 0
    expect(await service.advanceWorld(two, at(3))).toMatchObject({ ok: true })
    for (const call of calls) {
      expect(call.request.user, call.request.job).toContain('Canal tax post')
      expect(call.request.user, call.request.job).not.toContain('Way station nine')
    }
    expect(calls[0]!.request.user).toContain('"yourTheater": "Delta"')

    // A campaign with one theater is given the whole world and no theater is named.
    calls.length = 0
    expect(await service.advanceWorld(id, at(4))).toMatchObject({ ok: true })
    expect(calls[0]!.request.user).not.toContain('yourTheater')
  })

  it('runs the enemy’s turn, then the world, and holds every change for approval', async () => {
    const result = await service.advanceWorld(id, at(1))
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining('proposed 2 changes for the 24 hours that passed (about $0.08)') })
    expect(calls.map((c) => c.request.job)).toEqual(['opforTurn', 'advanceWorld'])
    // The enemy commander's call has no tools and nothing of the players' side.
    expect(calls[0]!.request.tools).toBeUndefined()
    expect(calls[0]!.request.user).not.toContain('MACV-SOG')
    // The game master is told what the enemy decided.
    expect(calls[1]!.request.user).toContain('Move east and lay an ambush.')

    const view = service.view(id)!
    expect(view.runs.map((r) => [r.job, r.status])).toEqual([
      ['advanceWorld', 'ok'],
      ['opforTurn', 'ok']
    ])
    expect(view.runs[1]!.summary).toBe('The Americans will return to the trail.')
    expect(view.proposals.map((p) => [p.job, p.status, p.problem])).toEqual([
      ['advanceWorld', 'pending', ''],
      ['advanceWorld', 'pending', 'It moves strength 2 bands in 24 hours; one band a day is the most.']
    ])
    expect(worldStore.state(id)!.entity[0]!.values).toMatchObject({ grid: '10910805', status: 'damaged' })

    expect(service.decide(id, 1, true, '', at(2))).toMatchObject({ ok: true })
    expect(worldStore.state(id)!.entity[0]!.values).toMatchObject({ grid: '11600812', status: 'active', strength: 'moderate' })
    expect(worldStore.events(id).at(-1)).toMatchObject({ actor: 'llm', reason: 'The commander ordered an ambush east of the contact.' })
  })

  it('advances only when game time has passed, and not while changes are waiting', async () => {
    await service.advanceWorld(id, at(1))
    expect(await service.advanceWorld(id, at(2))).toEqual({ ok: false, message: 'Decide the 2 world changes already waiting before advancing again.' })
    service.decide(id, 1, false, '')
    service.decide(id, 2, false, '')
    expect(await service.advanceWorld(id, at(3))).toEqual({ ok: false, message: 'No game time has passed since the world was last advanced. Close a cycle first.' })
    expect(calls).toHaveLength(2)
  })

  it('stops after the enemy’s turn when that call fails, and says which step failed', async () => {
    answers.advanceWorld = () => 'not json'
    expect(await service.advanceWorld(id, at(1))).toMatchObject({ ok: false, message: expect.stringContaining("The enemy's turn was decided, but the world could not be advanced") })
    expect(service.view(id)!.proposals).toEqual([])
    // Nothing was recorded as advanced, so it can be tried again.
    answers.advanceWorld = () => '{"summary":"Quiet.","changes":[]}'
    expect(await service.advanceWorld(id, at(2))).toMatchObject({ ok: true, message: expect.stringContaining('nothing that changes in 24 hours') })
  })

  it('proposes reports and taskings, and an approved one appears on the briefing screens', async () => {
    const result = await service.findOpportunities(id, at(1))
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining('1 reports and 2 taskings') })
    const proposals = service.view(id)!.proposals
    expect(proposals.map((p) => [p.summary, p.problem])).toEqual([
      ['Intel report: Movement on the trail', ''],
      ['New tasking: Trail east of the river', ''],
      // A phone line to tap has to be somewhere (recipes.ts); and the Ops Officer gives one tasking at a time anyway.
      ['New tasking: Trail junction', 'A phone line needs a grid.']
    ])
    const briefing = new BriefingStore(campaigns)
    expect(briefing.get(id)).toEqual({ reports: [], missions: [] })

    expect(service.approveAll(id, at(2))).toMatchObject({ ok: true })
    const after = briefing.get(id)
    expect(after.reports).toMatchObject([{ source: 'covey', reliability: 'B', credibility: 3, grid: '11600812', map: 'rtbf_oscar_eight', subject: 'Movement on the trail' }])
    expect(after.missions).toMatchObject([{ kind: 'tasking', missionType: 'area-recon', target: 'Trail east of the river', status: 'open' }])
    // The tasking rests on the report proposed with it, now that the report is filed; the report is dated by the clock.
    expect(after.missions[0]!.basis).toEqual([after.reports[0]!.id])
    expect(after.reports[0]!.gameTime).toBe(missions.view(id)!.time)
    // The game master's reasons stay with the proposal; they are not part of what the players read.
    expect(JSON.stringify(after)).not.toContain('the count is a guess')
    expect(service.view(id)!.proposals.map((p) => p.status)).toEqual(['approved', 'approved', 'pending'])
  })

  it('asks once more when the team has nothing to work to and the answer offers none (overnight run 2026-12-02)', async () => {
    const full = answers.findOpportunities!
    const reportOnly = () => JSON.stringify({ ...JSON.parse(full({} as never)), items: [] })
    answers.findOpportunities = (call) => (call.request.user.includes('Answer again in full') ? full(call) : reportOnly())
    const result = await service.findOpportunities(id, at(1))
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining('1 reports and 2 taskings') })
    expect(calls).toHaveLength(2)
    expect(calls[0]!.request.user).toContain('"theTeamHasNothingToWorkTo": true')
    expect(service.view(id)!.proposals.map((p) => p.summary)).toContain('New tasking: Trail east of the river')

    // Without it the request says nothing of the kind.
    const plain = findOpportunitiesRequest({ ...input(0), guidance: getGuidance('sog'), briefer: getProfile('sog').briefer, reports: [], items: [], room: 1 })
    expect(plain.user).not.toContain('theTeamHasNothingToWorkTo')
    // A tasking is assigned, not chosen: the Ops Officer is never asked for a choice.
    expect(calls[0]!.request.user).not.toContain('theTeamWantsAChoice')
  })

  it('gives a SEAL team a choice of leads, asking once more when too few come', async () => {
    const seal = campaigns.create({ name: 'Reed', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    const lead = (target: string, basedOn: string[]) => ({ missionType: 'raid', target, grid: '04000400', summary: 'Hit it.', basedOn, reason: 'r' })
    const report = { source: 'pru', reliability: 'B', credibility: 2, grid: '04000400', subject: 'Tax collector', body: 'Sleeps at the hamlet.', reason: 'r' }
    answers.findOpportunities = (call) =>
      JSON.stringify(call.request.user.includes('fewer leads to choose from') ? { reports: [report], items: [lead('Hamlet', ['N1']), lead('Ferry', [])] } : { reports: [report], items: [lead('Hamlet', ['N1'])] })
    expect(missions.view(seal)!.choice).toEqual({ live: 0, selected: false, wanted: 2 })
    expect(await service.findOpportunities(seal, at(1))).toMatchObject({ ok: true, message: expect.stringContaining('2 leads') })
    expect(calls).toHaveLength(2)
    expect(calls[0]!.request.user).toContain('"offerAtLeast": 2')
    service.approveAll(seal, at(2))
    expect(missions.view(seal)!.choice).toEqual({ live: 2, selected: false, wanted: 0 })
    // Once the team selects one it is planned to that one alone, and no more are wanted.
    const briefing = new BriefingStore(campaigns)
    const hamlet = briefing.get(seal).missions.find((m) => m.target === 'Hamlet')!
    expect(hamlet.basis).toEqual([briefing.get(seal).reports[0]!.id])
    briefing.updateMission(seal, hamlet.id, { status: 'accepted', updatedAt: at(3).toISOString() })
    expect(missions.view(seal)!.choice).toEqual({ live: 1, selected: true, wanted: 0 })
  })

  it('keeps each lead to a target kind of its type that the map near its grid allows (mission recipes, step 2)', async () => {
    const seal = campaigns.create({ name: 'Reed', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    const lead = (missionType: string, target: string, grid: string | null, targetKind?: string) => ({ missionType, ...(targetKind !== undefined ? { targetKind } : {}), target, grid, summary: 'Go.', basedOn: [], reason: 'r' })
    answers.findOpportunities = () =>
      JSON.stringify({
        reports: [],
        items: [
          lead('raid', 'Hamlet chief', '04000400', 'A named man, taken alive'),
          lead('raid', 'Ferry', '04000400', 'boats'),
          // Recorded before kinds were asked for: a type with one kind takes it, one with several its first.
          lead('ambush', 'Trail party', '04000400'),
          lead('raid', 'Bunker', '05000500'),
          // The two squares in the east where no water reaches the map's edge, and a lead with no grid at all.
          lead('river-interdiction', 'Sampans', '09500350', 'boats'),
          lead('ambush', 'Somewhere', null, 'party')
        ]
      })
    await service.findOpportunities(seal, at(1))
    const proposals = service.view(seal)!.proposals
    expect(calls[0]!.request.user).toContain('"targetKinds"')
    expect(proposals.map((p) => [p.summary, p.problem])).toEqual([
      ['New lead: Hamlet chief', ''],
      ['New lead: Ferry', expect.stringContaining('A Raid lead can be about only: ')],
      ['New lead: Trail party', ''],
      ['New lead: Bunker', ''],
      ['New lead: Sampans', 'Boats on a waterway needs water near its grid that boats can reach from the map\'s edge, and none is within 1000 m.'],
      ['New lead: Somewhere', 'A party on the move needs a grid.']
    ])
    service.approveAll(seal, at(2))
    const kinds = Object.fromEntries(new BriefingStore(campaigns).get(seal).missions.map((m) => [m.target, m.targetKind]))
    expect(kinds).toEqual({ 'Hamlet chief': 'namedManAlive', 'Trail party': 'party', Bunker: 'site' })

    // A kind the enemy cannot be given now (no HVT fielded) is refused as itself, never taken for the raid's other kind.
    calls.length = 0
    const noHvt = campaigns.create({ name: 'No HVT', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    campaigns.setAssets(noHvt, campaigns.assets(noHvt)!.map((f) => ({ ...f, unusedSystems: [...f.unusedSystems, 'hvt'] })))
    answers.findOpportunities = () => JSON.stringify({ reports: [], items: [lead('raid', 'Hamlet chief', '04000400', 'namedManAlive')] })
    await service.findOpportunities(noHvt, at(1))
    expect(calls[0]!.request.user).not.toContain('namedManAlive')
    expect(service.view(noHvt)!.proposals.map((p) => p.problem)).toEqual(['A Raid lead can be about only: A target to destroy.'])

    // No trail within a kilometre (November Seven's south-west corner): no party walks there.
    calls.length = 0
    const dry = campaigns.create({ name: 'Dry', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_november_seven'] }).id
    answers.findOpportunities = () => JSON.stringify({ reports: [], items: [lead('ambush', 'Nowhere', '00500050', 'party')] })
    await service.findOpportunities(dry, at(1))
    expect(service.view(dry)!.proposals.map((p) => p.problem)).toEqual(['A party on the move needs a trail near its grid, and none is within 1000 m.'])
  })

  it('asks once more, saying why, when every tasking offered is set aside and the team has nothing to work to', async () => {
    const tasking = (grid: string | null) => ({ missionType: 'wiretap', targetKind: 'phoneLine', target: 'The line by the ford', grid, summary: 'Tap it.', basedOn: [], replaces: 0, reason: 'r' })
    answers.findOpportunities = (call) => JSON.stringify({ reports: [], items: [tasking(call.request.user.includes('could not be offered') ? '0470 0880' : null)] })
    await service.findOpportunities(id, at(1))
    expect(calls).toHaveLength(2)
    expect(calls[1]!.request.user).toContain('- The line by the ford: A phone line needs a grid.')
    expect(service.view(id)!.proposals.map((p) => [p.summary, p.problem])).toEqual([['New tasking: The line by the ford', '']])

    // A second answer no better than the first leaves the first standing.
    calls.length = 0
    const other = campaigns.create({ name: 'Other', profileId: 'sog', aggressorId: 'nva_vc', maps: ['rtbf_oscar_eight'] }).id
    answers.findOpportunities = () => JSON.stringify({ reports: [], items: [tasking(null)] })
    await service.findOpportunities(other, at(1))
    expect(calls).toHaveLength(2)
    expect(service.view(other)!.proposals.map((p) => p.problem)).toEqual(['A phone line needs a grid.'])
  })

  it('withdraws a lead when a newer one on the same target replaces it, and needs no room for it', async () => {
    const seal = campaigns.create({ name: 'Reed', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    const lead = (target: string, replaces: number) => ({ missionType: 'raid', target, grid: '04000400', summary: 'Hit it.', basedOn: ['N1'], replaces, reason: 'r' })
    const report = (subject: string) => ({ source: 'pru', reliability: 'B', credibility: 2, grid: '04000400', subject, body: 'Seen at the hamlet.', reason: 'r' })
    answers.findOpportunities = () => JSON.stringify({ reports: [report('Old sighting')], items: [lead('Hamlet', 0), lead('Ferry', 0)] })
    await service.findOpportunities(seal, at(1))
    service.approveAll(seal, at(2))
    const briefing = new BriefingStore(campaigns)
    const hamlet = briefing.get(seal).missions.find((m) => m.target === 'Hamlet')!
    // Fill the NILO's room to the limit, so only a replacement could get in.
    for (const t of ['A', 'B', 'C']) briefing.addMission(seal, { kind: 'leads', cycle: 0, missionType: 'raid', target: t, summary: 's', map: 'rtbf_tien_giang', grid: '09000900', expiresCycle: 5, status: 'open', createdAt: '', updatedAt: '' })
    expect(briefing.get(seal).missions.filter((m) => m.status === 'open')).toHaveLength(5)

    answers.findOpportunities = (call) => {
      expect(call.request.user).toContain(`"id": ${hamlet.id}`)
      return JSON.stringify({ reports: [report('Fresh sighting')], items: [lead('Hamlet, sharper', hamlet.id), lead('Elsewhere', 999)] })
    }
    await service.findOpportunities(seal, at(3))
    const proposals = service.view(seal)!.proposals.filter((p) => p.status === 'pending')
    expect(proposals.map((p) => [p.summary, p.problem])).toEqual([
      ['Intel report: Fresh sighting', ''],
      [`New lead: Hamlet, sharper (replaces #${hamlet.id})`, ''],
      // An id that is no open lead of the team's is ignored: this one needs room, and there is none.
      ['New lead: Elsewhere', 'The NILO already has 5 active leads (the guidance allows 5).']
    ])
    service.approveAll(seal, at(4))
    const after = briefing.get(seal).missions
    expect(after.find((m) => m.id === hamlet.id)).toMatchObject({ status: 'cancelled', response: 'Replaced by a newer lead on newer intel: Hamlet, sharper.' })
    expect(after.find((m) => m.target === 'Hamlet, sharper')).toMatchObject({ status: 'open', basis: [briefing.get(seal).reports.find((r) => r.subject === 'Fresh sighting')!.id] })
  })

  it('asks the NILO for a choice once per mission, so a short answer is not paid for again on every press', async () => {
    const seal = campaigns.create({ name: 'Reed', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    answers.findOpportunities = () => JSON.stringify({ reports: [], items: [{ missionType: 'raid', target: 'Hamlet', grid: '04000400', summary: 'Hit it.', basedOn: [], reason: 'r' }] })
    await service.findOpportunities(seal, at(1))
    // Asked, and asked once more for the choice; one lead came both times.
    expect(calls).toHaveLength(2)
    service.approveAll(seal, at(2))
    expect(missions.view(seal)!.choice).toEqual({ live: 1, selected: false, wanted: 0 })
  })
})
