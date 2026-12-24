import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedMaps } from './seededMaps'
import { MapTools } from '../src/main/mapTools'
import { MapStore } from '../src/main/storage/mapStore'
import { parseSqf } from '../src/shared/sqf/codec'
import { evaluateResultsRequest } from '../src/shared/aiJobs'
import { draftToMission, edgeEnds, edgeLane, gridToPoint, photographSite, type DraftReply } from '../src/shared/aiDraft'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { COMPOSITIONS, compositionsFor } from '../src/shared/compositions'
import catalog from '../src/shared/missionCatalog.json'
import { cleanMission, emptyMission, nextDay, operatingArea, type ResultRow } from '../src/shared/mission'
import { distanceTo, edgeWater, type Point } from '../src/shared/mapSearch'
import { emptyWorld } from '../src/shared/world'

// The user's three findings on a SEAL campaign on Co Chien (13 December 2026): a boat patrol that appeared and vanished
// mid-map, a Photograph of a lone bulldozer, and civilians only around the objectives.

const assets = startingCampaignAssets('nva_vc')
const vcOnly = assets.filter((f) => f.faction === 'vc')
const nvaOnly = assets.filter((f) => f.faction === 'nva')
const current = emptyMission(1, 'rtbf_co_chien')
const state = emptyWorld()
const reply = (instructions: Partial<DraftReply['instructions'][number]>[]): DraftReply => ({
  title: 'Tax post',
  concept: 'A tax post on the river.',
  instructions: instructions.map((i) => ({ system: 'photograph', name: 'Duc Vinh tax post', grid: '01360338', targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'Collects taxes.', ...i }))
})

describe('a Boat Route comes in from the map edge and goes out by it', () => {
  const edge = (from: Point) => ({ pos: [5, from[1]] as Point })
  it('sets an empty or "edge" start and end to the border water reached along the water', () => {
    const out = edgeEnds({ waypoints: ['01300308', '01440372'], startGrid: '', endGrid: 'edge' }, '01420335', edge)
    expect(out).toEqual({ answers: expect.objectContaining({ startGrid: '00000308', endGrid: '00000372' }) })
  })
  it('keeps a start or end the planner gave at the map edge, moves one mid-map to it, and passes the start to the end so it leaves by another way', () => {
    const asked: { from: Point; avoid?: Point }[] = []
    const out = edgeEnds({ waypoints: ['01300308', '01440372'], startGrid: '01300308', endGrid: '20400300' }, '01420335', (from, _accept, avoid) => (asked.push({ from, avoid }), { pos: [5, from[1]] }), undefined, 20480)
    expect(out).toEqual({ answers: expect.objectContaining({ startGrid: '00000308', endGrid: '20400300' }) })
    expect(asked).toHaveLength(1)
    const both: (Point | undefined)[] = []
    edgeEnds({ waypoints: ['01300308', '01440372'], startGrid: '', endGrid: '' }, '01420335', (from, _a, avoid) => (both.push(avoid), { pos: [5, from[1]] }))
    expect(both).toEqual([undefined, [5, 3085]])
  })
  it('is left out when an open end has no water to the map edge clear of the bases', () => {
    expect(edgeEnds({ waypoints: ['01300308'], startGrid: '', endGrid: '' }, '01420335', () => undefined)).toEqual({ fatal: expect.stringMatching(/its start joins no map edge/) })
    const { mission, dropped } = draftToMission(
      reply([{ system: 'boatRoute', name: 'Sampan patrol', grid: '01420335', waypoints: ['01300308', '01440372'], startGrid: '', endGrid: '' }]),
      current, vcOnly, state, 'seal', undefined, { edgeWater: (from) => (from[1] > 3500 ? undefined : { pos: [5, from[1]] }) }
    )
    expect(mission.instructions.some((i) => i.type === 'boatRoute')).toBe(false)
    expect(dropped.join()).toMatch(/Sampan patrol: left out, because the water at its end joins no map edge clear of the players' bases, so its boats would vanish/)
  })
  it('never comes in or goes out by the water inside a players’ base', () => {
    const accepted: boolean[] = []
    draftToMission(
      reply([{ system: 'boatRoute', name: 'Sampan patrol', grid: '01420335', waypoints: ['01300308'], startGrid: '', endGrid: '' }]),
      current, vcOnly, state, 'seal', { bases: [{ name: 'Base', grid: '00000308', metres: 500 }] } as never,
      { edgeWater: (_from, accept) => (accepted.push(accept!([5, 3085]), accept!([5, 9000])), { pos: [5, 9000] }) }
    )
    expect(accepted).toEqual([false, true, false, true])
  })
  it('is sent to the game with both ends at the edge and the legs to them laid along the water', () => {
    const path = (from: Point, to: Point): Point[] => [from, [(from[0] + to[0]) / 2, from[1]], to]
    const { mission } = draftToMission(
      reply([{ system: 'boatRoute', name: 'Sampan patrol', grid: '01420335', waypoints: ['01300308', '01440372'], startGrid: '01300308', endGrid: '' }]),
      current, vcOnly, state, 'seal', undefined, { edgeWater: edge, waterPath: path, worldSize: 20480 }
    )
    const boats = mission.instructions.find((i) => i.type === 'boatRoute')!
    expect(boats.overrides.startGrid).toBe('00000308')
    expect(boats.overrides.endGrid).toBe('00000372')
    // It comes by again every 30 minutes (the user, 13 December 2026), so the team can log its routine.
    expect(boats.overrides).toMatchObject({ repeat: true, repeatInterval: 1800 })
    expect(JSON.parse(boats.extra.waypointGrids!).length).toBeGreaterThan(2)
  })
})

describe('a Boat Route never crosses land', () => {
  const edge = (from: Point) => ({ pos: [5, from[1]] as Point })
  // Water in two parts: north of 3500 and south of it. A path between them starts on the northern one.
  const split = (from: Point, to: Point): Point[] => (from[1] > 3500 === to[1] > 3500 ? [from, to] : [[from[0], 3725], [to[0], 3725]])
  it('is left out when its waypoints lie on waterways that do not join, and says why', () => {
    const plan = (waypoints: string[], isWater?: (p: Point) => boolean) =>
      draftToMission(reply([{ system: 'boatRoute', name: 'Sampan patrol', grid: '01420335', waypoints, startGrid: '', endGrid: '' }]), current, vcOnly, state, 'seal', undefined, { edgeWater: edge, waterPath: split, worldSize: 20480, isWater })
    const cut = plan(['01300308', '01440372'])
    expect(cut.mission.instructions.some((i) => i.type === 'boatRoute')).toBe(false)
    expect(cut.dropped.join()).toMatch(/Sampan patrol: left out, because its water does not run unbroken.*steered across land/)
    expect(plan(['01300308', '01440308']).mission.instructions.some((i) => i.type === 'boatRoute')).toBe(true)
    // The same gap over a wide river, which the map draws as several lines, is no break.
    expect(plan(['01300308', '01440372'], () => true).mission.instructions.some((i) => i.type === 'boatRoute')).toBe(true)
    expect(plan(['01300308', '01440372'], (p) => p[1] < 3300 || p[1] > 3600).mission.instructions.some((i) => i.type === 'boatRoute')).toBe(false)
  })
  it('with no waypoints goes by its grid along the water, not straight from edge to edge', () => {
    const out = edgeEnds({ waypoints: [], startGrid: '', endGrid: '' }, '01420335', edge)
    expect(out).toEqual({ answers: expect.objectContaining({ waypoints: ['01420335'], startGrid: '00000335', endGrid: '00000335' }) })
  })
  it('replaces an edge grid the planner gave that is off its water before leaving the route out', () => {
    const out = edgeEnds({ waypoints: ['01300308'], startGrid: '00000372', endGrid: '' }, '01300308', edge, undefined, 20480, split)
    expect(out).toEqual({ answers: expect.objectContaining({ startGrid: '00000308', endGrid: '00000308' }) })
  })
})

describe('civilian boats pass through from map edge to map edge', () => {
  const edge = (from: Point) => ({ pos: [5, from[1]] as Point })
  const straight = (from: Point, to: Point): Point[] => [from, to]
  const lane = { system: 'waterwayAmbience', name: 'Market boats', grid: '01300308', waypoints: ['01360338', '01440372'], haltAt: [1], loop: true }
  const build = (options: Parameters<typeof draftToMission>[6], bases?: unknown) => draftToMission(reply([lane, {}]), current, vcOnly, state, 'seal', bases ? ({ bases } as never) : undefined, options)
  const boatsOf = (m: ReturnType<typeof build>['mission']) => m.instructions.find((i) => i.type === 'waterwayAmbience')!

  it('starts at the edge, passes the planner’s grids, ends at the edge, and pauses where the planner said', () => {
    const { mission, dropped } = build({ edgeWater: edge, waterPath: straight, worldSize: 20480 })
    const boats = boatsOf(mission)
    const way = parseSqf(boats.extra.waypointGrids!) as string[]
    expect(boats.grid).toBe('00000308')
    expect(way.at(-1)).toBe('00000372')
    for (const g of ['01300308', '01360338', '01440372']) expect(way).toContain(g)
    expect((parseSqf(boats.extra.haltWaypoints!) as number[]).map((n) => way[n - 1])).toEqual(['01360338'])
    expect(boats.overrides.routeMode).toBeUndefined()
    expect(dropped.join()).toMatch(/Market boats: its boats come in from the map edge at 00000308 and go out by it at 00000372.*instead of in a loop/)
    // Passing traffic is not where the team is sent.
    expect(operatingArea(mission)).toEqual({ southWest: '0103', northEast: '0204' })
  })
  it('widens the trigger as far as the lane’s grid moved, so the same ground still sets the boats off', () => {
    const boats = boatsOf(build({ edgeWater: edge, waterPath: straight }).mission)
    expect(boats.overrides).toMatchObject({ triggerRadius: 1500 + 1300, airRadius: 4000 + 1300 })
    // Four boats on a lane at once (the user, 23 December 2026), since one takes about half an hour to pass through.
    expect(boats.overrides.maxActive).toBe(4)
  })
  it('stays as planned where no water reaches the edge, or the way there runs through a players’ base', () => {
    const closed = build({ edgeWater: () => undefined, waterPath: straight })
    expect(boatsOf(closed.mission)).toMatchObject({ grid: '01300308', overrides: { routeMode: 'loop' } })
    expect(boatsOf(closed.mission).overrides.triggerRadius).toBeUndefined()
    expect(closed.dropped.join()).toMatch(/start and end where they were planned, since its water joins no map edge/)
    const past = build({ edgeWater: edge, waterPath: straight }, [{ name: 'Base', grid: '00650308', metres: 500 }])
    expect(boatsOf(past.mission).grid).toBe('01300308')
    expect(past.dropped.join()).toMatch(/runs through a players' base/)
  })
  it('stays as planned where the way to the edge would jump over land to another waterway', () => {
    // The path between two points off one waterway starts on the water nearest both, here 600 m from the planner's grid.
    const other = (from: Point, to: Point): Point[] => (from[0] < 100 || to[0] < 100 ? [from, [from[0], from[1] + 600], [to[0], to[1] + 600]] : [from, to])
    expect(edgeLane({ waypoints: ['01440372'] }, '01300308', edge, other)).toEqual({ kept: 'its water does not run unbroken to the map edge' })
  })
  it('goes out by another exit than it came in by, though a shorter way uses one twice', () => {
    const east: Point = [1995, 3085]
    const exits = (_from: Point, _accept?: unknown, avoid?: Point) => ({ pos: avoid && avoid[0] < 100 ? east : ([5, 3085] as Point) })
    const out = edgeLane({ waypoints: ['01440308'] }, '01300308', exits, straight)
    expect(out).toMatchObject({ grid: '00000308', end: '01990308' })
  })
  it('does not double a first waypoint that repeats the grid', () => {
    const out = edgeLane({ waypoints: ['01300308', '01440372'], haltAt: [2] }, '01300308', edge, straight)
    if (!out || !('grid' in out)) throw new Error('no lane')
    expect(out.waypoints.filter((g) => g === '01300308')).toHaveLength(1)
    expect(out.haltAt.map((n) => out.waypoints[n - 1])).toEqual(['01440372'])
  })
})

describe('a Photograph always stands on a site from the library', () => {
  it('has, for every profile and enemy, an intact site with a target to photograph, and no bulldozer outside MACV-SOG', () => {
    for (const profile of ['sog', 'seal'] as const) {
      for (const faction of ['vc', 'nva']) {
        const sites = compositionsFor('photograph', [faction], profile).filter((c) => c.state === 'intact' && (c.targets ?? []).length > 0)
        expect(sites.length, `${profile} ${faction}`).toBeGreaterThan(0)
        if (profile === 'seal') expect(sites.some((c) => c.objects.some((o) => /bulldozer/i.test(o[0]))), faction).toBe(false)
      }
    }
    // Every card a Photograph may stand on names a target that is an object of its own file.
    for (const c of COMPOSITIONS.filter((x) => x.fits.includes('photograph'))) {
      expect(c.targets?.length, c.id).toBeGreaterThan(0)
      expect(c.objects.some((o) => o[0] === c.targets![0]), c.id).toBe(true)
    }
  })
  it('gets one when the planner named none, with that site’s target', () => {
    const { mission, dropped } = draftToMission(reply([{}]), current, vcOnly, state, 'seal', undefined, { photographSites: true, random: () => 0 })
    const photo = mission.instructions[0]!
    expect(photo.composition).toMatch(/^(vc\/shack|any\/camp)\//)
    expect(photo.overrides.targetClass).toBe(COMPOSITIONS.find((c) => c.id === photo.composition)!.targets![0])
    expect(dropped.join()).toMatch(/no site was named, so it stands on/)
  })
  it('keeps the site the entity was last given, and leaves the mod default only without the option', () => {
    expect(photographSite(vcOnly, 'seal', 'vc/shack/shack_05', () => 0)?.id).toBe('vc/shack/shack_05')
    expect(draftToMission(reply([{}]), current, vcOnly, state, 'seal').mission.instructions[0]!.composition).toBeUndefined()
    expect(photographSite(nvaOnly, 'seal', undefined, () => 0.99)?.id).toMatch(/^any\/camp\//)
  })
})

describe('the people of the map', () => {
  const villages = [
    { pos: [5000, 5000] as Point, name: 'Ap Moi', homes: 12 },
    { pos: [8000, 2000] as Point, name: '', homes: 5 },
    { pos: [3000, 3000] as Point, name: 'Hamlet', homes: 4 },
    { pos: [1360, 3380] as Point, name: 'Duc Vinh', homes: 9 }
  ]
  const own = { system: 'civilianActivity', name: 'Duc Vinh market', grid: '01400340', faction: 'vc' }
  it('are placed by the app in every village of five or more homes, apart from the planner’s own', () => {
    const { mission, dropped } = draftToMission(reply([{}, own]), current, vcOnly, state, 'seal', undefined, { villages })
    const placed = mission.instructions.filter((i) => i.background)
    expect(placed.map((i) => i.label)).toEqual(['Ap Moi villagers', 'Villagers at 08000200'])
    for (const i of placed) expect(i.overrides).toMatchObject(catalog.backgroundVillages.settings)
    expect(mission.instructions.filter((i) => i.type === 'civilianActivity' && !i.background)).toHaveLength(1)
    // Said once, not once per village.
    expect(dropped.filter((d) => /villagers/i.test(d))).toEqual([])
    expect(dropped).toContain("The app placed Civilian Activity in 2 of the map's 2 villages of 5 or more homes, the people living there.")
    // The area of operations stays where the team is sent.
    expect(operatingArea(mission)).toEqual({ southWest: '0103', northEast: '0204' })
  })
  it('are not placed where the campaign may not use Civilian Activity, nor again on a later day', () => {
    expect(draftToMission(reply([{}]), current, vcOnly, state, 'sog', undefined, { villages }).mission.instructions.some((i) => i.background)).toBe(false)
    const dayOne = draftToMission(reply([{}]), current, vcOnly, state, 'seal', undefined, { villages }).mission
    expect(dayOne.instructions.filter((i) => i.background)).toHaveLength(3)
    const later = draftToMission(reply([]), { ...dayOne, day: 2, cycle: 2, firstCycle: 1 }, vcOnly, state, 'seal', undefined, { villages }).mission
    expect(later.instructions.filter((i) => i.background)).toHaveLength(3)
    // The mark is kept through the night and the campaign file.
    const night = nextDay(dayOne, undefined, 2)
    expect(night.instructions.filter((i) => i.background)).toHaveLength(3)
    expect(cleanMission(JSON.parse(JSON.stringify(night)), 2)!.instructions.filter((i) => i.background)).toHaveLength(3)
  })
  it('reach the evaluation only where something happened, the quiet ones counted', () => {
    const { mission } = draftToMission(reply([{}]), current, vcOnly, state, 'seal', undefined, { villages })
    const [first, second] = mission.instructions.filter((i) => i.background)
    const row = (id: string, fields: [string, string][]): ResultRow => ({ id, type: 'civilianActivity', label: id, known: true, entity: null, contacts: 0, fields })
    const results = [row(first!.id, [['civiliansKilled', '0'], ['conversations', '0'], ['intelGiven', '[]']]), row(second!.id, [['civiliansKilled', '1'], ['intelGiven', '[]']])]
    const request = evaluateResultsRequest({ campaign: { name: 'C', cycle: 1, gameTime: '', blufor: 'SEAL', enemy: 'VC' }, mission, results, state })
    expect(request.user).not.toContain(first!.id)
    expect(request.user).toContain(second!.id)
    // The third village sent no result at all: quiet too.
    expect(request.user).toMatch(/"quietVillagesPlacedByTheApp":\s*2/)
  })
})

describe('on the real maps', () => {
  let dir: string
  let tools: MapTools
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-edge-'))
    const maps = new MapStore(join(dir, 'maps'))
    seedMaps(maps)
    tools = new MapTools(maps)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('finds the water out to the map edge from the Co Chien patrol the user saw', () => {
    for (const [x, y] of [[1305, 3085], [1445, 3725]] as Point[]) {
      const out = tools.edgeWater('rtbf_co_chien', [x, y])!
      expect(out).toBeDefined()
      const size = tools.terrain('rtbf_co_chien')!.worldSize
      expect(Math.min(out.pos[0], out.pos[1], size - out.pos[0], size - out.pos[1])).toBeLessThanOrEqual(60)
      expect(out.distance).toBeGreaterThan(1000)
      // Kept just inside the map, where RW_2 can put a boat.
      expect(Math.min(out.pos[0], out.pos[1], size - out.pos[0], size - out.pos[1])).toBeGreaterThanOrEqual(10)
    }
  })
  it('leaves by an exit the water at the point reaches, not one of another waterway beside it', () => {
    // A canal whose own exit is 1.6 km off, and a river 300 m from the point with an exit 400 m up it.
    const lines = [
      { data: { startNode: 1, endNode: 2, points: [[1000, 1600], [1000, 0]] } },
      { data: { startNode: 3, endNode: 4, points: [[1300, 1600], [1300, 2000]] } }
    ] as never[]
    expect(edgeWater(lines, [1000, 1600], 2000)!.pos).toEqual([1000, 10])
  })
  it('passes over an exit the caller refuses, and leaves by another when it can', () => {
    const from: Point = [1305, 3085]
    const first = tools.edgeWater('rtbf_co_chien', from)!
    const near = (p: Point) => Math.hypot(p[0] - first.pos[0], p[1] - first.pos[1]) < 300
    const other = tools.edgeWater('rtbf_co_chien', from, (p) => !near(p))
    if (other) expect(near(other.pos)).toBe(false)
    const away = tools.edgeWater('rtbf_co_chien', [1445, 3725], undefined, first.pos)!
    expect(Math.hypot(away.pos[0] - first.pos[0], away.pos[1] - first.pos[1])).toBeGreaterThanOrEqual(300)
  })
  it('takes a civilian lane on Co Chien to the map edge at both ends, never leaving the water between points', () => {
    const map = 'rtbf_co_chien'
    const out = edgeLane({ waypoints: ['01440372'] }, '01300308', (f, a, v) => tools.edgeWater(map, f, a, v), (a, b) => tools.route(map, a, b, 'boat')?.points)
    if (!out || !('grid' in out)) throw new Error('no lane')
    const size = tools.terrain(map)!.worldSize
    const way = [out.grid, ...out.waypoints].map((g) => gridToPoint(g)!)
    for (const p of [way[0]!, way.at(-1)!]) expect(Math.min(p[0], p[1], size - p[0], size - p[1])).toBeLessThanOrEqual(70)
    // In by one exit and out by another.
    expect(Math.hypot(way[0]![0] - way.at(-1)![0], way[0]![1] - way.at(-1)![1])).toBeGreaterThanOrEqual(300)
    // Within a channel's half width, and 8 m for the 10 m grid squares, all along.
    const water = tools.terrain(map)!.lists['water.lines'] ?? []
    for (let k = 1; k < way.length; k++) {
      const [a, b] = [way[k - 1]!, way[k]!]
      const leg = Math.hypot(b[0] - a[0], b[1] - a[1])
      expect(leg, `leg ${k}`).toBeLessThanOrEqual(150 + 15)
      const n = Math.max(1, Math.ceil(leg / 10))
      for (let t = 0; t <= n; t++) {
        const p: Point = [a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n]
        expect(Math.min(...water.map((w) => distanceTo(w, p)! - Number(w.data.avgWidth) / 2)), `leg ${k}`).toBeLessThanOrEqual(8)
      }
    }
  })
  it('has villages of five or more homes on Co Chien', () => {
    const big = tools.villages('rtbf_co_chien').filter((v) => v.homes >= catalog.backgroundVillages.minHomes)
    expect(big.length).toBeGreaterThan(15)
  })
})
