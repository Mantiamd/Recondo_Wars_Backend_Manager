import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SymbolIcon, symbolFoot, symbolPlace } from '../src/renderer/MapSymbol'
import { cleanSymbol, MARK_UNITS, type MarkSymbol } from '../src/shared/mapMark'

// How a map symbol is drawn, and which spot of it stands on the marked place.

const symbol = (unit: string, more = {}): MarkSymbol => cleanSymbol({ frame: 'enemy', unit, ...more })!
const drawn = (s: MarkSymbol) => renderToStaticMarkup(<SymbolIcon symbol={s} size={34} />)
const foot = (s: MarkSymbol) => symbolFoot(s).map(Math.round)

describe('a map symbol', () => {
  it('is drawn for every unit and action, each unlike the rest', () => {
    const all = MARK_UNITS.map((unit) => drawn(symbol(unit)))
    expect(new Set(all).size).toBe(MARK_UNITS.length)
    for (const svg of all) expect(svg).toMatch(/<(path|text|polygon|circle)/)
  })

  it('has its frame filled, or with no frame is in its colour\u2019s ink', () => {
    expect(drawn(symbol('infantry'))).toContain('<polygon points="50,6')
    expect(drawn(symbol('mortar'))).not.toContain('<polygon')
    expect(drawn(symbol('mortar'))).toContain('#c3201c')
    expect(drawn(symbol('mortar', { colour: 'blue' }))).toContain('#1b3f9c')
  })

  it('turns with its letters kept upright', () => {
    expect(drawn(symbol('withdraw'))).not.toContain('rotate')
    const turned = drawn(symbol('withdraw', { facing: 180 }))
    expect(turned).toContain('rotate(90 50 50)')
    expect(turned).toMatch(/<text[^>]*rotate\(-90 /)
  })

  it('stands on the marked place by its tip or its foot, however it is turned', () => {
    expect(foot(symbol('mortar'))).toEqual([50, 50])
    expect(foot(symbol('withdraw', { facing: 10 }))).toEqual([50, 50])
    expect(foot(symbol('lz'))).toEqual([50, 97])
    // A sector pointing east is held from its west end.
    expect([0, 90, 180].map((facing) => foot(symbol('sector', { facing })))).toEqual([[50, 88], [12, 50], [50, 12]])
    expect(symbolPlace(symbol('infantry'), 34)).toEqual({ left: -17, top: -17, width: 34 })
  })
})
