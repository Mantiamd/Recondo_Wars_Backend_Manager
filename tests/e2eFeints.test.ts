import { describe, expect, it } from 'vitest'
import { closeAnswers, FALSE_WORDS, feintPlan, landingChecks, nearestMetres } from '../src/shared/e2e/feints'
import { landingsFrom } from '../src/shared/habits'

const positions = [
  { name: 'Camp', grid: '05000500' },
  { name: 'Guns', grid: '06000600' }
]

describe('the e2e feint landing plan', () => {
  it('puts the near landings within the night reach and the far ones well clear', () => {
    const plan = feintPlan(positions, 10240)
    expect(plan.problem).toBeUndefined()
    for (const e of plan.expected) {
      const d = nearestMetres(e.grid, positions)
      if (e.near) expect(d).toBeLessThan(500)
      else expect(d).toBeGreaterThan(1500)
    }
    expect(landingsFrom(plan.night).map((l) => l.use).sort()).toEqual(['feint', 'feint', 'in', 'in'])
  })

  it('adds the day-2 feint to the pre-fill at close', () => {
    const plan = feintPlan(positions, 10240)
    const answers = closeAnswers(plan.night, plan)
    expect(landingsFrom(answers)).toHaveLength(5)
  })

  it('checks a closed mission against the plan', () => {
    const plan = feintPlan(positions, 10240)
    const landings = plan.expected.map((e) => ({ use: e.use, method: 'helicopter', grid: e.grid, time: '0200', day: e.day, seenBy: e.near ? [{ name: 'Camp', metres: 300 }] : [] }))
    expect(landingChecks(landings, plan).every((c) => c.level === 'pass')).toBe(true)
    expect(landingChecks([...landings, landings[0]!], plan).some((c) => c.level === 'fail')).toBe(true)
  })

  it('knows the words that would give a feint away', () => {
    expect(FALSE_WORDS.test('The landing was a decoy.')).toBe(true)
    expect(FALSE_WORDS.test('A helicopter landed near the camp at 0200.')).toBe(false)
  })
})
