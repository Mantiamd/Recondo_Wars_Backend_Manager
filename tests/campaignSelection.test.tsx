// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { CampaignSelection } from '../src/renderer/screens/CampaignSelection'
import { button, CAMPAIGN, close, press, show } from './screenHarness'

afterEach(close)

describe('the campaign list', () => {
  const draw = (unreadable: object[]) =>
    show(<CampaignSelection onOpen={() => {}} onNew={() => {}} onNewSingle={() => {}} onRoster={() => {}} onPage={() => {}} />, { listCampaigns: () => [CAMPAIGN], unreadableCampaigns: () => unreadable })

  it('names a save file it cannot open, with the reason', async () => {
    const { box } = await draw([{ id: 'RW_OLD', file: 'C:\\data\\campaigns\\RW_OLD.sqlite', reason: 'It was saved by a newer version of the app.' }])
    expect(box.textContent).toContain('Test campaign')
    expect(box.textContent).toContain('A save file here cannot be opened, so it is not listed:')
    expect(box.textContent).toContain('C:\\data\\campaigns\\RW_OLD.sqliteIt was saved by a newer version of the app.')
  })

  const SNAPSHOT = { name: 'cycle-3-before-issue.sqlite', why: 'issue', at: '2026-12-01T10:00:00.000Z', cycle: 3, gameTime: '1968-02-01T06:00' }
  const screen = <CampaignSelection onOpen={() => {}} onNew={() => {}} onNewSingle={() => {}} onRoster={() => {}} onPage={() => {}} />

  it('puts a campaign back as it was in a snapshot, once that is confirmed', async () => {
    const { box, calls } = await show(screen, {
      listCampaigns: () => [CAMPAIGN],
      unreadableCampaigns: () => [],
      campaignSnapshots: () => [SNAPSHOT],
      restoreSnapshot: () => ({ ok: true, campaignId: CAMPAIGN.id, message: 'Test campaign is back as it was in cycle 3.' })
    })
    await press(button(box, 'Restore a Snapshot…'))
    expect(box.textContent).toContain('Before the mission was sent to the game')
    await press(button(box, 'Choose'))
    expect(box.textContent).toContain('back to cycle 3')
    expect(calls.map((c) => c.name)).not.toContain('restoreSnapshot')
    await press(button(box, 'Restore This Snapshot'))
    expect(calls.find((c) => c.name === 'restoreSnapshot')!.args).toEqual([CAMPAIGN.id, SNAPSHOT.name])
    expect(box.textContent).toContain('is back as it was in cycle 3')
    expect(box.textContent).not.toContain('Snapshots of')
  })

  it('offers the snapshots of a campaign whose file cannot be opened', async () => {
    const { box, calls } = await show(screen, { listCampaigns: () => [], unreadableCampaigns: () => [{ id: 'RW_OLD_AB12', file: 'C:\\x.sqlite', reason: 'The file is damaged.' }], campaignSnapshots: () => [] })
    await press(button(box, 'Restore a Snapshot…'))
    expect(calls.find((c) => c.name === 'campaignSnapshots')!.args).toEqual(['RW_OLD_AB12'])
    expect(box.textContent).toContain('There are none yet')
  })

  it('says nothing of it when every file opens', async () => {
    expect((await draw([])).box.textContent).not.toContain('cannot be opened')
  })
})
