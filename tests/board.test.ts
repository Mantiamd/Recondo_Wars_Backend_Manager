import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { boardSources } from '../src/main/board'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { StoryStore } from '../src/main/storage/storyStore'
import { TocMapStore } from '../src/main/storage/tocMapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { BOARD_FORMAT, teamBoard, teamBoards, type BoardSources, type TeamBoard } from '../src/shared/board'
import { prepareMission, prepareReport, type MissionItem } from '../src/shared/briefing'
import { questionsFor, ROAD_WATCH_QUESTION } from '../src/shared/debrief'
import { missionSheet, STANDING_SHEET } from '../src/shared/tocMap'
import { newInstruction } from '../src/shared/mission'
import { careerOf, serviceOf, type Personnel } from '../src/shared/personnel'

const MAP = 'rtbf_tien_giang'
const STAMP = { version: 7, publishedAt: '2026-11-24T18:30:00.000Z' }

describe('a team board', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let maps: MapStore
  let missions: MissionService
  let id: string
  let alphaCycle = 0
  let bravoCycle = 0

  // What only the game master may know. None of it may reach any board.
  const SECRETS = ['SECRET CAMP', 'SECRET BELIEF', 'SECRET PATROL', 'SECRET GUIDANCE', 'SECRET CONCEPT', 'SECRET NOTE', 'SECRET DIRECTOR', 'SECRET GM STORY', 'SECRET ENEMY PLAN', 'SECRET PERSON NOTE', 'SECRET GOAL']
  // What belongs to one team. None of it may reach the other team's board.
  const ALPHA = ['ALPHA TASK', 'ALPHA ORDER', 'ALPHA LEAD', 'ALPHA LINE']
  const BRAVO = ['BRAVO TASK', 'BRAVO ORDER', 'BRAVO LEAD', 'BRAVO LINE']

  const at = (minute: number) => new Date(Date.UTC(2026, 10, 20, 12, minute))
  const exportText = (cycle: number, results: string) =>
    `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results}]]]`
  const destroyed = (cycle: number) => `["destroy_${cycle}_1",[["type","destroy"],["status","destroyed"],["progress",[1,1]],["grid","04600880"],["completedBy",""],["completedAt",[]],["kia",0]]]`

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-board-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    maps = new MapStore(join(dir, 'maps'))
    missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const folderFor = (name: string): string => {
    const folder = join(dir, `${name}.${MAP}`)
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    return folder
  }

  // Readies the working team's mission: one task for the team, one enemy patrol, and the game master's own words.
  function ready(team: number, person: number, task: string, order: string, minute: number): number {
    missions.setWorkingTeam(id, team)
    expect(missions.setParty(id, team, [person], at(minute))).toMatchObject({ ok: true })
    missions.setFolder(id, MAP, folderFor(task.replace(' ', '')))
    const mission = missions.view(id)!.mission
    const assets = campaigns.assets(id)!
    mission.guidance = 'SECRET GUIDANCE'
    mission.concept = 'SECRET CONCEPT'
    mission.instructions.push({ ...newInstruction('destroy', mission, assets, 'vc', 'localForce')!, label: task, grid: '0460 0880' })
    mission.instructions.push({ ...newInstruction('areaPatrol', mission, assets, 'vc', 'localForce')!, label: 'SECRET PATROL', grid: '0470 0890', note: 'SECRET NOTE' })
    expect(missions.saveDraft(id, mission, at(minute + 1))).toMatchObject({ ok: true })
    expect(missions.setBrief(id, { title: order, sections: [{ heading: '1. Situation', body: 'As briefed.' }], directorNotes: 'SECRET DIRECTOR', writtenAt: at(minute + 2).toISOString() })).toMatchObject({ ok: true })
    expect(missions.issue(id, at(minute + 3))).toMatchObject({ ok: true })
    return mission.cycle
  }

  // Two teams. Alpha has been out and come home; Bravo is out now. Both sides of the war are in the world.
  function fill(): void {
    const human = { actor: 'human' as const }
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Alpha Squad', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Bravo Squad', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', role: 'Point', team: 1, status: 'active', notes: 'SECRET PERSON NOTE' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Ruiz', rank: 'PO3', team: 2, status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'entity', values: { name: 'Nha Be', kind: 'base', side: 'blufor', theater: 1, map: MAP, grid: '0100 0200', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'entity', values: { name: 'SECRET CAMP', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '0300 0400', status: 'active', description: 'SECRET CAMP notes' } }, human)
    world.apply(id, { op: 'create', table: 'entity', values: { name: 'Push', kind: 'goal', side: 'opfor', theater: 1, status: 'active', description: 'SECRET GOAL', measure: 'loads', number: 3, target: 10 } }, human)
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'SECRET BELIEF', status: 'reported', map: MAP, grid: '0310 0410' } }, human)
    // The team's own spot report about the enemy camp: the report is theirs, the camp's name is not.
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'Bunkers along the canal', subject: 2, status: 'reported', map: MAP, grid: '0305 0405', reliability: 'C', credibility: '3', source: 'Alpha patrol' } }, human)

    const briefing = new BriefingStore(campaigns)
    const campaign = campaigns.get(id)!
    const report = prepareReport({ source: 'agent-net', reliability: 'B', credibility: 3, map: MAP, grid: '0500 0600', subject: 'Sampans at night', body: 'Three sampans seen unloading.' }, campaign)
    if ('problem' in report) throw new Error(report.problem)
    briefing.addReport(id, report.value)
    for (const [target, team] of [['ALPHA LEAD', 1], ['BRAVO LEAD', 2], ['Unit lead', undefined]] as const) {
      const lead = prepareMission({ missionType: 'ambush', targetKind: 'party', target, map: MAP, grid: '0510 0610', summary: 'Tax collectors use the junction.' }, campaign, [], campaign.cycle)
      if ('problem' in lead) throw new Error(lead.problem)
      briefing.addMission(id, { ...lead.value, ...(team ? { team } : {}) })
    }

    alphaCycle = ready(1, 1, 'ALPHA TASK', 'ALPHA ORDER', 1)
    expect(missions.acceptExport(id, exportText(alphaCycle, destroyed(alphaCycle)), at(6))).toMatchObject({ ok: true })
    expect(missions.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(7))).toMatchObject({ ok: true })
    bravoCycle = ready(2, 2, 'BRAVO TASK', 'BRAVO ORDER', 10)

    const toc = new TocMapStore(campaigns)
    toc.addPin(id, { map: MAP, pos: [1000, 1000], paper: 'pink', title: 'Rally point', body: '', by: 'player', author: 'Miller', gameTime: campaign.gameTime, createdAt: at(20).toISOString(), updatedAt: at(20).toISOString() })
    toc.addStrokes(id, [{ map: MAP, sheet: STANDING_SHEET, pen: 'black', points: [[0, 0], [10, 10]], author: '', by: 'player' }], at(21).toISOString())
    toc.addStrokes(id, [{ map: MAP, sheet: missionSheet(alphaCycle), pen: 'red', points: [[20, 20], [30, 30]], author: '', by: 'player' }], at(22).toISOString())
    toc.addStrokes(id, [{ map: MAP, sheet: missionSheet(bravoCycle), pen: 'blue', points: [[40, 40], [50, 50]], author: '', by: 'player' }], at(23).toISOString())

    const entry = { cycle: alphaCycle, gameTime: campaign.gameTime, createdAt: at(30).toISOString() }
    new StoryStore(campaigns).put(id, [
      { ...entry, kind: 'backstory', view: 'blufor', title: 'Background', text: 'The unit arrived in the delta.' },
      { ...entry, kind: 'mission', view: 'blufor', title: 'First patrol', text: 'The squad came home.' },
      { ...entry, kind: 'mission', view: 'gm', title: 'Truth', text: 'SECRET GM STORY' },
      { ...entry, kind: 'plan', view: 'opfor', title: 'Plan', text: 'SECRET ENEMY PLAN' }
    ])
  }

  const sources = (): BoardSources => boardSources(campaigns, maps, missions, id)!
  const boardOf = (team: number): TeamBoard => teamBoard(sources(), team, STAMP)!

  it('shows every player’s page, with the missions they went on, on every board (the open boards)', () => {
    fill()
    const state = world.state(id)!
    const campaign = campaigns.get(id)!
    const all = missions.allMissions(id)
    const events = world.events(id)
    const personnel: Personnel = {
      pages: state.person.map((p) => {
        const here = serviceOf(campaign, state, events, all, p.id)!
        return { person: p.id, here, member: { id: 'aaaaaaaaaaaaaaaa', name: here.personName, picture: 'data:image/jpeg;base64,BBBB', roles: ['Point'], pageNotes: `${here.personName} reads the trail` }, career: careerOf([here]) }
      }),
      wall: [{ member: 'aaaaaaaaaaaaaaaa', name: 'Miller', team: 'Alpha Squad', killed: 1 }]
    }
    const s = { ...sources(), personnel }
    const alpha = teamBoard(s, 1, STAMP)!
    const bravo = teamBoard(s, 2, STAMP)!
    for (const board of [alpha, bravo]) {
      expect(board.personnel!.map((p) => [p.rank, p.name, p.roles, p.picture, p.here.missions])).toEqual([
        ['PO2', 'Miller', ['Point'], 'data:image/jpeg;base64,BBBB', 1],
        ['PO3', 'Ruiz', ['Point'], 'data:image/jpeg;base64,BBBB', 1]
      ])
      expect(board.wall).toEqual([{ name: 'Miller', team: 'Alpha Squad', killed: 1 }])
      expect(JSON.stringify(board)).not.toContain('SECRET PERSON NOTE')
    }
    for (const board of [alpha, bravo]) {
      expect(board.personnel![0]!.missions).toEqual([{ title: 'ALPHA ORDER', days: 1, as: 'team' }])
      expect(board.personnel![1]!.missions).toEqual([{ title: 'BRAVO ORDER', days: 1, as: 'team' }])
    }
  })

  it('carries nothing of the enemy or the game master, for any team', () => {
    fill()
    // Every secret is in what the boards are built from, so the check below means something.
    const all = JSON.stringify(sources())
    for (const secret of SECRETS) expect(all, secret).toContain(secret)
    const boards = teamBoards(sources(), STAMP)
    expect(boards.map((b) => b.team.name)).toEqual(['Alpha Squad', 'Bravo Squad'])
    for (const board of boards) {
      const json = JSON.stringify(board)
      for (const secret of SECRETS) expect(json, `${board.team.name}: ${secret}`).not.toContain(secret)
      // The debrief questions told only to the game master's evaluation are not on it.
      for (const q of questionsFor('seal').filter((q) => q.gameMasterOnly)) expect(json).not.toContain(q.question)
    }
  })

  it('holds nothing addressed to the other team', () => {
    fill()
    const alpha = JSON.stringify(boardOf(1))
    const bravo = JSON.stringify(boardOf(2))
    for (const word of BRAVO.filter((w) => w !== 'BRAVO LINE')) expect(alpha, word).not.toContain(word)
    for (const word of ALPHA.filter((w) => w !== 'ALPHA LINE')) expect(bravo, word).not.toContain(word)
    // Each team's own business is on its own board.
    for (const word of ['ALPHA TASK', 'ALPHA ORDER', 'ALPHA LEAD']) expect(alpha).toContain(word)
    for (const word of ['BRAVO TASK', 'BRAVO ORDER', 'BRAVO LEAD']) expect(bravo).toContain(word)
    // A lead addressed to no team went to the first team that took up a mission (MissionService.adoptItems).
    expect(alpha).toContain('Unit lead')
    expect(bravo).not.toContain('Unit lead')
    // Each mission's overlay is on its team's board only; the standing overlay is on both.
    expect(boardOf(1).map.strokes.map((s) => s.sheet).sort()).toEqual([missionSheet(alphaCycle), STANDING_SHEET].sort())
    expect(boardOf(2).map.strokes.map((s) => s.sheet).sort()).toEqual([missionSheet(bravoCycle), STANDING_SHEET].sort())
  })

  it('gives the unit-wide picture to every team', () => {
    fill()
    for (const board of [boardOf(1), boardOf(2)]) {
      expect(board.reports).toEqual([expect.objectContaining({ subject: 'Sampans at night', source: 'Agent net', grade: 'B-3' })])
      // A report and a lead give their 1 km square only; the team's own spot report stays exact (squares.ts).
      expect(board.reports[0]!.grid).toBe('0506')
      expect(board.items.every((i) => i.grid === undefined || /^\d{4}$/.test(i.grid))).toBe(true)
    // What each lead is about, in the team's words (recipes.ts), never the system that builds it.
    expect(board.items.filter((i) => i.type === 'Ambush').map((i) => i.about)).toContain('an enemy party moving on foot along a trail')
      for (const exact of ['05000600', '05100610']) expect(JSON.stringify(board), exact).not.toContain(exact)
      expect(board.spotReports).toEqual([{ id: 2, belief: 'Bunkers along the canal', status: 'Probable', old: false, grade: 'C-3', source: 'Alpha patrol', map: MAP, grid: '03050405' }])
      expect(board.journal).toEqual({ background: { title: 'Background', text: 'The unit arrived in the delta.' }, entries: [expect.objectContaining({ title: 'First patrol', text: 'The squad came home.' })] })
      expect(board.map.notes.map((n) => n.title)).toEqual(expect.arrayContaining(['Rally point', 'Nha Be', 'Sampans at night']))
      expect(board).toMatchObject({ format: BOARD_FORMAT, version: 7, publishedAt: STAMP.publishedAt, campaign: { name: 'Game Warden', profile: 'SEAL Teams' } })
    }
  })

  it('is the team out: its order, its roster and its debrief', () => {
    fill()
    const bravo = boardOf(2)
    expect(bravo.team).toEqual({ id: 2, name: 'Bravo Squad' })
    expect(bravo.roster).toEqual([{ rank: 'PO3', name: 'Ruiz', role: '', status: 'active' }])
    expect(bravo.order).toEqual({ mission: bravoCycle, title: 'BRAVO ORDER', sections: [{ heading: '1. Situation', body: 'As briefed.' }], writtenAt: at(12).toISOString() })
    expect(bravo.debrief).toMatchObject({ mission: bravoCycle, title: 'BRAVO ORDER' })
    expect(bravo.debrief!.questions.length).toBeGreaterThan(0)
    expect(bravo.debrief!.questions.some((q) => q.gameMasterOnly)).toBe(false)
    expect(bravo.afterAction).toBeUndefined()
  })

  it('asks the road watch question only of a team out on a road watch', () => {
    fill()
    const s = sources()
    const ids = (sources: BoardSources) => teamBoard(sources, 2, STAMP)!.debrief!.questions.map((q) => q.id)
    expect(ids(s)).not.toContain(ROAD_WATCH_QUESTION)
    const watch: MissionItem = { id: 99, kind: 'tasking', cycle: bravoCycle, missionType: 'road-watch', target: 'Canal', summary: 's', status: 'accepted', team: 2, createdAt: '', updatedAt: '' }
    expect(ids({ ...s, items: [watch, ...s.items] })).toContain(ROAD_WATCH_QUESTION)
  })

  it('is the team back at base: its after action report and no order', () => {
    fill()
    const alpha = boardOf(1)
    expect(alpha.roster).toEqual([{ rank: 'PO2', name: 'Miller', role: 'Point', status: 'active' }])
    expect(alpha.order).toBeUndefined()
    expect(alpha.debrief).toBeUndefined()
    expect(alpha.afterAction).toMatchObject({ mission: alphaCycle, title: 'ALPHA ORDER', days: 1, party: [{ name: 'PO2 Miller', status: 'active' }], report: { tasks: [{ name: 'ALPHA TASK', outcome: 'done' }] } })
  })

  it('puts a mission that belongs to no team on every board (the open boards)', () => {
    fill()
    const s = sources()
    const orphan = s.operations.find((o) => o.mission.cycle === bravoCycle)!
    const boards = teamBoards({ ...s, operations: [{ ...orphan, mission: { ...orphan.mission, team: undefined } }] }, STAMP)
    for (const board of boards) expect(JSON.stringify(board)).toContain('BRAVO ORDER')
  })

  it('carries the FRAGOs sent to the team in the field with its order, without their notes for the director, to that team only', () => {
    fill()
    const s = sources()
    const frago = { item: 99, day: 2, brief: { title: 'BRAVO FRAGO 1', sections: [{ heading: '2. MISSION', body: 'Tap the line.' }], directorNotes: 'SECRET FRAGO NOTES', writtenAt: '' } }
    const operations = s.operations.map((o) => (o.mission.cycle === bravoCycle ? { ...o, mission: { ...o.mission, fragos: [frago] } } : o))
    const bravo = teamBoard({ ...s, operations }, 2, STAMP)!
    expect(bravo.order!.fragos).toEqual([{ day: 2, title: 'BRAVO FRAGO 1', sections: [{ heading: '2. MISSION', body: 'Tap the line.' }] }])
    expect(JSON.stringify(bravo)).not.toContain('SECRET FRAGO NOTES')
    expect(JSON.stringify(teamBoard({ ...s, operations }, 1, STAMP))).not.toContain('BRAVO FRAGO')
  })

  it('shows a follow-on on its team’s board, map and announcements only once its FRAGO is written', () => {
    fill()
    const s = sources()
    const bravo = s.operations.find((o) => o.mission.cycle === bravoCycle)!.mission
    const follow = { id: 99, kind: 'tasking' as const, cycle: bravoCycle, missionType: 'wiretap', target: 'FOLLOW-ON LINE', grid: '0612 0911', summary: 's', status: 'accepted' as const, team: 2, followOn: { mission: bravo.firstCycle ?? bravo.cycle, day: 2 }, createdAt: '', updatedAt: '' }
    const unheard = teamBoard({ ...s, items: [...s.items, follow] }, 2, STAMP)!
    expect(JSON.stringify(unheard)).not.toContain('FOLLOW-ON LINE')
    const frago = { item: 99, day: 2, brief: { title: 'F', sections: [], directorNotes: '', writtenAt: '' } }
    const operations = s.operations.map((o) => (o.mission.cycle === bravoCycle ? { ...o, mission: { ...o.mission, fragos: [frago] } } : o))
    const heard = teamBoard({ ...s, items: [...s.items, follow], operations }, 2, STAMP)!
    expect(heard.items.map((i) => i.target)).toContain('FOLLOW-ON LINE')
  })

  it('carries the photo of the man the team is sent for with its order, and never his face or another team’s', () => {
    fill()
    const s = sources()
    const camp = { ...newInstruction('pow', s.operations[0]!.mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'BRAVO CAMP', grid: '0480 0880', extra: { prisoners: '[[["class", "vn_b_men_aircrew_01"], ["name", "Thomas Reed Malloy"], ["face", "rtbf_cc_us_advisors_05"]]]' }, people: [{ face: 'rtbf_cc_us_advisors_05', name: 'Thomas Reed Malloy', role: 'Sergeant, US Army', as: 'prisoner' as const }] }
    const operations = s.operations.map((o) => (o.mission.cycle === bravoCycle ? { ...o, mission: { ...o.mission, instructions: [...o.mission.instructions, camp] } } : o))
    const withPhotos = { ...s, operations, portraits: (face: string) => (face === 'rtbf_cc_us_advisors_05' ? 'data:image/jpeg;base64,AAAA' : undefined) }
    expect(teamBoard(withPhotos, 2, STAMP)!.order!.photos).toEqual([{ name: 'Thomas Reed Malloy', role: 'Sergeant, US Army', caption: 'From his personnel file', image: 'data:image/jpeg;base64,AAAA' }])
    expect(JSON.stringify(teamBoard(withPhotos, 2, STAMP))).not.toContain('rtbf_cc_')
    expect(JSON.stringify(teamBoard(withPhotos, 1, STAMP))).not.toContain('Thomas Reed Malloy')
    // With no photo files there is nothing extra on the order.
    expect(teamBoard({ ...s, operations }, 2, STAMP)!.order!.photos).toBeUndefined()
  })

  it('is made only for a team that exists, and for every active team', () => {
    fill()
    expect(teamBoard(sources(), 9, STAMP)).toBeUndefined()
    world.apply(id, { op: 'update', table: 'team', id: 2, values: { status: 'standing down' } }, { actor: 'human' })
    expect(teamBoards(sources(), STAMP).map((b) => b.team.id)).toEqual([1])
  })
})
