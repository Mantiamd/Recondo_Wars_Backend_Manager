import { describe, expect, it } from 'vitest'
import { expand, partlyDestroyed, radiusOf, recentre, remainsOf, roadsideWrecks, siteObjects, stageOf, thingFor, thingOfClass, WRECKS, type WreckStage } from '../src/shared/aftermath'
import { ASSET_ROLES, FACTION_ASSETS } from '../src/shared/assets'
import { COMPOSITIONS, type CompositionObject } from '../src/shared/compositions'
import { distance, type Point } from '../src/shared/mapSearch'
import { REGISTRY } from '../src/shared/rw2/registry'
import type { MapFeature } from '../src/shared/rw2/mapIndex'

const stage = (id: string): WreckStage => WRECKS.stages.find((s) => s.id === id)!
const [FRESH, COLD, OLD] = [stage('fresh'), stage('cold'), stage('old')]
const classes = (objects: CompositionObject[]) => objects.map((o) => o[0])
const count = (objects: CompositionObject[], cls: string) => objects.filter((o) => o[0] === cls).length
const at = (o: CompositionObject): Point => [o[1][0], o[1][1]]
const allWrecks = new Set(Object.values(WRECKS.things).flatMap((t) => [...t.wreck, ...Object.values(t.ruinOf ?? {})]))

describe('the wreck table', () => {
  // Vehicles, guns and structures: what can be destroyed and should leave something.
  const MATTERS = /^(vn_o_(wheeled|armor|boat|nva_static)|uns_|Land_vn_(hut|hootch|slum_house|o_shelter|o_bunker|o_tower|o_platform|shed|marketshelter|woodenshelter|nav_boathouse)|LAND_uns_(vc|vill)(shelter|cache))|ammobox/i

  it('knows every vehicle and gun the enemy fields, and every one the mod sends by default', () => {
    const roles = ASSET_ROLES.filter((r) => r.kind === 'vehicle' || r.kind === 'weapon')
    const fielded = FACTION_ASSETS.flatMap((f) => roles.flatMap((r) => [...(f.roles[r.id] ?? []), ...f.tiers.flatMap((t) => t.roles[r.id] ?? [])]))
    const defaults = roles.flatMap((r) =>
      r.settings.flatMap((s) => {
        const [system, key] = s.split('.')
        const d = REGISTRY.systems.find((x) => x.id === system)?.settings.find((x) => x.key === key)?.default
        return (Array.isArray(d) ? d : [d]).filter((c): c is string => typeof c === 'string' && c !== '')
      })
    )
    const missing = [...new Set([...fielded, ...defaults])].filter((c) => !thingOfClass(c))
    expect(missing).toEqual([])
  })

  it('knows every vehicle, gun and structure in an intact composition', () => {
    const inUse = COMPOSITIONS.filter((c) => c.state === 'intact' && c.faction !== '80s').flatMap((c) => c.objects.map((o) => o[0]))
    const missing = [...new Set(inUse.filter((c) => MATTERS.test(c)))].filter((c) => !thingOfClass(c))
    expect(missing).toEqual([])
  })

  it('names each live classname once', () => {
    const seen = Object.values(WRECKS.things).flatMap((t) => t.live.map((c) => c.toLowerCase()))
    expect(seen.length).toBe(new Set(seen).size)
  })

  it('has its stages in order, the last lasting for good', () => {
    expect(WRECKS.stages.map((s) => s.id)).toEqual(['fresh', 'cold', 'old'])
    expect(WRECKS.stages.at(-1)!.untilHours).toBeUndefined()
  })
})

describe('stages', () => {
  it('one game day each: fresh to the next morning, then cold, then old for good', () => {
    // A mission's next day starts at the same time of day, 24 hours on.
    expect(stageOf('1968-03-01T06:00', '1968-03-01T18:00').id).toBe('fresh')
    expect(stageOf('1968-03-01T06:00', '1968-03-02T06:00').id).toBe('fresh')
    expect(stageOf('1968-03-01T06:00', '1968-03-02T07:00').id).toBe('cold')
    expect(stageOf('1968-03-01T06:00', '1968-03-03T06:00').id).toBe('cold')
    expect(stageOf('1968-03-01T06:00', '1968-03-04T06:00').id).toBe('old')
    expect(stageOf('1968-03-01T14:00', '1969-01-01T00:00').id).toBe('old')
  })
})

describe('a destroyed site', () => {
  const remains = expand([
    { what: 'fuelTruck', count: 1 },
    { what: 'cargoTruck', count: 2 }
  ])
  const site = (s: WreckStage, seed = 'wreck-7') => siteObjects({ seed, remains, radius: 25, how: 'demolition', stage: s })

  it('a fuel truck leaves its wreck on three patches of burned ground, with burned trees', () => {
    const objects = siteObjects({ seed: 'f', remains: [{ what: 'fuelTruck' }], radius: 15, how: 'demolition', stage: COLD })
    expect(count(objects, 'vn_wheeled_m54_fuel_wreck')).toBe(1)
    expect(count(objects, 'vn_ground_burned_01')).toBe(3)
    expect(objects.filter((o) => COLD.trees.includes(o[0]))).toHaveLength(3)
    expect(objects.some((o) => o[0].includes('crater'))).toBe(false)
  })

  it('looks the same every time for the same seed, and differently for another', () => {
    expect(site(COLD)).toEqual(site(COLD))
    expect(site(COLD, 'wreck-8')).not.toEqual(site(COLD))
  })

  it('ages without moving its wrecks', () => {
    const wrecks = (s: WreckStage) => site(s).filter((o) => allWrecks.has(o[0]))
    expect(wrecks(FRESH)).toHaveLength(3)
    expect(wrecks(COLD)).toEqual(wrecks(FRESH))
    expect(wrecks(OLD)).toEqual(wrecks(FRESH))
  })

  it('smoulders when fresh, is cold the next day, and grows over after that', () => {
    const fresh = site(FRESH)
    expect(count(fresh, 'vn_ground_embers_01')).toBeGreaterThan(0)
    expect(fresh.some((o) => FRESH.trees.includes(o[0]))).toBe(true)
    const cold = site(COLD)
    expect(count(cold, 'vn_ground_embers_01')).toBe(0)
    expect(cold.some((o) => FRESH.trees.includes(o[0]))).toBe(false)
    expect(cold.some((o) => COLD.trees.includes(o[0]))).toBe(true)
    const old = site(OLD)
    expect(count(old, 'Land_vn_elephant_grass_01')).toBe(3)
    expect(count(old, 'vn_ground_burned_01')).toBeLessThanOrEqual(count(cold, 'vn_ground_burned_01'))
    // Every thing keeps the burned ground under it.
    expect(count(old, 'vn_ground_burned_01')).toBeGreaterThanOrEqual(3)
  })

  it('scatters things within the site, apart from each other', () => {
    const wrecks = site(COLD).filter((o) => allWrecks.has(o[0])).map(at)
    for (const p of wrecks) expect(Math.hypot(...p)).toBeLessThanOrEqual(25 * 0.75 + 2)
    for (let i = 0; i < wrecks.length; i++) for (let j = i + 1; j < wrecks.length; j++) expect(distance(wrecks[i]!, wrecks[j]!)).toBeGreaterThan(5)
  })

  it('a strike leaves craters by everything; demolition only where the thing blows up', () => {
    const strike = siteObjects({ seed: 's', remains: [{ what: 'cargoTruck' }, { what: 'hut' }], radius: 20, how: 'airStrike', stage: COLD })
    expect(strike.filter((o) => WRECKS.craters.strike.includes(o[0]))).toHaveLength(2)
    const shot = siteObjects({ seed: 's', remains: [{ what: 'cargoTruck' }, { what: 'cache' }], radius: 20, how: 'smallArms', stage: COLD })
    expect(shot.filter((o) => WRECKS.craters.demolition.includes(o[0]))).toHaveLength(1)
    expect(count(shot, 'Land_vn_crater_decal_02')).toBe(1)
  })

  it('a hut leaves its own ruin; a thing the table does not know leaves burned ground and a crater', () => {
    const hut = siteObjects({ seed: 'h', remains: [{ what: 'hut', class: 'Land_vn_hootch_01' }], radius: 10, how: 'fire', stage: COLD })
    expect(classes(hut)).toContain('Land_vn_hootch_01_ruin')
    const odd = siteObjects({ seed: 'u', remains: [{ what: 'somethingNew' }], radius: 10, how: 'unknown', stage: COLD })
    expect(classes(odd)).toEqual(expect.arrayContaining(['vn_ground_burned_01', 'Land_vn_crater_02_02']))
    expect(odd.some((o) => allWrecks.has(o[0]))).toBe(false)
  })

  it('most shelters burn away and leave only burned ground', () => {
    const many = siteObjects({ seed: 'sh', remains: expand([{ what: 'shelter', count: 40 }]), radius: 60, how: 'demolition', stage: COLD })
    const ruins = many.filter((o) => allWrecks.has(o[0])).length
    expect(ruins).toBeGreaterThan(4)
    expect(ruins).toBeLessThan(22)
    expect(count(many, 'vn_ground_burned_01')).toBe(40)
  })
})

describe('from a composition', () => {
  const park: CompositionObject[] = [
    ['vn_o_wheeled_z157_fuel', [0, 0, 0], 90],
    ['vn_o_wheeled_z157_02', [12, 0, 0], 90],
    ['vn_o_ammobox_full_06', [-10, 5, 0], 0],
    ['vn_o_ammobox_full_06', [-11, 6, 0], 0],
    ['vn_o_ammobox_full_06', [-10, 20, 0], 0],
    ['Land_vn_o_shelter_06', [5, -12, 0], 0],
    ['Land_vn_o_wallfoliage_01', [3, 3, 0], 0]
  ]

  it('a whole site gone: every thing in it, stacks of boxes counted once, the rest of its objects gone too', () => {
    const { kept, remains } = remainsOf(park)
    expect(kept).toEqual([])
    expect(remains.map((r) => r.what)).toEqual(['fuelTruck', 'cargoTruck', 'cache', 'cache', 'shelter'])
    expect(remains[0]).toMatchObject({ class: 'vn_o_wheeled_z157_fuel', at: [0, 0], dir: 90 })
  })

  it('wrecks lie about where the trucks stood', () => {
    const objects = siteObjects({ seed: 'p', remains: remainsOf(park).remains, radius: radiusOf(park), how: 'demolition', stage: COLD })
    const fuel = objects.find((o) => o[0] === 'vn_wheeled_m54_fuel_wreck')!
    expect(distance(at(fuel), [0, 0])).toBeLessThan(3)
    expect(Math.abs(((fuel[2] - 90 + 540) % 360) - 180)).toBeLessThanOrEqual(20)
  })

  it('part of a site gone: the rest stands, and the wreck lies where the truck stood', () => {
    const objects = partlyDestroyed(park, [1], { seed: 'p', how: 'demolition', stage: COLD })
    expect(objects.slice(0, 6)).toEqual(park.filter((_, i) => i !== 1))
    const wreck = objects.slice(6).find((o) => allWrecks.has(o[0]))!
    expect(['vn_wheeled_z157_01_wreck', 'vn_wheeled_m54_01_wreck']).toContain(wreck[0])
    expect(distance(at(wreck), [12, 0])).toBeLessThan(3)
    expect(classes(objects)).not.toContain('vn_o_wheeled_z157_02')
  })

  it('moves objects to another centre', () => {
    expect(recentre([['x', [1, 2, 0], 0]], [100, 100], [95, 105])).toEqual([['x', [6, -3, 0], 0]])
  })
})

describe('beside a road', () => {
  // A road running east along y = 0, 6 m wide, and a canal running east along y = 100, 20 m wide.
  const road: MapFeature = { kind: 'ROAD', data: { width: 6, points: [[0, 0], [1000, 0]] } }
  const canal: MapFeature = { kind: 'river', data: { avgWidth: 20, points: [[0, 100], [1000, 100]] } }

  it('sets each wreck off the road, turned along it, on the side it was lost', () => {
    const [north, south] = roadsideWrecks({
      seed: 'c',
      losses: [{ what: 'cargoTruck', at: [400, 3] }, { what: 'cargoTruck', at: [600, -2] }],
      roads: [road],
      how: 'smallArms',
      stage: COLD
    })
    expect(north!.pos[1]).toBeGreaterThanOrEqual(12)
    expect(south!.pos[1]).toBeLessThanOrEqual(-12)
    for (const w of [north!, south!]) {
      const wreck = w.objects.find((o) => allWrecks.has(o[0]))!
      expect(at(wreck)).toEqual([0, 0])
      // Along the road (east or west), give or take the push.
      expect(Math.min(Math.abs(wreck[2] - 90), Math.abs(wreck[2] - 270))).toBeLessThanOrEqual(13)
    }
  })

  it('leaves nothing on the road: no trees, and burned ground and craters only on the far side', () => {
    const wrecks = roadsideWrecks({ seed: 'c', losses: [{ what: 'fuelTruck', at: [400, 0] }, { what: 'ammoTruck', at: [500, 0] }], roads: [road], how: 'airStrike', stage: FRESH })
    for (const w of wrecks) {
      expect(w.objects.some((o) => FRESH.trees.includes(o[0]))).toBe(false)
      for (const o of w.objects) expect(Math.abs(w.pos[1] + o[1][1])).toBeGreaterThanOrEqual(3 + 5 - 0.01)
    }
  })

  it('spreads several lost at one point along the road', () => {
    const wrecks = roadsideWrecks({ seed: 'c', losses: expand([{ what: 'cargoTruck', count: 3 }]).map((r) => ({ ...r, at: [500, 1] as Point })), roads: [road], how: 'unknown', stage: COLD })
    for (let i = 0; i < wrecks.length; i++) for (let j = i + 1; j < wrecks.length; j++) expect(distance(wrecks[i]!.pos, wrecks[j]!.pos)).toBeGreaterThanOrEqual(thingFor('cargoTruck').size)
  })

  it('keeps off places that are not clear', () => {
    const [w] = roadsideWrecks({ seed: 'c', losses: [{ what: 'cargoTruck', at: [400, 3] }], roads: [road], how: 'unknown', stage: COLD, clear: ([, y]) => y < 0 })
    expect(w!.pos[1]).toBeLessThanOrEqual(-12)
  })

  it('leaves a boat at the bank of the waterway it was lost on', () => {
    const [w] = roadsideWrecks({ seed: 'b', losses: [{ what: 'boat', at: [300, 104] }], roads: [road], water: [canal], how: 'smallArms', stage: COLD })
    expect(w!.pos[1]).toBeCloseTo(110, 0)
    expect(['land_vn_boat_07_wreck', 'land_vn_boat_08_wreck']).toContain(w!.objects.find((o) => allWrecks.has(o[0]))![0])
  })

  it('leaves a loss with no road in reach where it was lost', () => {
    const [w] = roadsideWrecks({ seed: 'c', losses: [{ what: 'cargoTruck', at: [500, 900] }], roads: [road], how: 'unknown', stage: COLD })
    expect(w!.pos).toEqual([500, 900])
  })
})
