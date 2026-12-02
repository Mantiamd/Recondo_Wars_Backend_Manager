import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { analysePerf, bySystem, judgeRow, parsePerf, perfMarkdown, rankRows } from '../src/shared/e2e/perf'
import { PERF_TESTED, perfCoverage, perfDraft, perfMapOf, TRIGGERED } from '../src/shared/e2e/perfMission'
import { simulateGame, type Directive } from '../src/shared/e2e/harness'
import { draftToMission, dryRingOf, gridToPoint } from '../src/shared/aiDraft'
import { distance, distanceTo, findRoute, flatSitesNear, gridOf, positionOf, ringReach } from '../src/shared/mapSearch'
import { parseSqf } from '../src/shared/sqf/codec'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { buildImport, checkMission, emptyMission } from '../src/shared/mission'
import { writeImport } from '../src/shared/rw2/importDocument'
import { emptyWorld } from '../src/shared/world'
import { MapStore } from '../src/main/storage/mapStore'
import { MapTools } from '../src/main/mapTools'
import { compositionsIn } from '../src/shared/compositions'
import { seedBundledMaps } from '../src/main/mapLibrary'

// Lines as the dedicated server wrote them in run 20261124_045142 (day 1), cut down.
const SERVER_RPT = [
  ' 4:56:51 RWT RUN ID 20261124_045142_s1',
  ' 4:56:51 RWT AUTO start at 23 s',
  ' 4:56:53 RWT IMPORT BEGIN destroy_1_1 destroy (1 of 8) at grid 05310506',
  ' 4:57:21 RWT IMPORT BEGIN footPatrol_1_1 footPatrol (2 of 8) at grid 04870538',
  ' 4:57:27 "RW Perf: Server fps 49 min 31 ai 20 groups 5 scripts 7 | players 1 ai 20 groups 6 (W/E/I/C 1/5/0/0) dynsim 5 | vehicles 1 dead 0 | markers 1 waypoints 119"',
  ' 4:57:27 "RW Perf: systems (groups/units/vehicles) Area patrols 1/5/0, Foot patrols 2/9/0, Convoys 0/0/0, Waterway boats 0/0/0, Civilian traffic 0/0/0, Objective defenders 2/6/0"',
  ' 4:57:49 RWT IMPORT BEGIN footPatrol_1_2 footPatrol (3 of 8) at grid 05560479',
  ' 4:58:14 RWT IMPORT BEGIN areaPatrol_1_1 areaPatrol (4 of 8) at grid 04960536',
  ' 4:58:32 "RW Perf: Server fps 48 min 48 ai 16 groups 5 scripts 7 | players 1 ai 16 groups 6 (W/E/I/C 1/5/0/0) dynsim 4 | vehicles 1 dead 4 | markers 1 waypoints 119"',
  ' 4:58:39 RWT IMPORT BEGIN boobyTrapArea_1_1 boobyTrapArea (5 of 8) at grid 05410491',
  ' 4:59:04 RWT IMPORT BEGIN reinforcements_1_1 reinforcements (6 of 8) at grid 04630490',
  ' 4:59:29 RWT IMPORT BEGIN staticDefense_1_1 staticDefense (7 of 8) at grid 05710556',
  ' 4:59:37 "RW Perf: Server fps 49 min 43 ai 21 groups 10 scripts 7 | players 1 ai 21 groups 11 (W/E/I/C 1/5/0/5) dynsim 4 | vehicles 1 dead 4 | markers 1 waypoints 124"',
  ' 4:59:54 RWT IMPORT BEGIN landAnimals_1_1 landAnimals (8 of 8) at grid 04950529',
  ' 5:00:19 RWT IMPORT summary: 8 pass, 0 warn, 0 error, 0 skip',
  ' 5:00:19 RWT AUTO done at 232 s'
].join('\n')

describe('reading performance from the RPT', () => {
  it("reads the Performance Monitor's lines and ties each to the visit it fell in", () => {
    const timeline = parsePerf(SERVER_RPT)
    expect(timeline.samples).toHaveLength(3)
    expect(timeline.samples[0]).toMatchObject({ source: 'module', fps: 49, fpsMin: 31, ai: 20, groups: 6, vehicles: 1, scripts: 7, players: 1 })
    expect(timeline.samples[0]!.systems!['Foot patrols']).toEqual([2, 9, 0])
    expect(timeline.windows.map((w) => w.id)).toEqual(['destroy_1_1', 'footPatrol_1_1', 'footPatrol_1_2', 'areaPatrol_1_1', 'boobyTrapArea_1_1', 'reinforcements_1_1', 'staticDefense_1_1', 'landAnimals_1_1'])
    expect(timeline.windows[1]).toMatchObject({ start: 30, end: 58 })

    const a = analysePerf(timeline)
    expect(a.source).toBe('module')
    expect(a.run).toMatchObject({ fpsMin: 31, peakAi: 21, samples: 3 })
    const foot = a.rows.find((r) => r.id === 'footPatrol_1_1')!
    expect(foot).toMatchObject({ measure: 'rough', samples: 1, fpsMin: 31, fpsAvg: 49 })
    // A visit with no sample in it or just after it says so rather than guessing.
    expect(a.rows.find((r) => r.id === 'footPatrol_1_2')!.measure).toBe('none')
    expect(a.systemPeaks['Foot patrols']).toEqual([2, 9, 0])
    expect(perfMarkdown(a).join('\n')).toMatch(/\*\*Rough:\*\*/)
  })

  it("reads the runner's RWT PERF lines, whatever keys they add, and measures each visit and contact on its own", () => {
    const rpt = [
      ' 23:59:00 RWT PERF baseline - - : t=1 fps=50 fpsMin=50 ai=4 groups=1 vehicles=0 scripts=5 newKey=9',
      ' 23:59:30 RWT IMPORT BEGIN convoy_1_1 convoy (1 of 2) at grid 01000100',
      ' 23:59:30 RWT PERF before convoy_1_1 convoy : fps=50 fpsMin=50 ai=4 groups=1 vehicles=0 objects=100 scripts=5',
      ' 23:59:45 RWT PERF sample convoy_1_1 convoy : fps=41 fpsMin=22 ai=16 groups=3 vehicles=4 scripts=9 own=12/2/4',
      ' 0:00:30 RWT PERF after convoy_1_1 convoy : fps=47 fpsMin=40 ai=16 groups=3 vehicles=4 objects=140 scripts=9 own=12/2/4',
      ' 0:00:31 RWT IMPORT BEGIN camp_1_1 camp (2 of 2) at grid 02000200',
      ' 0:00:31 RWT PERF before camp_1_1 camp : fps=47 ai=16 groups=3 vehicles=4 scripts=9',
      ' 0:01:31 RWT PERF after camp_1_1 camp : fps=46 fpsMin=45 ai=22 groups=4 vehicles=4 scripts=10 own=6/1/0',
      ' 0:01:40 RWT PERF before 03000300 contact : fps=46 ai=22 groups=4 vehicles=4',
      ' 0:03:40 RWT PERF contact 03000300 contact : fps=30 fpsMin=18 ai=46 groups=8 vehicles=6',
      ' 0:03:41 RWT DIRECTIVE OK contact 03000300 : 2 OPFOR groups within 800 m',
      ' 0:03:50 RWT PERF settle - - : fps=33 fpsMin=29 ai=46 groups=8 vehicles=6',
      ' 0:04:00 RWT IMPORT summary: 2 pass, 0 warn, 0 error, 0 skip',
      ' 0:04:05 RWT AUTO done at 305 s'
    ].join('\n')
    const timeline = parsePerf(rpt)
    // Over midnight the clock keeps counting.
    expect(timeline.done).toBe(305)
    expect(timeline.windows.map((w) => [w.id, w.kind, w.start, w.end])).toEqual([
      ['convoy_1_1', 'visit', 30, 91],
      ['camp_1_1', 'visit', 91, 160],
      ['03000300', 'contact', 160, 281]
    ])
    const a = analysePerf(timeline)
    expect(a.source).toBe('runner')
    expect(a.baseline).toMatchObject({ fps: 50, ai: 4, samples: 1 })
    expect(a.settle).toMatchObject({ fpsAvg: 33, fpsMin: 29 })
    const convoy = a.rows[0]!
    expect(convoy).toMatchObject({ measure: 'runner', fpsBefore: 50, fpsMin: 22, addedAi: 12, addedVehicles: 4, addedObjects: 40, addedScripts: 4, own: [12, 2, 4] })
    expect(judgeRow(convoy)).toBe('pass')
    const contact = a.rows[2]!
    expect(contact).toMatchObject({ kind: 'contact', fpsMin: 18, fpsAvg: 30, addedAi: 24 })
    expect(judgeRow(contact)).toBe('warn')
    // Heaviest first: the contact dropped the FPS most, then the convoy.
    expect(rankRows(a.rows, a.baseline?.fps).map((r) => r.id)).toEqual(['03000300', 'convoy_1_1', 'camp_1_1'])
    expect(bySystem(a.rows).map((s) => s.type)).toEqual(['contact at 03000300', 'convoy', 'camp'])
    // Named for what the contact was there to set off.
    const named = analysePerf(timeline, { '03000300': { id: 'reinforcements_1_1', type: 'reinforcements' } })
    expect(bySystem(named.rows)[0]!.type).toBe('reinforcements, set off by contact')
    expect(perfMarkdown(named).join('\n')).toContain('contact at 03000300, setting off reinforcements_1_1 (reinforcements)')
    const md = perfMarkdown(a).join('\n')
    expect(md).toMatch(/Heaviest systems first/)
    expect(md).toMatch(/\| \*\*WARN\*\* \| contact at 03000300 \|/)
  })

  it('says when there is nothing to read', () => {
    const a = analysePerf(parsePerf(' 1:00:00 RWT AUTO start at 1 s\n 1:00:05 RWT AUTO done at 6 s'))
    expect(a.source).toBe('none')
    expect(perfMarkdown(a).join('\n')).toMatch(/No performance lines/)
  })

  it('reads the simulated game, contacts and all', () => {
    const importText = buildImportFor(['footPatrol', 'camp'])
    const sim = simulateGame(importText, [['contact', '01000100']] as Directive[], 'r1')
    expect(sim.results.directives).toEqual([{ verb: 'contact', id: '01000100', ok: true, detail: 'simulated' }])
    const a = analysePerf(parsePerf(sim.rpt))
    expect(a.source).toBe('runner')
    expect(a.rows.map((r) => [r.kind, r.addedAi])).toEqual([
      ['visit', 4],
      ['visit', 4],
      ['contact', 8]
    ])
  })
})

function buildImportFor(types: string[]): string {
  const assets = startingCampaignAssets('nva_vc')
  const mission = { ...emptyMission(1, 'rtbf_tien_giang'), guidance: '' }
  const { mission: built } = draftToMission(
    { title: 'T', concept: 'C', instructions: types.map((system, i) => ({ system, name: system, grid: `0${i + 1}000100`, targetGrid: null, faction: null, tier: null, entityId: null, reason: 'r' })) },
    mission,
    assets,
    emptyWorld(),
    'seal',
    undefined,
    { random: () => 0, everySystem: true }
  )
  return writeImport(buildImport('C1', built))
}

describe('which systems the performance test covers', () => {
  it('every RW_2 instruction type is spawned, in the baseline, hand placed or excluded', () => {
    const unclassified = perfCoverage().filter((c) => c.how === 'unclassified')
    expect(unclassified.map((c) => c.id)).toEqual([])
    expect(perfCoverage().filter((c) => c.how === 'spawned').length).toBe(PERF_TESTED.length)
  })
})

describe('the performance mission on Tien Giang', () => {
  let dir: string
  let tools: MapTools
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-perf-'))
    const store = new MapStore(dir)
    await seedBundledMaps(store, join(__dirname, '..', 'resources', 'maps'))
    tools = new MapTools(store)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('places every system on its own patch of suitable ground, and the app builds each one with no mission error', () => {
    const terrain = tools.terrain('rtbf_tien_giang')!
    const plan = perfDraft(perfMapOf(terrain), { profileId: 'seal' })
    expect(plan.skipped).toEqual([])
    const asked = plan.reply.instructions.filter((i) => !plan.helpers.includes(i.name))
    expect(asked.map((i) => i.system).sort()).toEqual([...PERF_TESTED].sort())
    // One contact and one spotter per triggered system.
    expect(plan.contacts).toHaveLength(TRIGGERED.length)
    expect(plan.helpers).toHaveLength(TRIGGERED.length)
    const grids = asked.map((i) => i.grid || i.sites?.[0])
    expect(new Set(grids).size).toBe(grids.length)

    const assets = startingCampaignAssets('nva_vc')
    const current = { ...emptyMission(1, 'rtbf_tien_giang'), guidance: '' }
    const { mission, dropped } = draftToMission(plan.reply, current, assets, emptyWorld(), 'seal', undefined, {
      random: () => 0,
      everySystem: true,
      fields: (p, w) => tools.fields('rtbf_tien_giang', p, w),
      clearSpot: (p, r, g) => tools.clearSpot('rtbf_tien_giang', p, r, g),
      offRoad: (p, m, r, g) => tools.offRoad('rtbf_tien_giang', p, m, r, g),
      waterPath: (from, to) => tools.route('rtbf_tien_giang', from, to, 'boat')?.points
    })
    // Every system is built, whatever the author's rules forbid in a campaign (the test needs them all).
    const built = new Set(mission.instructions.map((i) => i.type))
    for (const id of PERF_TESTED) expect(built.has(id), `${id} built (${dropped.join('; ')})`).toBe(true)
    // Waterway Ambience steers straight from point to point, so its route is laid along the channel: no leg longer than
    // the step (with a little for the 10 m grid squares), every point on a waterway of the index. Overnight on
    // 2026-11-25 a 1.2 km leg cut across land and both its boats ran aground.
    const boats = mission.instructions.find((i) => i.type === 'waterwayAmbience')!
    const way = [boats.grid, ...(parseSqf(boats.extra.waypointGrids!) as string[])].map((g) => gridToPoint(g)!)
    expect(way.length).toBeGreaterThan(4)
    for (let k = 1; k < way.length; k++) expect(distance(way[k - 1]!, way[k]!), `leg ${k}`).toBeLessThanOrEqual(150 + 15)
    const water = tools.terrain('rtbf_tien_giang')!.lists['water.lines'] ?? []
    // Every leg stays in the channel along its whole length, not only at its ends (bends were cut on 2026-11-25), within
    // the channel's half width and 8 m for the 10 m grid squares.
    for (let k = 1; k < way.length; k++) {
      const [a, b] = [way[k - 1]!, way[k]!]
      const n = Math.max(1, Math.ceil(distance(a, b) / 10))
      for (let t = 0; t <= n; t++) {
        const p: [number, number] = [a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n]
        expect(Math.min(...water.map((w) => distanceTo(w, p)! - Number(w.data.avgWidth) / 2)), `leg ${k} to ${gridOf(b)}`).toBeLessThanOrEqual(8)
      }
    }
    // RW_2 skips these when their grid is on water, and the index's water list misses low hollows (overnight 2026-11-25:
    // a mortar, a cache and an area patrol). Each lands on a flat site, which RW_2 measured on dry ground.
    const skipsOnWater = ['areaPatrol', 'brightlight', 'camp', 'destroy', 'destroyComms', 'generic', 'hvt', 'mobileMortar', 'poo', 'pow', 'photograph', 'soilSample']
    const flat = (tools.terrain('rtbf_tien_giang')!.lists['flatAreas.sites'] ?? []).map((f) => positionOf(f)!)
    for (const i of mission.instructions.filter((m) => skipsOnWater.includes(m.type))) {
      const p = gridToPoint(i.grid)!
      expect(flat.some((q) => distance(p, q) < 1), `${i.label} at ${i.grid}`).toBe(true)
    }
    // RW_2 snaps each end of a road leg to the nearest road and routes over the live network, so every leg must join
    // the roads within a few metres at both ends (overnight 2026-11-25 a convoy started on a trail piece that joins
    // nothing, 1.2 km from the network its route was found on).
    const roadsOnly = (tools.terrain('rtbf_tien_giang')!.lists['roads.lines'] ?? []).filter((l) => ['MAIN ROAD', 'ROAD', 'TRACK', 'HIDE'].includes(l.kind ?? ''))
    const drives = (from: string, to: string) => {
      const r = findRoute(roadsOnly, gridToPoint(from)!, gridToPoint(to)!, { maxSnap: 10 })
      return r !== undefined
    }
    const convoy = mission.instructions.find((i) => i.type === 'convoy')!
    const stops = [String(convoy.overrides.startGrid), ...(parseSqf(convoy.extra.poiGrid ?? '[]') as string[]), String(convoy.overrides.endGrid)]
    for (let k = 1; k < stops.length; k++) expect(drives(stops[k - 1]!, stops[k]!), `convoy ${stops[k - 1]} to ${stops[k]}`).toBe(true)
    const errors = checkMission(mission, { campaign: { id: 'c', maps: ['rtbf_tien_giang'] }, assets, profileId: 'seal' }).filter((i) => i.level === 'error')
    expect(errors.map((e) => e.message)).toEqual([])
  })

  it('copies and a chosen set of systems', () => {
    const plan = perfDraft(perfMapOf(tools.terrain('rtbf_tien_giang')!), { systems: ['reinforcements', 'convoy', 'nonsense'], copies: 3 })
    expect(plan.reply.instructions.filter((i) => i.system === 'convoy')).toHaveLength(3)
    expect(plan.contacts).toHaveLength(3)
    expect(plan.skipped).toEqual(['nonsense: not a system the app can build from a grid.'])
  })

  it("gives each system that takes a composition one from the author's library, a different one per copy", () => {
    const terrain = tools.terrain('rtbf_tien_giang')!
    const library = compositionsIn(['nva', 'vc'], 'seal')
    const plan = perfDraft(perfMapOf(terrain), { systems: ['destroy', 'footPatrol', 'generic'], copies: 3, library })
    const destroys = plan.reply.instructions.filter((i) => i.system === 'destroy')
    expect(new Set(destroys.map((i) => i.composition)).size).toBe(3)
    for (const i of destroys) expect(library.find((c) => c.id === i.composition)?.fits).toContain('destroy')
    expect(plan.reply.instructions.filter((i) => i.system === 'footPatrol').every((i) => i.composition === null)).toBe(true)
    expect(plan.compositions).toHaveLength(6)
    const { mission, dropped } = draftToMission(plan.reply, { ...emptyMission(1, 'rtbf_tien_giang'), guidance: '' }, startingCampaignAssets('nva_vc'), emptyWorld(), 'seal', undefined, {
      random: () => 0,
      everySystem: true,
      clearSpot: (p, r, g) => tools.clearSpot('rtbf_tien_giang', p, r, g)
    })
    const sited = mission.instructions.filter((i) => i.composition)
    expect(sited, dropped.join('; ')).toHaveLength(6)
    for (const i of sited) expect(JSON.parse(i.extra.composition!).length).toBeGreaterThan(0)
    // Without a library the mod's own sites, as before.
    expect(perfDraft(perfMapOf(terrain), { systems: ['destroy'] }).reply.instructions.every((i) => i.composition === null)).toBe(true)
  })

  it('--compositions all puts every composition the campaign may use on the map once, and the app builds each one', () => {
    const terrain = tools.terrain('rtbf_tien_giang')!
    const library = compositionsIn(['nva', 'vc'], 'seal').filter((c) => c.state !== 'destroyed')
    // Every system as well, as `--compositions all` runs it: the map must have a patch for each (run 2026-12-01 ran out).
    const plan = perfDraft(perfMapOf(terrain), { profileId: 'seal', library, everyComposition: true })
    expect(plan.skipped).toEqual([])
    for (const id of PERF_TESTED) expect(plan.reply.instructions.some((i) => i.system === id), id).toBe(true)
    expect(plan.contacts).toHaveLength(TRIGGERED.length)
    const given = plan.reply.instructions.map((i) => i.composition).filter(Boolean)
    expect([...new Set(given)].sort()).toEqual(library.map((c) => c.id).sort())
    const assets = startingCampaignAssets('nva_vc')
    const { mission, dropped } = draftToMission(plan.reply, { ...emptyMission(1, 'rtbf_tien_giang'), guidance: '' }, assets, emptyWorld(), 'seal', undefined, {
      random: () => 0,
      everySystem: true,
      fields: (p, w) => tools.fields('rtbf_tien_giang', p, w),
      clearSpot: (p, r, g) => tools.clearSpot('rtbf_tien_giang', p, r, g),
      offRoad: (p, m, r, g) => tools.offRoad('rtbf_tien_giang', p, m, r, g),
      waterPath: (from, to) => tools.route('rtbf_tien_giang', from, to, 'boat')?.points
    })
    expect([...new Set(mission.instructions.map((i) => i.composition).filter(Boolean))].sort(), dropped.join('; ')).toEqual(library.map((c) => c.id).sort())
    const errors = checkMission(mission, { campaign: { id: 'c', maps: ['rtbf_tien_giang'] }, assets, profileId: 'seal' }).filter((i) => i.level === 'error')
    expect(errors.map((e) => e.message)).toEqual([])
  })

  it('--at puts each system at the grids given, and the app moves each mortar off the water onto a flat site (test 2026-12-01)', () => {
    // The grids queued for the mortar fix test: 07100070 failed on 2026-12-01; the rest are on Tien Giang's south
    // river, where no flat site is clear within 300 m and the app now goes up to 1 km for one.
    const grids = ['07100070', '01300430', '02200040', '03700040', '04600130', '05800040', '06400070', '09700040']
    const terrain = tools.terrain('rtbf_tien_giang')!
    const plan = perfDraft(perfMapOf(terrain), { systems: ['mobileMortar'], grids: [...grids, 'nonsense'] })
    expect(plan.skipped).toEqual(['nonsense: not an 8-digit grid.'])
    const asked = plan.reply.instructions.filter((i) => !plan.helpers.includes(i.name))
    expect(asked.map((i) => i.grid)).toEqual(grids)
    expect(new Set(asked.map((i) => i.name)).size).toBe(grids.length)
    const { mission } = draftToMission(plan.reply, { ...emptyMission(1, 'rtbf_tien_giang'), guidance: '' }, startingCampaignAssets('nva_vc'), emptyWorld(), 'sog', undefined, {
      random: () => 0,
      everySystem: true,
      clearSpot: (p, r, g, avoid, awayBy, flatOnly, ring) => tools.clearSpot('rtbf_tien_giang', p, r, g, avoid, awayBy, flatOnly, ring)
    })
    const flat = (terrain.lists['flatAreas.sites'] ?? []).map((f) => positionOf(f)!)
    const mortars = mission.instructions.filter((i) => i.type === 'mobileMortar')
    expect(mortars).toHaveLength(grids.length)
    expect(mortars.map((m) => m.grid)).not.toContain('07280089')
    for (const m of mortars) expect(flat.some((f) => distance(f, gridToPoint(m.grid)!) < 15), `${m.id} at ${m.grid}`).toBe(true)
    // 06400070 went to 06260102 on 2026-12-01, whose ring the canals cut up: the mortar found no firing position.
    expect(mortars.map((m) => m.grid)).not.toContain('06260102')
  })

  it('a mortar goes to the flat site with the most dry ground its crew can walk to in its firing ring (test 2026-12-02)', () => {
    const ring = dryRingOf('mobileMortar', {})!
    expect(ring).toEqual({ min: 200, max: 800 })
    expect(dryRingOf('destroy', {})).toBeUndefined()
    const terrain = tools.terrain('rtbf_tien_giang')!
    const sites = terrain.lists['flatAreas.sites'] ?? []
    const water = terrain.lists['water.lines'] ?? []
    const at: [number, number] = [6405, 705]
    const plain = tools.clearSpot('rtbf_tien_giang', at, 10, 5)!
    const chosen = tools.clearSpot('rtbf_tien_giang', at, 10, 5, [], 0, false, ring)!
    expect(plain.grid).toBe('06260102')
    expect(ringReach(sites, water, chosen.pos, ring)).toBeGreaterThan(ringReach(sites, water, plain.pos, ring))
    expect(chosen.moved).toBeLessThanOrEqual(1000)
    expect(flatSitesNear(sites, chosen.pos, { within: 15 }).length).toBeGreaterThan(0)
  })
})
