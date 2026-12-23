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

  it('cuts an exact grid however it is written', () => {
    const cut = (words: string, now: string) => expect(blurGrids(words), words).toBe(now)
    cut('Seen at 0452-1873.', 'Seen at 0418.')
    cut('Seen at 0452 – 1873.', 'Seen at 0418.')
    cut('Cache at 0452, 1873, by the bend.', 'Cache at 0418, by the bend.')
    cut('Cache at 0452/1873 and 0600/2210.', 'Cache at 0418 and 0622.')
    cut('Cache at XS04521873.', 'Cache at XS0418.')
    cut('Cache at 48P XS 0452 1873.', 'Cache at 48P XS 0418.')
    cut('Cache at 04521 18732, and 0600122103.', 'Cache at 0418, and 0622.')
    cut('Trucks at 045 187, again near 045187.', 'Trucks at 0418, again near 0418.')
    cut('Trucks at grid 045-187 and XS045187.', 'Trucks at grid 0418 and XS0418.')
    cut('Easting 0452, northing 1873. E0452 N1873, 0452E 1873N.', 'Easting 0418. 0418, 0418.'.replace('Easting ', ''))
    cut('In 1966, 0452 1873 was a camp.', 'In 1966, 0418 was a camp.')
    cut('From 0452 1873, 0600 2210 and 0310 0905.', 'From 0418, 0622 and 0309.')
    // Cutting twice changes nothing more.
    expect(blurGrids(blurGrids('From 0452-1873 to 0600 2210 by 045 187.'))).toBe('From 0418 to 0622 by 0418.')
  })

  it('leaves alone squares, blocks, times, years and counts written as a pair', () => {
    for (const words of [
      'The mortar is in 0317-0418.',
      'Tracks in squares 0418, 0519 and 0622, 1130.',
      'Boats run 0600-0800 and again 1830-2115.',
      'He moves 0410-0655 hours.',
      'Active 1965-1966.',
      'In February 1966, 1200 men crossed.',
      'At 0600, 1200 metres out.',
      'About 120-150 men, 300, 400 rounds each.',
      'Paid 250 000 piasters; 1 250 000 in all.',
      'The 122 155 mm shells.',
      'Reported 180430H Feb 1966.'
    ])
      expect(blurGrids(words)).toBe(words)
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
