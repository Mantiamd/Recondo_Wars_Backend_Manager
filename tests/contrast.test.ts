import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Words must be readable on every ground they are printed on, in both themes (styles.css). 4.5 to 1 is the usual least
// for text of this size (WCAG AA).

const css = readFileSync(join(__dirname, '../src/renderer/styles.css'), 'utf8')
const GROUNDS = ['bg', 'panel', 'panel-raised']
const WORDS = ['text', 'muted', 'error', 'warning', 'ok', 'stamp-text']

const tokens = (selector: string): Record<string, string> => {
  const at = css.indexOf(selector)
  expect(at, selector).toBeGreaterThan(-1)
  return Object.fromEntries([...css.slice(at, css.indexOf('}', at)).matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1]!, m[2]!]))
}
const light = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

describe('the colours of words', () => {
  for (const [name, selector] of [['Field TOC', ":root[data-theme='field'] {"], ['Manila File', ":root[data-theme='manila'] {"], ['System, light', ":root[data-theme='system'] {"]] as const) {
    it(`${name}: can be read on every ground`, () => {
      const t = tokens(selector)
      const weak = WORDS.flatMap((w) => GROUNDS.filter((g) => !(contrast(t[w]!, t[g]!) >= 4.5)).map((g) => `${w} on ${g}: ${contrast(t[w]!, t[g]!).toFixed(2)}`))
      if (!(contrast(t['accent-text']!, t.accent!) >= 4.5)) weak.push('accent-text on accent')
      expect(weak).toEqual([])
    })
  }

  it('never prints words in a colour meant for grounds and lines', () => {
    expect(css).not.toMatch(/[^-]color: var\(--(accent|stamp)\)/)
  })
})
