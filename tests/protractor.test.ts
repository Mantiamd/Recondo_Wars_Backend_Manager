import { describe, expect, it } from 'vitest'
import { armFor, bearingOf, degreesText, gridLines, milsText, snapToGrid } from '../src/renderer/Protractor'

describe('the map protractor', () => {
  it('reads bearings from grid north, clockwise, in degrees and mils', () => {
    expect(degreesText(bearingOf([0, 500]))).toBe('000°')
    expect(degreesText(bearingOf([500, 500]))).toBe('045°')
    expect(milsText(bearingOf([500, 500]))).toBe('0800 mils')
    expect(degreesText(bearingOf([0, -10]))).toBe('180°')
    expect(milsText(bearingOf([-10, 0]))).toBe('4800 mils')
  })

  it('sets the arm from a bearing and distance in either unit', () => {
    const east = armFor('90', 'deg', '1200')!
    expect(east[0]).toBeCloseTo(1200)
    expect(east[1]).toBeCloseTo(0)
    const south = armFor('3200', 'mils', '300')!
    expect(south[0]).toBeCloseTo(0)
    expect(south[1]).toBeCloseTo(-300)
    expect(armFor('', 'deg', '100')).toBeUndefined()
    expect(armFor('45', 'deg', '0')).toBeUndefined()
  })

  it('catches the centre on a 1 km grid line only when close', () => {
    expect(snapToGrid([4012, 7493], 20)).toEqual([4000, 7493])
    expect(snapToGrid([3995, 8018], 20)).toEqual([4000, 8000])
    expect(snapToGrid([4050, 7500], 20)).toEqual([4050, 7500])
  })
})

describe('the 1 km grid drawn with the protractor', () => {
  it('numbers each map of a set from its own corner', () => {
    const { xs, ys } = gridLines([{ offset: [0, 0], size: 3000 }, { offset: [8192, 0], size: 3000 }])
    expect(xs.map((l) => `${l.at}:${l.label}`)).toEqual(['0:00', '1000:01', '2000:02', '3000:03', '8192:00', '9192:01', '10192:02', '11192:03'])
    expect(ys.map((l) => l.at)).toEqual([0, 1000, 2000, 3000])
  })
})
