// @vitest-environment happy-dom
import { act } from 'react'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../src/renderer/App'
import { NextStepBar, type Guide } from '../src/renderer/Guide'
import { SCREENS } from '../src/renderer/navigation'
import { findTasks, placeOf, screenOf, TASKS } from '../src/renderer/whereDoI'
import { getProfile } from '../src/shared/profiles'
import { homeCampaign } from './homeHarness'
import { button, close, press, show, type } from './screenHarness'

// The menu (the user, 1 January 2027): Home and Campaign Setup stand alone, the rest is closed until opened, and
// Where do I…? finds a thing from the user's own words.

const seal = getProfile('seal')
const first = (typed: string) => findTasks(typed, seal, SCREENS)[0]?.ask

describe('Where do I…?', () => {
  it('finds what people ask for, in their own words', () => {
    for (const [typed, ask] of [
      ['add a player', 'Add or remove a player'],
      ['Where do I change the mission folder?', 'Choose the mission folder'],
      ['post opord to discord', 'Post the order to Discord'],
      ['AAR', 'Debrief the mission'],
      ['rwexport', 'Bring in the results'],
      ['pbo folder', 'Change where the PBO goes'],
      ['remain overnight', 'Stay out another day'],
      ['api key', 'Change the AI key or model'],
      ['password', 'Set a password'],
      ['spending limit', 'Change the spending limit'],
      ['duty log', 'Open Duty Log']
    ] as const)
      expect(`${typed}: ${first(typed)}`).toBe(`${typed}: ${ask}`)
    expect(findTasks('zeppelin', seal, SCREENS)).toEqual([])
    expect(findTasks('where do I', seal, SCREENS)).toEqual([])
  })

  it('leads only to places that are there', () => {
    const source = (dir: string): string => readdirSync(dir, { withFileTypes: true }).map((f) => (f.isDirectory() ? source(join(dir, f.name)) : /tsx?$/.test(f.name) ? readFileSync(join(dir, f.name), 'utf8') : '')).join('\n')
    const code = source('src/renderer')
    for (const task of TASKS) {
      expect([task.step, task.screen, task.menu].filter((x) => x !== undefined), task.ask).toHaveLength(1)
      if (!task.menu) expect(screenOf(task), task.ask).toBeDefined()
      expect(placeOf(task, seal)).not.toBe('')
      if (task.heading) expect(code, task.ask).toMatch(new RegExp(`(<h[123]>|title=")[\\s{]*${task.heading}`))
    }
    expect(new Set(TASKS.map((t) => t.ask)).size).toBe(TASKS.length)
  })
})

describe('the menu', () => {
  let c: ReturnType<typeof homeCampaign>
  let box: HTMLElement
  const settle = async () => {
    for (let i = 0; i < 12; i++) await act(async () => void (await new Promise((done) => setTimeout(done, 0))))
  }
  const click = async (element: HTMLElement) => {
    await press(element)
    await settle()
  }
  beforeEach(async () => {
    localStorage.clear()
    window.confirm = vi.fn(() => true)
    c = homeCampaign()
    ;({ box } = await show(<App />, c.api))
    await click(box.querySelector('.splash')!)
    await click(button(box, 'Open Campaign'))
  })
  afterEach(async () => {
    await close()
    c.dispose()
  })
  const groups = () => Object.fromEntries([...box.querySelectorAll<HTMLDetailsElement>('.sidebar details')].map((d) => [d.querySelector('summary')!.textContent, d.open]))
  const search = () => box.querySelector<HTMLInputElement>('#where')!
  const answers = () => [...box.querySelectorAll<HTMLButtonElement>('.where-hits button')]

  it('has Home and Campaign Setup alone, and opens the group of the screen the user goes to', async () => {
    const alone = [...box.querySelectorAll<HTMLElement>('.sidebar > button')].map((b) => b.textContent)
    expect(alone).toEqual(['Home', 'Campaign Setup'])
    expect(groups()).toEqual({ 'Team Room': false, 'Game Master': false })
    await click(button(box, 'Unit Journal'))
    expect(groups()).toMatchObject({ 'Team Room': true, 'Game Master': false })
    // Every screen is in the menu somewhere.
    const listed = SCREENS.filter((s) => !s.onceEnded).length
    expect(box.querySelectorAll('.sidebar .nav')).toHaveLength(listed)
  })

  it('goes to the step, or to the heading on the screen, and clears what was typed', async () => {
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    await type(search(), 'mission folder')
    expect(answers()[0]!.textContent).toContain('Campaign Setup')
    await click(answers()[0]!)
    await act(async () => void (await new Promise((done) => setTimeout(done, 250))))
    expect(box.querySelector('.workspace h1')!.textContent).toBe('Campaign Setup')
    expect(box.querySelector('.pointed-out')!.textContent).toContain('Your Arma mission')
    expect(scrolled).toHaveBeenCalledTimes(1)
    expect(search().value).toBe('')

    await type(search(), 'pack pbo')
    await click(answers()[0]!)
    expect(box.querySelector('.workspace h1')!.textContent).toBe('Launch')
    expect(box.textContent).toContain('Not yet: you are on step 1.')
    // From Home to another of its steps, and to the one it is on.
    await type(search(), 'debrief')
    await click(answers()[0]!)
    expect(box.querySelector('.workspace h1')!.textContent).toBe('Debrief')
    await type(search(), 'who is going')
    await click(answers()[0]!)
    expect(box.querySelector('.workspace h1')!.textContent).toBe('Report In')
    expect(box.querySelector('#callsign')).not.toBeNull()
  })

  it('lists everything when asked, and leaves for the main menu where that is the place', async () => {
    await click(button(box, 'See the Whole List'))
    expect(answers()).toHaveLength(TASKS.length)
    await click(answers().find((b) => b.textContent!.startsWith('Change the roster'))!)
    expect(box.querySelector('.shell')).toBeNull()
    expect(box.textContent).toContain('Roster')
  })

  it('says in Player mode what needs Dev mode', async () => {
    await type([...box.querySelectorAll<HTMLSelectElement>('.topbar select')].at(-1)!, 'player')
    await settle()
    await type(search(), 'spending limit')
    expect(answers()[0]!.textContent).toContain('🔒 Dev mode')
    await type(search(), 'end date')
    expect(answers()[0]!.textContent).toContain('🔒 Dev mode')
    await type(search(), 'add player')
    expect(answers()[0]!.textContent).not.toContain('🔒')
  })
})

describe('the Next bar', () => {
  it('is one line: what is next and the way to it', async () => {
    const step = { id: 'issue', phase: 'The mission' as const, title: 'Issue the order', detail: 'LONG WORDS', screen: 'dashboard', press: 'Issue the Order', optional: false, state: 'next' as const }
    const { box } = await show(<NextStepBar guide={{ steps: [step] } as unknown as Guide} profile={seal} screenId="tocmap" onGo={() => {}} />, {})
    expect(box.textContent).toBe('NextIssue the orderGo to Home')
    await close()
  })
})
