// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import type { MissionView } from '../src/shared/api'
import { PATROL } from '../src/shared/guidance'
import { emptyMission, type Mission } from '../src/shared/mission'
import { getProfile, type ProfileId } from '../src/shared/profiles'
import { MissionRoom } from '../src/renderer/screens/MissionRoom'
import { CAMPAIGN, close, show, worldOf } from './screenHarness'

// The S-3 Shop says what the team must still do before it plays: only a tasking is accepted once the mission is
// planned. A lead was selected before, a call-out answered, and a patrol has neither.

afterEach(close)

const inPlay = async (profileId: ProfileId, about: Partial<Mission>): Promise<string> => {
  const campaign = { ...CAMPAIGN, profileId }
  const mission: Mission = { ...emptyMission(1, 'rtbf_tien_giang'), team: 1, status: 'issued', ...about }
  const view: MissionView = { campaign, mission, time: campaign.gameTime, workingTeam: 1, teams: [{ id: 1, name: 'Alpha', where: '' }], activeItems: 1, issues: [], results: [], pastes: 0 }
  const world = worldOf({ team: [{ name: 'Alpha', status: 'active' }], person: [] })
  const { box } = await show(<MissionRoom campaign={campaign} profile={getProfile(profileId)} onCampaign={() => {}} onGo={() => {}} />, {
    mission: () => view,
    aiView: () => ({ runs: [], proposals: [], cycleLimit: null }),
    world: () => world,
    teamPatches: () => ({}),
    siteSetup: () => undefined
  })
  expect(box.textContent).toContain('is in play')
  return box.textContent!
}

describe('the S-3 Shop, once the mission is in play', () => {
  it('tells MACV-SOG to accept its tasking', async () => {
    expect(await inPlay('sog', {})).toContain('Before you play, accept the tasking')
  })

  it('asks for nothing to be accepted after a lead, a call-out, a patrol or a night out', async () => {
    expect(await inPlay('seal', {})).not.toContain('Before you play')
    expect(await inPlay('sog', { callOut: 4 })).not.toContain('Before you play')
    expect(await inPlay('sog', { missionType: PATROL })).not.toContain('Before you play')
    expect(await inPlay('sog', { day: 2, firstCycle: 1, cycle: 2 })).not.toContain('Before you play')
  })
})
