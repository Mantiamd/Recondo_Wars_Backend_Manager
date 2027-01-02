import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { tocMapRepo } from '../src/main/tocMap'
import { campaignDay } from '../src/shared/mapMark'
import { SCREENS } from '../src/renderer/navigation'
import { prepareMission, prepareReport } from '../src/shared/briefing'
import { newInstruction } from '../src/shared/mission'
import { cleanNewNote, cleanString, cleanStrokes, distanceToLine, LIMITS, missionSheet, NOTE_SOURCES, operationsOf, OWN_PAPERS, stringLegs, stringLength, thinLine, tocSheets, type TocMapInfo, type TocMapView } from '../src/shared/tocMap'
import { tocMapApi, type TocMapApi } from '../src/shared/tocMapService'

const MAP = 'rtbf_tien_giang'
const maps: TocMapInfo[] = [{ worldName: MAP, label: 'Tien Giang', worldSize: 10240 }]

describe('what a person may pin or draw', () => {
  it('takes a note on a campaign map, inside the map, with something written on it', () => {
    expect(cleanNewNote({ map: MAP, pos: [100.4, 200.6], title: '  LZ Hawk ', body: '', author: 'Miller', paper: 'lilac' }, maps)).toEqual({
      value: { map: MAP, pos: [100, 201], paper: 'lilac', title: 'LZ Hawk', body: '', author: 'Miller', asGm: false }
    })
    expect(cleanNewNote({ map: 'altis', pos: [1, 1], title: 'x' }, maps)).toMatchObject({ problem: expect.stringContaining('campaign maps') })
    expect(cleanNewNote({ map: MAP, pos: [1, 99999], title: 'x' }, maps)).toMatchObject({ problem: expect.stringContaining('inside the map') })
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: '   ' }, maps)).toMatchObject({ problem: expect.stringContaining('Write something') })
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: 'x'.repeat(LIMITS.title + 1) }, maps)).toMatchObject({ problem: expect.stringContaining('too long') })
    // The papers of the notes the app pins are not a person's to use.
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: 'x', paper: 'yellow' }, maps)).toMatchObject({ value: { paper: 'lilac' } })
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: 'x', paper: 'pink' }, maps)).toMatchObject({ value: { paper: 'lilac' } })
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: 'x', paper: 'tan', element: 'air' }, maps)).toMatchObject({ value: { paper: 'tan', element: 'air' } })
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: 'x', element: 'tank' }, maps)).not.toHaveProperty('value.element')
  })

  it('takes a map symbol: its own words when no label is written, its frame’s colour when none is given', () => {
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: ' ', symbol: { frame: 'enemy', unit: 'mortar' } }, maps)).toMatchObject({ value: { title: 'Enemy mortars', symbol: { frame: 'enemy', unit: 'mortar', colour: 'red' } } })
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: '2 PLT', symbol: { frame: 'friendly', unit: 'infantry', colour: 'purple' } }, maps)).toMatchObject({ value: { title: '2 PLT', symbol: { colour: 'purple' } } })
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: '', symbol: { frame: 'unknown', unit: 'none', colour: 'pink' } }, maps)).toMatchObject({ value: { title: 'Unknown', symbol: { colour: 'yellow' } } })
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: 'x', symbol: { frame: 'enemy', unit: 'battleship' } }, maps)).toMatchObject({ problem: expect.stringContaining('map symbols') })
    // A free-standing mark says only what it is, whatever frame came with it.
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: '', symbol: { frame: 'enemy', unit: 'sbf' } }, maps)).toMatchObject({ value: { title: 'Support by fire' } })
    // A paper note stays one.
    expect(cleanNewNote({ map: MAP, pos: [1, 1], title: 'x' }, maps)).not.toHaveProperty('value.symbol')
  })

  it('takes a line of two or more points inside the map, on an overlay that is up', () => {
    const sheets = [{ id: 'standing', label: 'Standing overlay', old: false }]
    const line = { map: MAP, sheet: 'standing', pen: 'red', points: [[10.2, 10.7], [20, 30]] }
    expect(cleanStrokes([line], maps, sheets)).toEqual({ value: [{ map: MAP, sheet: 'standing', pen: 'red', points: [[10, 11], [20, 30]], author: '' }] })
    expect(cleanStrokes([], maps, sheets)).toMatchObject({ problem: expect.any(String) })
    expect(cleanStrokes([{ ...line, points: [[1, 1]] }], maps, sheets)).toMatchObject({ problem: expect.any(String) })
    expect(cleanStrokes([{ ...line, points: [[1, 1], [5, 20000]] }], maps, sheets)).toMatchObject({ problem: expect.stringContaining('inside the map') })
    expect(cleanStrokes([{ ...line, pen: 'gold' }], maps, sheets)).toMatchObject({ problem: expect.any(String) })
    expect(cleanStrokes([{ ...line, sheet: 'm9' }], maps, sheets)).toMatchObject({ problem: expect.stringContaining('overlay') })
  })

  it('takes a string of two or more pins inside the map and measures it leg by leg', () => {
    expect(cleanString({ map: MAP, points: [[10.2, 10.7], [20, 30]] }, maps)).toEqual({ value: { map: MAP, points: [[10, 11], [20, 30]], author: '' } })
    expect(cleanString({ map: MAP, points: [[1, 1]] }, maps)).toMatchObject({ problem: expect.stringContaining('each end') })
    expect(cleanString({ map: MAP, points: [[1, 1], [5, 20000]] }, maps)).toMatchObject({ problem: expect.stringContaining('inside the map') })
    expect(cleanString({ map: 'altis', points: [[1, 1], [2, 2]] }, maps)).toMatchObject({ problem: expect.stringContaining('campaign maps') })
    expect(cleanString({ map: MAP, points: Array.from({ length: LIMITS.stringPins + 1 }, (_, i) => [i, i]) }, maps)).toMatchObject({ problem: expect.stringContaining('at most') })
    const pins: [number, number][] = [[0, 0], [0, 1000], [500, 1000]]
    expect(stringLegs(pins)).toEqual([{ from: [0, 0], to: [0, 1000], distance: 1000, bearing: 0 }, { from: [0, 1000], to: [500, 1000], distance: 500, bearing: 90 }])
    expect(stringLength(pins)).toBe(1500)
  })

  it('thins a hand-drawn line and measures how near a point is to it', () => {
    const points = Array.from({ length: 101 }, (_, i): [number, number] => [i, 0])
    const thin = thinLine(points, 10)
    expect(thin[0]).toEqual([0, 0])
    expect(thin.at(-1)).toEqual([100, 0])
    expect(thin.length).toBeLessThan(13)
    expect(distanceToLine([[0, 0], [100, 0]], [50, 7])).toBe(7)
    expect(distanceToLine([[0, 0], [100, 0]], [103, 4])).toBe(5)
    expect(distanceToLine([[5, 5]], [5, 9])).toBe(4)
  })
})

describe('the operations map of a campaign', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let missions: MissionService
  let briefing: BriefingStore
  let api: TocMapApi
  let id: string
  let gm = false

  const SECRETS = ['SECRET CAMP', 'SECRET BELIEF', 'SECRET PATROL', 'SECRET GUIDANCE', 'SECRET CONCEPT', 'SECRET NOTE', 'SECRET DIRECTOR']

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-tocmap-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    missions = new MissionService(campaigns, world, new MapStore(join(dir, 'maps')), missionIo(join(dir, 'snapshots')))
    briefing = new BriefingStore(campaigns)
    gm = false
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    api = tocMapApi(tocMapRepo(campaigns, new MapStore(join(dir, 'maps')), missions, () => gm))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const view = async (): Promise<TocMapView> => (await api.tocMap(id))!

  // A world with both sides in it, a report, a lead, and a mission with one task for the team and one enemy patrol.
  function fill(): void {
    const human = { actor: 'human' as const }
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Alfa Platoon', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', team: 1, status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'entity', values: { name: 'Nha Be', kind: 'base', side: 'blufor', theater: 1, map: MAP, grid: '0100 0200', status: 'active', description: 'Home base.' } }, human)
    world.apply(id, { op: 'create', table: 'entity', values: { name: 'SECRET CAMP', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '0300 0400', status: 'active', description: 'SECRET CAMP notes' } }, human)
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'SECRET BELIEF', status: 'reported' } }, human)
    const campaign = campaigns.get(id)!
    const report = prepareReport({ source: 'agent-net', reliability: 'B', credibility: 3, map: MAP, grid: '0500 0600', subject: 'Sampans at night', body: 'Three sampans seen unloading.' }, campaign)
    if ('problem' in report) throw new Error(report.problem)
    briefing.addReport(id, report.value)
    const lead = prepareMission({ missionType: 'ambush', target: 'Canal junction', map: MAP, grid: '0510 0610', summary: 'Tax collectors use the junction.' }, campaign, [], campaign.cycle)
    if ('problem' in lead) throw new Error(lead.problem)
    briefing.addMission(id, lead.value)

    const mission = missions.view(id)!.mission
    const assets = campaigns.assets(id)!
    mission.title = 'Night watch'
    mission.guidance = 'SECRET GUIDANCE'
    mission.concept = 'SECRET CONCEPT'
    mission.instructions.push({ ...newInstruction('photograph', mission, assets, 'vc', 'localForce')!, label: 'River landing', grid: '0452 0873' })
    mission.instructions.push({ ...newInstruction('areaPatrol', mission, assets, 'vc', 'localForce')!, label: 'SECRET PATROL', grid: '0460 0880', note: 'SECRET NOTE' })
    expect(missions.saveDraft(id, mission)).toMatchObject({ ok: true })
  }
  const order = () => expect(missions.setBrief(id, { title: 'Patrol order 1', sections: [{ heading: '1. Situation', body: 'As briefed.' }], directorNotes: 'SECRET DIRECTOR', writtenAt: new Date().toISOString() })).toMatchObject({ ok: true })

  it('is a Team Room screen, open in Player mode', () => {
    expect(SCREENS.find((s) => s.id === 'tocmap')).toMatchObject({ group: 'Team Room' })
    expect(SCREENS.find((s) => s.id === 'tocmap')!.devOnly).toBeUndefined()
  })

  it('pins a note for every grid the team has been given, with who, what, when and where', async () => {
    fill()
    order()
    expect(missions.setParty(id, 1, [1])).toMatchObject({ ok: true })
    const { notes, maps: listed, unplaced } = await view()
    expect(listed).toEqual([{ worldName: MAP, label: 'Tien Giang', worldSize: 20480 }])
    expect(unplaced).toBe(0)
    expect(notes.map((n) => n.key).sort()).toEqual(['ao:1', 'entity:1', 'item:1', 'report:1', 'task:1:photograph_1_1'])

    const task = notes.find((n) => n.source === 'task' && !n.area)!
    // Given to its 1 km square, pinned at the square's south-west corner with the square drawn (squares.ts).
    expect(task).toMatchObject({ paper: 'yellow', title: 'River landing', grid: '0408', pos: [4000, 8000], square: { sw: [4000, 8000], ne: [5000, 9000] }, old: false, who: 'Alfa Platoon: PO2 Miller', what: 'Find and photograph the target: River landing', where: 'Grid square 0408, Tien Giang', screen: 'blufor' })
    expect(task.facts).toContainEqual({ label: 'Order', value: 'Patrol order 1' })

    expect(notes.find((n) => n.source === 'intel')).toMatchObject({ paper: 'pink', title: 'Sampans at night', who: 'Agent net, graded B-3', text: 'Three sampans seen unloading.', screen: 'intel-briefer' })
    expect(notes.find((n) => n.source === 'tasking')).toMatchObject({ paper: 'yellow', title: 'Canal junction', what: 'Ambush: Canal junction', text: 'Tax collectors use the junction.', old: false })
    expect(notes.find((n) => n.source === 'friendly')).toMatchObject({ paper: 'yellow', title: 'Nha Be', text: 'Home base.' })
    // The app's notes are yellow (orders) and pink (intel), and no player may choose either.
    expect(NOTE_SOURCES.filter((s) => s.id !== 'pinned').every((s) => s.paper === 'yellow' || s.paper === 'pink')).toBe(true)
    expect(OWN_PAPERS.some((p) => p === 'yellow' || p === 'pink')).toBe(false)
  })

  it('draws the area of operations the order gives, even for a mission with no task at one grid', async () => {
    fill()
    order()
    const ao = (await view()).notes.find((n) => n.area)!
    expect(ao).toMatchObject({ key: 'ao:1', source: 'task', paper: 'yellow', title: 'AO: Patrol order 1', what: 'Area of operations' })
    // The box of 1 km squares round the mission's instructions, the same box the order is given.
    expect(ao.area).toEqual({ sw: [4000, 8000], ne: [5000, 9000] })
    expect(ao.pos).toEqual([4500, 8500])
  })

  it('shows nothing of the enemy: no enemy entity, belief or placement, nor the game master\'s own words', async () => {
    fill()
    order()
    const text = JSON.stringify(await view())
    for (const secret of SECRETS) expect(text).not.toContain(secret)
    expect(text).not.toContain('areaPatrol')
    expect(text).not.toContain('04600880')
    expect(text).not.toContain('03000400')
  })

  it('pins what S-2 holds that names a grid, and never what the enemy believes', async () => {
    fill()
    const human = { actor: 'human' as const }
    expect(world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'S: 6 to 10 men. A: carrying loads east along the north bank.', status: 'reported', source: 'Alfa Platoon', grid: '0125 0045', reliability: 'B', credibility: '2', subject: 2 } }, human)).toMatchObject({ ok: true })
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'An old one.', status: 'superseded', grid: '0130 0050' } }, human)
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'No place given.', status: 'estimated' } }, human)
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'SECRET BELIEF with a grid', status: 'reported', grid: '0140 0060' } }, human)
    expect(world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'x', status: 'reported', grid: '12' } }, human)).toMatchObject({ ok: false })

    const view1 = await view()
    const spots = view1.notes.filter((n) => n.source === 'spot')
    expect(spots.map((n) => [n.grid, n.old, n.stamp])).toEqual([['01250045', false, undefined], ['01300050', true, 'SUPERSEDED']])
    expect(spots[0]).toMatchObject({ paper: 'pink', who: 'Alfa Platoon', what: 'Probable enemy activity', text: 'S: 6 to 10 men. A: carrying loads east along the north bank.', screen: 'intel', title: 'S: 6 to 10 men. A: carrying loads east along the north bank.' })
    expect(spots[0]!.facts).toEqual([{ label: 'Held as', value: 'Probable' }, { label: 'Grade', value: 'B-2' }])
    // It is about an enemy entity, whose name is not the players' to read.
    const text = JSON.stringify(view1)
    for (const secret of SECRETS) expect(text).not.toContain(secret)
    expect(text).not.toContain('01400060')
  })

  it('gives the team a task, a lead and a report by its 1 km square only, and its own records exactly (the user, 2026-12-14)', async () => {
    fill()
    order()
    const { notes } = await view()
    // Every one pinned at the south-west corner of its square, the square drawn.
    expect(notes.find((n) => n.key === 'task:1:photograph_1_1')).toMatchObject({ grid: '0408', pos: [4000, 8000], square: { sw: [4000, 8000], ne: [5000, 9000] } })
    expect(notes.find((n) => n.source === 'tasking')).toMatchObject({ grid: '0506', pos: [5000, 6000], where: 'Grid square 0506, Tien Giang', square: { sw: [5000, 6000], ne: [6000, 7000] } })
    expect(notes.find((n) => n.source === 'intel')).toMatchObject({ grid: '0506', pos: [5000, 6000] })
    // A friendly base is the unit's own: exact, with no square.
    expect(notes.find((n) => n.source === 'friendly')).toMatchObject({ grid: '01000200' })
    expect(notes.find((n) => n.source === 'friendly')!.square).toBeUndefined()
    // No exact grid of a task, lead or report reaches the map.
    const text = JSON.stringify(notes)
    for (const exact of ['04520873', '0452 0873', '05100610', '05000600', '4525', '5105']) expect(text).not.toContain(exact)
  })

  it('pins a mortar hunt at the 2 x 2 block its suspected grid lies in the middle of', async () => {
    fill()
    briefing.addMission(id, { kind: 'leads', cycle: 1, status: 'open', createdAt: '', updatedAt: '', missionType: 'counter-mortar', target: 'Mortars on the base', map: MAP, grid: '04700900', summary: 'The base was shelled.', callOut: {} })
    const note = (await view()).notes.find((n) => n.source === 'tasking' && n.title === 'Mortars on the base')!
    expect(note).toMatchObject({ grid: '0408-0509', pos: [4000, 8000], square: { sw: [4000, 8000], ne: [6000, 10000] }, where: 'Grid squares 0408 to 0509, Tien Giang' })
    expect(JSON.stringify(note)).not.toContain('04700900')
  })

  it('keeps a task left unfinished to its square, on the map and in the lead’s response', async () => {
    fill()
    briefing.updateMission(id, 1, { status: 'accepted', updatedAt: new Date().toISOString() })
    order()
    expect(missions.issue(id, new Date(), join(dir, 'rw_import.txt'))).toMatchObject({ ok: true })
    const results =
      `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",1],["formatVersion",1]]],["results",[` +
      '["photograph_1_1",[["type","photograph"],["status","active"],["grid","04520873"],["photoTaken",false]]]]]]'
    expect(missions.acceptExport(id, results)).toMatchObject({ ok: true })
    expect(missions.close(id, { notes: '', hours: 24, people: [], entities: [] })).toMatchObject({ ok: true })
    const after = await view()
    expect(after.notes.find((n) => n.key === 'task:1:photograph_1_1')).toMatchObject({ grid: '0408', old: true })
    const lead = after.notes.find((n) => n.source === 'tasking')!
    expect(lead.facts.find((f) => f.label === 'Response')?.value).toContain('grid square 0408')
    expect(JSON.stringify(after)).not.toContain('04520873')
    expect(missions.lastUnfinished(id)?.unfinished.join(' ')).toContain('in grid square 0408')
  })

  it('keeps a mission off the wall until the team has its order', async () => {
    fill()
    expect((await view()).notes.some((n) => n.source === 'task' && !n.area)).toBe(false)
    expect((await view()).sheets.map((s) => s.id)).toEqual(['standing'])
    order()
    const told = await view()
    expect(told.notes.some((n) => n.source === 'task' && !n.area)).toBe(true)
    expect(told.sheets).toMatchObject([{ id: 'standing' }, { id: missionSheet(1), label: 'Alfa Platoon: Patrol order 1', old: false }])
    expect(told.workingSheet).toBe(missionSheet(1))
  })

  it('stamps a task with how it ended once the team is back, and files it as finished business', async () => {
    fill()
    order()
    expect(missions.issue(id, new Date(), join(dir, 'rw_import.txt'))).toMatchObject({ ok: true })
    expect((await view()).notes.find((n) => n.source === 'task' && !n.area)!.facts).toContainEqual({ label: 'Status', value: 'Team out, day 1' })
    const results =
      `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",1],["formatVersion",1]]],["results",[` +
      '["photograph_1_1",[["type","photograph"],["status","completed"],["grid","04520873"],["photoTaken",true],["photoTakenBy","Alfa"]]],' +
      '["areaPatrol_1_1",[["type","areaPatrol"],["grid","04600880"],["kia",2],["detected",true]]]]]]'
    expect(missions.acceptExport(id, results)).toMatchObject({ ok: true })
    expect((await view()).notes.find((n) => n.source === 'task' && !n.area)!.stamp).toBeUndefined()
    expect(missions.close(id, { notes: '', hours: 24, people: [], entities: [] })).toMatchObject({ ok: true })
    const after = await view()
    expect(after.notes.find((n) => n.source === 'task' && !n.area)).toMatchObject({ stamp: 'DONE', old: true, screen: 'journal' })
    // The team has been there: a task the game confirmed done is pinned at its exact grid, with no square.
    expect(after.notes.find((n) => n.source === 'task' && !n.area)).toMatchObject({ grid: '04520873', pos: [4525, 8735] })
    expect(after.notes.find((n) => n.source === 'task' && !n.area)!.square).toBeUndefined()
    expect(after.sheets.find((s) => s.id === missionSheet(1))).toMatchObject({ old: true })
    expect(after.workingSheet).toBe('standing')
    expect(JSON.stringify(after)).not.toContain('SECRET')
  })

  it('counts a record with a grid but no map only when the campaign has several maps', async () => {
    const campaign = campaigns.get(id)!
    const report = prepareReport({ source: 'agent-net', reliability: 'C', credibility: 3, grid: '0500 0600', subject: 'No map named', body: 'Somewhere.' }, campaign)
    if ('problem' in report) throw new Error(report.problem)
    briefing.addReport(id, report.value)
    expect(await view()).toMatchObject({ unplaced: 0, notes: [{ key: 'report:1', map: MAP }] })

    const two = campaigns.create({ name: 'Two sheets', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight', MAP] }).id
    briefing.addReport(two, report.value)
    expect(await api.tocMap(two)).toMatchObject({ unplaced: 1, notes: [] })
  })

  it('keeps the notes people pin, and lets a player change a player\'s note but not the game master\'s', async () => {
    const pinned = await api.pinMapNote(id, { map: MAP, pos: [1234, 5678], paper: 'pink', title: 'LZ Hawk', body: 'Primary.', author: 'Miller', asGm: true })
    expect(pinned).toMatchObject({ ok: true, notes: [{ key: 'pin:1', source: 'pinned', grid: '01230567', who: 'Miller', pin: { by: 'player', gameTime: campaigns.get(id)!.gameTime } }] })

    gm = true
    expect(await api.pinMapNote(id, { map: MAP, pos: [2000, 2000], paper: 'white', title: 'Watch this ford', body: '', author: '', asGm: true })).toMatchObject({ ok: true })
    gm = false
    const both = await view()
    expect(both.notes.find((n) => n.key === 'pin:2')).toMatchObject({ source: 'toc', who: 'The TOC', pin: { by: 'gm' }, paper: 'yellow' })
    expect(both.notes.find((n) => n.key === 'pin:1')).toMatchObject({ paper: 'lilac', gameTime: campaigns.get(id)!.gameTime })

    expect(await api.changeMapNote(id, 2, { title: 'Mine now' })).toMatchObject({ ok: false, message: expect.stringContaining('game master') })
    expect(await api.removeMapNote(id, 2)).toMatchObject({ ok: false })
    expect(await api.changeMapNote(id, 1, { title: 'LZ Hawk (alternate)', pos: [1300, 5700] })).toMatchObject({ ok: true })
    expect((await view()).notes.find((n) => n.key === 'pin:1')).toMatchObject({ title: 'LZ Hawk (alternate)', pos: [1300, 5700], text: 'Primary.' })
    expect(await api.changeMapNote(id, 1, { title: '' })).toMatchObject({ ok: false })
    expect(await api.changeMapNote(id, 99, { title: 'x' })).toMatchObject({ ok: false, message: expect.stringContaining('no longer') })

    expect(await api.removeMapNote(id, 1)).toMatchObject({ ok: true })
    gm = true
    expect(await api.removeMapNote(id, 2)).toMatchObject({ ok: true, notes: [] })
  })

  it('keeps grease pencil lines by overlay, rubs them out and wipes an overlay', async () => {
    const line = (sheet: string, x: number) => ({ map: MAP, sheet, pen: 'red' as const, points: [[x, 100], [x + 50, 150]] as [number, number][] })
    expect(await api.drawOnMap(id, [line('standing', 100), line('standing', 300)])).toMatchObject({ ok: true, strokes: [{ id: 1, sheet: 'standing', pen: 'red', points: [[100, 100], [150, 150]] }, { id: 2 }] })
    // A mission's overlay is there to draw on once the team has its order.
    expect(await api.drawOnMap(id, [line(missionSheet(1), 500)])).toMatchObject({ ok: false, message: expect.stringContaining('overlay') })
    fill()
    order()
    expect(await api.drawOnMap(id, [line(missionSheet(1), 500)])).toMatchObject({ ok: true })
    expect((await view()).strokes.map((s) => s.sheet)).toEqual(['standing', 'standing', 'm1'])

    expect(await api.eraseFromMap(id, [1])).toMatchObject({ ok: true, strokes: [{ id: 2 }, { id: 3 }] })
    expect(await api.eraseFromMap(id, ['x' as unknown as number])).toMatchObject({ ok: false })
    expect(await api.wipeMapSheet(id, MAP, 'standing')).toMatchObject({ ok: true, strokes: [{ id: 3, sheet: 'm1' }] })
    // It is all in the campaign file, so it travels with a copy of the campaign.
    const copy = join(dir, 'copy.sqlite')
    campaigns.exportTo(id, copy)
    expect(campaigns.inspectFile(copy)).toMatchObject({ campaign: { id } })
  })

  it('keeps the strings people run between push pins until they are pulled out', async () => {
    expect(await api.stringOnMap(id, { map: MAP, points: [[100, 100], [100, 600], [400, 600]] })).toMatchObject({ ok: true, strings: [{ id: 1, map: MAP, points: [[100, 100], [100, 600], [400, 600]] }] })
    expect(await api.stringOnMap(id, { map: MAP, points: [[100, 100]] })).toMatchObject({ ok: false })
    expect(await api.stringOnMap(id, { map: MAP, points: [[900, 900], [950, 900]] })).toMatchObject({ ok: true })
    expect((await view()).strings.map((s) => s.id)).toEqual([1, 2])
    expect(await api.pullMapString(id, 1)).toMatchObject({ ok: true, strings: [{ id: 2 }] })
    expect(await api.pullMapString(id, 'x' as unknown as number)).toMatchObject({ ok: false })
    expect(await api.stringOnMap('RW_NOPE_XYZ', { map: MAP, points: [[1, 1], [2, 2]] })).toMatchObject({ ok: false })
  })

  it('dates every mark by its campaign day, keeps replies under marks, and lets only the game master archive a day', async () => {
    const clock = campaigns.get(id)!.gameTime
    await api.drawOnMap(id, [{ map: MAP, sheet: 'standing', pen: 'red', points: [[1, 1], [50, 50]] }])
    const first = await view()
    expect(first.strokes[0]).toMatchObject({ gameTime: clock, detail: '' })
    expect(first.dayOne).toBe(clock)
    expect(campaignDay(clock, first.dayOne)).toEqual({ day: 1, label: expect.stringMatching(/^Day 1 \(\d{1,2} [A-Z]{3} \d{4}\)$/), date: expect.any(String) })
    expect(campaignDay('1966-02-18T14:20', '1966-02-14T06:00')).toEqual({ day: 5, label: 'Day 5 (18 FEB 1966)', date: '18 FEB 1966' })
    expect(await api.replyOnMap(id, { target: 'line:1', body: 'Our route in.' })).toMatchObject({ ok: true, replies: [{ target: 'line:1', body: 'Our route in.', by: 'player' }] })
    expect(await api.replyOnMap(id, { target: 'line:1', body: '  ' })).toMatchObject({ ok: false })
    expect(await api.replyOnMap(id, { target: 'live:msg:1:0', body: 'x' })).toMatchObject({ ok: false })
    expect(await api.archiveMapDays(id, [1])).toMatchObject({ ok: false, message: expect.stringContaining('game master') })
    gm = true
    expect(await api.replyOnMap(id, { target: 'line:1', body: 'Passed to S-2.' })).toMatchObject({ ok: true, replies: [{}, { author: 'The TOC', by: 'gm' }] })
    expect(await api.archiveMapDays(id, [2, 1, 2])).toMatchObject({ ok: true, archivedDays: [1, 2] })
    expect(await api.archiveMapDays(id, [0])).toMatchObject({ ok: false })
    gm = false
    // Rubbing a line out takes its replies with it.
    await api.eraseFromMap(id, [1])
    expect((await view()).replies).toEqual([])
  })

  it('answers for a campaign that is not there without making one', async () => {
    expect(await api.tocMap('RW_NOPE_XYZ')).toBeUndefined()
    expect(await api.pinMapNote('RW_NOPE_XYZ', { map: MAP, pos: [1, 1], paper: 'pink', title: 'x', body: '', author: '' })).toMatchObject({ ok: false })
    expect(await api.drawOnMap('nonsense', [])).toMatchObject({ ok: false })
    expect(campaigns.list().map((c) => c.id)).toEqual([id])
  })
})

describe('missions as the map sees them', () => {
  it('takes each mission as its newest day and leaves out an abandoned one', () => {
    const day = (cycle: number, extra: object) => ({ cycle, status: 'closed', title: '', map: MAP, guidance: '', instructions: [], sections: {}, notes: '', ...extra }) as never
    const kept = operationsOf([day(1, { ron: true }), day(2, { firstCycle: 1, day: 2, status: 'draft' }), day(3, { status: 'void' }), day(4, {})])
    expect(kept.map((m) => m.cycle)).toEqual([2, 4])
    // Day 2 of a mission is known to the team even before its file is written: they are in the field.
    expect(tocSheets({ operations: kept.map((mission) => ({ mission })), state: { theater: [], area: [], entity: [], team: [], person: [], knowledge: [] } }).sheets.map((s) => [s.id, s.old])).toEqual([['standing', false], ['m1', false], ['m4', true]])
  })
})
