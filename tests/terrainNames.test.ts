import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PLACE_KINDS, type MapPlace } from '../src/shared/mapLibrary'
import maps from '../src/shared/maps.json'
import data from '../src/shared/terrainNames.json'
import { placesForAi, terrainPlaces } from '../src/shared/terrainNames'

const WORLD_SIZE: Record<string, number> = { rtbf_tien_giang: 10240, rtbf_oscar_eight: 20480, rtbf_co_chien: 8192, rtbf_thanh_thoi: 8192, rtbf_an_dinh: 8192, rtbf_nhuan_phu_tan: 8192, rtbf_dinh_thuy: 8192, rtbf_ham_luong: 8192 }

// The villages RW_2's Map Index already names, read from the bundled export.
function villageNames(worldName: string): Set<string> {
  const text = readFileSync(join(__dirname, '..', 'resources', 'maps', `${worldName}.txt`), 'utf8')
  return new Set([...text.matchAll(/\["name","([^"]+)"\]/g)].map((m) => m[1]!))
}

describe('places the terrain names', () => {
  it('belong to the official maps, lie on them and are well formed', () => {
    for (const worldName of Object.keys(data.maps)) {
      expect(maps.map((m) => m.worldName)).toContain(worldName)
      const places = terrainPlaces(worldName)
      expect(new Set(places.map((p) => p.name)).size, worldName).toBe(places.length)
      for (const p of places) {
        expect(PLACE_KINDS, p.name).toContain(p.kind)
        expect(p.kind, p.name).not.toBe('enemy')
        for (const v of p.pos) expect(v >= 0 && v <= WORLD_SIZE[worldName]!, p.name).toBe(true)
        expect(p.across, p.name).toBeGreaterThan(0)
        expect(p.notes.trim(), p.name).not.toBe('')
        expect(p.grid).toMatch(/^\d{8}$/)
      }
    }
    expect(terrainPlaces('rtbf_tien_giang').find((p) => p.name === 'CHIQUITA SOUTH')!.grid).toBe('06220119')
    expect(terrainPlaces('somewhere_else')).toEqual([])
  })

  it('add to the villages the Map Index already names, never repeat them', () => {
    for (const worldName of Object.keys(data.maps)) {
      const villages = villageNames(worldName)
      for (const p of terrainPlaces(worldName)) expect(villages.has(p.name), p.name).toBe(false)
    }
  })

  it('describe the ground only, never the scenario', () => {
    // The players' order is given these notes, and the user's campaigns must not be built from one scenario.
    const notes = Object.values(data.maps).flat().map((p) => p.notes).join(' ')
    expect(notes).not.toMatch(/enemy|\bVC\b|viet ?cong|NVA|stronghold|safe|protected|holy|sympath|hostile|friendly/i)
  })

  it('reach the AI before the user’s places, and the order never gets a place marked as the enemy’s', () => {
    const user: MapPlace[] = [
      { id: 1, name: 'Boat ramp', kind: 'landing zone', pos: [4000, 500], grid: '04000050', notes: 'my own note' },
      { id: 2, name: 'Cache we put there', kind: 'enemy', pos: [2000, 2000], grid: '02000200', notes: 'secret' }
    ]
    const all = placesForAi('rtbf_tien_giang', user)
    const terrain = terrainPlaces('rtbf_tien_giang')
    expect(all.slice(0, terrain.length).map((p) => p.name)).toEqual(terrain.map((p) => p.name))
    expect(all[0]).toMatchObject({ notes: terrain[0]!.notes, metresAcross: terrain[0]!.across })
    expect(all.map((p) => p.name)).toEqual(expect.arrayContaining(['Boat ramp', 'Cache we put there']))
    expect(JSON.stringify(all)).not.toContain('my own note')

    const forPlayers = placesForAi('rtbf_tien_giang', user, { forPlayers: true })
    expect(forPlayers.map((p) => p.name)).toContain('Boat ramp')
    expect(forPlayers.map((p) => p.name)).not.toContain('Cache we put there')
  })
})
