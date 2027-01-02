// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index.js'
import { NextStepBar, type Guide } from '../src/renderer/Guide'
import { CampaignEnding } from '../src/renderer/screens/CampaignEnding'
import { EndingScreen } from '../src/renderer/screens/Ending'
import { Home } from '../src/renderer/screens/Home'
import { MissionRoom } from '../src/renderer/screens/MissionRoom'
import { getProfile } from '../src/shared/profiles'
import type { EndingView } from '../src/shared/ending'
import { OtherSideStore } from '../src/main/storage/otherSideStore'
import { guideSteps } from '../src/shared/guide'
import { emptyMission } from '../src/shared/mission'
import { button, CAMPAIGN, close, press, show, type, worldOf } from './screenHarness'
import { inboxRig, MILLER } from './siteHarness'

// What the ending looks like: the game master's panel, the guide, and the players' page of an ended campaign.

afterEach(close)

const GOING: EndingView = { signs: [] }
const DONE: EndingView = { signs: [{ why: 'objective', mark: 'objective:1' }] }
const ENDED: EndingView = { signs: [], ended: { at: '2026-12-23T10:00:00.000Z', why: 'objective' } }
const words = (box: HTMLElement) => [...box.querySelectorAll('button')].map((b) => b.textContent?.trim())

describe('the game master’s ending panel', () => {
  it('ends the campaign only once it is said again', async () => {
    const { box, calls } = await show(<CampaignEnding campaign={CAMPAIGN} ending={GOING} onGo={() => {}} />, { endCampaign: () => ({ ok: true }) })
    expect(words(box)).toEqual(['End the Campaign'])
    await press(button(box, 'End the Campaign'))
    expect(calls).toEqual([])
    await press(button(box, 'Cancel'))
    expect(words(box)).toEqual(['End the Campaign'])
    await press(button(box, 'End the Campaign'))
    await press(button(box, 'Yes, End It'))
    // The final chapter is asked for as soon as it has ended.
    expect(calls).toEqual([{ name: 'endCampaign', args: [CAMPAIGN.id] }, { name: 'writeEnding', args: [CAMPAIGN.id] }])
  })

  it('says it has ended whatever becomes of the final chapter', async () => {
    const { box } = await show(<CampaignEnding campaign={CAMPAIGN} ending={GOING} onGo={() => {}} />, { endCampaign: () => ({ ok: true }), writeEnding: () => ({ ok: false, message: 'The AI is switched off.' }) })
    await press(button(box, 'End the Campaign'))
    await press(button(box, 'Yes, End It'))
    expect(box.textContent).toContain('The campaign has ended. The AI is switched off. You can have the final chapter written, or write it yourself, on the SEAL Campaign Summary screen.')
    const refused = await show(<CampaignEnding campaign={CAMPAIGN} ending={GOING} onGo={() => {}} />, { endCampaign: () => ({ ok: false, message: 'Not yet.' }) })
    await press(button(refused.box, 'End the Campaign'))
    await press(button(refused.box, 'Yes, End It'))
    expect(refused.calls.map((c) => c.name)).toEqual(['endCampaign'])
  })

  it('says why it could end, and offers to play on or set a new objective', async () => {
    const went: string[] = []
    const { box, calls } = await show(<CampaignEnding campaign={CAMPAIGN} ending={DONE} onGo={(s) => went.push(s)} />, { playOn: () => ({ ok: true }) })
    expect(box.textContent).toContain('The campaign objective is finished.')
    await press(button(box, 'Set a New Objective'))
    expect(went).toEqual(['plan'])
    await press(button(box, 'Play On'))
    expect(calls).toEqual([{ name: 'playOn', args: [CAMPAIGN.id] }])
    const date = await show(<CampaignEnding campaign={CAMPAIGN} ending={{ signs: [{ why: 'date', mark: 'd' }] }} onGo={() => {}} />, {})
    expect(words(date.box)).toEqual(['End the Campaign', 'Play On'])
    expect(date.box.textContent).toContain('no new missions until you change the date')
  })

  it('says what stands in the way, and offers to end without the inbox when it cannot be read', async () => {
    const out = await show(<CampaignEnding campaign={CAMPAIGN} ending={{ signs: [], blocked: 'Alfa has a mission that is not over.' }} onGo={() => {}} />, {})
    expect(out.box.textContent).toContain('Alfa has a mission that is not over.')
    expect(button(out.box, 'End the Campaign').disabled).toBe(true)
    const { box, calls } = await show(<CampaignEnding campaign={CAMPAIGN} ending={GOING} onGo={() => {}} />, { endCampaign: (_id: string, without?: boolean) => (without ? { ok: true } : { ok: false, message: 'No answer.', inbox: true }) })
    await press(button(box, 'End the Campaign'))
    expect(words(box)).not.toContain('End Without the Inbox')
    await press(button(box, 'Yes, End It'))
    expect(box.textContent).toContain('No answer.')
    await press(button(box, 'End Without the Inbox'))
    expect(calls.slice(-2)).toEqual([{ name: 'endCampaign', args: [CAMPAIGN.id, true] }, { name: 'writeEnding', args: [CAMPAIGN.id] }])
  })

  it('reopens at once, or with the new date and length it needs', async () => {
    const plain = await show(<CampaignEnding campaign={CAMPAIGN} ending={ENDED} onGo={() => {}} />, { reopenCampaign: () => ({ ok: true }) })
    expect(plain.box.textContent).toContain('Its objective was finished.')
    // The way to the enemy's side goes by its name in the menu.
    expect(button(plain.box, 'VC Side Summary')).toBeDefined()
    expect(plain.box.textContent).toContain('release it on the VC Side Summary screen.')
    await press(button(plain.box, 'Reopen the Campaign'))
    expect(plain.calls).toEqual([{ name: 'reopenCampaign', args: [CAMPAIGN.id, {}] }])
    const { box, calls } = await show(<CampaignEnding campaign={CAMPAIGN} ending={{ ...ENDED, reopen: { after: '1968-03-01', played: 4 } }} onGo={() => {}} />, { reopenCampaign: () => ({ ok: true }) })
    const field = (kind: string) => box.querySelector<HTMLInputElement>(`input[type=${kind}]`)!
    expect(button(box, 'Reopen the Campaign').disabled).toBe(true)
    await type(field('date'), '1968-04-01')
    await type(field('number'), '4')
    expect(button(box, 'Reopen the Campaign').disabled).toBe(true)
    await type(field('number'), '6')
    await press(button(box, 'Reopen the Campaign'))
    expect(calls).toEqual([{ name: 'reopenCampaign', args: [CAMPAIGN.id, { endDate: '1968-04-01', sessions: 6 }] }])
    for (const none of box.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) await press(none)
    await press(button(box, 'Reopen the Campaign'))
    expect(calls.at(-1)).toEqual({ name: 'reopenCampaign', args: [CAMPAIGN.id, { endDate: '', sessions: null }] })
  })
})

describe('Home and the bar', () => {
  const profile = getProfile(CAMPAIGN.profileId)
  const input = { aiReady: true, people: 1, worldReady: true, mission: { status: 'draft' as const, cycle: 2, instructions: 0, errors: 0, hasOrder: false, folderReady: false, results: 0 }, briefer: 'Ops Officer', flow: 'leads' as const, item: 'lead', order: 'Order' }
  const guide = (ending: EndingView): Guide => ({
    steps: guideSteps({ ...input, ...(ending.ended ? { ended: { summary: profile.summaries.ended } } : {}), ...(ending.signs.length > 0 ? { couldEnd: { why: ending.signs.map((s) => s.why), over: false } } : {}) }),
    ending,
    teams: [],
    time: CAMPAIGN.gameTime,
    waiting: 0,
    held: 0,
    cost: { cycle: 0, limit: null, total: 0, perCycle: 0, calls: 0 }
  })
  const home = async (ending: EndingView, mode: 'dev' | 'player') =>
    (
      await show(<Home campaign={CAMPAIGN} profile={profile} guide={guide(ending)} mode={mode} onCampaign={() => {}} onGo={() => {}} />, {
        mission: () => ({ campaign: CAMPAIGN, mission: emptyMission(2, CAMPAIGN.maps[0]!), time: CAMPAIGN.gameTime, teams: [], activeItems: 0, issues: [], results: [], pastes: 0, ending }),
        aiView: () => ({ ready: true, runs: [], proposals: [], cycleLimit: null }),
        world: () => worldOf({ person: [{ name: 'Miller', status: 'active' }] }),
        siteSetup: () => undefined
      })
    ).box

  it('show the panel to the game master only, and only once there is something to decide', async () => {
    expect(words(await home(GOING, 'dev'))).not.toContain('End the Campaign')
    expect(words(await home(DONE, 'dev'))).toContain('End the Campaign')
    const player = await home(DONE, 'player')
    expect(words(player)).not.toContain('End the Campaign')
    expect(words(await home(ENDED, 'dev'))).toContain('Reopen the Campaign')
    const over = await home(ENDED, 'player')
    expect(words(over)).not.toContain('Reopen the Campaign')
    // Nothing is left to do but read how it came out.
    expect(over.querySelector('h1')!.textContent).toBe('The Campaign Has Ended')
    expect(over.querySelector('.home-go')!.textContent).toBe('Read the SEAL Campaign Summary')
  })

  it('say that it has ended in place of a next step', async () => {
    const { box } = await show(<NextStepBar guide={guide(ENDED)} profile={profile} screenId="blufor" onGo={() => {}} />, {})
    expect(box.textContent).toContain('The campaign has ended.')
    expect(box.textContent).not.toContain('Next')
    expect(words(box)).toEqual(['Read the SEAL Campaign Summary'])
  })
})

describe('the Ending screen', () => {
  const players = { objective: { words: 'Break the canal tax.', met: false }, missions: 4, tasks: { given: 7, done: 5 }, days: 6, nights: 2, enemyKilled: 31, prisoners: 1, civiliansKilled: 0, wounded: 3, killed: 2, missing: ['PO3 Dunn'], fallen: [{ name: 'PO2 Miller', home: true }, { name: 'PO3 Ruiz', home: false }] }
  const gm = { enemy: { goals: [{ goal: 'SECRET GOAL', counting: 'loads', soFar: 12, target: 12, by: null, reached: true }], places: [{ id: 1, name: 'SECRET CAMP', kind: 'camp', stood: 'standing', strength: 'platoon', map: CAMPAIGN.maps[0], grid: '03100410' }], counts: { standing: 1, withdrawn: 0, destroyed: 0 } }, verdict: '', suggested: 'The enemy’s campaign' }

  it('gives the players their half', async () => {
    const { box } = await show(<EndingScreen campaign={CAMPAIGN} mode="player" />, { outcome: () => ({ players }) })
    expect(box.querySelector('h1')?.textContent).toBe(`${CAMPAIGN.name}: SEAL Campaign Summary`)
    for (const said of ['Objective not met', 'Break the canal tax.', '5 of 7', 'PO3 Dunn', 'PO2 Miller', 'PO3 Ruiz']) expect(box.textContent).toContain(said)
    expect(words(box)).toEqual([])
    // Nothing of the enemy is drawn in Player mode, even if it were given.
    const given = await show(<EndingScreen campaign={CAMPAIGN} mode="player" />, { outcome: () => ({ players, gm }) })
    expect(given.box.textContent).not.toMatch(/SECRET|enemy’s campaign|verdict/i)
  })

  it('gives the game master both, and keeps the verdict', async () => {
    const { box, calls } = await show(<EndingScreen campaign={CAMPAIGN} mode="dev" />, { outcome: () => ({ players, gm }), setVerdict: () => ({ ok: true }) })
    for (const said of ['Objective not met', 'SECRET GOAL', 'Reached', 'SECRET CAMP']) expect(box.textContent).toContain(said)
    expect(button(box, 'Save Verdict').disabled).toBe(true)
    await press(button(box, 'Use “The enemy’s campaign”'))
    await press(button(box, 'Save Verdict'))
    expect(calls.at(-1)).toEqual({ name: 'setVerdict', args: [CAMPAIGN.id, 'The enemy’s campaign'] })
    expect(box.textContent).toContain('Saved.')
    expect(button(box, 'Save Verdict').disabled).toBe(true)
  })

  const chapter = (view: 'blufor' | 'gm', text: string) => ({ id: view === 'gm' ? 2 : 1, kind: 'ending' as const, view, cycle: 4, title: 'End of tour', text, gameTime: CAMPAIGN.gameTime, createdAt: '2026-12-23T10:00:00.000Z' })

  it('shows the players the final chapter, and never the game master’s account', async () => {
    const { box } = await show(<EndingScreen campaign={CAMPAIGN} mode="player" />, { outcome: () => ({ players, chapter: chapter('blufor', 'The platoon came home.'), gm: { ...gm, chapter: chapter('gm', 'SECRET ACCOUNT') } }) })
    expect(box.textContent).toContain('The platoon came home.')
    expect(box.textContent).not.toContain('SECRET')
    expect(words(box)).toEqual([])
    expect((await show(<EndingScreen campaign={CAMPAIGN} mode="player" />, { outcome: () => ({ players }) })).box.textContent).toContain('not written yet')
  })

  it('lets the game master have each account written, again or by hand', async () => {
    let written = false
    const { box, calls } = await show(<EndingScreen campaign={CAMPAIGN} mode="dev" />, {
      outcome: () => (written ? { players, chapter: chapter('blufor', 'The platoon came home.'), gm } : { players, gm }),
      writeEnding: () => ((written = true), { ok: true, message: 'The final chapter is written (about $0.12).' }),
      keepChapter: () => ({ ok: true })
    })
    await press(button(box, 'Write the Final Chapter'))
    expect(calls.find((c) => c.name === 'writeEnding')!.args).toEqual([CAMPAIGN.id, undefined])
    expect(box.textContent).toContain('The platoon came home.')
    expect(box.textContent).toContain('about $0.12')
    await press(button(box, 'Write It Again'))
    expect(calls.filter((c) => c.name === 'writeEnding').at(-1)!.args).toEqual([CAMPAIGN.id, 'blufor'])
    // The game master's own is still missing, and is written by hand.
    await press(button(box, 'Write It Yourself'))
    expect(button(box, 'Save Entry').disabled).toBe(true)
    await type(box.querySelector<HTMLInputElement>('.journal-entry input')!, 'How it went')
    await type(box.querySelector('textarea')!, 'They never found the camp.')
    await press(button(box, 'Save Entry'))
    expect(calls.find((c) => c.name === 'keepChapter')!.args).toEqual([CAMPAIGN.id, 'gm', { title: 'How it went', text: 'They never found the camp.' }])
  })

  it('offers nothing to the AI when no mission was played', async () => {
    const { box } = await show(<EndingScreen campaign={CAMPAIGN} mode="dev" />, { outcome: () => ({ players: { ...players, missions: 0 }, gm }) })
    expect(words(box)).not.toContain('Write the Final Chapter')
    expect(words(box)).toContain('Write It Yourself')
  })

  it('says a campaign with no objective reached the end of its tour, and a running one is running', async () => {
    const { objective: _none, ...tour } = players
    expect((await show(<EndingScreen campaign={CAMPAIGN} mode="player" />, { outcome: () => ({ players: tour }) })).box.textContent).toContain('End of tour')
    expect((await show(<EndingScreen campaign={CAMPAIGN} mode="dev" />, { outcome: () => undefined })).box.textContent).toContain('still running')
  })
})

describe('the S-3 Shop of an ended campaign', () => {
  it('has no next mission to ask for', async () => {
    const mission = { mission: { cycle: 2, status: 'draft', map: CAMPAIGN.maps[0], title: '', instructions: [], sections: {}, guidance: '', notes: '' }, issues: [], results: [], teams: [], time: CAMPAIGN.gameTime, campaign: CAMPAIGN, tourOver: true, ending: ENDED }
    const { box } = await show(<MissionRoom campaign={CAMPAIGN} profile={getProfile(CAMPAIGN.profileId)} onGo={() => {}} />, { mission: () => mission, teamPatches: () => ({}), playerDebriefs: () => undefined, aiView: () => ({ ready: true, runs: [], proposals: [] }), world: () => worldOf({}) })
    expect(box.textContent).toContain('there is no next mission')
    expect(words(box).filter((w) => /Report to|Patrol|Write rw_import|Save rw_import/.test(w ?? ''))).toEqual([])
  })
})

describe('the players’ page of an ended campaign', () => {
  it('opens on how it ended, has nothing to send with, and has the other side only once it is released', async () => {
    const rig = inboxRig()
    const id = rig.h.campaign()
    const { codes } = await rig.ready([MILLER])
    expect(rig.h.missions.endCampaign(id)).toMatchObject({ ok: true })
    expect(await rig.h.service.publish()).toMatchObject({ ok: true })
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => (asked.push(url), url.startsWith('https://') ? worker.fetch(new Request(url, init), rig.env()) : new Response(rig.gh.files()[url] ?? '', { status: rig.gh.files()[url] === undefined ? 404 : 200 })))
    const root = document.body.appendChild(document.createElement('div'))
    try {
      ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
      localStorage.setItem('rwbm-code', codes[MILLER]!)
      root.id = 'root'
      window.location.hash = `#${rig.key(id)}/1`
      await act(async () => void (await import('../src/web/main')))
      const until = () => /Signed in to write as/.test(root.textContent ?? '') && /This campaign has ended/.test(root.textContent ?? '')
      for (let i = 0; i < 200 && !until(); i++) await act(async () => new Promise((done) => setTimeout(done, 10)))
      expect(until()).toBe(true)
      for (const send of [/Submit Work/, /Send My Debrief/, /Spot Report/i, /^Send/]) expect(words(root).filter((w) => send.test(w ?? ''))).toEqual([])
      expect(root.querySelectorAll('textarea')).toHaveLength(0)

      const settled = async (done: () => boolean) => {
        for (let i = 0; i < 200 && !done(); i++) await act(async () => new Promise((next) => setTimeout(next, 10)))
        expect(done(), root.textContent ?? '').toBe(true)
      }
      const says = (words: string | RegExp) => (typeof words === 'string' ? (root.textContent ?? '').includes(words) : words.test(root.textContent ?? ''))
      const go = async (hash: string, words: string | RegExp) => {
        window.location.hash = hash
        window.dispatchEvent(new Event('hashchange'))
        await settled(() => says(words))
      }
      const tabs = () => [...root.querySelectorAll('nav a')].map((a) => a.textContent)
      const key = rig.key(id)
      // The campaign by itself opens on how it ended; its boards are behind their tabs.
      await go(`#${key}`, 'Game Warden: SEAL Campaign Summary')
      expect(tabs()).toEqual(['SEAL Campaign Summary', 'Alpha Squad', 'Bravo Squad'])
      expect(root.querySelector('nav [aria-current=page]')?.textContent).toBe('SEAL Campaign Summary')
      for (const said of ['End of tour', 'Missions run', 'Who served', 'Miller', 'Ruiz']) expect(says(said), said).toBe(true)
      expect(says(/Leads and Taskings/)).toBe(false)
      await go(`#${key}/other-side`, 'The other side of this campaign is not on the site.')
      // Released: the tab is there once a newer site is read, and its file is asked for only when it is opened.
      new OtherSideStore(rig.h.campaigns).release(id, { at: 'x', end: rig.h.campaigns.get(id)!.ended!.at, covers: ['app', 'site'] }, { endedOn: '1968-03-01T06:00', missions: [], whole: { background: 'It was always the tax men.' } })
      expect(await rig.h.service.publish()).toMatchObject({ ok: true })
      await go(`#${key}/ending`, 'Game Warden: SEAL Campaign Summary')
      await act(async () => button(root, 'Check for Newer Boards').click())
      await settled(() => tabs().includes('VC Side Summary'))
      expect(asked.filter((url) => url.includes('other-side'))).toEqual([])
      await go(`#${key}/other-side`, 'It was always the tax men.')
      expect(says('Game Warden: VC Side Summary')).toBe(true)
      // The list keeps finished campaigns apart, below those that run.
      rig.h.campaign('Second Op')
      expect(await rig.h.service.publish()).toMatchObject({ ok: true })
      await act(async () => button(root, 'Check for Newer Boards').click())
      await go('#', /Second Op[\s\S]*Finished campaigns[\s\S]*Game Warden[\s\S]*ended \d+ \w+ 19\d\d/)
    } finally {
      vi.unstubAllGlobals()
      root.remove()
      await Promise.resolve()
      rig.h.done()
    }
  })
})
