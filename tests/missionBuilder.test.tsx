// @vitest-environment happy-dom
import { act } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Operations } from '../src/renderer/screens/Operations'
import { mayLeave } from '../src/renderer/unsaved'
import { getProfile } from '../src/shared/profiles'
import { aiHarness } from './aiHarness'
import { button, close, press, show } from './screenHarness'

// The Mission Builder keeps what the game master has typed, whatever else is pressed.

let h: Awaited<ReturnType<typeof aiHarness>>
beforeAll(async () => (h = await aiHarness()))
afterAll(() => h.dispose())
afterEach(close)

const open = async () => {
  const c = h.campaign({})
  const { mission } = c.missions.view(c.id)!
  c.missions.saveDraft(c.id, { ...mission, instructions: [c.objective('The cache')] })
  const campaign = c.campaigns.get(c.id)!
  const { box, calls } = await show(<Operations campaign={campaign} profile={getProfile('seal')} onCampaign={() => {}} />, {
    mission: () => c.missions.view(c.id),
    campaignAssets: () => c.campaigns.assets(c.id),
    world: () => ({ state: c.world.state(c.id), events: [] }),
    chooseMissionFolder: () => ({ ok: true, ...c.missions.view(c.id)! })
  })
  await press([...box.querySelectorAll('tr')].find((r) => r.textContent?.includes('The cache'))!)
  return { box, calls }
}
const settings = (box: HTMLElement) => [...box.querySelectorAll('button')].filter((b) => b.textContent === "use the mod's default")

describe('the Mission Builder', () => {
  it('keeps unsaved changes when the mission folder is chosen', async () => {
    const { box } = await open()
    await press(button(box, 'Add'))
    const rows = box.querySelectorAll('tbody tr').length
    window.confirm = () => false
    expect(mayLeave()).toBe(false)
    await press(button(box, 'Choose Folder…'))
    expect(box.querySelectorAll('tbody tr')).toHaveLength(rows)
    // Still to be saved.
    expect(mayLeave()).toBe(false)
  })

  it('takes a setting out only on its own button, not on a click on its name', async () => {
    const { box } = await open()
    const pick = [...box.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === '') && s.value === '' && s.options.length > 3)!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(pick, pick.options[1]!.value)
      pick.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const count = settings(box).length
    expect(count).toBeGreaterThan(0)
    // No label holds the button, so the browser never passes a click on the name to it.
    for (const b of settings(box)) expect(b.closest('label')).toBeNull()
    await press(settings(box)[0]!)
    expect(settings(box)).toHaveLength(count - 1)
  })
})
