// @vitest-environment happy-dom
import { act, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../src/renderer/App'
import { ErrorBoundary, failureText } from '../src/renderer/ErrorScreen'
import { SelectableBody } from '../src/renderer/SelectableBody'
import { CampaignSelection } from '../src/renderer/screens/CampaignSelection'
import { button, CAMPAIGN, close, press, show, worldOf } from './screenHarness'

afterEach(close)

const key = async (element: Element, name: string) => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
  await act(async () => void element.dispatchEvent(event))
  return event
}

describe('when a screen breaks', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
  afterEach(() => void vi.restoreAllMocks())

  it('says so in its place, and opens it again when asked', async () => {
    let broken = true
    const Screen = () => {
      if (broken) throw new Error('no such mission')
      return <p>All well</p>
    }
    const back = vi.fn()
    const { box } = await show(<ErrorBoundary what="This screen" safe="Your campaign is saved." other={{ label: 'Back', onPress: back }}><Screen /></ErrorBoundary>, {})
    expect(box.querySelector('[role=alert]')!.textContent).toContain('This screen stopped working. Your campaign is saved.')
    expect(box.querySelector('details')!.textContent).toContain('no such mission')
    await press(button(box, 'Back'))
    expect(back).toHaveBeenCalled()
    broken = false
    await press(button(box, 'Open It Again'))
    expect(box.textContent).toBe('All well')
  })

  it('leaves the menu beside it working', async () => {
    const world = worldOf({ team: [{ name: 'Alpha Squad', status: 'active' }] })
    const { box } = await show(<App />, {
      listCampaigns: () => [CAMPAIGN],
      campaignAccess: () => ({ dev: false, player: false }),
      enterCampaign: () => ({ ok: true }),
      openCampaign: () => ({ ok: true, campaign: CAMPAIGN }),
      appVersion: () => 'dev',
      teamPatches: () => ({}),
      world: () => world,
      // Not what the screen expects.
      aiView: () => ({ runs: 7 })
    })
    await press(box.querySelector('.splash')!)
    await press(button(box, 'Open Campaign'))
    await press(button(box, 'AI Decision History'))
    expect(box.querySelector('.workspace [role=alert]')!.textContent).toContain('stopped working')
    await press(button(box, 'Intelligence (NILO)'))
    expect(box.querySelector('.workspace [role=alert]')).toBeNull()
    expect(box.querySelector('.workspace h1')!.textContent).toMatch(/Enemy Situation/)
  })
})

describe('when something asked of the app fails', () => {
  it('says why in plain words, and draws the screen afresh when asked', async () => {
    let asked = 0
    const { box } = await show(<App />, { appVersion: () => 'dev', listCampaigns: () => (asked++, [CAMPAIGN]) })
    await press(box.querySelector('.splash')!)
    expect(box.querySelector('.failure-notice')).toBeNull()
    const before = asked
    await act(async () => {
      const event = new Event('unhandledrejection') as Event & { reason?: unknown }
      event.reason = new Error("Error invoking remote method 'campaigns:list': Error: That campaign was not found.")
      window.dispatchEvent(event)
    })
    expect(box.querySelector('.failure-notice')!.textContent).toContain('That did not work: That campaign was not found. If the screen')
    await press(button(box, 'Open the Screen Again'))
    expect(box.querySelector('.failure-notice')).toBeNull()
    expect(asked).toBeGreaterThan(before)
  })

  it('has words for a failure that gives none', () => {
    expect(failureText(undefined)).toBe('No reason was given.')
    expect(failureText(new Error("Error invoking remote method 'x': TypeError: a is not b"))).toBe('a is not b')
  })
})

describe('a list used from the keyboard', () => {
  const opened = vi.fn()
  const List = () => {
    const [chosen, setChosen] = useState<number>()
    return (
      <table>
        <SelectableBody>
          {[1, 2, 3].flatMap((n) => [
            <tr key={n} id={`r${n}`} className={chosen === n ? 'selected' : undefined} onClick={() => setChosen(n)} onDoubleClick={() => opened(n)}>
              <td>{n === 3 && <button>Inside</button>}</td>
            </tr>,
            n === 1 && <tr key="under" className="detail" />
          ])}
        </SelectableBody>
      </table>
    )
  }
  const stops = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>('tr')].filter((r) => r.tabIndex === 0 && r.hasAttribute('tabindex')).map((r) => r.id)

  it('moves with the arrows, picks with Space and opens with Enter', async () => {
    opened.mockClear()
    const { box } = await show(<List />, {})
    const row = (n: number) => box.querySelector<HTMLElement>(`#r${n}`)!
    expect(stops(box)).toEqual(['r1'])
    row(1).focus()
    // The line opened under the first row is passed over, and the page does not scroll.
    expect((await key(row(1), 'ArrowDown')).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(row(2))
    await key(row(2), ' ')
    expect(row(2).className).toBe('selected')
    expect(row(2).getAttribute('aria-current')).toBe('true')
    expect(opened).not.toHaveBeenCalled()
    await key(row(2), 'End')
    expect(document.activeElement).toBe(row(3))
    await key(row(3), 'ArrowDown')
    expect(document.activeElement).toBe(row(3))
    expect(stops(box)).toEqual(['r3'])
    // A button in a row keeps its own keys.
    await key(row(3).querySelector('button')!, 'Enter')
    expect(opened).not.toHaveBeenCalled()
    await key(row(3), 'Enter')
    expect(opened).toHaveBeenCalledWith(3)
  })

  it('opens a saved campaign without a mouse', async () => {
    const onOpen = vi.fn()
    const { box } = await show(<CampaignSelection onOpen={onOpen} onNew={() => {}} onNewSingle={() => {}} onRoster={() => {}} onPage={() => {}} />, {
      listCampaigns: () => [CAMPAIGN],
      campaignAccess: () => ({ dev: false, player: false }),
      enterCampaign: () => ({ ok: true }),
      openCampaign: () => ({ ok: true, campaign: CAMPAIGN })
    })
    const row = box.querySelector<HTMLElement>('tbody tr')!
    expect(row.tabIndex).toBe(0)
    row.focus()
    await key(row, 'Enter')
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})
