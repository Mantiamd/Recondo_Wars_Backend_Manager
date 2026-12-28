import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { seedMaps } from './seededMaps'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { judgedWithoutTask, playsWithNothingPlaced, recipeOutcome, verdict, withJudged, isJudged, type JudgeFacts } from '../src/shared/judges'
import { recipeTarget } from '../src/shared/leadTarget'
import { emptyMission, newInstruction, type MissionInstruction } from '../src/shared/mission'
import { JUDGES, type MissionTarget } from '../src/shared/recipes'
import { readExport } from '../src/shared/rw2/exportDocument'
import type { SqfValue } from '../src/shared/sqf/codec'

// Build step 5 of docs/MISSION_RECIPES_PROPOSAL.md: the judges. Rows are shaped as RW_2 reports them (patrols report
// kia and groupSize, never a "wiped" status; fn_hvCreate's hvtState; fn_brReport's boatsLost; fn_kcReport's heard).

const MAP = 'rtbf_tien_giang'

function rowOf(fields: string): ReadonlyMap<string, SqfValue> {
  const doc = readExport(`[["header",[["type","export"],["campaignId","X"],["map","${MAP}"],["cycle",1],["formatVersion",1]]],["results",[["t_1_1",[${fields}]]]]]`).doc!
  return doc.results.get('t_1_1')!
}

const target = (type: string, overrides: Record<string, unknown> = {}): MissionInstruction => {
  const ins = newInstruction(type, emptyMission(1, MAP), startingCampaignAssets('vc'), 'vc')!
  return { ...ins, overrides: { ...ins.overrides, ...overrides } as MissionInstruction['overrides'] }
}

const facts = (over: Partial<JudgeFacts>): JudgeFacts => ({ rows: [], taskDone: false, sideTaskDone: false, prisoners: 0, roundsPlanted: 0, remainsHome: 0, confirmedNear: 0, targetStruck: false, strikes: { called: 0, photographed: 0 }, ...over })
const recipe = (profile: 'seal' | 'sog', type: string, kind: string): MissionTarget => recipeTarget(profile, type, kind)!

describe('the judges', () => {
  it('has a judge for every name a recipe may give', () => {
    for (const judge of JUDGES) expect(isJudged(judge)).toBe(true)
  })

  it('judges an ambush complete only when every man of the party was killed, on any of the mission’s days', () => {
    const ambush = recipe('seal', 'ambush', 'party')
    const fp = target('footPatrol')
    const half = rowOf('["type","footPatrol"],["kia",2],["groupSize",6]')
    const all = rowOf('["type","footPatrol"],["kia",6],["groupSize",6]')
    const not = recipeOutcome(ambush, facts({ target: fp, rows: [half] }), '0418')
    expect(not.complete).toBe(false)
    expect(not.unfinished[0]).toMatch(/in grid square 0418: not every man of the party was killed\.$/)
    // Wiped out on day 1, so left off day 2: the day that had it decides.
    expect(recipeOutcome(ambush, facts({ target: fp, rows: [all] }), '0418').complete).toBe(true)
    // No mark: the game holds no record of it.
    expect(recipeOutcome(ambush, facts({ rows: [all] }), '').unfinished[0]).toMatch(/no record of the target/)
  })

  it('counts every boat of the column, at least one', () => {
    const river = recipe('seal', 'river-interdiction', 'boats')
    const one = rowOf('["type","boatRoute"],["boatsLost",1]')
    const two = rowOf('["type","boatRoute"],["boatsLost",2]')
    expect(recipeOutcome(river, facts({ target: target('boatRoute', { boatCount: 2 }), rows: [one] }), '').complete).toBe(false)
    expect(recipeOutcome(river, facts({ target: target('boatRoute', { boatCount: 2 }), rows: [two] }), '').complete).toBe(true)
    expect(recipeOutcome(river, facts({ target: target('boatRoute'), rows: [one] }), '').complete).toBe(true)
  })

  it('takes a dead man for “capture or kill”, and only a man brought back for “alive”', () => {
    const hvt = target('hvt')
    const dead = rowOf('["type","hvt"],["hvtState","dead"]')
    const extracted = rowOf('["type","hvt"],["hvtState","extracted"]')
    const free = rowOf('["type","hvt"],["hvtState","free"]')
    expect(verdict('hvtEither', facts({ target: hvt, rows: [dead] })).met).toBe(true)
    expect(verdict('hvtEither', facts({ target: hvt, rows: [free] })).met).toBe(false)
    expect(verdict('hvtAlive', facts({ target: hvt, rows: [dead] })).met).toBe(false)
    expect(verdict('hvtAlive', facts({ target: hvt, rows: [extracted] })).met).toBe(true)
  })

  it('judges a watch by a photo-confirmed report, failed when the watched party detected the team', () => {
    const post = recipe('seal', 'listening-post', 'watchPoint')
    const fp = target('footPatrol')
    const quiet = rowOf('["type","footPatrol"],["kia",0],["groupSize",4],["contacts",[]]')
    const seen = rowOf('["type","footPatrol"],["kia",0],["groupSize",4],["contacts",[[["kind","detected"],["clock","09:01"],["seconds",62],["grid","10890805"]]]]')
    expect(recipeOutcome(post, facts({ target: fp, rows: [quiet], confirmedNear: 1 }), '').complete).toBe(true)
    expect(recipeOutcome(post, facts({ target: fp, rows: [quiet] }), '').unfinished).toEqual([expect.stringMatching(/confirmed by a recon photo/)])
    expect(recipeOutcome(post, facts({ target: fp, rows: [seen], confirmedNear: 1 }), '').unfinished).toEqual([expect.stringMatching(/detected by what it was watching/)])
  })

  it('judges a source meet by a line heard, and an area recon by a side task too', () => {
    const meet = recipe('seal', 'source-meet', 'informant')
    const kc = target('kitCarson')
    expect(recipeOutcome(meet, facts({ target: kc, rows: [rowOf('["type","kitCarson"],["heard",[]]')] }), '').complete).toBe(false)
    expect(recipeOutcome(meet, facts({ target: kc, rows: [rowOf('["type","kitCarson"],["heard",[[["line",1],["about","cache"]]]]')] }), '').complete).toBe(true)
    const area = recipe('sog', 'area-recon', 'area')
    expect(recipeOutcome(area, facts({}), '').complete).toBe(false)
    expect(recipeOutcome(area, facts({ sideTaskDone: true }), '').complete).toBe(true)
    expect(recipeOutcome(area, facts({ confirmedNear: 2 }), '').complete).toBe(true)
  })

  it('judges the counts the app gathers', () => {
    expect(recipeOutcome(recipe('seal', 'pow-snatch', 'anySoldier'), facts({ prisoners: 1 }), '').complete).toBe(true)
    expect(recipeOutcome(recipe('seal', 'eldest-son', 'riggedCache'), facts({}), '').complete).toBe(false)
    expect(recipeOutcome(recipe('seal', 'eldest-son', 'riggedCache'), facts({ roundsPlanted: 3 }), '').complete).toBe(true)
    expect(recipeOutcome(recipe('sog', 'recover-remains', 'fallen'), facts({ remainsHome: 1 }), '').complete).toBe(true)
    expect(recipeOutcome(recipe('seal', 'raid', 'site'), facts({ taskDone: true }), '').complete).toBe(true)
  })

  it('credits a target found and struck though it still stands, and says it rests on the strike alone', () => {
    const acquire = recipe('sog', 'target-acquisition', 'strikeTarget')
    expect(recipeOutcome(acquire, facts({ target: target('destroy') }), '0408').unfinished).toEqual([expect.stringMatching(/in grid square 0408: the target was neither destroyed nor struck/)])
    const destroyed = recipeOutcome(acquire, facts({ taskDone: true, targetStruck: true }), '')
    expect(destroyed.complete).toBe(true)
    expect(destroyed.onStrikeAlone).toBeUndefined()
    expect(recipeOutcome(acquire, facts({ targetStruck: true }), '')).toMatchObject({ complete: true, onStrikeAlone: true, unfinished: [] })
    // It still sends the team against a task of its own.
    expect(judgedWithoutTask(acquire)).toBe(false)
  })

  it('judges the assessment of a strike by a photo of every place struck, with nothing placed for it', () => {
    const assess = recipe('sog', 'bda', 'airStrike')
    expect(recipeOutcome(assess, facts({ strikes: { called: 2, photographed: 1 } }), '').complete).toBe(false)
    expect(recipeOutcome(assess, facts({ strikes: { called: 2, photographed: 2 } }), '').complete).toBe(true)
    expect(recipeOutcome(assess, facts({}), '').complete).toBe(false)
    expect(playsWithNothingPlaced(assess)).toBe(true)
    // The assessment of a site the game master struck is a photograph the planner places.
    expect(playsWithNothingPlaced(recipe('sog', 'bda', 'wreck'))).toBe(false)
  })

  it('knows which recipes need no player task of their own', () => {
    expect(judgedWithoutTask(recipe('seal', 'ambush', 'party'))).toBe(true)
    expect(judgedWithoutTask(recipe('seal', 'listening-post', 'watchPoint'))).toBe(true)
    expect(judgedWithoutTask(recipe('seal', 'raid', 'namedManEither'))).toBe(false)
    expect(judgedWithoutTask(recipe('seal', 'raid', 'site'))).toBe(false)
  })

  it('puts the judged targets into the after action report, and nothing else of the judging', () => {
    const report = { tasks: [{ task: 'Capture or kill', name: 'The HVT', grid: '04500850', outcome: 'done', outcomeText: 'Done', details: ['x'] }] }
    const out = withJudged(report, [
      { task: 'Capture or kill', name: 'The HVT', grid: '04500850', outcome: 'notDone', outcomeText: 'Not done', replaces: { name: 'The HVT', grid: '04500850' } },
      { task: 'Kill every man of the party', name: 'The tax party', grid: '0418', outcome: 'done', outcomeText: 'Done' }
    ])
    expect(out.tasks).toEqual([
      { task: 'Capture or kill', name: 'The HVT', grid: '04500850', outcome: 'notDone', outcomeText: 'Not done', details: ['x'] },
      { task: 'Kill every man of the party', name: 'The tax party', grid: '0418', outcome: 'done', outcomeText: 'Done', details: [] }
    ])
    expect(report.tasks[0]!.outcome).toBe('done')
    expect(withJudged(report, undefined)).toBe(report)
  })

  it('names a marked player task by the lead’s words, keeping its own outcome when the task alone judges it', () => {
    // E2E 21 Dec: the planner named a BDA's photograph "Air strike site at the landing dumps", and the after action
    // report gave the players what was struck.
    const report = { tasks: [{ task: 'Find and photograph the target', name: 'Air strike site at the landing dumps', grid: '16060668', outcome: 'done', outcomeText: 'Done', details: [] }] }
    const out = withJudged(report, [
      { task: 'Photograph the site', name: 'The site of the air strike in 1606', grid: '16060668', outcome: 'notDone', outcomeText: 'Not done', keepOutcome: true, replaces: { name: 'Air strike site at the landing dumps', grid: '16060668' } }
    ])
    expect(out.tasks).toEqual([{ task: 'Find and photograph the target', name: 'The site of the air strike in 1606', grid: '16060668', outcome: 'done', outcomeText: 'Done', details: [] }])
    expect(JSON.stringify(out)).not.toContain('dumps')
  })
})

describe('the judges at close', () => {
  let dir: string
  let maps: MapStore
  let campaigns: CampaignStore
  let missions: MissionService
  let id: string
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 16, 12, minute))

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-judges-'))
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
    missions = new MissionService(campaigns, new WorldStore(campaigns), maps, missionIo(join(base, 'snapshots')))
    id = campaigns.create({ name: 'Judges', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    expect(missions.setFolder(id, MAP, folder)).toMatchObject({ ok: true })
    new BriefingStore(campaigns).addMission(id, { kind: 'leads', cycle: 1, missionType: 'ambush', targetKind: 'party', target: 'The tax party on the dike trail at 0450 0850', grid: '0450 0850', summary: 's', status: 'accepted', createdAt: '', updatedAt: '' })
  })

  const lead = () => new BriefingStore(campaigns).get(id).missions[0]!
  const header = (cycle: number) => `["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",${cycle}],["formatVersion",1]]]`

  // The ambush planned with only the party, marked as the lead's target, played over the given days.
  function play(days: string[]): MissionInstruction {
    const mission = missions.view(id)!.mission
    const party = { ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'vc')!, label: 'Tax party', grid: '0455 0845' }
    const saved = missions.saveDraft(id, { ...mission, instructions: [party] })
    expect(saved).toMatchObject({ ok: true })
    // Judged without a task of the team's, so the rule asks for none.
    if (saved.ok) expect(saved.issues.some((i) => /no task of its own/.test(i.message))).toBe(false)
    const marked = missions.view(id)!.mission.instructions[0]!
    expect(marked.leadTarget).toBe(lead().id)
    days.forEach((row, n) => {
      // A party wiped out is left off the next day: the team goes on to something else.
      const today = missions.view(id)!.mission
      if (today.instructions.length === 0) expect(missions.saveDraft(id, { ...today, instructions: [{ ...newInstruction('footPatrol', today, campaigns.assets(id)!, 'vc')!, label: 'Another party', grid: '0900 0200' }] })).toMatchObject({ ok: true })
      expect(missions.issue(id, at(10 * n + 1))).toMatchObject({ ok: true })
      const cycle = missions.view(id)!.mission.cycle
      expect(missions.acceptExport(id, `[${header(cycle)},["results",[${row ? `["${marked.id}",[${row}]]` : ''}]]]`, at(10 * n + 2))).toMatchObject({ ok: true })
      if (n < days.length - 1) expect(missions.remainOvernight(id, { people: [], hours: 12 }, at(10 * n + 3))).toMatchObject({ ok: true })
    })
    expect(missions.close(id, { notes: '', hours: 12, people: [], entities: [] }, at(99))).toMatchObject({ ok: true })
    return marked
  }

  it('completes an ambush when the party was wiped out, and says so in the after action report by the lead’s square', () => {
    play(['["type","footPatrol"],["kia",5],["groupSize",5]'])
    expect(lead().status).toBe('complete')
    const tasks = missions.view(id)!.afterAction!.report.tasks
    expect(tasks).toContainEqual(expect.objectContaining({ name: 'The tax party on the dike trail at 0450 0850'.replace(/0450 0850/, '0408'), grid: '0408', outcome: 'done' }))
    expect(JSON.stringify(tasks)).not.toMatch(/0455|Tax party/)
  })

  it('judges a party wiped out on day 1 over every day, though day 2 no longer has it', () => {
    play(['["type","footPatrol"],["kia",5],["groupSize",5]', ''])
    expect(lead().status).toBe('complete')
  })

  it('plays a follow-on whose target is no player task, and judges it by its own recipe', () => {
    const mission = missions.view(id)!.mission
    const party = { ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'vc')!, label: 'Tax party', grid: '0455 0845' }
    expect(missions.saveDraft(id, { ...mission, instructions: [party] })).toMatchObject({ ok: true })
    const first = missions.view(id)!.mission.instructions[0]!
    expect(missions.issue(id, at(1))).toMatchObject({ ok: true })
    expect(missions.acceptExport(id, `[${header(1)},["results",[["${first.id}",[["type","footPatrol"],["kia",5],["groupSize",5]]]]]]`, at(2))).toMatchObject({ ok: true })
    expect(missions.remainOvernight(id, { people: [], hours: 12 }, at(3))).toMatchObject({ ok: true })
    expect(missions.giveFollowOn(id, { missionType: 'ambush', targetKind: 'party', target: 'The courier party by the ford', summary: 's', grid: '0900 0200' }, at(4))).toMatchObject({ ok: true })
    const follow = new BriefingStore(campaigns).get(id).missions.find((m) => m.followOn)!
    const day2 = missions.view(id)!.mission
    const courier = { ...newInstruction('footPatrol', day2, campaigns.assets(id)!, 'vc')!, label: 'Couriers', grid: '0905 0205' }
    expect(missions.saveDraft(id, { ...day2, instructions: [...day2.instructions, courier] })).toMatchObject({ ok: true })
    const marked = missions.view(id)!.mission.instructions.find((i) => i.label === 'Couriers')!
    expect(marked).toMatchObject({ leadTarget: follow.id })
    expect(marked.followOn).toBeUndefined()
    // Placed, so its day goes out with it: never withdrawn for want of a task.
    expect(missions.issue(id, at(5))).toMatchObject({ ok: true })
    expect(new BriefingStore(campaigns).get(id).missions.find((m) => m.id === follow.id)!.status).toBe('accepted')
    const cycle = missions.view(id)!.mission.cycle
    expect(missions.acceptExport(id, `[${header(cycle)},["results",[["${marked.id}",[["type","footPatrol"],["kia",4],["groupSize",4]]]]]]`, at(6))).toMatchObject({ ok: true })
    expect(missions.close(id, { notes: '', hours: 12, people: [], entities: [] }, at(7))).toMatchObject({ ok: true })
    const items = new BriefingStore(campaigns).get(id).missions
    expect(items.find((m) => m.id === follow.id)!.status).toBe('complete')
    expect(lead().status).toBe('complete')
  })

  it('takes a dead man for a “capture or kill” raid, in one line of the after action report', () => {
    const store = new BriefingStore(campaigns)
    store.updateMission(id, lead().id, { status: 'cancelled', updatedAt: '' })
    const raid = store.addMission(id, { kind: 'leads', cycle: 1, missionType: 'raid', targetKind: 'namedManEither', target: 'The district chief', grid: '0450 0850', summary: 's', status: 'accepted', createdAt: '', updatedAt: '' }).missions.find((m) => m.missionType === 'raid')!
    const mission = missions.view(id)!.mission
    const hvt = { ...newInstruction('hvt', mission, campaigns.assets(id)!, 'vc')!, label: 'Chief Tran', grid: '0455 0845' }
    expect(missions.saveDraft(id, { ...mission, instructions: [hvt] })).toMatchObject({ ok: true })
    const marked = missions.view(id)!.mission.instructions[0]!
    expect(marked.leadTarget).toBe(raid.id)
    expect(missions.issue(id, at(1))).toMatchObject({ ok: true })
    expect(missions.acceptExport(id, `[${header(1)},["results",[["${marked.id}",[["type","hvt"],["status","failed"],["hvtState","dead"],["grid","04550845"]]]]]]`, at(2))).toMatchObject({ ok: true })
    expect(missions.close(id, { notes: '', hours: 12, people: [], entities: [] }, at(3))).toMatchObject({ ok: true })
    expect(store.get(id).missions.find((m) => m.id === raid.id)!.status).toBe('complete')
    const lines = missions.view(id)!.afterAction!.report.tasks
    expect(lines).toHaveLength(1)
    // Named by the lead's words, as the order names it, never the planner's name.
    expect(lines[0]).toMatchObject({ name: 'The district chief', outcome: 'done' })
  })

  // Step 6's new types, judged by their task as RW_2 completes it: a POW site is rescued once no prisoner is left held
  // and one is out (fn_pwSpawn.sqf), the SR-71 recovered when its box is turned in (fn_srTurnIn.sqf).
  for (const [type, kind, system, row] of [
    ['pow-rescue', 'prisonersHeld', 'pow', '["type","pow"],["status","rescued"],["progress",[1,2]],["prisoners",[[["name","A"],["state","extracted"]],[["name","B"],["state","dead"]]]]'],
    ['sr71-recovery', 'blackBox', 'sr71', '["type","sr71"],["status","recovered"],["boxFound",true]']
  ] as const) {
    it(`completes ${type} when the game completes its task`, () => {
      const store = new BriefingStore(campaigns)
      store.updateMission(id, lead().id, { status: 'cancelled', updatedAt: '' })
      const item = store.addMission(id, { kind: 'leads', cycle: 1, missionType: type, targetKind: kind, target: 'The target', grid: '0450 0850', summary: 's', status: 'accepted', createdAt: '', updatedAt: '' }).missions.find((m) => m.missionType === type)!
      const mission = missions.view(id)!.mission
      const base = newInstruction(system, mission, campaigns.assets(id)!, 'vc')!
      const made = { ...base, label: 'Objective', grid: '0455 0845', ...(system === 'pow' ? { extra: { ...base.extra, prisoners: '[[["class", "vn_b_men_aircrew_01"], ["name", "Lt Hale"]]]' } } : {}) }
      expect(missions.saveDraft(id, { ...mission, instructions: [made] })).toMatchObject({ ok: true })
      const marked = missions.view(id)!.mission.instructions[0]!
      expect(marked.leadTarget).toBe(item.id)
      const issued = missions.issue(id, at(1))
      expect(issued, issued.ok ? '' : issued.message).toMatchObject({ ok: true })
      expect(missions.acceptExport(id, `[${header(1)},["results",[["${marked.id}",[${row},["grid","04550845"]]]]]]`, at(2))).toMatchObject({ ok: true })
      expect(missions.close(id, { notes: '', hours: 12, people: [], entities: [] }, at(3))).toMatchObject({ ok: true })
      expect(store.get(id).missions.find((m) => m.id === item.id)!.status).toBe('complete')
    })
  }

  it('plays a snatch follow-on with nothing new placed, judged by the prisoners brought back', () => {
    const mission = missions.view(id)!.mission
    const party = { ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'vc')!, label: 'Tax party', grid: '0455 0845' }
    expect(missions.saveDraft(id, { ...mission, instructions: [party] })).toMatchObject({ ok: true })
    expect(missions.issue(id, at(1))).toMatchObject({ ok: true })
    expect(missions.acceptExport(id, `[${header(1)},["results",[]]]`, at(2))).toMatchObject({ ok: true })
    expect(missions.remainOvernight(id, { people: [], hours: 12 }, at(3))).toMatchObject({ ok: true })
    expect(missions.giveFollowOn(id, { missionType: 'pow-snatch', targetKind: 'anySoldier', target: 'Any man of the party', summary: 's', grid: '0900 0200' }, at(4))).toMatchObject({ ok: true })
    const follow = () => new BriefingStore(campaigns).get(id).missions.find((m) => m.followOn)!
    expect(missions.issue(id, at(5))).toMatchObject({ ok: true })
    expect(follow().status).toBe('accepted')
    const cycle = missions.view(id)!.mission.cycle
    expect(missions.acceptExport(id, `[${header(cycle)},["results",[]]]`, at(6))).toMatchObject({ ok: true })
    expect(missions.close(id, { notes: '', hours: 12, people: [], entities: [], answers: { prisoners: { counts: { brought: 1 } } } }, at(7))).toMatchObject({ ok: true })
    expect(follow().status).toBe('complete')
  })

  it('asks no task of its own of a lead the team has not yet accepted, while it is planned', () => {
    const store = new BriefingStore(campaigns)
    store.updateMission(id, lead().id, { status: 'open', updatedAt: '' })
    const mission = missions.view(id)!.mission
    const party = { ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'vc')!, label: 'Tax party', grid: '0455 0845' }
    const saved = missions.saveDraft(id, { ...mission, instructions: [party] })
    expect(saved.ok && saved.issues.some((i) => /no task of its own/.test(i.message))).toBe(false)
    expect(missions.view(id)!.mission.instructions[0]!.leadTarget).toBe(lead().id)
  })

  it('asks no task of its own of a lead from before the recipes whose type’s first kind needs none (a snatch)', () => {
    const store = new BriefingStore(campaigns)
    store.updateMission(id, lead().id, { status: 'cancelled', updatedAt: '' })
    store.addMission(id, { kind: 'leads', cycle: 1, missionType: 'pow-snatch', target: 'A man of the tax party', grid: '0450 0850', summary: 's', status: 'accepted', createdAt: '', updatedAt: '' })
    const mission = missions.view(id)!.mission
    const party = { ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'vc')!, label: 'Tax party', grid: '0455 0845' }
    const saved = missions.saveDraft(id, { ...mission, instructions: [party] })
    expect(saved.ok && saved.issues.some((i) => /no task of its own/.test(i.message))).toBe(false)
  })

  it('still asks a task of an old ambush lead with no kind, since it is judged on its player tasks', () => {
    const store = new BriefingStore(campaigns)
    store.updateMission(id, lead().id, { status: 'cancelled', updatedAt: '' })
    store.addMission(id, { kind: 'leads', cycle: 1, missionType: 'ambush', target: 'The tax party', grid: '0450 0850', summary: 's', status: 'accepted', createdAt: '', updatedAt: '' })
    const mission = missions.view(id)!.mission
    const party = { ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'vc')!, label: 'Tax party', grid: '0455 0845' }
    const saved = missions.saveDraft(id, { ...mission, instructions: [party] })
    expect(saved.ok && saved.issues.some((i) => /no task of its own/.test(i.message))).toBe(true)
  })

  it('leaves an ambush unfinished when men of the party lived, and says why', () => {
    play(['["type","footPatrol"],["kia",2],["groupSize",5]'])
    expect(lead()).toMatchObject({ status: 'cancelled', response: expect.stringMatching(/in grid square 0408: not every man of the party was killed/) })
    expect(missions.view(id)!.afterAction!.report.tasks).toContainEqual(expect.objectContaining({ grid: '0408', outcome: 'notDone' }))
  })
})
