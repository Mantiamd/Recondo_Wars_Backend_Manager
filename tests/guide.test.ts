import { describe, expect, it } from 'vitest'
import { guideSteps, nextStep, type GuideInput } from '../src/shared/guide'

// A campaign just made: nothing set up, an empty draft for cycle 1.
const fresh = (): GuideInput => ({
  cycle: 0,
  aiReady: false,
  people: 0,
  enemyEntities: 0,
  pending: {},
  ran: {},
  mission: { status: 'draft', cycle: 1, instructions: 0, errors: 0, hasOrder: false, folderReady: false, results: 0 },
  openItems: 0,
  item: 'tasking',
  order: 'Operation Order'
})

const state = (input: GuideInput) => Object.fromEntries(guideSteps(input).map((s) => [s.id, s.state]))
const next = (input: GuideInput) => nextStep(guideSteps(input))?.id

describe('the guide', () => {
  it('starts a new campaign at connecting the AI, and leaves out the enemy’s turn before the first mission', () => {
    const steps = guideSteps(fresh())
    expect(steps.map((s) => s.id)).toEqual(['ai', 'roster', 'picture', 'intel', 'draft', 'order', 'folder', 'issue', 'results', 'evaluate', 'close'])
    expect(next(fresh())).toBe('ai')
    expect(steps.filter((s) => s.state === 'next')).toHaveLength(1)
    expect(steps.slice(1).every((s) => s.state === 'later')).toBe(true)
  })

  it('walks the steps in order as each is done', () => {
    const input = fresh()
    input.aiReady = true
    expect(next(input)).toBe('roster')
    input.people = 4
    expect(next(input)).toBe('picture')
    input.enemyEntities = 12
    expect(next(input)).toBe('intel')
    input.ran.findOpportunities = true
    expect(next(input)).toBe('draft')
    input.mission.instructions = 9
    expect(next(input)).toBe('order')
    input.mission.hasOrder = true
    expect(next(input)).toBe('folder')
    input.mission.folderReady = true
    expect(next(input)).toBe('issue')
    input.mission.status = 'issued'
    expect(next(input)).toBe('results')
    input.mission.status = 'results'
    input.mission.results = 9
    expect(next(input)).toBe('evaluate')
    input.ran.evaluateResults = true
    expect(next(input)).toBe('close')
  })

  it('sends the user to decide proposals before a step counts as done', () => {
    const input = { ...fresh(), aiReady: true, people: 4, enemyEntities: 3, pending: { setupCampaign: 5 } }
    const step = nextStep(guideSteps(input))!
    expect(step.id).toBe('picture')
    expect(step.button).toBe('Decide the proposals')
    expect(step.detail).toContain('5 proposals for the starting picture are waiting')

    const after = { ...fresh(), aiReady: true, people: 4, enemyEntities: 3, ran: { evaluateResults: true }, pending: { evaluateResults: 1 } }
    after.mission = { ...after.mission, status: 'results', instructions: 9, results: 9 }
    const evaluate = nextStep(guideSteps(after))!
    expect(evaluate.id).toBe('evaluate')
    expect(evaluate.screen).toBe('approvals')
    expect(evaluate.detail).toContain('1 proposal for what the mission changed is waiting')
  })

  it('passes over an optional step once something after it is done, and never a required one', () => {
    // No AI, no roster, no intel, no order: the user built a mission by hand.
    const input = { ...fresh(), enemyEntities: 2 }
    input.mission = { ...input.mission, instructions: 3 }
    const s = state(input)
    expect(s.ai).toBe('skipped')
    expect(s.roster).toBe('skipped')
    expect(s.intel).toBe('skipped')
    expect(s.draft).toBe('done')
    // The order is optional but nothing after it is done yet, so it is still offered.
    expect(next(input)).toBe('order')

    // The required picture is not passed over even with a mission drafted.
    const noPicture = { ...input, enemyEntities: 0 }
    expect(next(noPicture)).toBe('picture')
  })

  it('holds the draft step until its problems are fixed', () => {
    const input = { ...fresh(), aiReady: true, people: 1, enemyEntities: 2, openItems: 1 }
    input.mission = { ...input.mission, instructions: 4, errors: 2 }
    const step = nextStep(guideSteps(input))!
    expect(step.id).toBe('draft')
    expect(step.detail).toContain('2 problems to fix')
  })

  it('offers the enemy’s turn from the second cycle on', () => {
    const input = { ...fresh(), cycle: 1, aiReady: true, people: 4, enemyEntities: 12 }
    input.mission = { ...input.mission, cycle: 2 }
    expect(next(input)).toBe('enemyTurn')
    expect(next({ ...input, ran: { advanceWorld: true }, pending: { advanceWorld: 3 } })).toBe('enemyTurn')
    expect(next({ ...input, ran: { advanceWorld: true } })).toBe('intel')
  })

  it('uses the profile’s own words', () => {
    const steps = guideSteps({ ...fresh(), item: 'lead', order: "Patrol Leader's Order" })
    expect(steps.find((s) => s.id === 'intel')!.title).toBe('Get intel reports and a lead')
    expect(steps.find((s) => s.id === 'order')!.title).toBe("Write the Patrol Leader's Order")
  })
})
