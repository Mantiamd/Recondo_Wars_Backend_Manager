// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { CampaignSelection } from '../src/renderer/screens/CampaignSelection'
import { CAMPAIGN, close, show } from './screenHarness'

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

  it('says nothing of it when every file opens', async () => {
    expect((await draw([])).box.textContent).not.toContain('cannot be opened')
  })
})
