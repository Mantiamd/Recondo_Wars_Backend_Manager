import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanSymbol, facingOf, FRAME_COLOURS, hasFrame, MARK_COLOURS, MARK_ELEMENTS, MARK_FRAMES, MARK_LIMITS, MARK_PAPERS, MARK_PENS, MARK_UNITS, markLength, parseLiveRef, symbolLabel, thinLine, TURNING, UNIT_GROUPS } from '../src/shared/mapMark'
import { LIMITS, OWN_PAPERS, PENS } from '../src/shared/tocMap'
import { marksOf } from '../src/renderer/BoardView'

// The players' page cannot import the TOC Map's rules, so mapMark.ts keeps its own copy of the values it needs.
describe('map marks from the team board', () => {
  it('use the same papers, pencils and limits as the TOC Map', () => {
    expect([...MARK_PAPERS]).toEqual([...OWN_PAPERS])
    expect([...MARK_PENS]).toEqual([...PENS])
    for (const [key, value] of Object.entries(MARK_LIMITS)) expect(LIMITS[key as keyof typeof LIMITS], key).toBe(value)
  })

  it('offer the same symbols as the inbox lets through', () => {
    const worker = readFileSync(join(__dirname, '../worker/index.js'), 'utf8')
    const list = (name: string) => JSON.parse(worker.match(new RegExp(`const ${name} = (\\[[^\\]]*\\])`))![1]!.replace(/'/g, '"')) as string[]
    expect(list('SYMBOL_UNITS')).toEqual([...MARK_UNITS])
    expect(list('SYMBOL_COLOURS')).toEqual([...MARK_COLOURS])
    expect(list('SYMBOL_TURNS')).toEqual(Object.keys(TURNING))
    const frames = worker.match(/const SYMBOL_FRAMES = (\{[^}]*\})/)![1]!.replace(/(\w+):/g, '"$1":').replace(/'/g, '"')
    expect(JSON.parse(frames)).toEqual(FRAME_COLOURS)
    expect(Object.keys(FRAME_COLOURS)).toEqual([...MARK_FRAMES])
  })

  it('are picked from units and actions, each symbol in one of the two', () => {
    expect(UNIT_GROUPS.map((g) => g.label)).toEqual(['Units', 'Actions and points'])
    expect(UNIT_GROUPS.flatMap((g) => g.units)).toEqual([...MARK_UNITS])
    // The user's own choice of 30 December 2026: these stand with no frame; the other units keep theirs.
    expect(MARK_UNITS.filter(hasFrame)).toEqual(['none', 'infantry', 'recon', 'airAssault', 'commandPost', 'artillery', 'antiTank', 'sensor'])
  })

  it('say whose a unit is, framed or not, and never whose an action is', () => {
    const label = (unit: string) => symbolLabel(cleanSymbol({ frame: 'enemy', unit })!)
    expect(['infantry', 'mortar', 'weapons', 'manpad', 'cache', 'none'].map(label)).toEqual(['Enemy infantry', 'Enemy mortars', 'Enemy weapons team', 'Enemy MANPAD', 'Enemy cache', 'Enemy'])
    expect(['withdraw', 'ambush', 'sector', 'lz', 'rv', 'op'].map(label)).toEqual(['Withdraw', 'Ambush', 'Sector', 'Landing zone', 'Rendezvous', 'Observation post'])
  })

  it('keep the way a mark points only for one that turns, as a bearing from 0 to 359', () => {
    const facing = (unit: string, value: unknown) => cleanSymbol({ frame: 'enemy', unit, facing: value })!
    expect([45, 360, -90, 725.4].map((v) => facing('sector', v).facing)).toEqual([45, 0, 270, 5])
    for (const bad of [undefined, null, '45', NaN, Infinity]) expect(facing('sector', bad)).not.toHaveProperty('facing')
    expect(facing('mortar', 45)).not.toHaveProperty('facing')
    // One placed before marks could turn points the way it always did.
    expect(facingOf(facing('sbf', undefined))).toBe(0)
    expect(facingOf(facing('withdraw', undefined))).toBe(90)
  })

  it('let through the same papers and elements as the page offers, never the app’s yellow or pink', () => {
    const worker = readFileSync(join(__dirname, '../worker/index.js'), 'utf8')
    const list = (name: string) => JSON.parse(worker.match(new RegExp(`const ${name} = (\\[[^\\]]*\\])`))![1]!.replace(/'/g, '"')) as string[]
    expect(list('PAPERS')).toEqual([...MARK_PAPERS])
    expect(list('ELEMENTS')).toEqual([...MARK_ELEMENTS])
    expect(MARK_PAPERS.some((p) => (p as string) === 'yellow' || (p as string) === 'pink')).toBe(false)
  })

  it('name a live mark by its inbox key and index', () => {
    expect(parseLiveRef('live:msg:2026:abc:3')).toEqual({ key: 'msg:2026:abc', index: 3 })
    expect(parseLiveRef('pin:3')).toBeUndefined()
    expect(parseLiveRef('live:x')).toBeUndefined()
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
    // Each carries the sender's element and the board's clock when given.
    const stamped = marksOf([{ map: 'm', pos: [1, 1], paper: 'lilac', title: 'x', body: '' }], [line('standing', 'red')], [{ map: 'm', points: [[0, 0], [5, 5]] }], { element: 'boat', gameTime: '1966-02-18T14:20' })
    expect(stamped.every((m) => 'element' in m && m.element === 'boat' && m.gameTime === '1966-02-18T14:20')).toBe(true)
    // Many long lines are split so that each message stays under the inbox's limit.
    const big = marksOf([], Array.from({ length: 40 }, () => line('standing', 'black', 60)), [])
    expect(big.length).toBeGreaterThan(1)
    for (const m of big) expect(JSON.stringify(m).length).toBeLessThan(14_000)
    expect(big.flatMap((m) => (m.op === 'lines' ? m.strokes : []))).toHaveLength(40)
  })
})
