import { describe, expect, it } from 'vitest'
import { BUTTONS, guideSteps, nextStep, type GuideInput } from '../src/shared/guide'
import { SCREENS } from '../src/renderer/navigation'

// A campaign just made: nothing set up, an empty draft for cycle 1.
const fresh = (): GuideInput => ({
  aiReady: false,
  people: 0,
  worldReady: false,
  mission: { status: 'draft', cycle: 1, instructions: 0, errors: 0, hasOrder: false, folderReady: false, results: 0 },
  openItems: 0,
  briefer: 'Ops Officer',
  flow: 'tasking',
  item: 'tasking',
  order: 'Operation Order'
})

const state = (input: GuideInput) => Object.fromEntries(guideSteps(input).map((s) => [s.id, s.state]))
const next = (input: GuideInput) => nextStep(guideSteps(input))?.id

describe('the guide', () => {
  it('offers the end when something says the campaign could end, and holds the player there only when no mission is given', () => {
    const input = { ...fresh(), aiReady: true, people: 4, worldReady: true }
    expect(next({ ...input, couldEnd: { why: [], over: false } })).toBe('mission')
    const offered = { ...input, couldEnd: { why: ['objective' as const], over: false } }
    expect(next(offered)).toBe('mission')
    expect(state(offered)['end']).toBe('later')
    const over = { ...input, couldEnd: { why: ['date' as const, 'sessions' as const], over: true } }
    expect(next(over)).toBe('end')
    // A mission already planned is still sent.
    expect(next({ ...over, mission: { ...over.mission, instructions: 3, hasOrder: true } })).toBe('issue')
    const step = guideSteps(over).find((s) => s.id === 'end')!
    expect(step.detail).toContain('past its end date')
    expect(SCREENS.find((s) => s.id === step.screen)!.devOnly).toBeUndefined()
    expect(step.detail).not.toMatch(/enemy|approv/i)
  })

  it('has no next step once the campaign has ended', () => {
    const steps = guideSteps({ ...fresh(), ended: { summary: 'SEAL Campaign Summary' } })
    expect(steps).toMatchObject([{ id: 'ended', state: 'done', screen: 'ending', press: 'Read the SEAL Campaign Summary' }])
    expect(steps[0]!.detail).toContain('on the SEAL Campaign Summary screen')
    expect(nextStep(steps)).toBeUndefined()
  })

  it('is the player’s own steps: setup, the mission, after the mission', () => {
    const steps = guideSteps(fresh())
    expect(steps.map((s) => s.id)).toEqual(['ai', 'roster', 'world', 'folder', 'mission', 'issue', 'accept', 'results', 'close'])
    expect(steps.map((s) => s.screen)).toEqual(['setup', 'setup', 'setup', 'setup', 'blufor', 'blufor', 'blufor-briefer', 'after', 'after'])
    expect(next(fresh())).toBe('ai')
    expect(steps.filter((s) => s.state === 'next')).toHaveLength(1)
  })

  it('never sends the player to a game master’s screen, and never names the enemy’s turn', () => {
    const steps = guideSteps(fresh())
    for (const step of steps) {
      const screen = SCREENS.find((s) => s.id === step.screen)
      expect(screen, step.id).toBeDefined()
      expect(screen!.devOnly, step.id).toBeUndefined()
    }
    expect(JSON.stringify(steps)).not.toMatch(/enemy.s turn|approv/i)
  })

  it('walks the steps in order as each is done', () => {
    const input = fresh()
    input.aiReady = true
    expect(next(input)).toBe('roster')
    input.people = 4
    expect(next(input)).toBe('world')
    input.worldReady = true
    // The mission folder is offered on the Dashboard but never held up as the next step.
    expect(next(input)).toBe('mission')
    input.mission.folderReady = true
    expect(next(input)).toBe('mission')
    // Planned but with no order yet: the same button finishes the job.
    input.mission.instructions = 9
    expect(next(input)).toBe('mission')
    input.mission.hasOrder = true
    expect(next(input)).toBe('issue')
    // The file is written and the tasking is waiting: accept it before playing.
    input.openItems = 1
    input.mission.status = 'issued'
    expect(next(input)).toBe('accept')
    input.openItems = 0
    expect(next(input)).toBe('results')
    input.mission.status = 'results'
    input.mission.results = 9
    expect(next(input)).toBe('close')
  })

  it('names the exact button for each step, in the profile’s words', () => {
    const steps = guideSteps({ ...fresh(), briefer: 'NILO', flow: 'leads', item: 'lead', order: "Patrol Leader's Order" })
    const press = Object.fromEntries(steps.map((s) => [s.id, s.press]))
    expect(press.mission).toBe('Report to the NILO for the Next Mission')
    expect(press.issue).toBe(BUTTONS.saveAs)
    // Leads are selected before the mission is planned, so there is no accepting after.
    expect(press.accept).toBeUndefined()
    expect(guideSteps(fresh()).find((s) => s.id === 'accept')!.press).toBe('Accept')
    expect(press.close).toBe('Close Cycle 1')
    expect(steps.find((s) => s.id === 'mission')!.detail).toContain('select the one to run')
  })

  it('has a SEAL team select its lead before the mission is planned', () => {
    const seal = { ...fresh(), aiReady: true, people: 3, worldReady: true, briefer: 'NILO', flow: 'leads' as const, item: 'lead', order: "Patrol Leader's Order" }
    const mission = (input: GuideInput) => guideSteps(input).find((s) => s.id === 'mission')!
    expect(mission({ ...seal, choice: { live: 0, selected: false, wanted: 2 } }).press).toBe('Report to the NILO for the Next Mission')
    // Too few leads in: reporting in asks for more before the team chooses.
    expect(mission({ ...seal, choice: { live: 1, selected: false, wanted: 1 } }).press).toBe('Report to the NILO for the Next Mission')
    expect(mission({ ...seal, choice: { live: 3, selected: false, wanted: 0 } }).press).toBe(BUTTONS.accept('leads'))
    expect(mission({ ...seal, choice: { live: 2, selected: true, wanted: 0 } }).press).toBe(BUTTONS.plan)
    expect(next({ ...seal, choice: { live: 3, selected: false, wanted: 0 } })).toBe('mission')
  })

  it('passes over an optional step once something after it is done, and never a required one', () => {
    const input = { ...fresh(), worldReady: true }
    const s = state(input)
    expect(s.ai).toBe('skipped')
    expect(s.roster).toBe('skipped')
    expect(next(input)).toBe('mission')
    // The world is required even with the folder chosen.
    const noWorld = fresh()
    noWorld.mission.folderReady = true
    expect(next(noWorld)).toBe('world')
  })

  it('does not hold the player at the mission folder: the file can be saved anywhere', () => {
    const input = { ...fresh(), aiReady: true, people: 1, worldReady: true }
    input.mission = { ...input.mission, instructions: 4, hasOrder: true }
    expect(state(input).folder).toBe('skipped')
    expect(next(input)).toBe('issue')
    // Without a folder there is no Write button, so the step names the one that is there.
    expect(nextStep(guideSteps(input))!.press).toBe(BUTTONS.saveAs)
    input.mission.folderReady = true
    expect(nextStep(guideSteps(input))!.press).toBe(BUTTONS.issue)
    expect(nextStep(guideSteps(input))!.detail).toContain(BUTTONS.saveAs)
  })

  it('never makes the mission folder the next step, at any point', () => {
    const input = fresh()
    for (const change of [() => (input.aiReady = true), () => (input.people = 2), () => (input.worldReady = true), () => (input.mission.instructions = 3), () => (input.mission.hasOrder = true)]) {
      change()
      expect(next(input)).not.toBe('folder')
    }
  })

  it('says when a planned mission needs the game master', () => {
    const input = { ...fresh(), aiReady: true, people: 1, worldReady: true }
    input.mission = { ...input.mission, folderReady: true, instructions: 4, errors: 2, hasOrder: true }
    const step = nextStep(guideSteps(input))!
    expect(step.id).toBe('mission')
    expect(step.detail).toContain('Mission Builder')
  })

  it('has a step for the team boards once publishing is set up, which never holds the player up', () => {
    expect(guideSteps(fresh()).map((s) => s.id)).not.toContain('boards')
    const input = { ...fresh(), boards: { configured: true, upToDate: false, auto: false } }
    const step = guideSteps(input).find((s) => s.id === 'boards')!
    expect(step).toMatchObject({ screen: 'dashboard', press: BUTTONS.publish, optional: true, state: 'later' })
    expect(SCREENS.find((s) => s.id === step.screen)!.devOnly).toBeUndefined()
    // The rest of the loop goes on as before.
    expect(next(input)).toBe(next(fresh()))
    expect(state({ ...input, boards: { configured: true, upToDate: true, auto: false } }).boards).toBe('done')
    expect(state({ ...input, boards: { configured: true, upToDate: false, auto: true } }).boards).toBe('done')
  })

  it('without the AI, a mission built by hand needs no order', () => {
    const input = { ...fresh(), worldReady: true }
    input.mission = { ...input.mission, folderReady: true, instructions: 3 }
    expect(next(input)).toBe('issue')
  })
})

describe('button labels', () => {
  it('are in title case, with short words lower case inside a label and styled words kept', async () => {
    const { titleCase } = await import('../src/shared/titleCase')
    expect(titleCase('add world entity')).toBe('Add World Entity')
    expect(titleCase('report to the S-3 for the next mission')).toBe('Report to the S-3 for the Next Mission')
    expect(titleCase('save rw_import.txt as…')).toBe('Save rw_import.txt As…')
    expect(titleCase('patrol leader’s order')).toBe('Patrol Leader’s Order')
    expect(titleCase('what to look at')).toBe('What to Look At')
  })
})

describe('a patrol with no lead behind it (the user, 2026-12-04)', () => {
  it('points at planning the patrol, not at choosing a lead', () => {
    const ready: GuideInput = { ...fresh(), aiReady: true, people: 2, worldReady: true, flow: 'leads', briefer: 'NILO', item: 'lead', choice: { live: 3, selected: false, wanted: 0 } }
    expect(guideSteps(ready).find((s) => s.id === 'mission')!.press).toBe(BUTTONS.accept('leads'))
    expect(guideSteps({ ...ready, patrol: true }).find((s) => s.id === 'mission')!.press).toBe(BUTTONS.planPatrol)
  })
})
