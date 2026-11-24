import { describe, expect, it } from 'vitest'
import { MARK_LIMITS, MARK_PAPERS, MARK_PENS, markLength, thinLine } from '../src/shared/mapMark'
import { LIMITS, OWN_PAPERS, PENS } from '../src/shared/tocMap'
import { marksOf } from '../src/renderer/BoardView'

// The players' page cannot import the TOC Map's rules, so mapMark.ts keeps its own copy of the values it needs.
describe('map marks from the team board', () => {
  it('use the same papers, pencils and limits as the TOC Map', () => {
    expect([...MARK_PAPERS]).toEqual([...OWN_PAPERS])
    expect([...MARK_PENS]).toEqual([...PENS])
    for (const [key, value] of Object.entries(MARK_LIMITS)) expect(LIMITS[key as keyof typeof LIMITS], key).toBe(value)
  })

  it('thin a hand-drawn line and keep where it ends, and measure a string', () => {
    expect(thinLine([[0, 0], [1, 0], [2, 0], [30, 0], [31.4, 0.4]], 10)).toEqual([[0, 0], [30, 0], [31, 0]])
    expect(thinLine([[5, 5]], 10)).toEqual([[5, 5]])
    expect(markLength([[0, 0], [300, 400], [300, 1400]])).toBe(1500)
  })

  it('sends everything waiting: each note and string alone, lines of one overlay together, none too big', () => {
    const line = (sheet: string, pen: string, n = 2) => ({ map: 'm', sheet, pen, points: Array.from({ length: n }, (_, i) => [i * 10.4, i * 10.6] as [number, number]) })
    const marks = marksOf(
      [{ map: 'm', pos: [10.6, 20.2], paper: 'pink', title: 'Tracks', body: '' }],
      [line('standing', 'red'), line('standing', 'blue'), line('m3', 'green')],
      [{ map: 'm', points: [[0, 0], [100.7, 0]] }]
    )
    expect(marks.map((m) => m.op)).toEqual(['pin', 'lines', 'lines', 'string'])
    expect(marks[0]).toMatchObject({ pos: [11, 20] })
    expect(marks[1]).toMatchObject({ sheet: 'standing', strokes: [{ pen: 'red' }, { pen: 'blue' }] })
    expect(marks[2]).toMatchObject({ sheet: 'm3', strokes: [{ pen: 'green' }] })
    expect(marks[3]).toMatchObject({ points: [[0, 0], [101, 0]] })
    // Many long lines are split so that each message stays under the inbox's limit.
    const big = marksOf([], Array.from({ length: 40 }, () => line('standing', 'black', 60)), [])
    expect(big.length).toBeGreaterThan(1)
    for (const m of big) expect(JSON.stringify(m).length).toBeLessThan(14_000)
    expect(big.flatMap((m) => (m.op === 'lines' ? m.strokes : []))).toHaveLength(40)
  })
})
