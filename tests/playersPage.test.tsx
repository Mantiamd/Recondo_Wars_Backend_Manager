// @vitest-environment happy-dom
import { act } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index.js'
import type { CampaignFile } from '../src/shared/boardCrypto'
import { button, press, type } from './screenHarness'
import { inboxRig, MILLER, type InboxRig } from './siteHarness'

// The players' page itself, over a site published to the stand-in for GitHub: what is written on one team's tab stays
// that team's, and nothing drawn while a send is under way is lost.

let rig: InboxRig
let key: string
let root: HTMLElement
// Holds the next message sent back until it is let go.
let hold: Promise<void> | undefined
const sent: { team: number; kind: string; payload: { op?: string; title?: string; answers?: unknown; symbol?: unknown } }[] = []

const settle = async (until: () => boolean) => {
  for (let i = 0; i < 200 && !until(); i++) await act(async () => new Promise((done) => setTimeout(done, 10)))
  expect(until()).toBe(true)
}

beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  rig = inboxRig({ reports: { take: () => undefined as never } })
  key = rig.key(rig.h.campaign())
  const { codes } = await rig.ready([MILLER])
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url.startsWith('https://')) {
      if (url.endsWith('/submit')) {
        const body = JSON.parse(String(init.body)) as (typeof sent)[number]
        sent.push({ team: body.team, kind: body.kind, payload: body.payload })
        if (body.kind !== 'opened') await hold
      }
      return worker.fetch(new Request(url, init), rig.env())
    }
    const text = rig.gh.files()[url]
    if (text === undefined) return new Response('', { status: 404 })
    if (!url.startsWith('campaigns/')) return new Response(text)
    // Both teams have a debrief open.
    const file = JSON.parse(text) as CampaignFile
    for (const b of file.boards) b.debrief = { mission: b.team.id, title: `${b.team.name}'s night`, questions: [{ id: 'how', question: 'How did it go?', kind: 'text' }], things: [], hows: [] } as unknown as NonNullable<typeof b.debrief>
    return new Response(JSON.stringify(file))
  })
  const box = { x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 800, width: 800, height: 800, toJSON: () => ({}) }
  Element.prototype.getBoundingClientRect = () => box as DOMRect
  localStorage.setItem('rwbm-code', codes[MILLER]!)
  root = document.body.appendChild(document.createElement('div'))
  root.id = 'root'
  window.location.hash = `#${key}/1`
  await act(async () => void (await import('../src/web/main')))
  await settle(() => /Signed in to write as/.test(root.textContent ?? '') && /Submit|Placing as/.test(root.textContent ?? ''))
})
afterAll(() => {
  vi.unstubAllGlobals()
  rig.h.done()
})

const tab = async (team: number) => {
  await act(async () => {
    window.location.hash = `#${key}/${team}`
    window.dispatchEvent(new Event('hashchange'))
  })
  await settle(() => (root.textContent ?? '').includes(team === 1 ? "Alpha Squad's night" : "Bravo Squad's night"))
}
const waiting = () => /Not sent yet: ([^.]*)\./.exec(root.textContent ?? '')?.[1]
const place = async (label: string) => {
  await press(button(root, 'Ground'))
  await press(button(root, 'Place a symbol'))
  const words = [...root.querySelectorAll('input')].find((i) => /label|words/i.test(`${i.placeholder} ${i.closest('label')?.textContent ?? ''}`))
  if (words) await type(words, label)
  const map = root.querySelector('.board-map-row > div')!
  for (const kind of ['pointerdown', 'pointerup']) await act(async () => void map.dispatchEvent(new PointerEvent(kind, { bubbles: true, pointerId: 1, clientX: 400, clientY: 400, button: 0 })))
}
const debrief = () => [...root.querySelectorAll('textarea')].at(-1)!

describe('the players’ page', () => {
  it('keeps what is written for one team off the other team’s tab, and gives it back on return', async () => {
    await type(debrief(), 'Alpha was seen landing.')
    const size = () => [...root.querySelectorAll('label')].find((l) => /^S: /.test(l.textContent ?? ''))!.querySelector('input')!
    await type(size(), 'six men')
    await place('Tracks')
    expect(waiting()).toBe('1 symbol')

    await tab(2)
    expect(debrief().value).toBe('')
    expect(size().value).toBe('')
    expect(waiting()).toBeUndefined()
    await type(debrief(), 'Bravo saw nothing.')
    await press(button(root, 'Send My Debrief'))
    await settle(() => sent.some((s) => s.kind === 'debrief'))
    expect(sent.filter((s) => s.kind === 'debrief')).toEqual([{ team: 2, kind: 'debrief', payload: { mission: 2, answers: { how: { text: 'Bravo saw nothing.' } } } }])

    await tab(1)
    expect(debrief().value).toBe('Alpha was seen landing.')
    expect(size().value).toBe('six men')
    expect(waiting()).toBe('1 symbol')
  })

  it('keeps a mark placed while the others are being sent, even when the tab is left meanwhile', async () => {
    let go = () => {}
    hold = new Promise((done) => (go = done))
    await press(button(root, 'Submit Work'))
    expect(button(root, 'Sending…').disabled).toBe(true)
    await place('More tracks')
    expect(waiting()).toBe('2 symbols')
    await tab(2)
    await tab(1)
    expect(button(root, 'Sending…').disabled).toBe(true)
    await act(async () => go())
    hold = undefined
    await settle(() => !/Sending…/.test(root.textContent ?? ''))
    expect(waiting()).toBe('1 symbol')
    await press(button(root, 'Submit Work'))
    await settle(() => waiting() === undefined)
    const marks = sent.filter((s) => s.kind === 'map')
    expect(marks.map((s) => s.team)).toEqual([1, 1])
    expect(marks).toHaveLength(2)
  })

  it('places an action turned the way the player set it, and asks whose only of a unit', async () => {
    await press(button(root, 'Place a symbol'))
    const whose = () => button(root, 'Friendly').parentElement!.style.visibility
    const slider = () => root.querySelector<HTMLInputElement>('input[type=range]')
    await press(button(root, 'Friendly'))
    await press(button(root, 'Mortars'))
    expect(whose()).toBe('')
    expect(slider()).toBeNull()
    await press(button(root, /Withdraw$/))
    expect(whose()).toBe('hidden')
    expect(slider()!.value).toBe('90')
    await type(slider()!, '225')
    expect(root.textContent).toContain('Points toward 225°')
    await place('')
    await press(button(root, 'Submit Work'))
    await settle(() => waiting() === undefined)
    expect(sent.at(-1)!.payload).toMatchObject({ op: 'pin', title: 'Withdraw', symbol: { frame: 'friendly', unit: 'withdraw', colour: 'blue', facing: 225 } })
    // Another mark starts the way it was drawn.
    await press(button(root, 'Ambush'))
    expect(slider()!.value).toBe('90')
  })
})
