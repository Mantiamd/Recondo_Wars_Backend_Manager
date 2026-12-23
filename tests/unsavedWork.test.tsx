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
})
