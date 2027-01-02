// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import type { MissionView } from '../src/shared/api'
import { PATROL } from '../src/shared/guidance'
import { emptyMission, type Mission } from '../src/shared/mission'
import { getProfile, type ProfileId } from '../src/shared/profiles'
import { MissionRoom } from '../src/renderer/screens/MissionRoom'
import { button, CAMPAIGN, close, press, show, worldOf } from './screenHarness'

// The S-3 Shop: writing the file there accepts the tasking behind the mission, as issuing it on Home does, and the
// screen says so. A lead was selected before, a call-out answered, and a patrol has neither.

afterEach(close)

const written = async (profileId: ProfileId, about: Partial<Mission>): Promise<string> => {
  const campaign = { ...CAMPAIGN, profileId }
  const mission: Mission = { ...emptyMission(1, 'rtbf_tien_giang'), team: 1, instructions: [{ id: 'generic_1_1' } as never], brief: { title: 'The order', sections: [], directorNotes: '', writtenAt: '' }, ...about }
  const view: MissionView = { campaign, mission, time: campaign.gameTime, workingTeam: 1, teams: [{ id: 1, name: 'Alpha', where: '' }], activeItems: 1, issues: [], results: [], pastes: 0, folder: 'C:/missions/Night.rtbf_tien_giang' }
  const world = worldOf({ team: [{ name: 'Alpha', status: 'active' }], person: [] })
  const { box } = await show(<MissionRoom campaign={campaign} profile={getProfile(profileId)} onCampaign={() => {}} onGo={() => {}} />, {
    mission: () => view,
    aiView: () => ({ ready: true, runs: [], proposals: [], cycleLimit: null }),
    world: () => world,
    teamPatches: () => ({}),
    siteSetup: () => undefined,
    getBriefing: () => ({ ok: true, briefing: { reports: [], missions: [] } }),
    issueMission: () => ({ ok: true, ...view, mission: { ...mission, status: 'issued' } })
  })
  await press(button(box, 'Write rw_import.txt'))
  expect(box.textContent).toContain('rw_import.txt is written')
  return box.textContent!
}

describe('the S-3 Shop, once the mission is written', () => {
  it('says that MACV-SOG’s tasking is accepted with it', async () => {
    expect(await written('sog', {})).toContain('and the tasking is accepted')
  })

  it('says nothing of accepting after a lead, a call-out, a patrol or a night out', async () => {
    for (const [profile, about] of [['seal', {}], ['sog', { callOut: 4 }], ['sog', { missionType: PATROL }], ['sog', { day: 2, firstCycle: 1, cycle: 2 }]] as const) expect(await written(profile, about)).not.toContain('accepted')
  })
})
