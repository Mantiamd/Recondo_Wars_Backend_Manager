import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AiCall, AiProvider, AiReply } from '../src/main/ai/provider'
import { AiService } from '../src/main/aiService'
import { seedMaps } from './seededMaps'
import { MapTools } from '../src/main/mapTools'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import { draftMissionRequest, DRAFTABLE, draftToMission, gridToPoint, MAP_TOOLS, missedTargetsFor, steeredAlong, stopsByTrails, steeredRoute, readDraft, runMapTool, type DraftReply, type MapLookups } from '../src/shared/aiDraft'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { compositionById } from '../src/shared/compositions'
import { checkMission, emptyMission } from '../src/shared/mission'
import { isObjective } from '../src/shared/rules'
import { systemFor } from '../src/shared/rw2/registry'
import { emptyWorld } from '../src/shared/world'
import { roadChain as chainOn, type Point } from '../src/shared/mapSearch'

const assets = startingCampaignAssets('nva_vc')

describe('what the AI may draft', () => {
  it('is a list of real systems placed at a grid, or at a list of sites', () => {
    expect(DRAFTABLE.length).toBeGreaterThan(20)
    for (const entry of DRAFTABLE) {
      const system = systemFor('instruction', entry.id)!
      expect(system.fields.includes('grid') || system.fields.includes('sites'), entry.id).toBe(true)
      expect(entry.placement.length, entry.id).toBeGreaterThan(10)
    }
    // Systems that need Eden objects are left to the user.
    expect(DRAFTABLE.find((s) => s.id === 'staticDefense')).toMatchObject({ answers: ['sites'] })
    for (const id of ['aiCrew', 'homeBase']) expect(DRAFTABLE.map((s) => s.id)).not.toContain(id)
    expect(DRAFTABLE.find((s) => s.id === 'mobileMortar')).toMatchObject({ takesTarget: true, usesTroops: true })
    expect(DRAFTABLE.find((s) => s.id === 'ambientSound')).toMatchObject({ usesTroops: false })
  })

  it('gives the model the guidance, the enemy and the world on the mission’s map, with read-only map tools', () => {
    const mission = { ...emptyMission(2, 'rtbf_oscar_eight'), guidance: 'A quiet trail watch near the river.' }
    const state = emptyWorld()
    state.entity.push(
      { id: 1, values: { name: 'Trail patrol', kind: 'force', side: 'opfor', map: 'rtbf_oscar_eight', grid: '10910805', status: 'active' }, createdAt: '', updatedAt: '' },
      { id: 2, values: { name: 'Delta camp', kind: 'camp', side: 'opfor', map: 'rtbf_tien_giang', status: 'active' }, createdAt: '', updatedAt: '' }
    )
    const request = draftMissionRequest({ campaign: { name: 'Rhino', cycle: 2, gameTime: '1964-01-25T06:00', blufor: 'MACV-SOG', enemy: 'NVA / Viet Cong' }, mission, assets, state, worldSize: 20480 })
    expect(request.job).toBe('draftMission')
    expect(request.user).toContain('A quiet trail watch near the river.')
    expect(request.user).toContain('"name": "Trail patrol"')
    expect(request.user).not.toContain('Delta camp')
    expect(request.user).toContain('"doesNotUse"')
    expect(request.system).toContain('never how hard anything is to fight')
    expect(request.tools!.map((t) => t.name)).toEqual(['map_overview', 'look_at', 'flat_ground', 'route'])
    for (const tool of MAP_TOOLS) expect(tool.schema).toMatchObject({ type: 'object', additionalProperties: false })
    const schema = request.schema as { properties: { instructions: { items: { properties: { faction: { enum: string[] } } } } } }
    // Empty for a system with no troops: no field may be null (the API's limit on union fields).
    expect(schema.properties.instructions.items.properties.faction.enum).toEqual(['', 'nva', 'vc'])
  })
})

describe('a route RW_2 steers straight', () => {
  // An L-shaped channel: east 600 m from (1005, 1005), then north 600 m.
  const path = (from: [number, number], to: [number, number]) => (from[1] === to[1] || from[0] === to[0] ? [from, to] : [from, [to[0], from[1]] as [number, number], to])

  it('is laid along the water, a point at least every 150 m and at the bend, ending on the planner’s own grids', () => {
    const laid = steeredAlong('01000100', ['01600160'], [], path)!
    const pts = laid.waypoints.map((g) => gridToPoint(g)!)
    expect(laid.waypoints.at(-1)).toBe('01600160')
    expect(pts).toContainEqual([1605, 1005])
    let from = gridToPoint('01000100')!
    for (const p of pts) {
      expect(Math.hypot(p[0] - from[0], p[1] - from[1])).toBeLessThanOrEqual(150)
      from = p
    }
  })

  it('keeps each pause on its own waypoint, leaves a leg with no path straight, and changes nothing when no leg has one', () => {
    const laid = steeredAlong('01000100', ['01600100', '01600160'], [1, 2], path)!
    expect(laid.waypoints[laid.haltAt[0]! - 1]).toBe('01600100')
    expect(laid.waypoints[laid.haltAt[1]! - 1]).toBe('01600160')
    const someNone = steeredAlong('01000100', ['01600100', '01600160'], [], (a, b) => (b[1] === 1605 ? undefined : path(a, b)))!
    expect(someNone.waypoints.slice(-2)).toEqual(['01600100', '01600160'])
    expect(steeredAlong('01000100', ['01600160'], [1], () => undefined)).toBeUndefined()
  })

  it('lays a Boat Route from its startGrid to its endGrid, the end staying the planner’s, and leaves an edge start to RW_2 (2026-11-26: a boat lost on a 4-point route)', () => {
    // Start 01000100, the planner's one waypoint at the bend's far side, end at 01600160.
    const laid = steeredRoute('09990999', { startGrid: '01000100', waypoints: ['01600100'], haltAt: [1], endGrid: '01600160' }, path)!
    expect(laid.waypoints[laid.haltAt[0]! - 1]).toBe('01600100')
    // The leg up to the end is laid, but the end itself is not repeated as a waypoint (RW_2 adds it).
    expect(laid.waypoints).not.toContain('01600160')
    expect(gridToPoint(laid.waypoints.at(-1)!)![1]).toBeGreaterThan(1005)
    // An empty start begins at grid, as RW_2 does (the water nearest grid).
    expect(steeredRoute('01000100', { waypoints: ['01600160'] }, path)!.waypoints).toContain('01600100')
    // From the edge: the first waypoint stays where it is and only the legs after it are laid.
    const edge = steeredRoute('09990999', { startGrid: 'edge', waypoints: ['01000100', '01600160'], haltAt: [1, 2] }, path)!
    expect(edge.waypoints[0]).toBe('01000100')
    expect(edge.haltAt[0]).toBe(1)
    expect(edge.waypoints[edge.haltAt[1]! - 1]).toBe('01600160')
  })

  it('ends a leg where the water is when the planner’s point is off it, and lays the way back on a loop', () => {
    // The water stops 50 m short of the planner's last point.
    const short = (from: [number, number], to: [number, number]) => [from, [to[0], from[1]] as [number, number], [to[0], to[1] - 50] as [number, number]]
    const laid = steeredAlong('01000100', ['01600160'], [1], short)!
    expect(laid.waypoints.at(-1)).toBe('01600155')
    expect(laid.waypoints[laid.haltAt[0]! - 1]).toBe('01600155')
    // A loop comes back along the water to within one step of the start, which RW_2 closes straight.
    const round = steeredAlong('01000100', ['01600100'], [], path, true)!
    const last = gridToPoint(round.waypoints.at(-1)!)!
    expect(round.waypoints.length).toBe(7)
    expect(Math.hypot(last[0] - 1005, last[1] - 1005)).toBeLessThanOrEqual(150)
  })
})

describe('turning a draft into a mission', () => {
  const reply = (instructions: Partial<DraftReply['instructions'][number]>[]): DraftReply => ({
    title: ' Trail watch ',
    concept: 'A quiet watch.',
    instructions: instructions.map((i) => ({ system: 'footPatrol', name: 'Patrol', grid: '1091 0805', targetGrid: null, faction: 'nva', tier: null, entityId: null, reason: 'On the trail.', ...i }))
  })
  const state = emptyWorld()
  state.entity.push({ id: 7, values: { name: 'Trail patrol', side: 'opfor' }, createdAt: '', updatedAt: '' })
  const current = { ...emptyMission(2, 'rtbf_oscar_eight'), guidance: 'Watch the trail.', debug: true }

  it('builds each instruction from the campaign’s enemy assets and keeps the user’s own settings', () => {
    const { mission, dropped } = draftToMission(reply([{ entityId: 7 }, { system: 'camp', name: 'Camp', faction: 'vc', tier: 'mainForce', grid: '11000900' }]), current, assets, state)
    expect(dropped).toEqual([])
    expect(mission).toMatchObject({ title: 'Trail watch', concept: 'A quiet watch.', guidance: 'Watch the trail.', debug: true, cycle: 2 })
    expect(mission.instructions).toMatchObject([
      { type: 'footPatrol', id: 'footPatrol_2_1', label: 'Patrol', grid: '10910805', faction: 'nva', entity: 7, note: 'On the trail.' },
      { type: 'camp', id: 'camp_2_1', faction: 'vc', tier: 'mainForce', grid: '11000900', entity: null }
    ])
    expect((mission.instructions[0]!.overrides.unitClassnames as string[])[0]).toBe('O_hssn_pavn65_squadleader_type56')
    expect((mission.instructions[1]!.overrides.sentryClassnames as string[])[0]).toBe('O_hssn_nlf68_squadleader_ak_regionalforce')
    expect(checkMission(mission, { campaign: { id: 'RW_X', maps: ['rtbf_oscar_eight'] }, assets, worldSizes: { rtbf_oscar_eight: 20480 } })).toEqual([])
  })

  it('moves a convoy’s start, points and end onto one stretch of road, and leaves out one no road joins', () => {
    const convoy = { system: 'convoy', name: 'Convoy', grid: '11000900', startGrid: '', endGrid: 'edge', waypoints: ['11500900', '12000900'] }
    const asked: unknown[] = []
    // The start and the second point lie on a piece of road that joins nothing; the end is a map edge it reaches.
    const roadChain: NonNullable<Parameters<typeof draftToMission>[6]>['roadChain'] = (from, anchor, stops, to, { kinds, snap, edgeEnd }) => {
      asked.push({ from, anchor, stops, to, kinds, snap, edgeEnd })
      return {
        start: { pos: [11005, 9205], grid: '11000920', moved: 200 },
        stops: [{ pos: stops[0]!, grid: '11500900', moved: 0 }, { pos: [12005, 9205], grid: '12000920', moved: 200 }],
        end: 'edge',
        startAt: [11005, 9205],
        endAt: [20475, 9205],
        startSide: 1,
        endSide: 3
      }
    }
    const { mission, dropped } = draftToMission(reply([convoy]), current, assets, state, 'sog', undefined, { roadChain })
    expect(asked).toEqual([{ from: [11005, 9005], anchor: [11005, 9005], stops: [[11505, 9005], [12005, 9005]], to: 'edge', kinds: ['MAIN ROAD', 'ROAD', 'TRACK', 'HIDE'], snap: 200, edgeEnd: 'farthest' }])
    const made = mission.instructions[0]!
    expect(made.grid).toBe('11000900')
    expect(made.overrides.startGrid).toBe('11000920')
    expect(made.overrides.endGrid).toBe('edge')
    expect(made.extra.poiGrid).toContain('12000920')
    expect(dropped).toEqual([
      'Convoy: its start moved 200 m from 11000900 to 11000920, onto the stretch of road its route runs on.',
      'Convoy: its point 2 moved 200 m from 12000900 to 12000920, onto the stretch of road its route runs on.'
    ])
    const none = draftToMission(reply([convoy]), current, assets, state, 'sog', undefined, { roadChain: () => 'no one stretch of road it may drive on comes within 1000 m of its start' })
    expect(none.mission.instructions).toEqual([])
    expect(none.dropped).toEqual(['Convoy: left out, because RW_2 would find no road route for it: no one stretch of road it may drive on comes within 1000 m of its start.'])
  })

  it('sends a supply line out by another side of the map, and leaves out one no road joins', () => {
    const stages = [
      { type: 'truck', from: 'edge', to: null, grid: null, waypoints: null, composition: null, waitSeconds: null },
      { type: 'drop', from: null, to: null, grid: '11000900', waypoints: null, composition: null, waitSeconds: 90 },
      { type: 'truck', from: null, to: 'edge', grid: null, waypoints: null, composition: null, waitSeconds: null }
    ]
    const line = { system: 'logisticsRoute', name: 'Supply line', grid: '11000900', stages }
    // A road across the map at the drop's northing: in by the east edge, nearest the drop, and RW_2 would leave by it again.
    const road = { id: '1', kind: 'ROAD', data: { startNode: 1, endNode: 2, points: [[0, 9005], [20480, 9005]] } }
    const roadChain: NonNullable<Parameters<typeof draftToMission>[6]>['roadChain'] = (from, anchor, stops, to, o) => chainOn([road], from, anchor, stops, to, { ...o, worldSize: 20480 })
    const { mission, dropped } = draftToMission(reply([line]), current, assets, state, 'sog', undefined, { roadChain })
    expect(mission.instructions[0]!.extra.stages).toContain('00000900')
    expect(dropped).toEqual(['Supply line: the truck leg at stage 3 leaves by the map edge road at 00000900, since a supply line must leave by another side of the map than it came in by.'])
    const none = draftToMission(reply([line]), current, assets, state, 'sog', undefined, { roadChain: () => 'no stretch of road near its stops reaches the map edge' })
    expect(none.mission.instructions).toEqual([])
    expect(none.dropped).toEqual(['Supply line: left out, because RW_2 would find no road route for the truck leg at stage 1: no stretch of road near its stops reaches the map edge.'])
  })

  it('takes the five-day forecast and plays the first day in its weather', () => {
    const forecast = [{ weather: 'fog', note: 'Valley fog until mid-morning.' }, { weather: 'clear', note: '' }, { weather: 'lightrain', note: '' }, { weather: 'overcast', note: '' }, { weather: 'clear', note: '' }]
    const { mission } = draftToMission({ ...reply([{}]), forecast }, current, assets, state)
    expect(mission.forecast).toEqual(forecast)
    expect(mission.sections.weather).toEqual({ defaultWeather: 'fog', defaultTime: 'none' })
    // A forecast with weather the game does not have is left out, not guessed at.
    expect(draftToMission({ ...reply([{}]), forecast: [{ weather: 'blizzard', note: '' }] }, current, assets, state).mission.forecast).toBeUndefined()
    const request = draftMissionRequest({ campaign: { name: 'Rhino', cycle: 2, gameTime: '1964-01-25T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, mission: current, assets, state })
    const schema = request.schema as { required: string[]; properties: { forecast: { items: { properties: { weather: { enum: string[] } } } } } }
    expect(schema.required).toContain('forecast')
    expect(schema.properties.forecast.items.properties.weather.enum).toEqual(['clear', 'overcast', 'lightrain', 'thunderstorm', 'fog', 'densefog'])
    expect(request.system).toContain('Give a forecast of five days')
  })

  it('takes the hour the game starts at on day 1', () => {
    expect(draftToMission({ ...reply([{}]), startTime: '03:00' }, current, assets, state).mission.startTime).toBe('03:00')
    // Read leniently: "3:00" and "0300" are the same hour; anything else is no start time.
    expect(draftToMission({ ...reply([{}]), startTime: '3:00' }, current, assets, state).mission.startTime).toBe('03:00')
    expect(draftToMission({ ...reply([{}]), startTime: '0300' }, current, assets, state).mission.startTime).toBe('03:00')
    expect(draftToMission({ ...reply([{}]), startTime: 'before dawn' }, current, assets, state).mission.startTime).toBeUndefined()
    expect(draftToMission(reply([{}]), current, assets, state).mission.startTime).toBeUndefined()
    const request = draftMissionRequest({ campaign: { name: 'Rhino', cycle: 2, gameTime: '1964-01-25T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, mission: current, assets, state })
    expect((request.schema as { required: string[] }).required).toContain('startTime')
    expect(request.system).toContain('Give startTime')
  })

  it('on the next day of a mission, only adds to what is carried over', () => {
    const dayOne = draftToMission(reply([{ system: 'destroy', name: 'Cache', grid: '11000900', faction: null }]), current, assets, state).mission
    const dayTwo = { ...dayOne, cycle: 3, day: 2, firstCycle: 2, title: 'Trail watch', forecast: [{ weather: 'clear', note: '' }] }
    const request = draftMissionRequest({ campaign: { name: 'Rhino', cycle: 3, gameTime: '1964-01-26T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, mission: dayTwo, assets, state })
    expect(request.user).toContain('"continuingTheMission"')
    expect(request.user).toContain('"carriedOver"')
    expect(request.user).not.toContain('"draftSoFar"')
    expect(request.system).toContain('Return only what is to be ADDED for the new day')
    expect(request.system).toContain('the replacements are part of what is to be added')
    const { mission } = draftToMission({ ...reply([{ system: 'tracker', name: 'Trackers', grid: '11200910' }]), title: 'Something else' }, dayTwo, assets, state)
    expect(mission.title).toBe('Trail watch')
    expect(mission.instructions.map((i) => i.id)).toEqual(['destroy_2_1', 'tracker_3_1'])
    // Nothing added leaves the day as it was carried over.
    expect(draftToMission(reply([]), dayTwo, assets, state).mission.instructions.map((i) => i.id)).toEqual(['destroy_2_1'])
  })

  it('takes a target only for a system that has one, and ignores what it does not know', () => {
    const { mission, dropped } = draftToMission(
      reply([
        { system: 'mobileMortar', targetGrid: '1200 0900' },
        { system: 'camp', targetGrid: '1200 0900', entityId: 99, tier: 'elite' },
        { system: 'homeBase', name: 'Prisoners' },
        { system: 'teleporter', name: 'Magic' }
      ]),
      current,
      assets,
      state
    )
    expect(mission.instructions.map((i) => [i.type, i.overrides.targetGrid, i.entity, i.tier])).toEqual([
      ['mobileMortar', '12000900', null, ''],
      ['camp', undefined, null, '']
    ])
    expect(dropped).toEqual(["Prisoners: the AI may not draft 'homeBase'.", "Magic: the AI may not draft 'teleporter'."])
  })

  it('Mobile AA: drafted in both profiles with the module’s own crew and gun, and never counted as an objective', () => {
    // The user, 21 December 2026: the AI may place it, SEAL often far from the objectives, spawned at mission start,
    // with the classnames the module has by default.
    for (const profile of ['seal', 'sog'] as const) {
      const { mission, dropped } = draftToMission(reply([{ system: 'mobileAA', name: 'AA crew', grid: '11500950' }]), current, assets, state, profile)
      expect(dropped, profile).toEqual([])
      const aa = mission.instructions.find((i) => i.type === 'mobileAA')!
      expect(aa.overrides.crewClassnames, profile).toBeUndefined()
      expect(aa.overrides.gunClass, profile).toBeUndefined()
      expect(aa.overrides.spawnDelay, profile).toBe(0)
    }
    expect(isObjective('mobileAA')).toBe(false)
    expect(isObjective('mobileMortar')).toBe(true)
  })

  it('Static Defense: one site per gun, each gun named by the app, all checked as one instruction', () => {
    const rolls = [0.05, 0, 0.95, 0.99, 0.5, 0.4]
    const random = () => rolls.shift() ?? 0
    const { mission, dropped } = draftToMission(
      reply([{ system: 'destroy', name: 'Cache', grid: '11000900', faction: null }, { system: 'staticDefense', name: 'AA', grid: '11100900', sites: ['1110 0900', '11120905', 'nowhere'], faction: 'nva', composition: 'nva/guns/aa_gun_position' }]),
      current,
      assets,
      state,
      'seal',
      undefined,
      { random }
    )
    const aa = mission.instructions[1]!
    expect(aa).toMatchObject({ type: 'staticDefense', grid: '', faction: 'nva' })
    // The two guns are 20 m apart, so a pair: one roll for both. SEAL takes a heavy gun one time in ten; 0.05 is
    // under 10%, so both are heavy, each its own gun from that list.
    expect(aa.extra.sites).toBe('[["11100900", 0, "uns_S60_NVA"], ["11120905", 0, "uns_ZU23_NVA"]]')
    expect(aa.overrides).toMatchObject({ spawnMode: 'detected' })
    expect(dropped).toEqual(['AA: 1 gun site(s) had no proper grid and were left out.', 'AA: Static Defense takes no composition from the library, so the mod’s own is used.'])
    expect(checkMission(mission, { campaign: { id: 'c', maps: ['rtbf_oscar_eight'] }, assets, profileId: 'seal' }).filter((i) => i.level === 'error')).toEqual([])
  })

  it('sets a truck composition off the road where the map allows, and says so where it does not', () => {
    const asked: [number, number][] = []
    const radii: number[] = []
    const cleared: [number, number][] = []
    const clearedRadii: number[] = []
    const clearSpot = (pos: [number, number], radius: number, gap: number) => {
      cleared.push(pos)
      clearedRadii.push(radius)
      expect(gap).toBe(5)
      // The far trucks found no spot 40 m off a road, so they are only kept clear of it.
      if (pos[0] > 12000) return { pos: [13025, 9005] as [number, number], grid: '13020900', moved: 20 }
      return { pos: [11025, 9005] as [number, number], grid: '11020900', moved: 20 }
    }
    const offRoad = (pos: [number, number], metres: number, radius: number, gap: number) => {
      asked.push(pos)
      radii.push(radius)
      expect(gap).toBe(5)
      if (pos[0] < 12000) return { pos: [11045, 9005] as [number, number], grid: '11040900', roadKind: 'TRAIL', fromRoad: metres, moved: 40 }
      if (pos[0] < 14000) return undefined
      return { pos: [15005, 9005] as [number, number], grid: '15000900', roadKind: 'ROAD', fromRoad: metres, moved: 300 }
    }
    const { mission, dropped } = draftToMission(
      reply([
        { system: 'destroy', name: 'Trucks', grid: '11000900', faction: 'nva', composition: 'nva/vehicles/logistics_trucks' },
        { system: 'destroy', name: 'Far trucks', grid: '13000900', faction: 'nva', composition: 'nva/vehicles/air_raid_pulloff' },
        { system: 'destroy', name: 'Moved trucks', grid: '14700900', faction: 'nva', composition: 'nva/vehicles/refuel_point' },
        { system: 'destroy', name: 'Cache', grid: '11000900', faction: 'nva', composition: 'nva/cache/heavy_weapons_cache' },
        { system: 'destroy', name: 'Plain', grid: '11000900', faction: 'nva' },
        { system: 'soilSample', name: 'Sample', grid: '11000900', faction: null },
        { system: 'wiretap', name: 'Line', grid: '11000900', faction: 'nva' },
        { system: 'footPatrol', name: 'Patrol', grid: '11000900' }
      ]),
      current,
      assets,
      state,
      undefined,
      undefined,
      { offRoad, clearSpot }
    )
    expect(mission.instructions.map((i) => i.grid)).toEqual(['11040900', '13020900', '15000900', '11020900', '11020900', '11020900', '11000900', '11000900'])
    // The truck compositions are set off the road; any other composition, and an objective on the mod's own site,
    // is kept clear of roads and water by its radius (the mod's site by its clearRadius, or 10 m when it has none).
    // A wiretap belongs beside a road and a patrol is no objective: neither is moved.
    expect(asked).toEqual([[11005, 9005], [13005, 9005], [14705, 9005]])
    expect(cleared).toEqual([[13005, 9005], [11005, 9005], [11005, 9005], [11005, 9005]])
    expect(clearedRadii).toEqual([compositionById('nva/vehicles/air_raid_pulloff')!.radius, compositionById('nva/cache/heavy_weapons_cache')!.radius, 15, 10])
    expect(radii).toEqual(['nva/vehicles/logistics_trucks', 'nva/vehicles/air_raid_pulloff', 'nva/vehicles/refuel_point'].map((id) => compositionById(id)!.radius))
    expect(dropped).toEqual([
      'Far trucks: moved 20 m from 13000900 to 13020900, to stand clear of roads, trails and water (no spot 40 m off a road or trail).',
      'Moved trucks: moved 300 m from 14700900 to 15000900, 40 m off the nearest road or trail.'
    ])
  })

  it('reads only an answer of the shape asked for', () => {
    expect(readDraft(JSON.stringify(reply([{}])))).toMatchObject({ title: ' Trail watch ' })
    expect(readDraft('Here is your mission')).toBeUndefined()
    expect(readDraft('{"title":"x","concept":"y","instructions":[{"system":"camp"}]}')).toBeUndefined()
  })
})

// The map tools against the real Oscar Eight data, and a whole drafting run with a recorded model.
describe('drafting on a real map', () => {
  let dir: string
  let maps: MapStore
  let lookups: MapLookups
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-draft-'))
    maps = new MapStore(join(dir, 'maps'))
    seedMaps(maps)
    const tools = new MapTools(maps)
    const map = 'rtbf_oscar_eight'
    lookups = {
      squares: () => tools.squares(map),
      probe: (pos) => tools.probe(map, pos),
      flatSites: (pos, within, minRadius) => tools.flatSites(map, pos, within, minRadius),
      route: (from, to, mode) => tools.route(map, from, to, mode),
      places: () => [{ name: 'Launch Site', kind: 'base', grid: '17802038' }]
    }
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('moves a stash onto a trail with room to spare, and says when it can only just', () => {
    // E2E 22 December 2026, Oscar Eight: a stash the app moved to 191 m of a trail (snapRadius 200) got RW_2's "stage 5
    // has no trail for part of its way". A moved stop is now given 60 m to spare, measured at the grid written.
    const tools = new MapTools(maps)
    const map = 'rtbf_oscar_eight'
    const s = (type: string, grid: string, waypoints: string[] = [], from = '', to = '') => ({ type, from, to, grid, waypoints, composition: '', waitSeconds: 0 })
    const stages = [
      s('boat', '', ['11050050', '11160149', '11250220', '11360281', '11520345', '11730393', '12600412', '13110444', '13670484'], 'edge'),
      s('stash', '13740484'),
      s('carry', '', ['13640504', '14220522', '14690548', '15000580', '15300614', '15700646', '16140664', '16460660']),
      s('drop', '16460660'),
      s('carry', '', ['16460660', '16530657', '16580654']),
      s('stash', '16430631'),
      s('boat', '', ['16430631', '16600624', '16990599', '17450574', '18130556', '18780543', '19120535', '19940520', '20140518'], '', 'edge')
    ]
    const trails = ['TRAIL', 'TRACK', 'HIDE']
    const moved = stopsByTrails(stages, {}, (p, kinds, within) => tools.nearRoad(map, p, kinds, within), (p, within) => tools.nearWater(map, p, within), (a, b, kinds, within) => tools.roadsJoin(map, a, b, kinds, within))!
    const fromTrail = (grid: string) => tools.nearRoad(map, gridToPoint(grid)!, trails, 1000)!.distance
    expect(fromTrail(moved.stages[1]!.grid!)).toBeLessThanOrEqual(140)
    expect(moved.notes[0]).not.toMatch(/only just/)
    // Here the trail and the river never come within 140 m and 50 m of one point: the stash is moved as before, and said.
    expect(fromTrail(moved.stages[5]!.grid!)).toBeLessThanOrEqual(190)
    expect(moved.notes[1]).toMatch(/only just/)
  })

  it('keeps a road watch’s supply line over 5 km only by the stash the app moved, and says why it left out one the planner made too long', () => {
    // E2E 22 December 2026, Oscar Eight: both plans' only traffic for a road watch at 09670718 was left out. The second
    // plan's carry leg was 4.9 km as drafted, and 5.05 km once its stash was moved 148 m to the river bank.
    const tools = new MapTools(maps)
    const map = 'rtbf_oscar_eight'
    const s = (type: string, grid: string, waypoints: string[] = [], from = '', to = '') => ({ type, from, to, grid, waypoints, composition: '', waitSeconds: 0 })
    const up = ['11860425', '11820439', '11640470', '11410503', '11300512', '11080522', '10840535', '10590555', '10100614', '09610652']
    const second = [
      s('boat', '', ['11060058', '11120101', '11220195', '11340269', '11490333', '11610371', '12100409'], 'edge'),
      s('stash', '12720438'),
      s('carry', '', ['12450431', ...up]),
      s('drop', '09670718'),
      s('carry', '', [...up].reverse()),
      s('stash', '12450431'),
      s('boat', '', ['13090441', '13670484', '14030493', '14590516', '15440597', '15960633', '16370634', '16990599', '17450574', '17790565', '18780543', '19940520'], '', 'edge')
    ]
    const first = [
      s('boat', '', ['11110098', '11170160', '11250220', '11340269', '11480322', '11610370', '11730393', '12100409'], 'edge'),
      s('stash', '12100409'),
      s('carry', '', ['12090428', '11860425', '11820439', '11640470', '11410503', '11300512', '11080522', '10840535', '10590555', '10100614', '09610652', '09670718']),
      s('drop', '09670718'),
      s('carry', '', ['09670718', '09910631', '10590555', '11000526', '11300512', '11510490', '11820439', '11960427', '12720438']),
      s('stash', '12820421'),
      s('boat', '', ['12820421', '13310464', '13690483', '14030493', '14560514', '15000549', '15610611', '16160640', '16540627', '16990599', '17340580', '17670568', '18130556', '18980539', '19940520'], '', 'edge')
    ]
    const options = {
      footPath: (a: Point, b: Point) => { const r = tools.route(map, a, b, 'foot'); return r ? r.distance + r.start.offset + r.end.offset : undefined },
      nearWater: (pos: Point, within: number) => tools.nearWater(map, pos, within),
      nearRoad: (pos: Point, kinds: readonly string[], within: number) => tools.nearRoad(map, pos, kinds, within),
      roadsJoin: (a: Point, b: Point, kinds: readonly string[], within: number) => tools.roadsJoin(map, a, b, kinds, within)
    }
    const draft = (stages: typeof first): DraftReply => ({
      title: 'Counting feet',
      concept: 'A road watch.',
      instructions: [{ system: 'logisticsRoute', name: 'Night porter file', grid: '09670718', targetGrid: null, faction: 'nva', tier: null, entityId: null, reason: 'The traffic.', stages } as DraftReply['instructions'][number]]
    })
    const current = emptyMission(4, map)
    const kept = draftToMission(draft(second), current, assets, emptyWorld(), 'sog', undefined, options)
    expect(kept.leftOut).toEqual([])
    expect(kept.mission.instructions.map((i) => i.type)).toEqual(['logisticsRoute'])
    expect(kept.dropped.join(' ')).toMatch(/Night porter file: kept, though its carry leg at stage 3 is 5\.\d km/)
    const left = draftToMission(draft(first), current, assets, emptyWorld(), 'sog', undefined, options)
    expect(left.mission.instructions).toEqual([])
    expect(left.leftOut).toEqual([{ system: 'logisticsRoute', name: 'Night porter file', reason: expect.stringMatching(/^its carry leg at stage 5 is 5\.\d km along the trails/) }])
    // The planner asked again hears why, after the target it missed.
    const wanted = { label: 'Road watch on the river trail', kind: 'roadTraffic', grid: '09670718', target: { systems: ['convoy', 'logisticsRoute'] } } as unknown as Parameters<typeof missedTargetsFor>[0][number]
    const missed = missedTargetsFor([wanted], [...left.leftOut, { system: 'footPatrol', name: 'Patrol', reason: 'something else' }])
    expect(missed).toHaveLength(2)
    expect(missed[1]).toMatch(/^You placed “Night porter file” for it, but the app left it out of the plan, because its carry leg at stage 5 is 5\.\d km/)
  })

  it('answers each tool in a form the model can read, small enough to send', () => {
    expect(gridToPoint('1091 0805')).toEqual([10915, 8055])
    const overview = JSON.parse(runMapTool(lookups, 'map_overview', {})) as { columns: string[]; rows: [string, number, ...unknown[]][]; namedPlaces: unknown[] }
    expect(overview.columns).toHaveLength(8)
    expect(overview.rows.length).toBeGreaterThan(100)
    expect(overview.rows.every((r) => r.length === 8 && /^\d{4}$/.test(r[0]))).toBe(true)
    expect(overview.rows.some((r) => r[1] > 0)).toBe(true)
    expect(overview.namedPlaces).toHaveLength(1)
    expect(runMapTool(lookups, 'map_overview', {}).length).toBeLessThan(20_000)

    expect(JSON.parse(runMapTool(lookups, 'look_at', { grid: '18002030' }))).toMatchObject({ grid: '18002030', square: '1820' })
    const flat = JSON.parse(runMapTool(lookups, 'flat_ground', { grid: '18002030', withinMetres: 1000, minRadius: 12.5 })) as { grid: string; clearRadiusMetres: number }[]
    expect(flat.length).toBeGreaterThan(0)
    expect(flat[0]!.grid).toMatch(/^\d{8}$/)
    const river = JSON.parse(runMapTool(lookups, 'route', { fromGrid: '20400510', toGrid: '11000010', mode: 'boat' })) as { lengthMetres: number; gridsAlongIt: string[] }
    expect(river.lengthMetres).toBeGreaterThan(13000)
    expect(river.gridsAlongIt.length).toBeLessThanOrEqual(14)
  })

  it('names road and trail types in plain words, never the bare HIDE the model took for a place', () => {
    const area = { roadMetres: { HIDE: 400, TRAIL: 100 }, waterMetres: 0, widestWater: 0, buildings: 0, homes: 0, villages: [], fields: 0, flatSites: {} }
    const fake: MapLookups = {
      ...lookups,
      probe: (pos) => ({ pos, grid: '03480698', square: '0306', area, flatSites: [], road: { name: 'HIDE', pos, grid: '03480698', distance: 12, bearing: 90 } }),
      route: () => ({ distance: 900, straightLine: 800, points: [[3480, 6980], [3500, 7000]], start: { grid: '03480698' }, end: { grid: '03500700' }, byKind: { HIDE: 700, TRACK: 200 } }) as unknown as ReturnType<MapLookups['route']>
    }
    const look = runMapTool(fake, 'look_at', { grid: '03480698' })
    const way = runMapTool(fake, 'route', { fromGrid: '03480698', toGrid: '03500700', mode: 'foot' })
    for (const text of [look, way]) expect(text).not.toMatch(/HIDE/)
    expect(JSON.parse(look)).toMatchObject({ road: { name: 'unmarked trail (on the ground, not drawn on the map)' }, area: { roadMetres: { trail: 100 } } })
    expect(JSON.parse(way).metresByKind).toEqual({ 'unmarked trail (on the ground, not drawn on the map)': 700, track: 200 })
  })

  it('tells the model what was wrong with a bad call instead of failing', () => {
    expect(runMapTool(lookups, 'look_at', { grid: '12' })).toBe('"12" is not an 8-digit grid.')
    expect(runMapTool(lookups, 'flat_ground', { grid: '18002030', withinMetres: 200, minRadius: 40 })).toMatch(/^No flat site|^\[/)
    expect(runMapTool(lookups, 'route', { fromGrid: '00100010', toGrid: '20002000', mode: 'boat' })).toMatch(/^No boat route/)
    expect(runMapTool(lookups, 'launch', {})).toBe('There is no tool called launch.')
  })

  describe('a whole run', () => {
    let campaigns: CampaignStore
    let missions: MissionService
    let world: WorldStore
    let service: AiService
    let id: string
    let calls: AiCall[]
    let answer: (call: AiCall) => AiReply
    const usage = { inputTokens: 20_000, outputTokens: 3_000, cacheReadTokens: 0, cacheWriteTokens: 0 }

    beforeEach(() => {
      const base = mkdtempSync(join(dir, 'run-'))
      campaigns = new CampaignStore(join(base, 'campaigns'))
      world = new WorldStore(campaigns)
      missions = new MissionService(campaigns, world, maps, missionIo(join(base, 'snapshots')))
      id = campaigns.create({ name: 'Rhino', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] }).id
      calls = []
      // The recorded model looks at the map twice, then places a patrol on a flat site the tool gave it.
      answer = (call) => {
        const overview = call.runTool!('map_overview', {})
        const flat = JSON.parse(call.runTool!('flat_ground', { grid: '18002030', withinMetres: 1000, minRadius: 12.5 })) as { grid: string }[]
        const draft: DraftReply = {
          title: 'Trail watch',
          concept: 'One patrol near the launch site.',
          instructions: [{ system: 'areaPatrol', name: 'Patrol by the launch site', grid: flat[0]!.grid, targetGrid: null, faction: 'nva', tier: null, entityId: null, reason: 'Flat ground beside the site.' }]
        }
        return { text: JSON.stringify(draft), model: 'claude-opus-5-5', usage, refused: false, toolCalls: [{ name: 'map_overview', input: {}, output: overview }, { name: 'flat_ground', input: { grid: '18002030' }, output: JSON.stringify(flat) }] }
      }
      const provider: AiProvider = {
        id: 'anthropic',
        label: 'Recorded',
        testConnection: async () => ({ ok: true, message: '' }),
        run: async (call) => {
          calls.push(call)
          return answer(call)
        }
      }
      service = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
    })

    it('with no guidance and no tasking, is left to choose the area and the mission itself', async () => {
      expect(await service.draftMission(id)).toMatchObject({ ok: true })
      expect(calls[0]!.request.user).toContain('The choice is yours: pick the area and the mission')
    })

    it('saves the AI’s draft for review, sends nothing to the game, and keeps the run with what it looked up', async () => {
      const mission = missions.view(id)!.mission
      missions.saveDraft(id, { ...mission, guidance: 'A quiet patrol near the launch site.' })
      const result = await service.draftMission(id)
      expect(result).toMatchObject({ ok: true, message: expect.stringContaining('The AI drafted 1 instructions for about $0.14.') })

      const view = missions.view(id)!
      expect(view.mission).toMatchObject({ status: 'draft', title: 'Trail watch', concept: 'One patrol near the launch site.', guidance: 'A quiet patrol near the launch site.' })
      expect(view.mission.instructions).toMatchObject([{ type: 'areaPatrol', faction: 'nva', note: 'Flat ground beside the site.' }])
      expect(view.issues.filter((i) => i.level === 'error')).toEqual([])
      expect(view.campaign.cycle).toBe(0)

      const run = service.run(id, service.view(id)!.runs[0]!.id)!
      expect(run).toMatchObject({ job: 'draftMission', status: 'ok', cost: 0.14, summary: 'One patrol near the launch site.' })
      expect(run.reply).toContain('What it looked up on the map (2 calls)')
      expect(world.events(id).at(-1)).toMatchObject({ actor: 'llm', kind: 'note', summary: expect.stringContaining('drafted the mission for cycle 1') })
      expect(calls[0]!.request.tools).toHaveLength(4)
    })

    it('respects the spending limit and will not redraft a mission that is in play', async () => {
      const mission = missions.view(id)!.mission
      missions.saveDraft(id, { ...mission, guidance: 'A patrol.' })
      service.setCycleLimit(id, 0.1)
      expect(await service.draftMission(id)).toMatchObject({ ok: true })
      expect(await service.draftMission(id)).toMatchObject({ ok: false, message: expect.stringContaining('spending limit') })
      expect(calls).toHaveLength(1)
    })
  })
})
