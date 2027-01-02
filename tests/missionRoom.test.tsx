// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { MissionRoom } from '../src/renderer/screens/MissionRoom'
import { homeCampaign, SECRETS } from './homeHarness'
import { button, close, press, show } from './screenHarness'

// The S-3 Shop is for reading: the order, the objective and the last after action report. What is done with a mission
// is done on Home, so no button is in two places.

let c: ReturnType<typeof homeCampaign>
afterEach(async () => {
  await close()
  c.dispose()
})

const words = (box: HTMLElement) => [...box.querySelectorAll('button')].map((b) => b.textContent?.trim())

describe('the S-3 Shop', () => {
  it('has the order to read at every stage, leads to Home for the rest, and shows nothing of the enemy', async () => {
    c = homeCampaign({ profileId: 'sog' })
    const went: string[] = []
    const open = async () => (await show(<MissionRoom campaign={c.campaign()} profile={c.profile} onGo={(screen) => went.push(screen)} />, c.api)).box
    const only = (box: HTMLElement, allowed: string[]) => {
      expect(words(box)).toEqual(allowed)
      for (const secret of SECRETS) expect(box.innerHTML).not.toContain(secret)
    }

    only(await open(), ['Home'])
    c.missions.reportIn(c.id, 'RT Ohio', [c.people().find((p) => p.values.name === 'Miller')!.id])
    await (c.api.aiFindOpportunities as () => Promise<unknown>)()
    await (c.api.aiDraftMission as () => Promise<unknown>)()
    await (c.api.aiWriteOpord as () => Promise<unknown>)()
    let box = await open()
    expect(box.textContent).toContain('OPERATION NIGHT MARKET')
    only(box, ['See It on the Map', 'Copy as Text', 'Home'])
    await press(button(box, 'Home'))
    expect(went).toEqual(['dashboard'])

    expect(c.missions.issue(c.id)).toMatchObject({ ok: true })
    expect((await open()).textContent).toContain('is in play')
    c.missions.acceptExport(c.id, c.results())
    expect(c.missions.close(c.id, { notes: '', hours: 24, people: [], entities: [] })).toMatchObject({ ok: true })
    // The last report can be read again after Home has moved on.
    box = await open()
    expect(box.textContent).toContain('After action report, cycle 1')
    only(box, ['Home'])
  })
})
