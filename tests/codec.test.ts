import { describe, expect, it } from 'vitest'
import { parseSqf, SqfParseError, writeSqf } from '../src/shared/sqf/codec'
import { toPairs } from '../src/shared/sqf/pairs'

describe('parseSqf', () => {
  it('reads nested arrays, numbers, strings and booleans', () => {
    expect(parseSqf('[1, -2.5, "a", true, [false, []]]')).toEqual([1, -2.5, 'a', true, [false, []]])
  })

  it('reads the compact form str writes', () => {
    expect(parseSqf('[["type","export"],["cycle",3]]')).toEqual([
      ['type', 'export'],
      ['cycle', 3]
    ])
  })

  it('reads a doubled quote as one quote', () => {
    expect(parseSqf('["say ""hi"""]')).toEqual(['say "hi"'])
  })

  it('keeps leading zeros in grid strings', () => {
    expect(parseSqf('["04521873"]')).toEqual(['04521873'])
  })

  it('reads the exponent style str uses for large numbers', () => {
    expect(parseSqf('[1e+006, 2.5e-003]')).toEqual([1000000, 0.0025])
  })

  it('accepts booleans in any case', () => {
    expect(parseSqf('[TRUE, False]')).toEqual([true, false])
  })

  it('accepts line breaks and tabs between values', () => {
    expect(parseSqf('[\n\t1,\r\n\t2\n]')).toEqual([1, 2])
  })

  it('reports where a problem is', () => {
    try {
      parseSqf('[\n  1,\n  oops\n]')
      expect.unreachable()
    } catch (e) {
      expect(e).toBeInstanceOf(SqfParseError)
      expect((e as SqfParseError).line).toBe(3)
      expect((e as SqfParseError).column).toBe(3)
    }
  })

  it('explains a nil value', () => {
    expect(() => parseSqf('[<null>]')).toThrow(/nil/)
    // A reader that asks for it gets a <null> as the value it names.
    expect(parseSqf('[1, <null>, [<null>]]', { nil: 'NIL' })).toEqual([1, 'NIL', ['NIL']])
  })

  it('rejects unclosed arrays and strings', () => {
    expect(() => parseSqf('[1, 2')).toThrow(/Unclosed array/)
    expect(() => parseSqf('["abc]')).toThrow(/Unclosed string/)
  })

  it('rejects text after the value', () => {
    expect(() => parseSqf('[1] [2]')).toThrow(/after the end/)
  })
})

describe('writeSqf', () => {
  it('doubles quotes inside strings', () => {
    expect(writeSqf(['say "hi"'])).toBe('["say ""hi"""]')
  })

  it('refuses numbers SQF cannot hold', () => {
    expect(() => writeSqf([Number.NaN])).toThrow()
    expect(() => writeSqf([Infinity])).toThrow()
  })

  it('round-trips through parseSqf, compact and pretty', () => {
    const value = [['header', [['type', 'import'], ['cycle', 2]]], ['list', [1, 'a""b', true, []]]]
    expect(parseSqf(writeSqf(value))).toEqual(value)
    expect(parseSqf(writeSqf(value, { pretty: true }))).toEqual(value)
  })
})

describe('toPairs', () => {
  it('turns a pair list into a map', () => {
    expect(toPairs([['a', 1], ['b', 'x']])).toEqual(
      new Map<string, unknown>([
        ['a', 1],
        ['b', 'x']
      ])
    )
  })

  it('rejects what RW_fnc_pairsToHashMap rejects', () => {
    expect(toPairs('x')).toBeUndefined()
    expect(toPairs([['a', 1, 2]])).toBeUndefined()
    expect(toPairs([[1, 'a']])).toBeUndefined()
  })

  it('keeps the last value of a repeated key', () => {
    expect(toPairs([['a', 1], ['a', 2]])?.get('a')).toBe(2)
  })
})
