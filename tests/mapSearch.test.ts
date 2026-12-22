import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedBundledMaps } from '../src/main/mapLibrary'
import { MapTools } from '../src/main/mapTools'
import { MapStore } from '../src/main/storage/mapStore'
import { cleanPlace } from '../src/shared/mapLibrary'
import { carryLegsTooLong, gridToPoint, onRoad, stagesOnRoads, stashesOnWater, stopsByTrails, type NearWaterLookup, type RoadChainLookup } from '../src/shared/aiDraft'
import type { DraftedStage } from '../src/shared/answers'
import { bearing, distance, distanceTo, findRoute, flatSitesNear, gridOf, nearest, nearestClearSpot, nearestFlatClearSpot, offRoadSpot, onFlatSite, positionOf, roadChain, siteClearOf, summarizeArea, summarizeSquares, type Point, type Terrain } from '../src/shared/mapSearch'
import type { MapFeature } from '../src/shared/rw2/mapIndex'

// A small network:   n0 --trail-- n1 --road-- n2      n3 --trail-- n4 (not connected to the rest)
//                                  |
//                                 trail
//                                  |
//                                  n5
const line = (id: number, kind: string, startNode: number, endNode: number, points: [number, number][]): MapFeature => ({
  id: String(id),
  kind,
  data: { id, type: kind, startNode, endNode, points }
})
const lines = [
  line(0, 'TRAIL', 0, 1, [[0, 0], [500, 0], [1000, 0]]),
  line(1, 'ROAD', 1, 2, [[1000, 0], [2000, 0]]),
  line(2, 'TRAIL', 1, 5, [[1000, 0], [1000, -800]]),
  line(3, 'TRAIL', 3, 4, [[5000, 5000], [6000, 5000]])
]
const site = (x: number, y: number, fits: number[][]): MapFeature => ({ data: { pos: [x, y], fits } })

describe('positions', () => {
  it('gives the 8-digit grid and the compass bearing', () => {
    expect(gridOf([7471, 652])).toBe('07470065')
    expect(gridOf([20475, 5120])).toBe('20470512')
    expect(bearing([0, 0], [0, 100])).toBe(0)
    expect(bearing([0, 0], [100, 0])).toBe(90)
    expect(bearing([0, 0], [-100, -100])).toBe(225)
  })
})

describe('nearest', () => {
  it('measures to the closest point of a line and filters by kind', () => {
    const [first] = nearest(lines, [1500, 300])
    expect(first).toMatchObject({ feature: { id: '1' }, pos: [1500, 0], distance: 300, bearing: 180 })
    expect(nearest(lines, [1500, 300], { kinds: ['TRAIL'] })[0]).toMatchObject({ feature: { id: '0' }, pos: [1000, 0] })
    expect(nearest(lines, [1500, 300], { maxDistance: 100 })).toEqual([])
  })
})

describe('flat sites', () => {
  const sites = [site(100, 0, [[15, 0.1, 1]]), site(300, 0, [[15, 0.1, 1], [25, 0.2, 2], [40, 0.4, 3]]), site(5000, 0, [[15, 0, 0]])]

  it('returns the sites in range, nearest first, with the largest radius that fits', () => {
    expect(flatSitesNear(sites, [0, 0])).toEqual([
      { pos: [100, 0], grid: '00100000', distance: 100, bearing: 90, radius: 15, heightDiff: 0.1, slope: 1 },
      { pos: [300, 0], grid: '00300000', distance: 300, bearing: 90, radius: 40, heightDiff: 0.4, slope: 3 }
    ])
  })

  it('can ask for room for something bigger', () => {
    expect(flatSitesNear(sites, [0, 0], { minRadius: 25 }).map((s) => s.pos)).toEqual([[300, 0]])
  })
})

describe('off the road', () => {
  it('sets a site 40 m off the nearest stretch, on the side the point asked for lies', () => {
    const north = offRoadSpot(lines, [1500, 3], 40)!
    expect(north.pos[1]).toBeGreaterThan(0)
    expect(Math.abs(north.fromRoad - 40)).toBeLessThanOrEqual(5)
    expect(north.roadKind).toBe('ROAD')
    expect(north.grid).toBe(gridOf(north.pos))
    const south = offRoadSpot(lines, [1500, -100], 40)!
    expect(south.pos[1]).toBeLessThan(0)
    expect(Math.abs(south.fromRoad - 40)).toBeLessThanOrEqual(5)
  })

  it('leaves a point that is already about that far off where it is', () => {
    expect(offRoadSpot(lines, [1504, 44], 40)).toMatchObject({ pos: [1505, 45], moved: 0 })
  })

  it('at a junction, never ends up closer than that to another road or trail', () => {
    const spot = offRoadSpot(lines, [1003, -3], 40)!
    for (const l of lines) expect(nearest([l], spot.pos)[0]!.distance).toBeGreaterThanOrEqual(35)
  })

  it('never chooses a spot that is not clear (water, a building)', () => {
    // A canal along the north side of the road: the north is never chosen, so the site goes south.
    const spot = offRoadSpot(lines, [1500, 3], 40, { clear: ([, y]) => y < 0 })!
    expect(spot.pos[1]).toBeLessThan(0)
    expect(offRoadSpot(lines, [1500, 3], 40, { clear: () => false })).toBeUndefined()
  })

  it('moves nothing that lies far from any road or trail', () => {
    expect(offRoadSpot(lines, [5500, 2000], 40)).toBeUndefined()
  })

  it('keeps any site’s edge a gap from the edge of every road and waterway, moving it to the nearest spot that does', () => {
    const water: MapFeature[] = [{ kind: 'river', data: { avgWidth: 20, points: [[0, 300], [3000, 300]] } }]
    const roads = lines.map((l) => ({ ...l, data: { ...l.data, width: 4 } }))
    const clear = siteClearOf(roads, water, 15, 5)
    // On the road: 2 m half width + 15 m radius + 5 m gap is 22 m.
    expect(clear([1500, 0])).toBe(false)
    expect(clear([1500, 25])).toBe(true)
    // 10 m half width of the river + 20 m.
    expect(clear([1500, 275])).toBe(false)
    const spot = nearestClearSpot([1500, 3], clear)!
    expect(clear(spot.pos)).toBe(true)
    expect(spot.moved).toBeLessThanOrEqual(30)
    expect(nearestClearSpot([1505, 105], clear)).toEqual({ pos: [1505, 105], grid: gridOf([1505, 105]), moved: 0 })
    expect(nearestClearSpot([1500, 3], () => false)).toBeUndefined()
    // A site built for the water's edge is measured against the roads only.
    expect(siteClearOf(roads, [], 15, 5)([1500, 290])).toBe(true)
  })

  it('puts a site on the nearest flat site that is clear, since RW_2 measured those on dry ground', () => {
    const sites = [site(1515, 105, [[5, 0, 0]]), site(1525, 125, [[5, 0, 0], [8, 0, 0], [12.5, 0.3, 1]]), site(1505, 205, [[5, 0, 0], [8, 0, 0], [12.5, 0, 0]])]
    // Dry ground, not level ground: the nearest flat site of any size.
    expect(nearestFlatClearSpot(sites, [1505, 105], () => true)).toEqual({ pos: [1515, 105], grid: gridOf([1515, 105]), moved: 10 })
    // Flat sites that are not clear are passed over, and none in reach is no answer.
    expect(nearestFlatClearSpot(sites, [1505, 105], (q) => q[1] > 150)!.pos).toEqual([1505, 205])
    expect(nearestFlatClearSpot(sites, [1505, 105], () => false)).toBeUndefined()
    expect(nearestFlatClearSpot(sites, [5000, 5000], () => true)).toBeUndefined()
    // Already on a flat site: it stays.
    expect(nearestFlatClearSpot(sites, [1505, 205], () => true)!.moved).toBe(0)
  })
})

describe('routes', () => {
  it('joins the network at the closest point of a line, not only at its ends', () => {
    const route = findRoute(lines, [250, 40], [1750, -30])!
    expect(route).toMatchObject({ distance: 1500, start: { pos: [250, 0], offset: 40 }, end: { pos: [1750, 0], offset: 30 }, lineIds: ['0', '1'] })
    expect(route.byKind).toEqual({ TRAIL: 750, ROAD: 750 })
    expect(route.points).toEqual([[250, 0], [500, 0], [1000, 0], [1750, 0]])
  })

  it('follows one line when both ends are on it, in either direction', () => {
    expect(findRoute(lines, [800, 0], [200, 0])).toMatchObject({ distance: 600, points: [[800, 0], [500, 0], [200, 0]], lineIds: ['0'] })
  })

  it('keeps to the kinds of line allowed', () => {
    const trailsOnly = findRoute(lines, [250, 0], [1000, -700], { allow: (l) => l.kind === 'TRAIL' })!
    expect(trailsOnly).toMatchObject({ distance: 1450, lineIds: ['0', '2'], byKind: { TRAIL: 1450 } })
    // With the road ruled out, the closest allowed line to a point on the road is the trail junction.
    expect(findRoute(lines, [250, 0], [1900, 0], { allow: (l) => l.kind === 'TRAIL' })).toMatchObject({ distance: 750, end: { pos: [1000, 0], offset: 900 } })
  })

  it('joins the part of the network that reaches the other end, not a nearer part that does not', () => {
    const pond = line(9, 'TRAIL', 8, 9, [[240, 10], [260, 10]])
    expect(findRoute([...lines, pond], [250, 12], [1750, 0])).toMatchObject({ distance: 1500, start: { pos: [250, 0], offset: 12 } })
  })

  it('finds no route between parts that do not connect, or from too far away', () => {
    expect(findRoute(lines, [250, 0], [5500, 5000])).toBeUndefined()
    expect(findRoute(lines, [250, 3000], [1500, 0])).toBeUndefined()
    expect(findRoute(lines, [250, 3000], [1500, 0], { maxSnap: 5000 })).toBeDefined()
    expect(findRoute([], [0, 0], [1, 1])).toBeUndefined()
  })
})

describe('road chains', () => {
  // A 4 km map: a road from the west edge to 2.5 km in, a dead-end hidden road 150 m north of it that joins nothing,
  // and five short stubs on the east edge, each on its own.
  const kinds = ['MAIN ROAD', 'ROAD', 'TRACK', 'HIDE']
  const net = [
    line(10, 'ROAD', 10, 11, [[0, 2000], [2500, 2000]]),
    line(11, 'HIDE', 12, 13, [[1000, 2150], [1000, 2300]]),
    ...[100, 300, 500, 700, 900].map((y, i) => line(20 + i, 'HIDE', 30 + 2 * i, 31 + 2 * i, [[3950, y], [4000, y]]))
  ]
  const opts = { kinds, worldSize: 4000 }

  it('leaves a chain alone when RW_2 would already drive it', () => {
    const chain = roadChain(net, [2000, 2050], [2000, 2050], [[1200, 1990]], [500, 2010], opts)
    expect(chain).toMatchObject({ start: { moved: 0 }, stops: [{ moved: 0 }], end: { moved: 0 } })
    expect(chain).not.toHaveProperty('pinnedEnd')
  })

  it('moves a start whose nearest road joins nothing onto the stretch the rest of the route runs on', () => {
    // 10 m from the dead-end piece, 310 m from the road: RW_2 would start on the piece and find no route.
    const chain = roadChain(net, [1000, 2310], [1000, 2310], [], [500, 2010], opts)
    if (typeof chain === 'string') throw new Error(chain)
    expect(chain.start).toMatchObject({ grid: '01000200', moved: 310 })
    expect(chain.end).toMatchObject({ moved: 0 })
  })

  it('pins a map edge end RW_2 would look for on other roads, and refuses one with no road near', () => {
    // From 1500 m in, the five farthest edge roads are the east stubs; the road's own edge is the west one.
    const chain = roadChain(net, [1500, 2000], [1500, 2000], [], 'edge', opts)
    if (typeof chain === 'string') throw new Error(chain)
    expect(chain.pinnedEnd).toMatchObject({ grid: '00000200' })
    expect(chain.endSide).toBe(1)
    // From 600 m in, the road's only edge is within 1 km, which RW_2 never takes.
    expect(roadChain(net, [600, 2000], [600, 2000], [], 'edge', opts)).toMatch(/no map edge/)
    expect(roadChain(net, [3000, 3500], [3000, 3500], [], [500, 2000], opts)).toMatch(/no one stretch of road/)
  })
})

describe('supply lines on the roads', () => {
  // A 4 km map: a road right across it, west edge to east edge, and a dead-end hidden road 300 m north that joins nothing.
  const net = [line(10, 'ROAD', 10, 11, [[0, 2000], [4000, 2000]]), line(11, 'HIDE', 12, 13, [[1500, 2150], [1500, 2300]])]
  const lookup: RoadChainLookup = (from, anchor, stops, to, options) => roadChain(net, from, anchor, stops, to, { ...options, worldSize: 4000 })
  const leg = (type: string, from: string | null, to: string | null, waypoints: string[] | null = null): DraftedStage => ({ type, from, to, grid: null, waypoints, composition: null, waitSeconds: null })
  const stop = (type: string, grid: string): DraftedStage => ({ type, from: null, to: null, grid, waypoints: null, composition: null, waitSeconds: null })

  it('sends the trucks out by the far side when RW_2 would take them back the way they came', () => {
    // From a drop 1.5 km in from the west edge, RW_2's nearest edge road more than 1 km away is the west one again.
    const judged = stagesOnRoads([leg('truck', 'edge', null), stop('drop', '01500200'), leg('truck', null, 'edge')], {}, lookup)
    if (!judged || 'fatal' in judged) throw new Error(JSON.stringify(judged))
    expect(judged.stages[2]!.waypoints).toEqual(['03990200'])
    expect(judged.notes).toEqual(['the truck leg at stage 3 leaves by the map edge road at 03990200, since a supply line must leave by another side of the map than it came in by'])
  })

  it('moves a drop off a piece of road that joins nothing, but never a stash a boat uses', () => {
    const judged = stagesOnRoads([leg('truck', 'edge', null), stop('drop', '01500231'), leg('truck', null, 'edge', ['03800200'])], {}, lookup)
    if (!judged || 'fatal' in judged) throw new Error(JSON.stringify(judged))
    expect(judged.stages[1]!.grid).toBe('01500200')
    expect(judged.notes[0]).toBe('the drop at stage 2 moved 315 m from 01500231 to 01500200, onto the stretch of road the truck leg at stage 1 runs on')
    const boat = stagesOnRoads([leg('truck', 'edge', null), stop('drop', '00800200'), leg('truck', null, null), stop('stash', '01500231'), leg('boat', null, 'edge')], {}, lookup)
    expect(boat).toEqual({ fatal: "the stash at stage 4 is on no road the trucks of the truck leg at stage 3 can drive to, and moving it would take it off the boat's water" })
  })

  it('starts a leg after a stop at the stop, whatever its own from says, as RW_2 does', () => {
    // The AI sometimes writes from "edge" on the leg after a drop; RW_2 ignores it and starts at the drop.
    const judged = stagesOnRoads([leg('truck', 'edge', null), stop('drop', '01500200'), leg('truck', 'edge', 'edge')], {}, lookup)
    if (!judged || 'fatal' in judged) throw new Error(JSON.stringify(judged))
    expect(judged.stages[2]!.waypoints).toEqual(['03990200'])
    expect(stagesOnRoads([leg('truck', 'edge', 'edge'), stop('drop', '01500200'), leg('truck', 'edge', 'edge', ['03800200'])], {}, lookup)).toBeUndefined()
  })

  it('leaves alone a line RW_2 already drives, and one with no truck', () => {
    expect(stagesOnRoads([leg('truck', 'edge', null), stop('drop', '01500200'), leg('truck', null, 'edge', ['03800200'])], {}, lookup)).toBeUndefined()
    expect(stagesOnRoads([leg('boat', 'edge', null), stop('stash', '01500200'), leg('boat', null, 'edge')], {}, lookup)).toBeUndefined()
  })
})

describe('a Logistics Route carry leg', () => {
  const s = (type: string, grid: string | null, waypoints: string[] | null = null, from: string | null = null): DraftedStage => ({ type, from, to: null, grid, waypoints, composition: null, waitSeconds: null })
  const straight = () => undefined
  const line = (carry: DraftedStage) => [s('boat', null, ['00000500']), s('stash', '01000500'), carry, s('drop', '01000900'), s('truck', null, ['01000990'])]

  it('passes one within 5 km and refuses a longer one, stop to stop through its waypoints', () => {
    expect(carryLegsTooLong(line(s('carry', null)), straight)).toBeUndefined() // 4 km
    // The same ends by way of a waypoint 2 km aside: 2 × 2.83 km.
    expect(carryLegsTooLong(line(s('carry', null, ['03000700'])), straight)).toMatch(/stage 3 is 5.7 km along the trails, longer than the 5 km/)
  })

  it('measures along the trails where they join the points, as RW_2 walks it', () => {
    expect(carryLegsTooLong(line(s('carry', null)), () => 6200)).toMatch(/stage 3 is 6.2 km/)
    expect(carryLegsTooLong(line(s('carry', null)), () => 4800)).toBeUndefined()
  })

  it('takes a handoff from another leg as its end, and never measures a boat or truck leg', () => {
    const stages = [s('truck', null, ['00000100']), s('carry', null, null, '00000100'), s('stash', '00000700'), s('boat', null, ['09000700'])]
    expect(carryLegsTooLong(stages, straight)).toMatch(/stage 2 is 6.0 km/)
    expect(carryLegsTooLong([s('boat', null, ['00000100', '20000100']), s('stash', '20000100'), s('boat', null, ['20000900'])], straight)).toBeUndefined()
  })
})

describe('a Logistics Route stash beside a boat leg', () => {
  const leg = (type: string, waypoints: string[] | null = null): DraftedStage => ({ type, from: null, to: null, grid: null, waypoints, composition: null, waitSeconds: null })
  const stop = (type: string, grid: string): DraftedStage => ({ type, from: null, to: null, grid, waypoints: null, composition: null, waitSeconds: null })
  // A river running east along y = 1000, 40 m wide at its narrowest and 60 m on average.
  const river: NearWaterLookup = (pos, within) => (Math.abs(pos[1] - 1000) <= within ? { pos: [pos[0], 1000], distance: Math.abs(pos[1] - 1000), least: 40, average: 60 } : undefined)

  it('moves a stash RW_2 would find no water near to the bank, on its own side, with the carry leg’s waypoint', () => {
    const moved = stashesOnWater([leg('boat'), stop('stash', '05000116'), leg('carry', ['05000116', '05000130'])], {}, river)
    if (!moved || 'fatal' in moved) throw new Error(JSON.stringify(moved))
    // 10 m past the average half width; even at the narrowest the water is then 20 m off, inside RW_2's 50 m.
    expect(moved.stages[1]!.grid).toBe('05000104')
    expect(moved.stages[2]!.waypoints).toEqual(['05000104', '05000130'])
    expect(moved.notes).toEqual(['the stash at stage 2 moved 120 m from 05000116 to 05000104, to the bank of the water its boat comes by, since RW_2 needs water within 50 m of it'])
    // South of the river it goes to the south bank.
    const south = stashesOnWater([leg('carry'), stop('stash', '05000080'), leg('boat')], {}, river)
    expect(south && 'stages' in south && south.stages[1]!.grid).toBe('05000096')
  })

  it('leaves a stash near enough alone, and one beside no boat; follows the route’s own reach', () => {
    expect(stashesOnWater([leg('boat'), stop('stash', '05000105'), leg('carry')], {}, river)).toBeUndefined()
    expect(stashesOnWater([leg('truck'), stop('stash', '05000130'), leg('carry')], {}, river)).toBeUndefined()
    expect(stashesOnWater([leg('boat'), stop('stash', '05000105'), leg('carry')], { waterSnapRadius: 30 }, river)).toMatchObject({ stages: [{}, { grid: '05000104' }, {}] })
  })

  it('leaves the route out when no water lies within reach of the stash', () => {
    expect(stashesOnWater([leg('boat'), stop('stash', '05000200'), leg('carry')], {}, river)).toEqual({ fatal: 'the stash at stage 2 is beside a boat leg, RW_2 needs water within 50 m of it, and the map shows none within 500 m of 05000200' })
  })
})

describe('area summaries', () => {
  const terrain: Terrain = {
    worldName: 'Test_Map',
    worldSize: 8000,
    lists: {
      'roads.lines': lines,
      'water.lines': [{ id: '0', data: { points: [[100, 100, 12, 1], [100, 600, 30, 2]] } }],
      'buildings.buildings': [
        { kind: 'home', data: { pos: [200, 200] } },
        { kind: 'other', data: { pos: [210, 200] } }
      ],
      'buildings.villages': [{ data: { pos: [205, 200], name: 'BAN TEST', buildings: 2, homes: 1 } }],
      'fields.fields': [{ data: { pos: [1500, 500] } }],
      'flatAreas.sites': [site(300, 300, [[15, 0, 0], [25, 0, 0]]), site(400, 300, [[15, 0, 0]])]
    }
  }

  it('counts what one box holds', () => {
    expect(summarizeArea(terrain, [0, 0, 1000, 1000])).toEqual({
      roadMetres: { TRAIL: 1000 },
      waterMetres: 500,
      widestWater: 30,
      buildings: 2,
      homes: 1,
      villages: [{ name: 'BAN TEST', grid: '00200020', buildings: 2, homes: 1 }],
      fields: 0,
      flatSites: { '15': 1, '25': 1 }
    })
  })

  it('summarises the map square by square and leaves out empty squares and ground off the map', () => {
    const squares = summarizeSquares(terrain)
    expect(squares.map((s) => s.square)).toEqual(['0000', '0100', '0505'])
    expect(squares[1]).toMatchObject({ box: [1000, 0, 2000, 1000], roadMetres: { ROAD: 1000 }, fields: 1 })
  })
})

describe('places', () => {
  it('checks a place before it is stored', () => {
    expect(cleanPlace({ name: ' Launch Site ', kind: 'base', pos: [17800.4, 20380.6], notes: ' ' }, 20480)).toEqual({
      name: 'Launch Site',
      kind: 'base',
      pos: [17800, 20381],
      notes: ''
    })
    expect(cleanPlace({ name: '', kind: 'base', pos: [1, 1] }, 20480)).toBeUndefined()
    expect(cleanPlace({ name: 'X', kind: 'castle', pos: [1, 1] }, 20480)).toBeUndefined()
    expect(cleanPlace({ name: 'X', kind: 'base', pos: [1, 30000] }, 20480)).toBeUndefined()
  })
})

// The two maps that ship with the app, loaded the way the app loads them.
describe('the official maps', () => {
  let dir: string
  let store: MapStore
  let tools: MapTools

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-maps-'))
    store = new MapStore(dir)
    await seedBundledMaps(store, join(__dirname, '..', 'resources', 'maps'))
    tools = new MapTools(store)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('puts a wiretap on the trail RW_2 lays its poles along (overnight 2026-11-26: 167 m off on Oscar Eight)', () => {
    const near = (pos: Point, kinds: readonly string[], within: number) => tools.nearRoad('rtbf_oscar_eight', pos, kinds, within)
    const settings = { roadTypes: ['trail', 'track', 'road', 'mainroad', 'hidden'], snapRadius: 100 }
    const moved = onRoad('08001144', settings, near)
    expect('fatal' in moved).toBe(false)
    if ('fatal' in moved) return
    expect(moved.moved).toBeGreaterThan(100)
    expect(moved.moved).toBeLessThan(250)
    // Now RW_2's own snap finds a road well within its radius, and a second pass leaves it alone.
    expect(onRoad(moved.grid, settings, near)).toEqual({ grid: moved.grid, moved: 0 })
    expect(near(gridToPoint(moved.grid)!, ['HIDE', 'TRACK', 'ROAD', 'MAIN ROAD', 'TRAIL'], 100)!.distance).toBeLessThan(15)
  })

  it('puts a waterway ambush on a channel RW_2 can use and a gun pit on dry ground (overnight 2026-11-26, U Minh)', () => {
    // RW_2 measured a 58 m channel at 06920551 and skipped the ambush (4 to 55 m only).
    const water = tools.nearChannel('rtbf_u_minh_forest', gridToPoint('06920551')!, 4, 55, 500)
    expect(water).toBeDefined()
    // The fix check put it at 04640595, where RW_2 measured 103.5 m (beside a junction): that point is not used now.
    const again = tools.nearChannel('rtbf_u_minh_forest', gridToPoint('04570594')!, 4, 55, 500)
    // Every narrow stretch there lies by a junction or a wider reach, so it is left out rather than sent to be skipped.
    if (again) expect(distance(again.pos, gridToPoint('04640595')!)).toBeGreaterThan(40)
    // The fix check's other ambush, which RW_2 built on a 22.5 m river, still finds its channel close by.
    expect(tools.nearChannel('rtbf_u_minh_forest', gridToPoint('05680708')!, 4, 55, 500)!.distance).toBeLessThan(150)
    // Static Defense site 2 at 05600172 was on water; the clear-spot search moves it onto dry ground.
    const spot = tools.clearSpot('rtbf_u_minh_forest', gridToPoint('05600172')!, 10, 5)
    expect(spot).toBeDefined()
    expect(spot!.moved).toBeGreaterThan(0)
    // Its pair's first gun at 05520172 took the nearest flat site; the second keeps 30 m from it.
    const first = tools.clearSpot('rtbf_u_minh_forest', gridToPoint('05520172')!, 10, 5)!
    const second = tools.clearSpot('rtbf_u_minh_forest', gridToPoint('05600172')!, 10, 5, [first.pos], 30)!
    expect(distance(first.pos, second.pos)).toBeGreaterThanOrEqual(30)
    // The fix check's 05680440 was a plain grid square on water RW_2 sees and the index does not: flat sites only now.
    const pit = tools.clearSpot('rtbf_u_minh_forest', gridToPoint('05680440')!, 10, 5, [gridToPoint('05600440')!], 30, true)
    if (pit) expect(pit.grid).not.toBe('05680440')
  })

  it('takes a site out of a river too wide for the 300 m search (Ham Luong rerun 2026-11-27)', () => {
    // RW_2 skipped an Area Patrol at 04400080, in the middle of the Ham Luong river (about 1 km wide there).
    const at = gridToPoint('04400080')!
    const spot = tools.clearSpot('rtbf_ham_luong', at, 0, 5)
    expect(spot).toBeDefined()
    expect(spot!.moved).toBeGreaterThan(300)
    expect(spot!.moved).toBeLessThanOrEqual(1000)
    // Where it lands is dry: a second search keeps it.
    expect(tools.clearSpot('rtbf_ham_luong', spot!.pos, 0, 5)!.moved).toBe(0)
  })

  it('all load', () => {
    expect(store.list().map((m) => [m.worldName, m.worldSize])).toEqual([
      ['rtbf_an_dinh', 8192],
      ['rtbf_co_chien', 8192],
      ['rtbf_dinh_thuy', 8192],
      ['rtbf_ham_luong', 8192],
      ['rtbf_nhuan_phu_tan', 8192],
      ['rtbf_november_seven', 10240],
      ['rtbf_oscar_eight', 20480],
      ['rtbf_thanh_thoi', 8192],
      ['rtbf_tien_giang', 10240],
      ['rtbf_u_minh_forest', 10240]
    ])
  })

  it('Oscar Eight: the river can be travelled by boat from the east edge to the south edge', () => {
    const route = tools.route('rtbf_oscar_eight', [20400, 5100], [11000, 100], 'boat')!
    expect(route.distance).toBeGreaterThan(13000)
    expect(route.distance).toBeLessThan(16000)
    expect(route.distance).toBeGreaterThan(route.straightLine)
  })

  it('Oscar Eight: the launch site in the north-east is found as the nearest village, with flat ground beside it', () => {
    const probe = tools.probe('rtbf_oscar_eight', [18000, 20300])!
    expect(probe).toMatchObject({ grid: '18002030', square: '1820' })
    expect(probe.village!.distance).toBeLessThan(200)
    expect(probe.flatSites.length).toBeGreaterThan(0)
    expect(probe.area.buildings).toBeGreaterThan(20)
  })

  it('Tien Giang: boats can go between villages at opposite ends of the map, but the paths do not join up', () => {
    const named = tools.layers('rtbf_tien_giang')!.villages.filter((v) => v.name !== '')
    expect(named.length).toBeGreaterThan(10)
    const from = named.find((v) => v.name === 'CUA HANG')!.pos
    const to = named.find((v) => v.name === 'CAU LONG')!.pos
    const boat = tools.route('rtbf_tien_giang', from, to, 'boat')!
    expect(boat.distance).toBeGreaterThan(boat.straightLine - boat.start.offset - boat.end.offset)
    expect(boat.points.length).toBeGreaterThan(10)
    // The delta's paths are in more than a hundred separate pieces, so there is no way through on foot.
    expect(tools.route('rtbf_tien_giang', from, to, 'foot')).toBeUndefined()
    expect(tools.route('rtbf_tien_giang', from, [from[0] + 300, from[1] + 200], 'foot')).toBeDefined()
  })

  it('Oscar Eight: the stashes of the SOG run of 8 December 2026 go to the river bank, where RW_2 finds water', () => {
    // RW_2 skipped this route: "stash stage 2 has no water within 50 m". Stage 6 was as far off; RW_2 stops at the first.
    const s = (type: string, grid: string | null, waypoints: string[] | null = null): DraftedStage => ({ type, from: null, to: null, grid, waypoints, composition: null, waitSeconds: null })
    const stages = [
      s('boat', null, ['11070058', '13310464']),
      s('stash', '13220478'),
      s('carry', null, ['13220478', '14220522']),
      s('drop', '14220522'),
      s('carry', null, ['14220522', '15000580']),
      s('stash', '15000580'),
      s('boat', null, ['15000549', '19970521'])
    ]
    const moved = stashesOnWater(stages, {}, (pos, within) => tools.nearWater('rtbf_oscar_eight', pos, within))
    if (!moved || 'fatal' in moved) throw new Error(JSON.stringify(moved))
    expect(moved.notes).toHaveLength(2)
    const river = (tools.terrain('rtbf_oscar_eight')!.lists['water.lines'] ?? [])
    for (const i of [1, 5]) {
      const at = gridToPoint(moved.stages[i]!.grid!)!
      const near = nearest(river, at, { limit: 1 })[0]!
      // Within RW_2's 50 m of the water even where the river is at its narrowest, and on the bank where it is average.
      expect(near.distance - Number(near.feature.data.minWidth) / 2, moved.stages[i]!.grid!).toBeLessThanOrEqual(45)
      expect(near.distance, moved.stages[i]!.grid!).toBeGreaterThan(Number(near.feature.data.avgWidth) / 2)
    }
    expect(moved.stages[2]!.waypoints![0]).toBe(moved.stages[1]!.grid)
    expect(moved.stages[4]!.waypoints!.at(-1)).toBe(moved.stages[5]!.grid)
  })

  it('Oscar Eight: the stashes of the SOG run of 21 December 2026 go where the porters find a trail and the boat its water', () => {
    // RW_2: "stage 3 has no trail for part of its way, so the mules walk straight there" (and stage 5): both stashes
    // stood on the river bank with no trail within its 200 m.
    const s = (type: string, grid: string | null, waypoints: string[] | null = null): DraftedStage => ({ type, from: null, to: null, grid, waypoints, composition: null, waitSeconds: null })
    const there = ['16540656', '16780641', '16900641', '16960630', '17000626', '17210612', '17330603', '17380600', '17470596', '17620592', '17880587', '18000586']
    const stages = [
      s('boat', null, ['11020018', '15610611', '16280638', '16460630']),
      s('stash', '16460630'),
      s('carry', null, there),
      s('drop', '18000586'),
      s('carry', null, ['18000586', ...[...there].reverse().slice(1, -1), '16460635']),
      s('stash', '16460635'),
      s('boat', null, ['16460630', '19450527'])
    ]
    const nearRoad = (pos: Point, kinds: readonly string[], within: number) => tools.nearRoad('rtbf_oscar_eight', pos, kinds, within)
    const nearWater: NearWaterLookup = (pos, within) => tools.nearWater('rtbf_oscar_eight', pos, within)
    const joins = (a: Point, b: Point, kinds: readonly string[], within: number) => tools.roadsJoin('rtbf_oscar_eight', a, b, kinds, within)
    const trails = ['TRAIL', 'TRACK', 'HIDE']
    // As drafted: no trail within 200 m of either stash.
    expect(nearRoad(gridToPoint('16460630')!, trails, 200)).toBeUndefined()
    const moved = stopsByTrails(stages, {}, nearRoad, nearWater, joins)
    if (!moved) throw new Error('nothing moved')
    expect(moved.notes, moved.notes.join(' | ')).toHaveLength(2)
    expect(moved.notes.join(' ')).not.toMatch(/walk straight to the trail/)
    for (const [i, next] of [[1, '16540656'], [5, '16780641']] as const) {
      const at = gridToPoint(moved.stages[i]!.grid!)!
      // Within RW_2's 200 m of a trail that joins the next point of the porters' way, as RW_2 routes them.
      expect(joins(at, gridToPoint(next)!, trails, 200), moved.stages[i]!.grid!).toBe(true)
      const water = nearWater(at, 500)!
      expect(water.distance - water.least / 2, moved.stages[i]!.grid!).toBeLessThanOrEqual(40)
    }
    // The drop between the two carry legs is on its trail already, and stays.
    expect(moved.stages[3]!.grid).toBe('18000586')
    expect(moved.stages[4]!.waypoints!.at(-1)).toBe(moved.stages[5]!.grid)
    // A stop beside a truck leg is the road's, never moved here.
    expect(stopsByTrails([s('truck', null, ['16460630']), s('drop', '16460630'), s('carry', null, ['18000586'])], {}, nearRoad, nearWater, joins)).toBeUndefined()
    // A stop already by a trail that joins the porters' way stays.
    expect(stopsByTrails([s('carry', null, ['17880587']), s('drop', '18000586'), s('carry', null, ['17880587'])], {}, nearRoad, nearWater, joins)).toBeUndefined()
  })

  it('Oscar Eight: the carry legs of the SOG run of 9 December 2026 were far too long, those of 8 December short enough', () => {
    const s = (type: string, grid: string | null, waypoints: string[] | null = null): DraftedStage => ({ type, from: null, to: null, grid, waypoints, composition: null, waitSeconds: null })
    const walk = (a: Point, b: Point) => { const r = tools.route('rtbf_oscar_eight', a, b, 'foot'); return r ? r.distance + r.start.offset + r.end.offset : undefined }
    // RW_2: "carry 27269 m ... carry 46433 m", and the route never spawned within the session.
    const long = [
      s('boat', null, ['11050051', '11160149', '11250220']),
      s('stash', '11210222'),
      s('carry', null, ['11050227', '11410503', '09410798', '09851027', '09361099', '09481241', '09441368', '09571531', '09131702', '06851760', '05071775', '05251583', '04371537']),
      s('drop', '04701504'),
      s('carry', null, ['04531364', '05721262', '07231214', '08451223', '08211135', '09441047', '09561069', '08850866', '11300512', '14720550']),
      s('stash', '14800540'),
      s('boat', null, ['14790532', '16100640', '16840609', '17600570', '18940539', '20340514'])
    ]
    expect(carryLegsTooLong(long, walk)).toMatch(/^its carry leg at stage 3 is 27.2 km/)
    const short = [
      s('boat', null, ['11070058', '13310464']),
      s('stash', '13290469'),
      s('carry', null, ['13290469', '14220522']),
      s('drop', '14220522'),
      s('carry', null, ['14220522', '15120568']),
      s('stash', '15120568'),
      s('boat', null, ['15000549', '19970521'])
    ]
    expect(carryLegsTooLong(short, walk)).toBeUndefined()
  })

  it('trucks can be set 40 m off a road or trail, clear of water and buildings, near most stretches of both maps', () => {
    for (const worldName of ['rtbf_oscar_eight', 'rtbf_tien_giang']) {
      const terrain = tools.terrain(worldName)!
      const roads = tools.layers(worldName)!.roads
      let tried = 0
      let placed = 0
      for (let i = 0; i < roads.length; i += Math.max(1, Math.floor(roads.length / 40))) {
        const on = roads[i]!.points[Math.floor(roads[i]!.points.length / 2)]!
        tried++
        const spot = tools.offRoad(worldName, on, 40, 20, 5)
        if (!spot) continue
        placed++
        expect(Math.abs(spot.fromRoad - 40)).toBeLessThanOrEqual(5)
        expect(distance(spot.pos, on)).toBeLessThanOrEqual(540)
        for (const w of terrain.lists['water.lines'] ?? []) expect(distanceTo(w, spot.pos)!).toBeGreaterThanOrEqual(Number(w.data.avgWidth) / 2 + 25)
        for (const r of terrain.lists['roads.lines'] ?? []) expect(distanceTo(r, spot.pos)!).toBeGreaterThanOrEqual(Number(r.data.width) / 2 + 25)
        // Inside a flat site RW_2 measured on dry ground (a truck park in a hollow was skipped as on water, 2026-12-02).
        expect(onFlatSite(terrain.lists['flatAreas.sites'] ?? [])(spot.pos), `${worldName} ${spot.grid}`).toBe(true)
      }
      // The delta's paths mostly run on dikes between canals, so not every stretch there has dry ground beside it; on
      // Oscar Eight's hills a few stretches have no flat site that far off. The rest go to the nearest dry flat site.
      expect(placed / tried).toBeGreaterThan(worldName === 'rtbf_oscar_eight' ? 0.85 : 0.5)
    }
  })

  it('moves any site off the roads, trails and water to the nearest spot with a 5 m gap, on both maps', () => {
    for (const worldName of ['rtbf_oscar_eight', 'rtbf_tien_giang']) {
      const terrain = tools.terrain(worldName)!
      const roads = tools.layers(worldName)!.roads
      let tried = 0
      let placed = 0
      for (let i = 0; i < roads.length; i += Math.max(1, Math.floor(roads.length / 40))) {
        const on = roads[i]!.points[Math.floor(roads[i]!.points.length / 2)]!
        tried++
        const spot = tools.clearSpot(worldName, on, 15, 5)
        if (!spot) continue
        placed++
        // A flat site out to FAR_MOVE comes before a plain grid square within 300 m.
        expect(spot.moved).toBeLessThanOrEqual(1000)
        for (const w of terrain.lists['water.lines'] ?? []) expect(distanceTo(w, spot.pos)!).toBeGreaterThanOrEqual(Number(w.data.avgWidth) / 2 + 20)
        for (const r of terrain.lists['roads.lines'] ?? []) expect(distanceTo(r, spot.pos)!).toBeGreaterThanOrEqual(Number(r.data.width) / 2 + 20)
      }
      expect(placed / tried).toBeGreaterThan(0.9)
    }
  })

  it('Tien Giang: a site is moved onto a flat site, off the pond at 04270360 the water list cannot see', () => {
    // RW_2 skipped a cache drafted at 04270360 overnight on 2026-11-25 ("placed on water"); no waterway in the index
    // comes within 150 m of it, but a flat site 10 m away was measured dry.
    const flat = tools.terrain('rtbf_tien_giang')!.lists['flatAreas.sites'] ?? []
    const spot = tools.clearSpot('rtbf_tien_giang', [4275, 3605], 12, 5)!
    expect(spot.grid).not.toBe('04270360')
    expect(flat.some((f) => distance(positionOf(f)!, spot.pos) < 1)).toBe(true)
    expect(spot.moved).toBeLessThanOrEqual(300)
  })

  it('Tien Giang: a Mobile Mortar with no flat site in 300 m goes to a flat site further out, not a plain square (test 2026-12-01)', () => {
    // The planner put it at 07100070; the plain-square fallback moved it to 07280089, which RW_2 saw as water.
    const flat = tools.terrain('rtbf_tien_giang')!.lists['flatAreas.sites'] ?? []
    const spot = tools.clearSpot('rtbf_tien_giang', gridToPoint('07100070')!, 10, 5)!
    expect(spot).toBeDefined()
    expect(spot.grid).not.toBe('07280089')
    expect(flat.some((f) => distance(positionOf(f)!, spot.pos) < 1)).toBe(true)
    expect(spot.moved).toBeLessThanOrEqual(1000)
  })

  it('Tien Giang: a convoy RW_2 skipped overnight is moved onto one stretch of road, and so is every other', () => {
    // Performance run 2 (2026-11-25): start 06790540, points 05530538 and 05010543, end 05240504: "no road route".
    const kinds = ['MAIN ROAD', 'ROAD', 'TRACK', 'HIDE']
    const terrain = tools.terrain('rtbf_tien_giang')!
    const roads = (terrain.lists['roads.lines'] ?? []).filter((l) => kinds.includes(l.kind ?? ''))
    const centre = (grid: string): [number, number] => [Number(grid.slice(0, 4)) * 10 + 5, Number(grid.slice(4)) * 10 + 5]
    // What RW_2 does with the grids the app sends: each to the nearest road, then a route between each pair of them.
    const drives = (grids: string[]) => {
      const on = grids.map((g) => nearest(roads, centre(g), { maxDistance: 200, limit: 1 })[0]?.pos)
      return on.every((p) => p) && on.slice(1).every((p, i) => findRoute(roads, on[i]!, p!, { maxSnap: 1 }) !== undefined)
    }
    const at = (g: string) => centre(g)
    const skipped = ['06790540', '05530538', '05010543', '05240504']
    expect(drives(skipped)).toBe(false)
    const chain = tools.roadChain('rtbf_tien_giang', at(skipped[0]!), at(skipped[0]!), [at(skipped[1]!), at(skipped[2]!)], at(skipped[3]!), { kinds, snap: 200 })
    if (typeof chain !== 'object') throw new Error(String(chain))
    const grids = (c: typeof chain) => [c.start, ...c.stops, c.end].map((s) => (s === 'edge' ? '' : s.grid)).filter((g) => g !== '')
    expect(drives(grids(chain))).toBe(true)
    // Any start and end 1.5 km apart near a road: either refused, or every grid the app sends joins up.
    let checked = 0
    const step = Math.max(1, Math.floor(roads.length / 80))
    for (let i = 0; i < roads.length; i += step) {
      const p = (roads[i]!.data.points as [number, number][])[0]!
      const q: [number, number] = [p[0] + 1500 < terrain.worldSize ? p[0] + 1500 : p[0] - 1500, p[1]]
      const c = tools.roadChain('rtbf_tien_giang', p, p, [], q, { kinds, snap: 200 })
      if (typeof c !== 'object') continue
      checked++
      expect(drives(grids(c))).toBe(true)
    }
    expect(checked).toBeGreaterThan(40)
  })

  it('Tien Giang: the three supply lines of the overnight runs are judged as RW_2 judged them', () => {
    const lookup: RoadChainLookup = (from, anchor, stops, to, options) => tools.roadChain('rtbf_tien_giang', from, anchor, stops, to, options)
    const line = (drop: string, exitVia: string[] = []) => [
      { type: 'truck', from: 'edge', to: null, grid: null, waypoints: null, composition: null, waitSeconds: null },
      { type: 'drop', from: null, to: null, grid: drop, waypoints: null, composition: null, waitSeconds: 90 },
      { type: 'truck', from: null, to: 'edge', grid: null, waypoints: exitVia, composition: null, waitSeconds: null }
    ]
    // verify_roads2 drove this one: nothing to change.
    expect(stagesOnRoads(line('01240955', ['00190932']), {}, lookup)).toBeUndefined()
    // Run 5 entered and left on the same side; run 2 found no road for its first truck. Neither is sent as it was.
    for (const drop of ['06400981', '08000680']) {
      const judged = stagesOnRoads(line(drop), {}, lookup)
      expect(judged).toBeDefined()
      if (judged && 'stages' in judged) expect(stagesOnRoads(judged.stages, {}, lookup)).toBeUndefined()
    }
  })

  it('never sets a site on a building', () => {
    const terrain = tools.terrain('rtbf_tien_giang')!
    const buildings = (terrain.lists['buildings.buildings'] ?? []).flatMap((f) => {
      const at = positionOf(f)
      return at ? [at] : []
    })
    const villages = tools.layers('rtbf_tien_giang')!.villages
    for (const v of villages.slice(0, 15)) {
      const spot = tools.clearSpot('rtbf_tien_giang', v.pos, 20, 5)
      if (!spot) continue
      for (const b of buildings) expect(distance(b, spot.pos)).toBeGreaterThanOrEqual(23)
    }
  })

  it('the square-by-square summary of each map is small enough to hand to the AI', () => {
    for (const worldName of ['rtbf_oscar_eight', 'rtbf_tien_giang']) {
      const squares = tools.squares(worldName)
      expect(squares.length).toBeGreaterThan(50)
      expect(JSON.stringify(squares).length).toBeLessThan(200_000)
    }
  })

  it('places are kept when the map data is imported again', () => {
    store.addPlace('rtbf_oscar_eight', { name: 'Launch Site', kind: 'base', pos: [17800, 20380], notes: '' })
    const text = readFileSync(join(__dirname, '..', 'resources', 'maps', 'rtbf_oscar_eight.txt'), 'utf8')
    // A copy of the same data under another file name stands in for a newer export.
    return import('../src/shared/rw2/mapIndex').then(({ readMapIndex }) => {
      const map = store.importIndex(readMapIndex(text).doc!, { fileName: 'newer.txt', text })
      expect(map.places).toMatchObject([{ name: 'Launch Site', kind: 'base', pos: [17800, 20380], grid: '17802038' }])
      expect(store.removePlace('rtbf_oscar_eight', map.places[0]!.id)!.places).toEqual([])
    })
  })
})
