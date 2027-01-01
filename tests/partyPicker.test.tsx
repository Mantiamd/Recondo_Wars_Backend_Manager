// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import type { MissionView } from '../src/shared/api'
import { emptyMission, type Mission } from '../src/shared/mission'
import { PartyPicker } from '../src/renderer/screens/PartyPicker'
import { button, CAMPAIGN, close, press, show, worldOf } from './screenHarness'

// Who goes, where the group's players are all in a team that stands down and play as another: each may be ticked as
// going with it or as flying in support of it, one or the other.

afterEach(close)

const picker = async (about: Partial<Mission> = {}, pilotTeam = true) => {
  const mission: Mission = { ...emptyMission(1, 'rtbf_oscar_eight'), team: 1, ...about }
  const view: MissionView = { campaign: CAMPAIGN, mission, time: CAMPAIGN.gameTime, workingTeam: 1, teams: [{ id: 1, name: 'RT Ohio', where: '' }], activeItems: 0, issues: [], results: [], pastes: 0 }
  const world = worldOf({
    team: [{ name: 'RT Ohio', status: 'active', kind: 'patrol' }, { name: 'Covey', status: pilotTeam ? 'active' : 'disbanded', kind: 'support' }, { name: 'JSAR', status: 'standing down' }],
    person: [{ name: 'Hondo', status: 'active', team: 3 }, { name: 'Dexter', status: 'active', team: 3 }, { name: 'Ward', status: 'active', team: 2 }, { name: 'Miller', status: 'active', team: 1 }]
  })
  return show(<PartyPicker campaign={CAMPAIGN} mission={view} world={world} onSaved={async () => {}} />, {
    roster: () => ({ teams: [], members: [] }),
    teamPatches: () => ({}),
    setMissionParty: () => ({ ok: true })
  })
}

const list = (box: HTMLElement, words: string) => [...box.querySelectorAll('details')].find((d) => d.querySelector('summary')!.textContent!.startsWith(words))!
const names = (within: HTMLElement) => [...within.querySelectorAll('label')].map((l) => l.textContent!.trim())
const box = (within: HTMLElement, name: string) => [...within.querySelectorAll('label')].find((l) => l.textContent!.includes(name))!.querySelector('input')!

describe('who goes', () => {
  it('lists another team’s people both as straphangers and in support, a support team’s own first', async () => {
    const { box: page } = await picker()
    expect(names(list(page, 'Straphangers from another team'))).toEqual(['Hondo', 'Dexter'])
    expect(names(list(page, 'In support'))).toEqual(['Ward', 'Hondo', 'Dexter'])
    // With no support team in the campaign they may fly all the same.
    const { box: without } = await picker({}, false)
    expect(names(list(without, 'In support'))).toEqual(['Hondo', 'Dexter', 'Ward'])
  })

  it('takes someone out of one list when they are ticked in the other, and saves each as ticked', async () => {
    const { box: page, calls } = await picker({ party: [4] })
    const ground = () => list(page, 'Straphangers from another team')
    const air = () => list(page, 'In support')
    await press(box(ground(), 'Hondo'))
    await press(box(ground(), 'Dexter'))
    await press(box(air(), 'Dexter'))
    expect([box(ground(), 'Hondo').checked, box(ground(), 'Dexter').checked, box(air(), 'Dexter').checked]).toEqual([true, false, true])
    await press(button(page, 'Save Who Is Going'))
    expect(calls.find((c) => c.name === 'setMissionParty')!.args).toEqual([CAMPAIGN.id, 1, [4, 1], [2]])
    await press(box(ground(), 'Dexter'))
    expect([box(ground(), 'Dexter').checked, box(air(), 'Dexter').checked]).toEqual([true, false])
  })
})
