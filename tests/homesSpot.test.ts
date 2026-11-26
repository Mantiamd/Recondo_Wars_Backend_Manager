import { describe, expect, it } from 'vitest'
import { homesSpot, type Point } from '../src/shared/mapSearch'

// 2026-11-26, Nhuan Phu Tan: the planner put a Civilian Activity on a named village holding only a market shelter, the
// nearest home 887 m away, and RW_2 skipped it (no home within 150 m).
describe('where a Civilian Activity goes among homes', () => {
  const market: Point = [1960, 3910]
  // A hamlet of three homes about 890 m south-east of the market, and one lone home farther off.
  const homes: Point[] = [[2418, 3150], [2460, 3170], [2440, 3220], [3500, 5000]]

  it('moves to the middle of the homes around the nearest one, where a home lies within the radius', () => {
    const spot = homesSpot(homes, market, 150, 1000)!
    expect(spot.distance).toBeGreaterThan(150)
    expect(spot.pos).toEqual([2439, 3180])
    expect(homes.some((h) => Math.hypot(h[0] - spot.pos[0], h[1] - spot.pos[1]) <= 150)).toBe(true)
    // A second pass leaves it where it is.
    expect(homesSpot(homes, spot.pos, 150, 1000)).toEqual({ pos: spot.pos, distance: 0 })
  })

  it('stays where a home is already in reach, and is left out when none is near enough', () => {
    expect(homesSpot(homes, [2430, 3160], 150, 1000)).toEqual({ pos: [2430, 3160], distance: 0 })
    expect(homesSpot(homes, market, 150, 300)).toBeUndefined()
    expect(homesSpot([], market, 150, 1000)).toBeUndefined()
  })
})
