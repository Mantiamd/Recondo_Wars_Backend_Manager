import { describe, expect, it } from 'vitest'
import { MARK_LIMITS, MARK_PAPERS, MARK_PENS, markLength, thinLine } from '../src/shared/mapMark'
import { LIMITS, OWN_PAPERS, PENS } from '../src/shared/tocMap'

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
})
