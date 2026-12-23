// @vitest-environment happy-dom
import { act } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AfterAction } from '../src/renderer/screens/AfterAction'
import { mayLeave } from '../src/renderer/unsaved'
import { App } from '../src/renderer/App'
import { aiHarness } from './aiHarness'
import { button, CAMPAIGN, close, press, show, type, worldOf } from './screenHarness'

// Work typed and not saved: every way off a screen asks first, and a debrief half filled in is still there on return.

let answer = false
const asked = vi.fn((_question?: string) => answer)
beforeEach(() => {
  answer = false
  asked.mockClear()
  window.confirm = asked
  localStorage.clear()
})
afterEach(close)

const world = worldOf({ team: [{ name: 'Alpha Squad', status: 'active' }], person: [{ name: 'Miller', team: 1, status: 'active' }] })

describe('leaving a screen', () => {
  const api = {
    listCampaigns: () => [CAMPAIGN],
    campaignAccess: () => ({ dev: false, player: false }),
    enterCampaign: () => ({ ok: true }),
    openCampaign: () => ({ ok: true, campaign: CAMPAIGN }),
    appVersion: () => 'dev',
    world: () => world,
    teamPatches: () => ({}),
    changeWorld: () => ({ ok: true, ...world })
  }
  const openShop = async () => {
    const shown = await show(<App />, api)
    await press(shown.box.querySelector('.splash')!)
    await press(button(shown.box, 'Open Campaign'))
    await press(button(shown.box, 'Intelligence (NILO)'))
    return shown.box
  }
  const title = (box: HTMLElement) => box.querySelector('.workspace h1')?.textContent

  it('asks before a report being written is lost, and stays when the answer is no', async () => {
    const box = await openShop()
    expect(title(box)).toMatch(/Enemy Situation/)
    await press(button(box, /^Submit Spot Report/))
    await press(button(box, 'Dashboard'))
    // Nothing was typed, so nothing was asked.
    expect(asked).not.toHaveBeenCalled()

    await press(button(box, 'Intelligence (NILO)'))
    await press(button(box, /^Submit Spot Report/))
    await type(box.querySelector('.record-form textarea')!, 'S: 6 men with crates.')
    await press(button(box, 'Dashboard'))
    expect(asked).toHaveBeenCalledTimes(1)
    expect(asked.mock.calls[0]![0]).toContain('Spot report')
    expect(box.querySelector<HTMLTextAreaElement>('.record-form textarea')!.value).toBe('S: 6 men with crates.')

    await press(button(box, 'Switch Campaign'))
    expect(asked).toHaveBeenCalledTimes(2)
    expect(title(box)).toMatch(/Enemy Situation/)

    answer = true
    await press(button(box, 'Dashboard'))
    expect(title(box) ?? '').not.toMatch(/Enemy Situation/)
    // It is gone, so it is asked about no more.
    asked.mockClear()
    await press(button(box, 'Duty Log'))
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('After Action', () => {
  let h: Awaited<ReturnType<typeof aiHarness>>
  beforeAll(async () => void (h = await aiHarness()))
  afterAll(() => h.dispose())

  it('looks for debriefs players have sent before it closes the mission', async () => {
    const c = h.campaign({})
    const team = c.team('Alpha')
    c.missions.setWorkingTeam(c.id, team)
    c.missions.setParty(c.id, team, [c.person('Miller', team)])
    const { mission } = c.missions.view(c.id)!
    c.missions.saveDraft(c.id, { ...mission, instructions: [c.objective('The cache')] })
    expect(c.missions.issue(c.id)).toMatchObject({ ok: true })
    const players: object[] = []
    const asks: unknown[][] = []
    const closing = vi.fn(() => new Promise(() => {}))
    const api = {
      mission: () => c.missions.view(c.id),
      world: () => ({ state: c.world.state(c.id), events: [] }),
      teamPatches: () => ({}),
      roster: () => undefined,
      aiView: () => ({ runs: [], ready: false }),
      closeMission: closing,
      playerDebriefs: (...args: unknown[]) => {
        asks.push(args)
        return { players: [...players], merge: { agreed: {}, differ: [] }, inbox: true, late: [] }
      }
    }
    const { box, calls } = await show(<AfterAction campaign={c.campaigns.get(c.id)!} profile={undefined as never} onCampaign={() => {}} onGo={() => {}} />, api)
    // What the app has, then the inbox.
    expect(asks.map((a) => a[2])).toEqual([false, true])
    expect(box.textContent).toContain('No one has sent a debrief')
    players.push({ person: 1, name: 'PO2 Miller', at: '2026-12-01T10:00:00Z', answers: {} })
    const before = calls.length
    await press(button(box, 'Close Cycle 1'))
    expect(box.textContent).toContain('has just come in, so the mission is still open')
    expect(box.textContent).toContain('PO2 Miller')
    expect(calls.slice(before).map((x) => x.name)).toEqual(['playerDebriefs'])
    // Nothing more has come: it closes.
    await press(button(box, 'Close Cycle 1'))
    expect(calls.slice(before).map((x) => x.name)).toEqual(expect.arrayContaining([expect.stringMatching(/close/i)]))
  })

  it('leaves the campaign opened since alone when a mission closed in the last one is done', async () => {
    const c = h.campaign({})
    const team = c.team('Alpha')
    c.missions.setWorkingTeam(c.id, team)
    c.missions.setParty(c.id, team, [c.person('Miller', team)])
    const { mission } = c.missions.view(c.id)!
    c.missions.saveDraft(c.id, { ...mission, instructions: [c.objective('The cache')] })
    expect(c.missions.issue(c.id)).toMatchObject({ ok: true })
    const first = { ...c.campaigns.get(c.id)!, name: 'First campaign' }
    const second = { ...CAMPAIGN, name: 'Second campaign' }
    let finish = (_: unknown) => {}
    const api = {
      listCampaigns: () => [first, second],
      campaignAccess: () => ({ dev: false, player: false }),
      enterCampaign: () => ({ ok: true }),
      leaveCampaign: () => undefined,
      openCampaign: (id: string) => ({ ok: true, campaign: id === first.id ? first : second }),
      appVersion: () => 'dev',
      mission: (id: string) => (id === first.id ? c.missions.view(c.id) : undefined),
      world: () => ({ state: c.world.state(c.id), events: [] }),
      teamPatches: () => ({}),
      aiView: () => ({ runs: [], ready: false }),
      playerDebriefs: () => undefined,
      closeMission: () => new Promise((resolve) => (finish = resolve))
    }
    const { box } = await show(<App />, api)
    const openCampaign = async (name: string) => {
      await press([...box.querySelectorAll('tr')].find((r) => r.textContent?.includes(name))!)
      await press(button(box, 'Open Campaign'))
    }
    await press(box.querySelector('.splash')!)
    await openCampaign('First campaign')
    await press(button(box, 'After Action'))
    await press(button(box, 'Close Cycle 1'))
    await press(button(box, 'Switch Campaign'))
    await openCampaign('Second campaign')
    expect(box.textContent).toContain('Second campaign')
    await act(async () => finish({ ok: true, campaign: { ...first, cycle: 2 } }))
    expect(box.textContent).toContain('Second campaign')
    expect(box.textContent).not.toContain('First campaign')
  })

  it('keeps what was filled in until the day is ended', async () => {
    const c = h.campaign({})
    const team = c.team('Alpha')
    const miller = c.person('Miller', team)
    c.missions.setWorkingTeam(c.id, team)
    c.missions.setParty(c.id, team, [miller])
    const { mission } = c.missions.view(c.id)!
    c.missions.saveDraft(c.id, { ...mission, instructions: [c.objective('The cache')] })
    expect(c.missions.issue(c.id)).toMatchObject({ ok: true })
    const campaign = c.campaigns.get(c.id)!
    const api = {
      mission: () => c.missions.view(c.id),
      world: () => ({ state: c.world.state(c.id), events: [] }),
      teamPatches: () => ({}),
      roster: () => undefined,
      aiView: () => undefined,
      voidMission: (_id: string, reason: string) => c.missions.voidMission(c.id, reason)
    }
    const screen = <AfterAction campaign={campaign} profile={undefined as never} onCampaign={() => {}} onGo={() => {}} />
    const notes = (box: HTMLElement) => box.querySelector<HTMLTextAreaElement>('textarea[placeholder^="e.g. Inserted at first light"]')!

    let { box } = await show(screen, api)
    await type(notes(box), 'Inserted at dawn, seen on the way out.')
    await type(box.querySelector<HTMLSelectElement>('td select')!, 'wounded')
    // It is kept, so there is nothing to ask about.
    expect(mayLeave()).toBe(true)
    expect(asked).not.toHaveBeenCalled()

    ;({ box } = await show(screen, api))
    expect(notes(box).value).toBe('Inserted at dawn, seen on the way out.')
    expect(box.querySelector<HTMLSelectElement>('td select')!.value).toBe('wounded')

    // The results typed in are not kept, so they are asked about.
    await type(box.querySelector<HTMLTextAreaElement>('textarea.mono')!, '[["RW_EXPORT"')
    expect(mayLeave()).toBe(false)
    await act(async () => {})

    await type(box.querySelector<HTMLInputElement>('details input[placeholder="Why"]')!, 'The server crashed')
    await press(button(box, 'Abandon'))
    expect(c.missions.view(c.id)!.mission.status).toBe('draft')
    expect(localStorage.length).toBe(0)
  })

  it('follows corrected results where the app filled it in, and keeps what the team wrote', async () => {
    const c = h.campaign({})
    const team = c.team('Alpha')
    const miller = c.person('Miller', team)
    c.missions.setWorkingTeam(c.id, team)
    c.missions.setParty(c.id, team, [miller])
    c.missions.saveDraft(c.id, { ...c.missions.view(c.id)!.mission, instructions: [c.objective('The cache')] })
    expect(c.missions.issue(c.id)).toMatchObject({ ok: true })
    const pasted = (resultsPastedAt: string, killed: number) => {
      const view = c.missions.view(c.id)!
      const question = view.debrief!.questions.find((q) => q.prefill === 'enemyKilled')!
      return { ...view, mission: { ...view.mission, status: 'results' as const }, results: [{ id: 'x', known: false, fields: [] }] as never, resultsPastedAt, debrief: { ...view.debrief!, prefill: { [question.id]: { counts: { [question.counts![0]!.id]: killed } } } } }
    }
    let view = pasted('2026-12-23T10:00:00Z', 3)
    const api = { mission: () => view, world: () => ({ state: c.world.state(c.id), events: [] }), teamPatches: () => ({}), roster: () => undefined, aiView: () => undefined }
    const screen = <AfterAction campaign={c.campaigns.get(c.id)!} profile={undefined as never} onCampaign={() => {}} onGo={() => {}} />
    const counts = (box: HTMLElement) => [...box.querySelectorAll<HTMLInputElement>('.debrief-question input.short')]
    const numbers = (box: HTMLElement) => counts(box).map((i) => i.value).filter((v) => v !== '')

    let { box } = await show(screen, api)
    expect(numbers(box)).toEqual(['3'])
    const other = counts(box).findIndex((i) => i.value === '')
    await type(counts(box)[other]!, '7')
    view = pasted('2026-12-23T11:00:00Z', 5)
    ;({ box } = await show(screen, api))
    expect(numbers(box).sort()).toEqual(['5', '7'])
    expect(counts(box)[other]!.value).toBe('7')
  })
})
