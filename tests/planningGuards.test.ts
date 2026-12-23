import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { aiHarness } from './aiHarness'

// While the AI works on a mission the user may still press things. Nothing they press may put the plan onto another
// team's mission, and nothing they change may be written over by it.
const PLAN = { title: 'ALPHA PLAN', concept: 'c', startTime: '', forecast: [], instructions: [{ system: 'generic', name: 'Alpha target', grid: '05000600', targetGrid: '', faction: 'vc', tier: '', entityId: null, reason: 'r' }] }

describe('while the AI plans a mission', () => {
  let h: Awaited<ReturnType<typeof aiHarness>>
  beforeAll(async () => void (h = await aiHarness()))
  afterAll(() => h.dispose())

  it('the team is not switched under it, and the other team’s mission is left alone', async () => {
    let press = (): unknown => undefined
    const pressed: unknown[] = []
    const c = h.campaign({}, () => (pressed.push(press()), PLAN))
    const [alpha, bravo] = [c.team('Alpha'), c.team('Bravo')]
    c.missions.setWorkingTeam(c.id, bravo)
    const theirs = c.missions.view(c.id)!.mission
    expect(c.missions.saveDraft(c.id, { ...theirs, title: 'BRAVO PLAN', team: bravo, instructions: [c.objective('Bravo target', '0700 0700')] })).toMatchObject({ ok: true })
    c.missions.setWorkingTeam(c.id, alpha)
    press = () => c.missions.setWorkingTeam(c.id, bravo)

    expect(await c.service.draftMission(c.id)).toMatchObject({ ok: true })
    expect(pressed[0]).toMatchObject({ ok: false, message: expect.stringContaining('then switch teams') })
    expect(c.missions.view(c.id)!.mission).toMatchObject({ team: alpha, title: 'ALPHA PLAN' })
    // Once it has ended the team may be switched, and the other mission is as it was left.
    expect(c.missions.setWorkingTeam(c.id, bravo)).toMatchObject({ ok: true, mission: { title: 'BRAVO PLAN', instructions: [{ label: 'Bravo target' }] } })
  })

  it('who goes and the order may be changed, and the plan keeps the change', async () => {
    let press = (): void => undefined
    const c = h.campaign({}, () => (press(), PLAN))
    const alpha = c.team('Alpha')
    const [miller, reyes] = [c.person('Miller', alpha), c.person('Reyes', alpha)]
    expect(c.missions.setParty(c.id, alpha, [miller])).toMatchObject({ ok: true })
    press = () => {
      expect(c.missions.setParty(c.id, alpha, [reyes], new Date(), [miller])).toMatchObject({ ok: true })
      expect(c.missions.setBrief(c.id, { title: 'Written by hand', sections: [{ heading: '1. SITUATION', body: 'x' }], directorNotes: '', writtenAt: '2026-12-22T00:00:00Z' })).toMatchObject({ ok: true })
    }
    expect(await c.service.draftMission(c.id)).toMatchObject({ ok: true })
    expect(c.missions.view(c.id)!.mission).toMatchObject({ title: 'ALPHA PLAN', party: [reyes], support: [miller], brief: { title: 'Written by hand' } })
  })

  it('the draft itself cannot be changed or sent to the game until the plan is in', async () => {
    let press = (): void => undefined
    const refused: unknown[] = []
    const c = h.campaign({}, () => (press(), PLAN))
    press = () => {
      const { mission } = c.missions.view(c.id)!
      refused.push(c.missions.saveDraft(c.id, { ...mission, guidance: 'Changed meanwhile.' }), c.missions.issue(c.id), c.missions.notTonight(c.id), c.missions.takeCallOut(c.id))
    }
    expect(await c.service.draftMission(c.id)).toMatchObject({ ok: true })
    for (const r of refused) expect(r).toMatchObject({ ok: false, message: expect.stringContaining('planning this mission') })
    const { mission } = c.missions.view(c.id)!
    expect(c.missions.saveDraft(c.id, { ...mission, guidance: 'Changed after.' })).toMatchObject({ ok: true })
  })

  it('a plan that failed lets go of the mission', async () => {
    const c = h.campaign({}, () => {
      throw new Error('overloaded')
    })
    const alpha = c.team('Alpha')
    expect(await c.service.draftMission(c.id)).toMatchObject({ ok: false })
    expect(c.missions.setWorkingTeam(c.id, alpha)).toMatchObject({ ok: true })
    expect(c.missions.saveDraft(c.id, c.missions.view(c.id)!.mission)).toMatchObject({ ok: true })
  })

  it('a plan or an order for a mission no longer in hand is never put onto the next one', () => {
    const c = h.campaign({})
    const { mission } = c.missions.view(c.id)!
    expect(c.missions.saveDraft(c.id, mission, new Date(), { cycle: mission.cycle + 1 })).toMatchObject({ ok: false })
    expect(c.missions.setBrief(c.id, { title: 'x', sections: [{ heading: '1', body: 'x' }], directorNotes: '', writtenAt: '2026-12-22T00:00:00Z' }, new Date(), mission.cycle + 1)).toMatchObject({ ok: false })
  })
})

describe('the long-running chains in the window', () => {
  it('are kept outside the screen that started them, one at a time, with how each ended', async () => {
    Object.assign(globalThis, { window: { dispatchEvent: () => true } })
    const { runChain, runsOf } = await import('../src/renderer/runs')
    let finish = (_: { ok: boolean; message: string; cost: number }): void => undefined
    const first = runChain('c1', 'mission', async (say) => {
      say('Planning…')
      return new Promise((resolve) => (finish = resolve))
    })
    expect(runsOf('c1').busy).toBe('Planning…')
    // No second one in the same campaign, from any screen; another campaign is not held up.
    expect(await runChain('c1', 'after', async () => ({ ok: true, message: 'x', cost: 0 }))).toBeUndefined()
    expect(await runChain('c2', 'mission', async () => ({ ok: true, message: 'x', cost: 0 }))).toMatchObject({ ok: true })
    finish({ ok: true, message: 'Planned.', cost: 1.234 })
    expect(await first).toMatchObject({ ok: true })
    expect(runsOf('c1')).toEqual({ busy: undefined, ended: 1, notes: { mission: { ok: true, text: 'Planned. (about $1.23)' } } })
    // One that broke off lets go too.
    expect(await runChain('c1', 'after', async () => { throw new Error('gone') })).toBeUndefined()
    expect(runsOf('c1')).toMatchObject({ busy: undefined, notes: { after: { ok: false, text: 'gone' } } })
  })
})
