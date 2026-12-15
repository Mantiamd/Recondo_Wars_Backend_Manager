import { describe, expect, it } from 'vitest'
import type { AfterActionReport } from '../src/shared/afterAction'
import { getGuidance } from '../src/shared/guidance'
import { blockOf, blurGrids, gridWords, itemGrid, playersGrid, reportIsOwn, squareBox, squaredReport, squareOf } from '../src/shared/squares'

// Finding the place is the team's work (the user, 14 December 2026): players are given a task, a lead or tasking or
// an intel report to its 1 km square only.
describe('grid squares for the players', () => {
  it('cuts a grid to its 1 km square, and takes a square as it is', () => {
    expect(squareOf('0452 1873')).toBe('0418')
    expect(squareOf('04521873')).toBe('0418')
    expect(squareOf('0418')).toBe('0418')
    expect(squareOf('near the bend')).toBeUndefined()
    expect(playersGrid(undefined)).toBe('')
    expect(squareBox('0418')).toEqual({ sw: [4000, 18000], ne: [5000, 19000] })
  })

  it('gives a mortar hunt the 2 x 2 block its suspected grid lies in the middle of, at least 500 m inside', () => {
    // 4705 east is in the east half of square 04, 9005 north in the south half of square 09.
    expect(blockOf('0470 0900')).toEqual({ text: '0408-0509', sw: '0408', ne: '0509', box: { sw: [4000, 8000], ne: [6000, 10000] } })
    expect(blockOf('0410 0990')?.text).toBe('0309-0410')
    expect(blockOf('0010 0010')?.text).toBe('0000-0101')
    for (const grid of ['04700900', '04100990', '04990901', '04500950']) {
      const { box } = blockOf(grid)!
      const [e, n] = [Number(grid.slice(0, 4)) * 10 + 5, Number(grid.slice(4)) * 10 + 5]
      expect(Math.min(e - box.sw[0], box.ne[0] - e, n - box.sw[1], box.ne[1] - n), grid).toBeGreaterThanOrEqual(500)
    }
    expect(gridWords('0408-0509')).toBe('grid squares 0408 to 0509')
    expect(gridWords('0418')).toBe('grid square 0418')
  })

  it('gives only the SEAL mortar hunt a block; a Bright Light call-out and a lead keep their square', () => {
    const seal = getGuidance('seal')
    const sog = getGuidance('sog')
    expect(itemGrid({ grid: '04700900', missionType: 'counter-mortar', callOut: {} }, seal)).toBe('0408-0509')
    expect(itemGrid({ grid: '04700900', missionType: 'counter-mortar' }, seal)).toBe('0409')
    expect(itemGrid({ grid: '04700900', missionType: 'bright-light', callOut: {} }, sog)).toBe('0409')
  })

  it('cuts exact grids in words to their squares and leaves other numbers alone', () => {
    expect(blurGrids('Cache reported at 0452 1873, near the bend.')).toBe('Cache reported at 0418, near the bend.')
    expect(blurGrids('Sampans at 04521873 and 06002210.')).toBe('Sampans at 0418 and 0622.')
    expect(blurGrids('Seen at grid 045 187 by the FAC.')).toBe('Seen at grid 0418 by the FAC.')
    expect(blurGrids('Six men, 1966, between 0600 and 0800, 300 m east.')).toBe('Six men, 1966, between 0600 and 0800, 300 m east.')
  })

  it('keeps the unit’s own reports exact: a sensor reading or an enabler’s', () => {
    expect(reportIsOwn('sensor', [])).toBe(true)
    expect(reportIsOwn('covey-relay', ['covey-relay'])).toBe(true)
    expect(reportIsOwn('agent-net', ['covey-relay'])).toBe(false)
  })

  it('gives a task in the after action report exactly only when the game confirmed it done', () => {
    const report = {
      tasks: [
        { task: 'Find and photograph the target', name: 'a', grid: '04521873', outcome: 'done', outcomeText: 'Done', details: [] },
        { task: 'Find and destroy the target', name: 'b', grid: '06002210', outcome: 'notDone', outcomeText: 'Not done', details: [] },
        { task: 'Capture or kill the named individual', name: 'c', grid: '', outcome: 'failed', outcomeText: 'Failed', details: [] }
      ]
    } as unknown as AfterActionReport
    expect(squaredReport(report).tasks.map((t) => t.grid)).toEqual(['04521873', '0622', ''])
  })
})
