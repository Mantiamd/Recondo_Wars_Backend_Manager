import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedBundledMaps } from '../src/main/mapLibrary'
import { MapTools } from '../src/main/mapTools'
import { MapStore } from '../src/main/storage/mapStore'
import { cleanPlace } from '../src/shared/mapLibrary'
import { bearing, findRoute, flatSitesNear, gridOf, nearest, summarizeArea, summarizeSquares, type Terrain } from '../src/shared/mapSearch'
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

  it('both load', () => {
    expect(store.list().map((m) => [m.worldName, m.worldSize])).toEqual([
      ['rtbf_oscar_eight', 20480],
      ['rtbf_tien_giang', 10240]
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
