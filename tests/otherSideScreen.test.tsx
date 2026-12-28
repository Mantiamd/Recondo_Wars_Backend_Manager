// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { isListed, screenLabel, SCREENS } from '../src/renderer/navigation'
import { CampaignEnding } from '../src/renderer/screens/CampaignEnding'
import { marksOf } from '../src/renderer/OtherSideView'
import { OtherSideScreen } from '../src/renderer/screens/OtherSide'
import { placeLabels } from '../src/renderer/sheetCut'
import type { EndingView } from '../src/shared/ending'
import { getProfile } from '../src/shared/profiles'
import type { OtherMission, OtherSidePage, OtherSideView, SitePlace } from '../src/shared/otherSide'
import { button, CAMPAIGN, close, press, show, type } from './screenHarness'

// The Other Side as it looks: the game master's workroom, what players are shown, and reopening after a release.

afterEach(close)

const MISSION: OtherMission = {
  cycle: 1,
  title: 'Patrol order 1',
  map: 'rtbf_tien_giang',
  metres: 10240,
  team: 'Alfa Squad',
  days: 1,
  account: 'It never woke.',
  enemy: [
    { id: 'e1', name: 'Canal guard', what: 'Area Patrol', grids: ['04700890'], fate: 'met', lost: 2 },
    { id: 'e2', name: 'Quiet patrol', what: 'Area Patrol', grids: ['06000900'], fate: 'untouched' }
  ],
  believed: [{ id: 'b1', text: 'A camp by the canal.', grid: '04800890', status: 'reported', when: 'before', off: 1200 }],
  spotted: [{ by: 'Canal guard', day: 1, clock: '09:01', grid: '04650885' }],
  landings: [{ use: 'in', method: 'Helicopter', grid: '04500880', time: '0530', seenBy: [] }],
  commander: []
}
const PAGE: OtherSidePage = { endedOn: '1968-03-01T06:00', missions: [MISSION], whole: { background: 'It was always the tax men.', verdict: '', plan: [], people: [] } }
const DRAFT = { page: PAGE, asReleased: { ...PAGE, whole: { background: PAGE.whole.background! } }, preparedAt: '2026-12-23T10:00:00.000Z', left: [], noAccount: [], inDoubt: [], isReleased: false }
const words = (box: HTMLElement) => [...box.querySelectorAll('button')].map((b) => b.textContent?.trim())
const screen = (view: OtherSideView | undefined, mode: 'player' | 'dev', more = {}) => show(<OtherSideScreen campaign={CAMPAIGN} mode={mode} />, { otherSide: () => view, ...more })

describe('the sidebar', () => {
  it('lists The Other Side to the game master once it has ended, and to players only while it is released', () => {
    const it = SCREENS.find((s) => s.id === 'otherside')!
    expect([screenLabel(it, getProfile('seal')), screenLabel(it, getProfile('sog'))]).toEqual(['VC Side Summary', 'NVA Side Summary'])
    const how = SCREENS.find((s) => s.id === 'ending')!
    expect([screenLabel(how, getProfile('seal')), screenLabel(how, getProfile('sog'))]).toEqual(['SEAL Campaign Summary', 'MACV SOG Campaign Summary'])
    const ended: EndingView = { signs: [], ended: { at: 'x', why: 'choice' } }
    expect(isListed(it, 'dev', { signs: [] })).toBe(false)
    expect(isListed(it, 'dev', ended)).toBe(true)
    expect(isListed(it, 'player', ended)).toBe(false)
    expect(isListed(it, 'player', { ...ended, enemySideRead: true })).toBe(false)
    expect(isListed(it, 'player', { ...ended, released: true })).toBe(true)
  })
})

describe('what players are shown', () => {
  it('is nothing until it is released', async () => {
    expect((await screen(undefined, 'player')).box.textContent).toContain('still running')
    expect((await screen({}, 'player')).box.textContent).toContain('has not released')
    // Nor would a screen in Player mode draw the workroom if it were ever handed it.
    const { box } = await screen({ gm: { site: 'none', draft: DRAFT } }, 'player')
    expect(box.textContent).not.toContain('Canal guard')
  })

  it('is the released page, with a map of both sides, and nothing to press', async () => {
    const { box } = await screen({ released: { page: PAGE, at: '2026-12-23T10:00:00.000Z' } }, 'player')
    expect(box.querySelector('h1')?.textContent).toBe(`${CAMPAIGN.name}: VC Side Summary`)
    expect(words(box)).toEqual([])
    for (const said of ['It never woke.', 'One of these was there and never touched.', 'There, and never touched', 'Met the team; lost 2', '1.2 km from where it was', 'By Canal guard at 09:01, at 0465 0885', 'No enemy was near enough to notice.', 'It was always the tax men.']) expect(box.textContent, said).toContain(said)
    expect(marksOf(MISSION).map((m) => [m.label, m.kind])).toEqual([['B1', 'believed'], ['E1', 'enemy'], ['E2', 'untouched'], ['L1', 'landing'], ['S1', 'spotted']])
    expect([...box.querySelectorAll('.sides-map svg[role=img] text')].map((t) => t.textContent)).toEqual(['B1', 'E1', 'E2', 'L1', 'S1'])
  })
})

describe('the labels on the map', () => {
  it('keep clear of each other and of the marks, which never leave their place', () => {
    const marks = [[100, 100], [103, 100], [100, 103], [100, 100]].map(([x, y], n) => ({ x: x!, y: y!, label: `E${n + 1}` }))
    const placed = placeLabels(marks, 1)
    expect(placed.map(({ x, y }) => [x, y])).toEqual(marks.map(({ x, y }) => [x, y]))
    const spots = placed.map((p) => `${p.labelX},${p.labelY}`)
    expect(new Set(spots).size).toBe(4)
    // One on its own has its label to the right.
    expect(placeLabels([marks[0]!], 1)[0]).toMatchObject({ labelX: 101.7, labelY: 100.9 })
  })
})

describe('the game master’s workroom', () => {
  it('prepares, and releases only once it is said again, with what was read', async () => {
    const first = await screen({ gm: { site: 'none' } }, 'dev', { prepareOtherSide: () => ({ ok: true, message: 'The page is ready.' }) })
    expect(first.box.textContent).toContain('Locked: only you can read it.')
    expect(first.box.querySelector('h1')?.textContent).toBe('VC Side Summary')
    await press(button(first.box, 'Prepare the Enemy\'s Side'))
    expect(first.calls.map((c) => c.name)).toContain('prepareOtherSide')
    expect(first.box.textContent).toContain('The page is ready.')
    const { box, calls } = await screen({ gm: { site: 'none', draft: DRAFT } }, 'dev', { releaseOtherSide: () => ({ ok: true, message: 'Released.' }) })
    await press(button(box, 'Release the Enemy’s Side'))
    expect(calls.map((c) => c.name)).toEqual(['otherSide'])
    await press(button(box, 'Yes, Release It'))
    expect(calls[1]).toEqual({ name: 'releaseOtherSide', args: [CAMPAIGN.id, DRAFT.preparedAt] })
  })

  it('says before a release whether it goes on the site too, and what a release from before that lacks', async () => {
    const ask = async (site: SitePlace) => {
      const { box } = await screen({ gm: { site, draft: DRAFT } }, 'dev')
      await press(button(box, 'Release the Enemy’s Side'))
      expect(box.textContent).toContain('what has been read or copied cannot be taken back')
      expect(box.textContent).toMatch(/the site is open to anyone who has its address/i)
      return box.textContent!
    }
    expect(await ask('shown')).toContain('It also goes on your players’ web site with the next Publish')
    expect(await ask('hidden')).toContain('it does not go there now')
    expect(await ask('none')).toContain('You have no web site')
    const released = { page: PAGE, at: '2026-12-23T10:00:00.000Z' }
    expect((await screen({ released, gm: { site: 'shown', draft: { ...DRAFT, isReleased: true } } }, 'dev')).box.textContent).toContain('anyone can read it on your players’ web site')
    const old = await screen({ released, gm: { site: 'shown', appOnly: true, draft: DRAFT } }, 'dev')
    expect(old.box.textContent).toContain('it can be read in this app only')
    expect(old.box.textContent).not.toContain('anyone can read it')
    expect(words(old.box)).toContain('Release It Again')
  })

  it('changes words, leaves parts out, and shows it as players will have it', async () => {
    const { box, calls } = await screen({ gm: { site: 'none', draft: { ...DRAFT, left: ['m1/spotted'], noAccount: [1] } } }, 'dev', { editOtherSide: () => ({ ok: true, message: '' }), leaveOutOfOtherSide: () => ({ ok: true, message: '' }) })
    expect(box.textContent).toContain('No account is written for “Patrol order 1”.')
    expect(box.textContent).not.toContain('By Canal guard')
    expect(box.querySelectorAll('.sides-map svg[role=img] text')).toHaveLength(4)
    await press(box.querySelector<HTMLElement>('[aria-label="Change the words: What was really behind it"]')!)
    expect(button(box, 'Save the Words').disabled).toBe(true)
    await type(box.querySelector('textarea')!, 'It was the ferry.')
    await press(button(box, 'Save the Words'))
    await press(box.querySelector<HTMLElement>('[aria-label="Put it back: Where you were spotted"]')!)
    await press(box.querySelector<HTMLElement>('[aria-label="Leave this out: Patrol order 1"]')!)
    expect(calls.filter((c) => c.name !== 'otherSide')).toEqual([
      { name: 'editOtherSide', args: [CAMPAIGN.id, { 'whole/background/text': 'It was the ferry.' }] },
      { name: 'leaveOutOfOtherSide', args: [CAMPAIGN.id, 'm1/spotted', false] },
      { name: 'leaveOutOfOtherSide', args: [CAMPAIGN.id, 'm1', true] }
    ])
    await press(button(box, 'See It as Your Players Will'))
    expect(words(box)).not.toContain('Leave This Out')
    expect(box.textContent).not.toContain('The verdict')
  })

  it('says so when players still have an older one, and takes it back', async () => {
    const { box, calls } = await screen({ released: { page: PAGE, at: '2026-12-23T10:00:00.000Z' }, gm: { site: 'none', draft: DRAFT } }, 'dev', { takeBackOtherSide: () => ({ ok: true, message: 'Locked again.' }) })
    expect(box.textContent).toContain('Your players still have the page as it was')
    expect(words(box)).toContain('Release It Again')
    await press(button(box, 'Take It Back'))
    expect(calls.map((c) => c.name)).toContain('takeBackOtherSide')
    expect((await screen({ gm: { site: 'none', outOfDate: true } }, 'dev')).box.textContent).toContain('earlier end')
  })
})

describe('reopening after a release', () => {
  const READ: EndingView = { signs: [], ended: { at: 'x', why: 'choice' }, enemySideRead: true }
  const panel = (api = {}) => show(<CampaignEnding campaign={CAMPAIGN} ending={READ} onGo={() => {}} />, { reopenCampaign: () => ({ ok: true }), ...api })

  it('has to be told what the enemy does', async () => {
    const { box, calls } = await panel()
    expect(box.textContent).toContain('they will not have forgotten')
    expect(button(box, 'Reopen the Campaign').disabled).toBe(true)
    await press(box.querySelectorAll<HTMLElement>('input[type=radio]')[0]!)
    await press(button(box, 'Reopen the Campaign'))
    expect(calls).toEqual([{ name: 'reopenCampaign', args: [CAMPAIGN.id, { enemyFirst: false }] }])
  })

  it('runs the enemy’s move at once, and says where to do it when it could not', async () => {
    const done = await panel({ aiAdvanceWorld: () => ({ ok: true }), aiSettle: () => ({ ok: true }) })
    await press(done.box.querySelectorAll<HTMLElement>('input[type=radio]')[1]!)
    await press(button(done.box, 'Reopen the Campaign'))
    expect(done.calls.map((c) => c.name)).toEqual(['reopenCampaign', 'aiAdvanceWorld', 'aiSettle'])
    expect(done.box.textContent).toContain('the enemy has had its move')
    const failed = await panel({ aiAdvanceWorld: () => ({ ok: false, message: 'The AI is switched off.' }) })
    await press(failed.box.querySelectorAll<HTMLElement>('input[type=radio]')[1]!)
    await press(button(failed.box, 'Reopen the Campaign'))
    expect(failed.box.textContent).toContain('The AI is switched off. It moves before the next mission is planned, or when you press Run the Enemy’s Turn on Approvals.')
  })
})
