import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedBundledMaps } from '../src/main/mapLibrary'
import { MapTools } from '../src/main/mapTools'
import { MapStore } from '../src/main/storage/mapStore'
import { evaluateResultsRequest } from '../src/shared/aiJobs'
import { draftToMission, edgeEnds, photographSite, type DraftReply } from '../src/shared/aiDraft'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { COMPOSITIONS, compositionsFor } from '../src/shared/compositions'
import catalog from '../src/shared/missionCatalog.json'
import { cleanMission, emptyMission, nextDay, operatingArea, type ResultRow } from '../src/shared/mission'
import type { Point } from '../src/shared/mapSearch'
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
    await seedBundledMaps(maps, join(__dirname, '..', 'resources', 'maps'))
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
  it('passes over an exit the caller refuses, and leaves by another when it can', () => {
    const from: Point = [1305, 3085]
    const first = tools.edgeWater('rtbf_co_chien', from)!
    const near = (p: Point) => Math.hypot(p[0] - first.pos[0], p[1] - first.pos[1]) < 300
    const other = tools.edgeWater('rtbf_co_chien', from, (p) => !near(p))
    if (other) expect(near(other.pos)).toBe(false)
    const away = tools.edgeWater('rtbf_co_chien', [1445, 3725], undefined, first.pos)!
    expect(Math.hypot(away.pos[0] - first.pos[0], away.pos[1] - first.pos[1])).toBeGreaterThanOrEqual(300)
  })
  it('has villages of five or more homes on Co Chien', () => {
    const big = tools.villages('rtbf_co_chien').filter((v) => v.homes >= catalog.backgroundVillages.minHomes)
    expect(big.length).toBeGreaterThan(15)
  })
})
