import { describe, expect, it } from 'vitest'
import { draftableFor } from '../src/shared/aiDraft'
import { IDEAS } from '../src/shared/ideas'
import { COUNTRIES, countryOf, MAPS } from '../src/shared/maps'
import { forbiddenSystems, holds, inForceText, RULES, ruleContext, ruleIssues, rulesFor, ruleTexts, type Rule } from '../src/shared/rules'

// Rules and ideas that hold only between two dates on the campaign's clock, or only in one country (the user,
// 2026-12-04). Most of these use made-up rules; the last tests rules.json's own dated limits.
const LAOS = 'rtbf_oscar_eight'
const DELTA = 'rtbf_tien_giang'
const dated: Rule = { id: 'no-camps-late', scope: 'overall', role: 'gameMaster', since: '1970-07-01', until: '1971-06-10', text: 'Place no camp.', enforce: { forbidSystems: ['camp'] } }
const laos: Rule = { id: 'laos-only', scope: 'sog', role: 'gameMaster', countries: ['laos'], text: 'Keep to the trail.' }
const always: Rule = { id: 'always', scope: 'overall', role: 'gameMaster', text: 'Be fair.' }
const RULE_SET = [always, dated, laos]

describe('rules by date and country', () => {
  it('a dated rule holds from its first day to its last, both included, and never without a date', () => {
    expect(holds(dated, ruleContext('1970-06-30T23:00', [DELTA]))).toBe(false)
    expect(holds(dated, ruleContext('1970-07-01T00:00', [DELTA]))).toBe(true)
    expect(holds(dated, ruleContext('1971-06-10T23:59', [DELTA]))).toBe(true)
    expect(holds(dated, ruleContext('1971-06-11T00:00', [DELTA]))).toBe(false)
    expect(holds(dated, undefined)).toBe(false)
    expect(holds({ until: '1968-01-01' }, ruleContext('1967-12-31T06:00', undefined))).toBe(true)
    expect(holds(always, undefined)).toBe(true)
  })

  it('a country rule holds only where a map of the request lies in that country', () => {
    expect(holds(laos, ruleContext('1968-01-01T06:00', [LAOS]))).toBe(true)
    expect(holds(laos, ruleContext('1968-01-01T06:00', [DELTA]))).toBe(false)
    expect(holds(laos, ruleContext('1968-01-01T06:00', [DELTA, LAOS]))).toBe(true)
    expect(holds(laos, ruleContext('1968-01-01T06:00', ['some_custom_world']))).toBe(false)
    expect(holds(laos, ruleContext('1968-01-01T06:00', undefined))).toBe(false)
  })

  it('a country rule reaches the AI marked with its country and the maps it holds on', () => {
    const when = ruleContext('1968-01-01T06:00', [DELTA, LAOS])
    expect(inForceText(laos, when)).toBe('Only in Laos (Oscar Eight): Keep to the trail.')
    expect(ruleTexts('sog', 'gameMaster', when, RULE_SET)).toEqual(['Be fair.', 'Only in Laos (Oscar Eight): Keep to the trail.'])
    expect(ruleTexts('sog', 'gameMaster', ruleContext('1970-08-01T06:00', [DELTA]), RULE_SET)).toEqual(['Be fair.', 'Place no camp.'])
    expect(rulesFor('seal', 'gameMaster', when, RULE_SET).map((r) => r.id)).toEqual(['always'])
  })

  it('a dated forbidden system is kept from the planner and flagged in the check inside its dates, and neither outside', () => {
    const camp = [{ id: 'camp_1_1', type: 'camp', label: 'Camp', grid: '04600880' }]
    const at = (time: string) => ({ playersDetected: true, when: ruleContext(time, [DELTA]) })
    const flagged = (time: string) => ruleIssues(camp, 'seal', at(time), RULE_SET).some((i) => /Camp|camp/.test(i.message))
    expect(forbiddenSystems('seal', at('1970-08-01T06:00'), RULE_SET)).toContain('camp')
    expect(flagged('1970-08-01T06:00')).toBe(true)
    expect(forbiddenSystems('seal', at('1969-08-01T06:00'), RULE_SET)).not.toContain('camp')
    expect(flagged('1969-08-01T06:00')).toBe(false)
    // A screen that knows no date (Enemy Assets, the wizard) hides only what is forbidden always.
    expect(forbiddenSystems('seal', { playersDetected: true }, RULE_SET)).not.toContain('camp')
  })

  it('the planner is offered what the rules in force allow, through the same history', () => {
    // rules.json's own rules: the one dated rule that forbids a system is the SR-71's before 1968 (sr71-not-before-1968).
    const ids = (time: string) => draftableFor('seal', { playersDetected: true, when: ruleContext(time, [DELTA]) }).map((s) => s.id)
    expect(ids('1966-01-01T06:00')).toEqual(ids('1971-12-01T06:00').filter((id) => id !== 'sr71'))
    expect(ids('1971-12-01T06:00')).toContain('sr71')
  })
})

describe('the historical limits in rules.json', () => {
  const texts = (profile: 'seal' | 'sog', role: 'gameMaster' | 'bluforToc', time: string, maps: string[]) => ruleTexts(profile, role, ruleContext(time, maps)).join(' | ')
  it('the SEALs stop targeting the infrastructure on 11 June 1971', () => {
    expect(texts('seal', 'bluforToc', '1971-06-10T06:00', [DELTA])).not.toContain('prohibited from targeting')
    expect(texts('seal', 'bluforToc', '1971-06-11T06:00', [DELTA])).toContain('prohibited from targeting')
  })

  it('no Americans on the ground in Laos from 8 February 1971: on a Laos map only, and marked so', () => {
    expect(texts('sog', 'bluforToc', '1971-02-07T06:00', [LAOS])).not.toContain('no Americans go on the ground in Laos')
    expect(texts('sog', 'bluforToc', '1971-02-08T06:00', [LAOS])).toContain('Only in Laos (Oscar Eight): From 8 February 1971')
    expect(texts('sog', 'bluforToc', '1971-02-08T06:00', [DELTA])).not.toContain('Only in Laos')
  })
})

describe('the data', () => {
  const known = new Set(COUNTRIES.map((c) => c.id))
  const day = /^\d{4}-\d{2}-\d{2}$/
  it('every listed map lies in a known country', () => {
    for (const m of MAPS) expect(known.has(m.country ?? ''), m.worldName).toBe(true)
    expect(countryOf(LAOS)).toBe('laos')
    expect(countryOf('RTBF_TIEN_GIANG')).toBe('south-vietnam')
  })

  it('every rule and idea gives its dates as days, in order, and only known countries', () => {
    for (const item of [...RULES, ...IDEAS]) {
      if (item.since) expect(item.since, item.id).toMatch(day)
      if (item.until) expect(item.until, item.id).toMatch(day)
      if (item.since && item.until) expect(item.since <= item.until, item.id).toBe(true)
      for (const c of item.countries ?? []) expect(known.has(c), `${item.id}: ${c}`).toBe(true)
    }
  })
})
