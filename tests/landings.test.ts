import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AiCall, AiProvider, AiReply } from '../src/main/ai/provider'
import { AiService } from '../src/main/aiService'
import { seedBundledMaps } from '../src/main/mapLibrary'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import type { AiJob, CheckedProposal } from '../src/shared/aiJobs'
import { advanceWorldRequest, opforTurnRequest, type WorldInput } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { cleanAnswers, questionsFor } from '../src/shared/debrief'
import { landingsFrom, teamHabits, type Landing } from '../src/shared/habits'
import { enemyPositions, feintLines, guardFeints, judgeLandings, landingRows, noticeMetres } from '../src/shared/landings'
import numbers from '../src/shared/landings.json'
import { emptyMission, newInstruction, type Mission } from '../src/shared/mission'
import { RULES } from '../src/shared/rules'
import { readExport } from '../src/shared/rw2/exportDocument'
import { systemFor } from '../src/shared/rw2/registry'
import { defaultTheater, emptyWorldData, type WorldState } from '../src/shared/world'

// Feint landings (the user, 2026-12-21): the pilots land where nobody gets off, and the enemy believes what it saw.
// The app measures who noticed; the enemy side is never told a landing was false.
const MAP = 'rtbf_tien_giang'
const assets = startingCampaignAssets('nva_vc')
const landing = (use: Landing['use'], grid: string, time = '1200', method = 'UH-1', more: Partial<Landing> = {}): Landing => ({ use, method, grid, time, ...more })
const placed = (mission: Mission, type: string, label: string, grid: string, extra: Record<string, string> = {}) => {
  const made = { ...newInstruction(type, mission, assets, 'vc', 'localForce')!, label, grid, extra }
  mission.instructions.push(made)
  return made
}
const worldState = (): WorldState => defaultTheater(emptyWorldData(), { name: 'Rhino', maps: [MAP], cycle: 1 }, new Date('2026-12-21T12:00:00Z'))!.data.state
const entity = (state: WorldState, id: number, values: Record<string, unknown>) => state.entity.push({ id, values: { name: `Entity ${id}`, kind: 'force', side: 'opfor', map: MAP, status: 'active', ...values } } as never)

describe('who noticed a landing', () => {
  it('uses the distances of the author’s own rule, and systems RW_2 knows', () => {
    const rule = RULES.find((r) => r.id === 'aircraft-noticed')!.text
    expect(rule).toContain(`within ${numbers.nightMetres} metres of an enemy position at night`)
    expect(rule).toContain(`within ${numbers.dayMetres} metres by day`)
    for (const type of numbers.notPositions) expect(systemFor('instruction', type), type).toBeDefined()
  })

  it('800 m by day, 500 m at night, and 500 m when the time cannot be read', () => {
    expect(['1200', '0600', '1759', '0559', '1800', '2300', 'first light', 'at dusk', '', 'soon'].map(noticeMetres)).toEqual([800, 800, 800, 500, 500, 500, 500, 500, 500, 500])
    // 600 m from the camp: noticed at noon, not at midnight.
    const camp = [{ name: 'Camp', grid: '04520873' }]
    const seen = (time: string, grid = '05120873') => judgeLandings([landing('feint', grid, time)], [], 1, camp)[0]!.seenBy
    expect(seen('1200')).toEqual([{ name: 'Camp', metres: 600 }])
    expect(seen('0100')).toEqual([])
    expect(seen('')).toEqual([])
    expect(seen('0100', '05020873')).toEqual([{ name: 'Camp', metres: 500 }])
  })

  it('measures a real landing exactly as a feint, and leaves a boat or a walk in to the game master', () => {
    const camp = [{ name: 'Camp', grid: '04520873' }]
    const seen = (l: Landing) => judgeLandings([l], [], 1, camp)[0]!.seenBy
    expect(seen(landing('in', '04620873'))).toEqual(seen(landing('feint', '04620873')))
    expect(seen(landing('in', '04620873', '1200', 'boat'))).toBeUndefined()
    expect(seen(landing('in', '04620873', '1200', 'on foot'))).toBeUndefined()
    // No way in given: a feint is always an aircraft, a real one is not assumed to be.
    expect(seen(landing('in', '04620873', '1200', ''))).toBeUndefined()
    expect(seen(landing('feint', '04620873', '1200', ''))).toHaveLength(1)
    // A STABO rig is a helicopter, not a STAB boat.
    expect(seen(landing('out', '04620873', '1200', 'STABO rig'))).toHaveLength(1)
    expect(seen(landing('in', '04620873', '1200', 'helicopter to the boat'))).toHaveLength(1)
  })

  it('counts the enemy that stood there: not a zone, passing traffic, wreckage, or anyone who never appeared or did not live', () => {
    const mission = emptyMission(1, MAP)
    const camp = placed(mission, 'camp', 'Camp', '0452 0873')
    const patrol = placed(mission, 'footPatrol', 'Patrol', '0453 0873')
    const unmet = placed(mission, 'footPatrol', 'Unmet patrol', '0454 0873')
    placed(mission, 'tracker', 'Trackers', '0455 0873')
    placed(mission, 'convoy', 'Convoy', '0456 0873')
    placed(mission, 'staticDefense', 'Guns', '', { sites: '[["05000873",0],["05010873",0]]' })
    mission.instructions.push({ ...placed(emptyMission(2, MAP), 'generic', 'Wreckage', '0457 0873'), id: 'generic_1_9', scenery: true })
    const state = worldState()
    entity(state, 1, { name: 'Base camp', grid: '04600873' })
    entity(state, 2, { name: 'Gone', grid: '04600873', status: 'destroyed' })
    entity(state, 3, { name: 'Left', grid: '04600873', status: 'withdrawn' })
    entity(state, 4, { name: 'Goal', kind: 'goal', grid: '04600873' })
    entity(state, 5, { name: 'Wreck', kind: 'wreck', grid: '04600873' })
    entity(state, 6, { name: 'Our outpost', side: 'blufor', grid: '04600873' })
    entity(state, 7, { name: 'Other map', map: 'rtbf_u_minh_forest', grid: '04600873' })
    // Placed in the mission: counted where the mission put it, once.
    entity(state, 8, { name: 'The camp itself', grid: '09000900' })
    camp.entity = 8
    const doc = readExport(
      `[["header",[["type","export"],["campaignId","X"],["map","${MAP}"],["cycle",1],["formatVersion",1]]],["results",[` +
        `["${patrol.id}",[["type","footPatrol"],["spawnCount",1],["kia",4],["groupSize",4]]],["${unmet.id}",[["type","footPatrol"],["spawnCount",0],["kia",0],["groupSize",4]]]]]]`
    ).doc
    expect(enemyPositions(state, mission, doc, 2).map((p) => p.name)).toEqual(['Camp', 'Guns', 'Guns', 'Base camp'])
    // Before any results everything placed counts.
    expect(enemyPositions(state, mission, undefined, 2).map((p) => p.name)).toEqual(['Camp', 'Patrol', 'Unmet patrol', 'Guns', 'Guns', 'Base camp'])
  })

  it('a landing already judged keeps its day and what was found then', () => {
    const first = judgeLandings([landing('in', '04620873'), landing('feint', '05120873')], [], 1, [{ name: 'Camp', grid: '04520873' }])
    // The next day's form starts from them; the camp has moved, and one more is flown.
    const answers = cleanAnswers(landingRows(first), questionsFor('sog'))
    const again = judgeLandings([...landingsFrom(answers), landing('feint', '09000900', '0800')], first, 2, [{ name: 'Camp', grid: '09000905' }])
    expect(again.slice(0, 2)).toEqual(first)
    expect(again[2]).toMatchObject({ day: 2, seenBy: [{ name: 'Camp', metres: 50 }] })
  })

  it('the report says only that feints were flown', () => {
    expect(feintLines([landing('in', '04620873')])).toEqual([])
    expect(feintLines([landing('feint', '04620873', '1200', 'UH-1', { seenBy: [{ name: 'Camp', metres: 90 }] })])).toEqual(['1 feint landing was flown.'])
    expect(feintLines([landing('feint', '04620873'), landing('feint', '05620873')])).toEqual(['2 feint landings were flown.'])
  })
})

describe('feints among the unit’s habits', () => {
  let n = 0
  const done = (landings: Landing[]): Mission => {
    n += 1
    return { ...emptyMission(n, MAP), status: 'closed', closedAt: `1968-02-${String(n).padStart(2, '0')}T12:00:00Z`, landings }
  }
  const feint = (noticed: boolean) => landing('feint', '04521873', '0530', 'UH-1', { seenBy: noticed ? [{ name: 'Camp', metres: 100 }] : [] })

  it('are never a landing zone the unit uses, and are told apart once noticed on several missions', () => {
    // The same spot every time: no place and no pattern, since nobody went in there.
    expect(teamHabits([done([feint(true)]), done([feint(true)])])).toEqual({ missions: 2, places: [], patterns: [] })
    expect(teamHabits([done([feint(true)]), done([feint(true)]), done([feint(false)])]).falseLandings).toBeUndefined()
    expect(teamHabits([done([feint(true), feint(true)]), done([feint(true)]), done([feint(true)]), done([])])).toMatchObject({
      places: [],
      falseLandings: "On 3 of the unit's last 4 missions the enemy noticed a landing that put nobody in (4 such landings in all)."
    })
  })

  it('reach the game master’s world turn, never the enemy commander', () => {
    const habits = teamHabits([done([feint(true)]), done([feint(true)]), done([feint(true)])])
    const input: WorldInput = { campaign: { name: 'Rhino', cycle: 3, gameTime: '1968-02-10T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, hours: 24, assets: startingCampaignAssets('nva'), state: worldState(), teamHabits: habits }
    expect(advanceWorldRequest(input, { assessment: 'Hold.', intents: [] }).user).toContain('falseLandings')
    const opfor = opforTurnRequest(input)
    expect(opfor.user + opfor.system).not.toMatch(/feint|falseLandings|put nobody in/i)
  })
})

describe('the enemy is never told a landing was false', () => {
  const state = worldState()
  entity(state, 1, { name: 'C-7 Company', grid: '04600873' })
  const belief = (words: string, more: Record<string, unknown> = {}): CheckedProposal => ({ change: { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: words, source: 'camp sentries', grid: '04620873', ...more } }, summary: '', reason: '' })
  const refused = (p: CheckedProposal, suspicious = false) => guardFeints([p], state, suspicious)[0]!.problem !== undefined

  it('refuses a belief, a source or an enemy unit’s words that give it away', () => {
    expect(refused(belief('A helicopter landed at 0462 0873 as a feint.'))).toBe(true)
    expect(refused(belief('The Americans made a false insertion at 0462 0873.'))).toBe(true)
    expect(refused(belief('The aircraft at 0462 0873 was a decoy.'))).toBe(true)
    expect(refused(belief('A helicopter came down at 0462 0873.', { source: 'sentries who saw the fake landing' }))).toBe(true)
    expect(refused({ change: { op: 'update', table: 'entity', id: 1, values: { description: 'Searching around the feint landing zone.' } }, summary: '', reason: '' })).toBe(true)
  })

  it('leaves what the enemy saw, the players’ own beliefs and unrelated words alone', () => {
    expect(refused(belief('A helicopter came down at 0462 0873 about noon and troops may have got off.'))).toBe(false)
    expect(refused(belief('Searchers found the landing zone at 0462 0873 empty.'))).toBe(false)
    expect(refused(belief('The villagers gave false papers.'))).toBe(false)
    expect(refused(belief('Our feint landing at 0462 0873 drew them off.', { side: 'blufor' }))).toBe(false)
  })

  it('lets the enemy suspect such tricks in general only once it has seen enough of them', () => {
    const general = belief('Some American helicopter landings may be tricks to mislead us.', { grid: undefined })
    expect(refused(general)).toBe(false)
    const plain = belief('The Americans use fake landings to mislead us.', { grid: undefined })
    expect(refused(plain)).toBe(true)
    expect(refused(plain, true)).toBe(false)
    expect(refused(belief('The landing at 0462 0873 was a fake.', { grid: undefined }), true)).toBe(true)
  })
})

describe('feints from the debrief to the evaluation, through the services', () => {
  let dir: string
  let maps: MapStore
  let campaigns: CampaignStore
  let world: WorldStore
  let missions: MissionService
  let service: AiService
  let id: string
  let calls: AiCall[]
  let replies: Partial<Record<AiJob, string>>
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 21, 12, minute))
  const exportText = (cycle: number) => `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",${cycle}],["formatVersion",1]]],["results",[["camp_1_1",[["type","camp"],["spawned",true],["detected",false],["kia",0],["enemyKilled",0],["contacts",[]]]]]]]`
  const rows = (...r: Record<string, string>[]) => ({ rows: r })
  // As kept in the campaign file: a night's day is not in any list of whole missions.
  const closed = (cycle: number) => campaigns.withDb(id, (db) => JSON.parse((db.prepare('SELECT data FROM mission WHERE cycle = ?').get(cycle) as { data: string }).data) as Mission)
  const sent = () => JSON.parse(calls.at(-1)!.request.user.replace(/^[^{]*/, ''))

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-landings-'))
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
    world = new WorldStore(campaigns)
    missions = new MissionService(campaigns, world, maps, missionIo(join(base, 'snapshots')))
    id = campaigns.create({ name: 'Feints', profileId: 'sog', aggressorId: 'nva_vc', maps: [MAP] }).id
    expect(missions.setFolder(id, MAP, folder)).toMatchObject({ ok: true })
    calls = []
    replies = {}
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call): Promise<AiReply> => {
        calls.push(call)
        return { text: replies[call.request.job]!, model: 'claude-opus-5-5', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
      }
    }
    service = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
    const mission = missions.view(id)!.mission
    mission.instructions.push({ ...newInstruction('camp', mission, campaigns.assets(id)!, 'nva')!, label: 'River camp', grid: '0452 0873' })
    expect(missions.saveDraft(id, mission)).toMatchObject({ ok: true })
    expect(missions.issue(id, at(1))).toMatchObject({ ok: true })
    expect(missions.acceptExport(id, exportText(1), at(2))).toMatchObject({ ok: true })
  })

  it('a night out: the evaluation gets that day’s landings, and the last debrief starts from them', async () => {
    const landings = { insertionPoints: rows({ method: 'UH-1', grid: '0700 0873', time: '1000' }), feintPoints: rows({ method: 'UH-1', grid: '0462 0873', time: '1010' }), junk: { text: 'x' } }
    expect(missions.remainOvernight(id, { people: [], hours: 24, landings }, at(3))).toMatchObject({ ok: true })
    expect(closed(1).landings).toEqual([
      { use: 'in', method: 'UH-1', grid: '07000873', time: '1000', day: 1, seenBy: [] },
      { use: 'feint', method: 'UH-1', grid: '04620873', time: '1010', day: 1, seenBy: [{ name: 'River camp', metres: 100 }] }
    ])
    expect(missions.view(id)!.mission.landings).toBeUndefined()

    // The game master is told which was which and who noticed; a belief that gives the feint away is set aside.
    const change = (belief: string) => ({ action: 'add_belief', side: 'opfor', belief, grid: '04620873', source: 'camp sentries', beliefStatus: 'reported', reason: 'The camp was 100 m away.' })
    replies.evaluateResults = JSON.stringify({ summary: 'Quiet.', changes: [change('A helicopter came down at 0462 0873 in the morning; troops may have got off.'), change('The helicopter at 0462 0873 made a feint landing.')] })
    expect(await service.evaluateResults(id, at(4))).toMatchObject({ ok: true })
    expect(sent().mission.landings).toEqual([
      { what: 'the team was put in', how: 'UH-1', grid: '07000873', time: '1000', noticedByTheEnemy: false },
      { what: 'a feint: nobody got on or off', how: 'UH-1', grid: '04620873', time: '1010', noticedByTheEnemy: true, nearestEnemyPositions: [{ name: 'River camp', metres: 100 }] }
    ])
    expect(calls.at(-1)!.request.system).toContain('mission.landings')
    const proposals = service.view(id)!.proposals
    expect(proposals.map((p) => p.problem !== undefined && p.problem !== '').sort()).toEqual([false, true])

    // Day 2: the form has day 1's landings, and one more feint is flown before the team comes home.
    expect(missions.issue(id, at(5))).toMatchObject({ ok: true })
    const day2 = missions.view(id)!
    expect(day2.debrief!.prefill).toMatchObject({ insertionPoints: rows({ method: 'UH-1', grid: '0700 0873', time: '1000' }), feintPoints: rows({ method: 'UH-1', grid: '0462 0873', time: '1010' }) })
    expect(missions.acceptExport(id, exportText(day2.mission.cycle), at(6))).toMatchObject({ ok: true })
    const answers = { ...day2.debrief!.prefill, feintPoints: rows({ method: 'UH-1', grid: '0462 0873', time: '1010' }, { method: 'UH-1', grid: '0900 0900', time: '1700' }) }
    const home = missions.close(id, { notes: '', hours: 24, people: [], entities: [], answers }, at(7))
    expect(home).toMatchObject({ ok: true })
    expect(closed(day2.mission.cycle).landings!.map((l) => [l.use, l.day, l.seenBy!.length])).toEqual([['in', 1, 0], ['feint', 1, 1], ['feint', 2, 0]])
    // The players read that feints were flown, and nothing of who saw them.
    const report = missions.view(id)!.afterAction!.report
    expect(report.feints).toEqual(['2 feint landings were flown.'])
    expect(JSON.stringify(report)).not.toContain('River camp')
    // No spot report is made of a feint: the team saw nothing there.
    expect(world.state(id)!.knowledge.filter((k) => k.values.side === 'blufor')).toEqual([])
  })

  it('a night’s report with no landings changes nothing', async () => {
    expect(missions.remainOvernight(id, { people: [], hours: 24 }, at(3))).toMatchObject({ ok: true })
    expect(closed(1)).not.toHaveProperty('landings')
    replies.evaluateResults = JSON.stringify({ summary: 'Quiet.', changes: [] })
    expect(await service.evaluateResults(id, at(4))).toMatchObject({ ok: true })
    expect(sent().mission).not.toHaveProperty('landings')
  })
})
