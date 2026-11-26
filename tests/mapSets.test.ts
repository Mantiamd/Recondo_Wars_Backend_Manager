import { describe, expect, it } from 'vitest'
import { MAPS } from '../src/shared/maps'
import { fromSet, joined, MAP_SETS, mapSet, neighboursOf, reachOf, setsIn, toSet } from '../src/shared/mapSets'
import { cleanString, cleanStrokes } from '../src/shared/tocMap'

const S = 8192

describe('map sets', () => {
  it('lists only maps in the catalogue, each once, on a whole grid of tiles', () => {
    for (const set of MAP_SETS) {
      expect(set.tiles).toHaveLength(set.columns * set.rows)
      expect(new Set(set.tiles.map((t) => `${t.column},${t.row}`)).size).toBe(set.tiles.length)
      for (const t of set.tiles) expect(MAPS.map((m) => m.worldName)).toContain(t.map)
    }
  })

  it('lays Mo Cay out three wide and two high, the Co Chien in the west and row 2 in the north', () => {
    expect(neighboursOf('rtbf_co_chien')).toEqual([
      { map: 'rtbf_nhuan_phu_tan', side: 'north' },
      { map: 'rtbf_thanh_thoi', side: 'east' }
    ])
    expect(neighboursOf('rtbf_dinh_thuy')).toEqual([
      { map: 'rtbf_ham_luong', side: 'east' },
      { map: 'rtbf_thanh_thoi', side: 'south' },
      { map: 'rtbf_nhuan_phu_tan', side: 'west' }
    ])
    expect(neighboursOf('rtbf_tien_giang')).toEqual([])
    expect(joined('rtbf_an_dinh', 'RTBF_Co_Chien')).toBe(true)
    expect(joined('rtbf_an_dinh', 'rtbf_tien_giang')).toBe(false)
  })

  it('offers a set only when a campaign has two or more of its maps', () => {
    expect(setsIn(['rtbf_tien_giang', 'rtbf_co_chien'])).toEqual([])
    expect(setsIn(['rtbf_tien_giang', 'rtbf_co_chien', 'rtbf_thanh_thoi'])[0]).toMatchObject({ set: { id: 'mo_cay' }, maps: ['rtbf_co_chien', 'rtbf_thanh_thoi'] })
  })

  it('turns a point on one map into the set and back', () => {
    const set = mapSet('mo_cay')!
    expect(toSet('rtbf_ham_luong', [100, 200], S)).toEqual([2 * S + 100, S + 200])
    expect(fromSet(set, [2 * S + 100, S + 200], S)).toEqual({ map: 'rtbf_ham_luong', pos: [100, 200] })
    expect(fromSet(set, [S * 3 + 1, 0], S)).toBeUndefined()
  })

  it('lets a line or string on a map of a set run on across its edges, and keeps any other map’s inside it', () => {
    expect(reachOf('rtbf_thanh_thoi', S)).toEqual({ minX: -S, minY: 0, maxX: 2 * S, maxY: 2 * S })
    const maps = [
      { worldName: 'rtbf_thanh_thoi', label: 'Thanh Thoi', worldSize: S },
      { worldName: 'rtbf_tien_giang', label: 'Tien Giang', worldSize: 10240 }
    ]
    const sheets = [{ id: 'standing', label: 'Standing', old: false }]
    // From Thanh Thoi across its west edge into the Co Chien.
    const across = { sheet: 'standing', pen: 'black', points: [[300, 4000], [-500, 4100]] }
    expect(cleanStrokes([{ ...across, map: 'rtbf_thanh_thoi' }], maps, sheets as never)).toHaveProperty('value')
    expect(cleanStrokes([{ ...across, map: 'rtbf_tien_giang' }], maps, sheets as never)).toHaveProperty('problem')
    expect(cleanString({ map: 'rtbf_thanh_thoi', points: [[300, 4000], [300, S + 900]] }, maps)).toHaveProperty('value')
    expect(cleanString({ map: 'rtbf_thanh_thoi', points: [[300, 4000], [300, -10]] }, maps)).toHaveProperty('problem')
  })
})
