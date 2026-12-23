import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { emptyWorld, type FieldValue, type WorldState } from '../src/shared/world'
import type { RwbmApi, WorldView } from '../src/shared/api'
import type { CampaignSummary } from '../src/shared/campaign'

// Draws one screen in a stand-in page, so a test can read what a player would see and press what they would press. A
// test file that uses it starts with `// @vitest-environment happy-dom`.

export const CAMPAIGN: CampaignSummary = {
  id: 'RW_TEST',
  name: 'Test campaign',
  profileId: 'seal',
  aggressorId: 'nva_vc',
  maps: ['rtbf_tien_giang'],
  cycle: 1,
  gameTime: '1968-03-01T06:00',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastOpenedAt: '2026-01-01T00:00:00.000Z'
}

export type Calls = { name: string; args: unknown[] }[]

let open: { root: Root; box: HTMLElement } | undefined

// Puts the screen on the page. `api` answers the calls the screen makes; one it does not name is noted and never
// answered, as if the app were still working.
export async function show(screen: ReactNode, api: Partial<Record<keyof RwbmApi, (...args: never[]) => unknown>>): Promise<{ box: HTMLElement; calls: Calls }> {
  await close()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const calls: Calls = []
  window.rwbm = new Proxy({} as RwbmApi, {
    get: (_target, key) => (...args: unknown[]) => {
      calls.push({ name: String(key), args })
      const answer = api[key as keyof RwbmApi]
      return answer ? Promise.resolve((answer as (...a: unknown[]) => unknown)(...args)) : new Promise(() => {})
    }
  })
  const box = document.body.appendChild(document.createElement('div'))
  const root = createRoot(box)
  open = { root, box }
  await act(async () => root.render(screen))
  return { box, calls }
}

export async function close(): Promise<void> {
  const was = open
  open = undefined
  if (!was) return
  await act(async () => was.root.unmount())
  was.box.remove()
}

export function button(box: HTMLElement, words: string | RegExp): HTMLButtonElement {
  const found = [...box.querySelectorAll('button')].find((b) => (typeof words === 'string' ? b.textContent?.trim() === words : words.test(b.textContent ?? '')))
  if (!found) throw new Error(`No button "${String(words)}". There are: ${[...box.querySelectorAll('button')].map((b) => b.textContent?.trim()).join(' | ')}`)
  return found
}

export const press = (element: HTMLElement) => act(async () => element.click())

// Types into a box, or picks from a list, the way React hears it.
export async function type(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): Promise<void> {
  const prototype = Object.getPrototypeOf(element) as object
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}

// A world from bare records: each table's records are numbered from 1.
export function worldOf(records: Partial<Record<keyof WorldState, Record<string, FieldValue>[]>>): WorldView {
  const state = emptyWorld()
  for (const [table, rows] of Object.entries(records)) state[table as keyof WorldState] = rows.map((values, i) => ({ id: i + 1, values, createdAt: '', updatedAt: '' }))
  return { state, events: [] }
}
