// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGuide } from '../src/renderer/Guide'
import { Home } from '../src/renderer/screens/Home'
import { mayLeave } from '../src/renderer/unsaved'
import { App } from '../src/renderer/App'
import { homeCampaign, type HomeApi } from './homeHarness'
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
    await press(button(box, 'Home'))
    // Nothing was typed, so nothing was asked.
    expect(asked).not.toHaveBeenCalled()

    await press(button(box, 'Intelligence (NILO)'))
    await press(button(box, /^Submit Spot Report/))
    await type(box.querySelector('.record-form textarea')!, 'S: 6 men with crates.')
    await press(button(box, 'Home'))
    expect(asked).toHaveBeenCalledTimes(1)
    expect(asked.mock.calls[0]![0]).toContain('Spot report')
    expect(box.querySelector<HTMLTextAreaElement>('.record-form textarea')!.value).toBe('S: 6 men with crates.')

    await press(button(box, 'Switch Campaign'))
    expect(asked).toHaveBeenCalledTimes(2)
    expect(title(box)).toMatch(/Enemy Situation/)

    answer = true
    await press(button(box, 'Home'))
    expect(title(box) ?? '').not.toMatch(/Enemy Situation/)
    // It is gone, so it is asked about no more.
    asked.mockClear()
    await press(button(box, 'Duty Log'))
    expect(asked).not.toHaveBeenCalled()
  })
})

describe('the debrief on Home', () => {
  let c: ReturnType<typeof homeCampaign>
  afterEach(async () => {
    await close()
    c.dispose()
  })
  const settle = async () => {
    for (let i = 0; i < 12; i++) await act(async () => void (await new Promise((done) => setTimeout(done, 0))))
  }
  const click = async (element: HTMLElement) => {
    await press(element)
    await settle()
  }
  // A mission in play, or with its results in.
  const inField = async (results: boolean) => {
    c = homeCampaign()
    const miller = c.people().find((p) => p.values.name === 'Miller')!.id
    expect(c.missions.reportIn(c.id, 'Whiskey Two', [miller])).toMatchObject({ ok: true })
    await (c.api.aiDraftMission as () => Promise<unknown>)()
    await (c.api.aiWriteOpord as () => Promise<unknown>)()
    expect(c.missions.issue(c.id)).toMatchObject({ ok: true })
    if (results) expect(c.missions.acceptExport(c.id, c.results())).toMatchObject({ ok: true })
  }
  const Page = () => {
    const guide = useGuide(c.campaign(), c.profile, 'dashboard')
    return <Home campaign={c.campaign()} profile={c.profile} guide={guide} mode="player" onCampaign={() => {}} onGo={() => {}} />
  }
  const open = async (over: HomeApi = {}) => {
    const shown = await show(<Page />, { ...c.api, ...over })
    await settle()
    return shown
  }
  const go = (box: HTMLElement) => box.querySelector<HTMLButtonElement>('.home-go')!
  const comeHome = (box: HTMLElement) => click(box.querySelectorAll<HTMLInputElement>('input[name="next"]')[1]!)
  const notes = (box: HTMLElement) => box.querySelector<HTMLTextAreaElement>('textarea[placeholder^="e.g. Inserted at first light"]')!

  it('looks for debriefs players have sent before it closes the mission', async () => {
    await inField(true)
    const players: object[] = []
    const asks: unknown[][] = []
    const closing = vi.fn(() => new Promise(() => {}))
    const { box } = await open({
      closeMission: closing,
      playerDebriefs: ((...args: unknown[]) => {
        asks.push(args)
        return { players: [...players], merge: { agreed: {}, differ: [] }, inbox: true, late: [] }
      }) as never
    })
    // What the app has, then the inbox.
    expect(asks.slice(0, 2).map((a) => a[2])).toEqual([false, true])
    expect(box.textContent).toContain('No one has sent a debrief')
    players.push({ person: 1, name: 'PO2 Miller', at: '2026-12-01T10:00:00Z', answers: {} })
    await comeHome(box)
    await click(go(box))
    expect(box.textContent).toContain('has just come in, so the mission is still open')
    expect(box.textContent).toContain('PO2 Miller')
    expect(closing).not.toHaveBeenCalled()
    // Nothing more has come: it closes.
    await click(go(box))
    expect(closing).toHaveBeenCalledTimes(1)
  })

  it('leaves the campaign opened since alone when a mission closed in the last one is done', async () => {
    await inField(true)
    const first = { ...c.campaign(), name: 'First campaign' }
    const second = { ...CAMPAIGN, name: 'Second campaign' }
    let finish = (_: unknown) => {}
    const { box } = await show(<App />, {
      ...c.api,
      listCampaigns: () => [first, second],
      openCampaign: ((id: string) => ({ ok: true, campaign: id === first.id ? first : second })) as never,
      mission: ((id: string) => (id === first.id ? c.view() : undefined)) as never,
      closeMission: () => new Promise((resolve) => (finish = resolve))
    })
    const openCampaign = async (name: string) => {
      await press([...box.querySelectorAll('tr')].find((r) => r.textContent?.includes(name))!)
      await click(button(box, 'Open Campaign'))
    }
    await click(box.querySelector('.splash')!)
    await openCampaign('First campaign')
    await comeHome(box)
    await click(go(box))
    await press(button(box, 'Switch Campaign'))
    await openCampaign('Second campaign')
    expect(box.textContent).toContain('Second campaign')
    await act(async () => finish({ ok: true, campaign: { ...first, cycle: 2 } }))
    expect(box.textContent).toContain('Second campaign')
    expect(box.textContent).not.toContain('First campaign')
  })

  it('keeps what was filled in until the day is ended, and asks about results typed and not saved', async () => {
    await inField(true)
    let { box } = await open()
    await type(notes(box), 'Inserted at dawn, seen on the way out.')
    // It is kept, so there is nothing to ask about.
    expect(mayLeave()).toBe(true)
    expect(asked).not.toHaveBeenCalled()
    ;({ box } = await open())
    expect(notes(box).value).toBe('Inserted at dawn, seen on the way out.')

    await click(button(box, 'Something Wrong?'))
    await click(button(box, /^Wrong results/))
    await type(box.querySelector<HTMLTextAreaElement>('#results')!, '[["RW_EXPORT"')
    expect(mayLeave()).toBe(false)
    await type(box.querySelector<HTMLTextAreaElement>('#results')!, '')
    await click(button(box, 'Keep the Results There Are'))

    await click(button(box, 'Something Wrong?'))
    await click(button(box, /^Abandon this session/))
    await type(box.querySelector<HTMLInputElement>('.home-wrong input')!, 'The server crashed')
    await click(button(box, 'Abandon It'))
    expect(c.view().mission.status).toBe('draft')
    expect(Object.keys(localStorage).filter((k) => k.startsWith('rwbm.afterAction:'))).toEqual([])
  })

  it('follows corrected results where the app filled it in, and keeps what the team wrote', async () => {
    await inField(true)
    const pasted = (resultsPastedAt: string, killed: number) => {
      const view = c.view()
      const question = view.debrief!.questions.find((q) => q.prefill === 'enemyKilled')!
      return { ...view, resultsPastedAt, debrief: { ...view.debrief!, prefill: { [question.id]: { counts: { [question.counts![0]!.id]: killed } } } } }
    }
    const counts = (box: HTMLElement) => [...box.querySelectorAll<HTMLInputElement>('.debrief-question input.short')]
    const numbers = (box: HTMLElement) => counts(box).map((i) => i.value).filter((v) => v !== '')
    let view = pasted('2026-12-23T10:00:00Z', 3)
    let { box } = await open({ mission: () => view })
    expect(numbers(box)).toEqual(['3'])
    const other = counts(box).findIndex((i) => i.value === '')
    await type(counts(box)[other]!, '7')
    view = pasted('2026-12-23T11:00:00Z', 5)
    ;({ box } = await open({ mission: () => view }))
    expect(numbers(box).sort()).toEqual(['5', '7'])
    expect(counts(box)[other]!.value).toBe('7')
  })
})
