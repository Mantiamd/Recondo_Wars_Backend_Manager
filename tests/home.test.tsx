// @vitest-environment happy-dom
import { act, useState } from 'react'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGuide } from '../src/renderer/Guide'
import { runChain } from '../src/renderer/runs'
import { Home } from '../src/renderer/screens/Home'
import { PATROL } from '../src/shared/guidance'
import { homeCampaign, SECRETS, type HomeApi } from './homeHarness'
import { button, close, press, show, type } from './screenHarness'

// Home (the user, 1 January 2027): a mission from start to finish on one page, run here on the app's own services. Only
// the AI, the dialogs, the web and Discord are played by the test (homeHarness.ts).

let c: ReturnType<typeof homeCampaign>
let box: HTMLElement
let went: string[]
const confirm = vi.fn((_question?: string) => true)

beforeEach(() => {
  localStorage.clear()
  confirm.mockClear()
  window.confirm = confirm
})
afterEach(async () => {
  await close()
  c.dispose()
})

function Page({ mode }: { mode: 'dev' | 'player' }) {
  const [campaign, setCampaign] = useState(c.campaign())
  const guide = useGuide(campaign, c.profile, 'dashboard')
  return <Home campaign={campaign} profile={c.profile} guide={guide} mode={mode} onCampaign={setCampaign} onGo={(screen) => went.push(screen)} />
}

const settle = async () => {
  for (let i = 0; i < 12; i++) await act(async () => void (await new Promise((done) => setTimeout(done, 0))))
}
const open = async (mode: 'dev' | 'player' = 'player', over: HomeApi = {}) => {
  went = []
  ;({ box } = await show(<Page mode={mode} />, { ...c.api, ...over }))
  await settle()
}
const click = async (element: HTMLElement) => {
  await press(element)
  await settle()
}
const go = () => box.querySelector<HTMLButtonElement>('.home-go')!
const title = () => box.querySelector('h1')!.textContent
const steps = () => [...box.querySelectorAll<HTMLButtonElement>('.home-strip button')]
const now = () => steps().findIndex((b) => b.getAttribute('aria-current') === 'step') + 1
const callsign = () => box.querySelector<HTMLInputElement>('#callsign')!
const tick = (who: string) => click(box.querySelector<HTMLInputElement>(`input[aria-label="${who}"]`)!)
const ticked = () => [...box.querySelectorAll<HTMLInputElement>('.home-who input:checked')].map((i) => i.getAttribute('aria-label'))
const radio = (name: string, n: number) => click(box.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)[n]!)
const wrong = async (item: string | RegExp) => {
  await click(button(box, 'Something Wrong?'))
  await click(button(box, item))
}
const choose = async (label: string, value: string) => {
  const select = box.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await settle()
}
// Nothing the game master alone knows is ever on the page, folded parts included.
const clean = () => {
  for (const secret of SECRETS) expect(box.innerHTML).not.toContain(secret)
}
const pbos = () => readdirSync(c.desktop)

const reportIn = async (name = 'Whiskey Two') => {
  await type(callsign(), name)
  await tick('Miller, on the ground')
  await tick('Ruiz, in support')
  await click(go())
}
const toOrder = async () => {
  await reportIn()
  if (title() === 'Pick a Lead') {
    await radio('lead', 0)
    await click(go())
  }
  expect(title()).toBe('Issue the Order')
}
const toField = async () => {
  await toOrder()
  await click(go())
  expect(title()).toBe('Launch')
  await click(go())
  expect(title()).toBe('In the Field')
}
const toDebrief = async () => {
  await toField()
  await type(box.querySelector<HTMLTextAreaElement>('#results')!, c.results())
  await click(go())
  expect(title()).toBe('Debrief')
}

describe('a SEAL mission from start to finish on Home', () => {
  it('goes round the four steps with the one button in the corner', async () => {
    c = homeCampaign()
    c.state.site = { webhook: true }
    await open()
    expect([title(), now(), go().textContent, go().disabled]).toEqual(['Report In', 1, 'Report to the NILO', true])
    expect(box.textContent).toContain('Give the team a callsign first.')
    clean()

    await type(callsign(), 'Whiskey Two')
    expect(box.textContent).toContain('Tick who is going on the ground first.')
    await tick('Miller, on the ground')
    await tick('Ruiz, in support')
    expect(go().disabled).toBe(false)
    await click(go())

    // The leads, each as its square and never its exact grid.
    expect([title(), now(), go().textContent, go().disabled]).toEqual(['Pick a Lead', 1, 'Plan the Selected Lead', true])
    expect(box.textContent).toContain('2 leads for Whiskey Two')
    expect(box.textContent).toContain('0506')
    expect(box.textContent!.replace(/\s/g, '')).not.toMatch(/05100610|05120613/)
    clean()
    await radio('lead', 1)
    await click(go())
    expect(c.said).toEqual(['findOpportunities', 'draftMission', 'writeOpord'])

    expect([title(), now(), go().textContent]).toEqual(['Issue the Order', 2, 'Issue the Order'])
    expect(box.textContent).toContain('OPERATION NIGHT MARKET')
    expect(box.querySelector<HTMLInputElement>('.home-say input')!.checked).toBe(true)
    clean()
    await click(go())
    expect(c.said.slice(-2)).toEqual(['publish', 'post'])
    expect(c.view().mission.status).toBe('issued')
    expect(existsSync(join(c.missionFolder, 'rw_import.txt'))).toBe(true)

    expect([title(), now(), go().textContent]).toEqual(['Launch', 3, 'Pack the Mission'])
    for (const done of ['rw_import.txt is in the mission folder', 'The players’ site is updated', 'A link to the order is posted to Discord']) expect(box.textContent).toContain(`✓ ${done}`)
    await click(go())
    expect(pbos()).toEqual(['RW_Night.rtbf_tien_giang.pbo'])
    expect([title(), now()]).toEqual(['In the Field', 3])
    expect(box.textContent).toContain('RW_Night.rtbf_tien_giang.pbo is on your Desktop')
    expect(go().disabled).toBe(true)
    clean()

    await type(box.querySelector<HTMLTextAreaElement>('#results')!, c.results())
    await click(go())
    expect([title(), now()]).toEqual(['Debrief', 4])
    expect(go().disabled).toBe(true)
    expect(box.textContent).toContain('Whiskey Two: Miller. In support: Ruiz.')
    clean()
    await radio('next', 1)
    expect(go().textContent).toBe('Close Cycle 1')
    await click(go())

    expect([title(), now(), go().textContent]).toEqual(['After Action Report', 4, 'Next Mission'])
    expect(c.view().mission.cycle).toBe(2)
    clean()
    await click(go())
    expect([title(), now()]).toEqual(['Report In', 1])
    // The next one starts from the callsign and the people of the last.
    expect(callsign().value).toBe('Whiskey Two')
    expect(ticked()).toEqual(['Miller, on the ground', 'Ruiz, in support'])
    // The lead not taken is still on offer, so one more is asked for and not two.
    await click(go())
    expect(title()).toBe('Pick a Lead')
  })

  it('is on the same step when it is opened again, and says so to whoever comes back', async () => {
    c = homeCampaign()
    await open()
    await toField()
    await open()
    expect(title()).toBe('In the Field')
    expect(box.textContent).toContain('rw_import.txt is in the mission folder')
    expect(box.textContent).toContain('is on your Desktop')
  })
})

describe('a MACV-SOG mission on Home', () => {
  it('gets its tasking and order with one press, and issuing accepts the tasking', async () => {
    c = homeCampaign({ profileId: 'sog' })
    await open()
    await reportIn('RT Ohio')
    expect([title(), now()]).toEqual(['Issue the Order', 2])
    expect(box.textContent).toContain('accepts the tasking')
    await click(go())
    expect(box.textContent).toContain('The tasking is accepted')
    expect(c.items().map((i) => i.status)).toEqual(['accepted'])
    expect(c.said).toEqual(['findOpportunities', 'draftMission', 'writeOpord'])
  })

  it('takes an air strike the team called in on the debrief, and keeps it with the day', async () => {
    c = homeCampaign({ profileId: 'sog' })
    await open()
    await toDebrief()
    expect(box.textContent).toContain('Feint landings: none')
    await click(button(box, 'Add a Strike'))
    expect(box.textContent).toContain('hit or not; the team is then sent back')
    const cells = [...box.querySelectorAll<HTMLInputElement>('.home-wide .debrief-rows input')]
    await type(cells[0]!, 'Arc Light')
    await type(cells[1]!, '0610 0710')
    await radio('next', 0)
    await click(go())
    expect(title()).toBe('Day 2')
    const strikes = c.missions.allMissions(c.id).flatMap((m) => m.strikes ?? [])
    expect(JSON.stringify(strikes)).toContain('Arc Light')
  })

  it('stays out a night: the next day is issued without posting it again, and has its own results', async () => {
    c = homeCampaign({ profileId: 'sog' })
    c.state.site = { webhook: true }
    await open()
    await toDebrief()
    await radio('next', 0)
    expect(go().textContent).toBe('Remain Overnight')
    await click(go())
    expect([title(), now()]).toEqual(['Day 2', 2])
    expect(box.querySelector<HTMLInputElement>('.home-say input')!.checked).toBe(false)
    expect(box.textContent).not.toContain('accepts the tasking')
    const posted = c.said.filter((s) => s === 'post').length
    await click(go())
    expect(c.said.filter((s) => s === 'post')).toHaveLength(posted)
    expect(box.textContent).toContain('Not posted to Discord')
    // Day 2 is packed for itself: day 1's PBO does not count.
    expect(title()).toBe('Launch')
    await click(go())
    expect(box.textContent).toContain('Results of day 2')
    clean()
  })

  it('ticks the post again when a FRAGO comes in for the day while the page is open', async () => {
    c = homeCampaign({ profileId: 'sog' })
    c.state.site = { webhook: true }
    await open()
    await toDebrief()
    await radio('next', 0)
    await click(go())
    const posts = () => box.querySelector<HTMLInputElement>('.home-say input')!
    expect(posts().checked).toBe(false)
    await act(async () => {
      await runChain(c.id, 'home', async () => {
        expect(c.missions.keepFrago(c.id, 9, { title: 'FRAGO 1', sections: [], directorNotes: '', writtenAt: '2027-01-01T20:00:00.000Z' })).toMatchObject({ ok: true })
        return { ok: true, message: '', cost: 0 }
      })
    })
    await settle()
    expect(posts().checked).toBe(true)
    await click(posts())
    expect(posts().checked).toBe(false)
  })

  it('lets who went be changed on a later day when someone was lost, and keeps them in the record', async () => {
    c = homeCampaign({ profileId: 'sog' })
    await open()
    await type(callsign(), 'RT Ohio')
    for (const who of ['Miller', 'Dunn']) await tick(`${who}, on the ground`)
    await click(go())
    await click(go())
    await click(go())
    await type(box.querySelector<HTMLTextAreaElement>('#results')!, c.results())
    await click(go())
    await radio('hit', 1)
    await choose('Miller now', 'KIA')
    await radio('next', 0)
    await click(go())
    expect(title()).toBe('Day 2')
    const names = () => c.view().mission.party!.map((id) => c.people().find((p) => p.id === id)!.values.name)
    expect(names()).toEqual(['Miller', 'Dunn'])
    await click(steps()[0]!)
    expect(box.querySelector('input[aria-label="Miller, on the ground"]')).toBeNull()
    await tick('Ruiz, on the ground')
    expect(box.querySelector('.issues.error')).toBeNull()
    expect(names()).toEqual(['Miller', 'Dunn', 'Ruiz'])
  })
})

describe('who is going', () => {
  it('has each on the ground or in support and never both, from any group', async () => {
    c = homeCampaign()
    await open()
    await tick('Miller, on the ground')
    await tick('Miller, in support')
    expect(ticked()).toEqual(['Miller, in support'])
    await tick('Kowalski, on the ground')
    expect(ticked()).toEqual(['Miller, in support', 'Kowalski, on the ground'])
    await tick('Miller, in support')
    expect(ticked()).toEqual(['Kowalski, on the ground'])
  })

  it('brings someone from the roster into the campaign when they are sent out, in no team', async () => {
    c = homeCampaign()
    await open()
    expect(c.people().map((p) => p.values.name)).not.toContain('Ortega')
    await type(callsign(), 'Whiskey Two')
    await tick('Ortega, on the ground')
    await click(go())
    const ortega = c.people().find((p) => p.values.name === 'Ortega')!
    expect(c.view().mission.party).toEqual([ortega.id])
    expect(ortega.values.team ?? null).toBeNull()
  })

  it('can be changed from step 2 on, each change kept at once, while the callsign stays', async () => {
    c = homeCampaign()
    await open()
    await toOrder()
    await click(steps()[0]!)
    expect(box.textContent).toContain('You are looking back. The mission is on step 2.')
    expect(box.querySelector('#callsign')).toBeNull()
    await tick('Dunn, on the ground')
    const name = (id: number) => c.people().find((p) => p.id === id)!.values.name
    expect(c.view().mission.party!.map(name)).toEqual(['Miller', 'Dunn'])
    await click(go())
    expect(title()).toBe('Issue the Order')
  })

  it('does not send out a callsign that is in the field', async () => {
    c = homeCampaign()
    await open()
    await toField()
    // Another team of the unit gets its own mission meanwhile.
    c.missions.setWorkingTeam(c.id, c.world.state(c.id)!.team.find((t) => t.values.name === 'Second Platoon')!.id)
    await open()
    expect(title()).toBe('Report In')
    await type(callsign(), 'whiskey two')
    await tick('Kowalski, on the ground')
    expect(go().disabled).toBe(true)
    expect(box.textContent).toContain('Whiskey Two is in the field.')
  })
})

describe('a callsign that already has a mission planned', () => {
  it('goes on with it as it is, patrol and all', async () => {
    c = homeCampaign()
    await open()
    await type(callsign(), 'Whiskey Two')
    await tick('Miller, on the ground')
    await click(button(box, 'Go on Patrol Instead'))
    expect(title()).toBe('Issue the Order')
    c.missions.setWorkingTeam(c.id, c.world.state(c.id)!.team.find((t) => t.values.name === 'Second Platoon')!.id)
    await open()
    expect(title()).toBe('Report In')
    await type(callsign(), 'Whiskey Two')
    if (!ticked().includes('Miller, on the ground')) await tick('Miller, on the ground')
    await click(go())
    expect(title()).toBe('Issue the Order')
    expect(c.view().mission.missionType).toBe(PATROL)
  })
})

describe('what comes in instead of a mission', () => {
  it('holds the report until a call-out is answered, and then plans it', async () => {
    c = homeCampaign()
    await open()
    await reportIn()
    c.callOut()
    await open()
    expect(title()).toBe('Report In')
    expect(go().disabled).toBe(true)
    await click(button(box, 'Answer the Call-Out'))
    expect([go().textContent, go().disabled]).toEqual(['Plan the Call-Out', false])
    await click(go())
    expect(title()).toBe('Issue the Order')
    clean()
  })

  it('goes on patrol with no lead behind it, or back to the leads', async () => {
    c = homeCampaign()
    await open()
    await type(callsign(), 'Whiskey Two')
    await tick('Miller, on the ground')
    await click(button(box, 'Go on Patrol Instead'))
    expect(c.view().mission.missionType).toBe(PATROL)
    expect(c.said).toEqual(['draftMission', 'writeOpord'])
    expect(title()).toBe('Issue the Order')
  })
})

describe('when something goes wrong', () => {
  it('says what stopped the planning, and finishes it without paying twice', async () => {
    c = homeCampaign({ profileId: 'sog' })
    c.state.fails = { writeOpord: 'The AI did not answer.' }
    await open()
    await reportIn()
    expect([title(), go().textContent]).toEqual(['Report In', 'Finish the Planning'])
    expect(box.textContent).toContain('✗ The AI did not answer.')
    c.state.fails = {}
    await click(go())
    expect(title()).toBe('Issue the Order')
    expect(c.said).toEqual(['findOpportunities', 'draftMission', 'writeOpord', 'writeOpord'])
  })

  it('leaves a plan that cannot go out to the game master, and says nothing of what is wrong in it', async () => {
    c = homeCampaign({ profileId: 'sog' })
    c.state.broken = true
    await open('dev')
    await reportIn()
    expect([title(), go().disabled]).toEqual(['Report In', true])
    expect(box.textContent).toContain('Something in the mission has to be put right first.')
    clean()
    await click(button(box, 'Open the Mission Builder'))
    expect(went).toEqual(['operations'])
  })

  it('tells of each part of Issue the Order by itself, and tries the one that failed again', async () => {
    c = homeCampaign()
    c.state.site = { webhook: true }
    c.state.publishes = { ok: false, message: 'GitHub did not answer.' }
    c.state.posts = { ok: false, message: 'Discord answered 500.' }
    await open()
    await toOrder()
    await click(go())
    // The mission goes out all the same.
    expect(title()).toBe('Launch')
    expect(box.textContent).toContain('✗ The players’ site was not updated: GitHub did not answer.')
    expect(box.textContent).toContain('✗ The order was not posted to Discord: Discord answered 500.')
    c.state.publishes = { ok: true, message: '' }
    await click(button(box, 'Try Again'))
    expect(box.textContent).toContain('✓ The players’ site is updated')
    expect(c.said.filter((s) => s === 'post')).toHaveLength(1)
    c.state.posts = { ok: true, message: '' }
    await click(button(box, 'Try Again'))
    expect(box.textContent).toContain('✓ A link to the order is posted to Discord')
  })

  it('asks before it publishes over a site it did not make', async () => {
    c = homeCampaign()
    c.state.site = { webhook: false }
    c.state.publishes = { ok: false, message: 'There is something else there.', overwrite: true }
    await open()
    await toOrder()
    // With no channel saved there is nothing to tick.
    expect(box.querySelector('.home-say input')).toBeNull()
    await click(go())
    confirm.mockReturnValueOnce(false)
    await click(button(box, 'Try Again'))
    expect(c.said.filter((s) => s === 'publish')).toHaveLength(1)
    await click(button(box, 'Try Again'))
    expect(c.said.filter((s) => s === 'publish')).toHaveLength(2)
    expect(c.said).not.toContain('post')
  })

  it('posts nothing when the box is cleared, and can still post it later', async () => {
    c = homeCampaign()
    c.state.site = { webhook: true }
    await open()
    await toOrder()
    await click(box.querySelector<HTMLInputElement>('.home-say input')!)
    await click(go())
    expect(c.said).not.toContain('post')
    await click(button(box, 'Post It Now'))
    expect(c.said).toContain('post')
    expect(box.textContent).toContain('✓ A link to the order is posted to Discord')
  })

  it('stays where it is, with nothing said, when saving the file is called off', async () => {
    c = homeCampaign({ folder: false })
    await open('player', { issueMission: () => ({ ok: false, message: 'Nothing was saved.', canceled: true }) })
    await toOrder()
    expect(box.textContent).toContain('Where does the mission file go?')
    await click(go())
    expect(title()).toBe('Issue the Order')
    expect(box.querySelector('.home-note')).toBeNull()
  })

  it('asks before it replaces a PBO the app did not make', async () => {
    c = homeCampaign()
    const { writeFileSync } = await import('node:fs')
    const file = join(c.desktop, 'RW_Night.rtbf_tien_giang.pbo')
    writeFileSync(file, 'mine')
    await open()
    await toOrder()
    await click(go())
    confirm.mockReturnValueOnce(false)
    await click(go())
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(title()).toBe('Launch')
    expect(readFileSync(file, 'utf8')).toBe('mine')
    await click(go())
    expect(title()).toBe('In the Field')
    expect(readFileSync(file).length).toBeGreaterThan(50)
  })

  it('takes the mission back to a draft, abandons it, or debriefs without results', async () => {
    c = homeCampaign()
    await open()
    await toField()
    await wrong(/^Change the mission/)
    expect([title(), c.view().mission.status]).toEqual(['Issue the Order', 'draft'])
    await click(go())
    // Issued again is another day to pack.
    expect(title()).toBe('Launch')
    await click(button(box, 'It Is Already on the Server'))
    expect(title()).toBe('In the Field')
    await wrong('There are no results to bring in')
    await click(button(box, 'Debrief Without Them'))
    expect(title()).toBe('Debrief')
    await radio('next', 0)
    expect(go().disabled).toBe(true)
    await wrong('Bring results in after all')
    expect(title()).toBe('In the Field')
    await wrong(/^Abandon this session/)
    await click(button(box, 'Abandon It'))
    expect([title(), c.view().mission.status]).toEqual(['Report In', 'draft'])
  })

  it('brings the results in again, or keeps those there are', async () => {
    c = homeCampaign()
    await open()
    await toDebrief()
    await wrong('Wrong results: bring them in again')
    expect([title(), now()]).toEqual(['Bring the Results In Again', 3])
    await click(button(box, 'Keep the Results There Are'))
    expect(title()).toBe('Debrief')
    await wrong('Wrong results: bring them in again')
    await type(box.querySelector<HTMLTextAreaElement>('#results')!, 'not results')
    await click(go())
    expect(title()).toBe('Bring the Results In Again')
    expect(box.querySelector('.home-note')!.textContent).toContain('✗')
    await type(box.querySelector<HTMLTextAreaElement>('#results')!, c.results(5))
    await click(go())
    expect(title()).toBe('Debrief')
  })
})

describe('what the debrief keeps', () => {
  it('shows who was marked hurt when the page is opened again, and lets it be taken back', async () => {
    c = homeCampaign()
    await open()
    await toDebrief()
    const hit = () => [...box.querySelectorAll<HTMLInputElement>('input[name="hit"]')].map((i) => i.checked)
    expect(hit()).toEqual([true, false])
    await radio('hit', 1)
    await choose('Miller now', 'wounded')
    await open()
    expect(title()).toBe('Debrief')
    expect(hit()).toEqual([false, true])
    expect(box.querySelector<HTMLSelectElement>('select[aria-label="Miller now"]')!.value).toBe('wounded')
    await radio('hit', 0)
    await radio('next', 1)
    await click(go())
    expect(c.people().find((p) => p.values.name === 'Miller')!.values.status).toBe('active')
  })

  it('keeps the day launched when the PBO is moved off the Desktop after the upload', async () => {
    c = homeCampaign()
    await open()
    await toField()
    rmSync(join(c.desktop, pbos()[0]!))
    await open()
    expect(title()).toBe('In the Field')
    expect(box.textContent).toContain('With the mission on the server, start it and play.')
  })
})

describe('the after action report', () => {
  it('leaves the steps before it to the next mission, which has not begun', async () => {
    c = homeCampaign()
    await open()
    await toDebrief()
    await radio('next', 1)
    await click(go())
    expect(title()).toBe('After Action Report')
    for (const n of [0, 1, 2]) {
      await click(steps()[n]!)
      expect(box.textContent).toContain('The last mission is over and the next one has not begun.')
      expect(box.textContent).not.toContain('The mission is in play')
      expect(box.querySelector('.home-who')).toBeNull()
    }
    await click(go())
    expect(title()).toBe('After Action Report')
  })

  it('is shown for each team’s mission, in whatever order they end', async () => {
    c = homeCampaign()
    const team = (name: string) => c.world.state(c.id)!.team.find((t) => t.values.name === name)!.id
    await open()
    await toDebrief()
    // A second callsign goes out in the next cycle and is home first.
    c.missions.setWorkingTeam(c.id, team('Second Platoon'))
    await open()
    await type(callsign(), 'Whiskey Three')
    await tick('Kowalski, on the ground')
    await click(go())
    await radio('lead', 0)
    await click(go())
    await click(go())
    await click(button(box, 'It Is Already on the Server'))
    await type(box.querySelector<HTMLTextAreaElement>('#results')!, c.results())
    await click(go())
    await radio('next', 1)
    await click(go())
    expect(title()).toBe('After Action Report')
    await click(go())
    expect(title()).toBe('Report In')

    c.missions.setWorkingTeam(c.id, team('Whiskey Two'))
    await open()
    await radio('next', 1)
    await click(go())
    expect(title()).toBe('After Action Report')
    expect(box.textContent).toContain('Whiskey Two')
  })
})

describe('the steps along the top', () => {
  it('open any time: back to what was done, ahead to what will happen, changing nothing', async () => {
    c = homeCampaign()
    await open()
    await click(steps()[2]!)
    expect(box.textContent).toContain('Not yet: you are on step 1.')
    expect(go().textContent).toBe('Back to Step 1')
    await click(steps()[3]!)
    expect(title()).toBe('Debrief')
    await click(go())
    expect(title()).toBe('Report In')
    await toField()
    await click(steps()[1]!)
    expect(box.textContent).toContain('OPERATION NIGHT MARKET')
    clean()
    // The step it is on brings it back too.
    await click(steps()[2]!)
    expect(title()).toBe('In the Field')
  })

  it('wait until the campaign is set up, which is done on Campaign Setup', async () => {
    c = homeCampaign({ worldReady: false })
    await open()
    expect(title()).toBe('Set Up the Campaign')
    expect(box.textContent).toContain('There, press Build the Campaign World')
    expect(steps().every((s) => s.disabled)).toBe(true)
    await click(go())
    expect(went).toEqual(['setup'])
  })

  it('says what is missing when the AI is not connected, and leads to where it is put right', async () => {
    c = homeCampaign()
    c.state.aiReady = false
    await open()
    expect([title(), go().disabled]).toEqual(['Report In', true])
    expect(box.textContent).toContain('No API key is saved.')
    await click(button(box, '✗ AI: fix'))
    expect(went).toEqual(['setup'])
  })
})

describe('what Home says of everything else', () => {
  it('counts the decisions that wait and never says what they are; only the game master is led to them', async () => {
    c = homeCampaign()
    c.state.held = 2
    await open()
    expect(box.querySelector('.home-lights')!.textContent).toContain('2 decisions wait for the game master')
    clean()
    await open('dev')
    await click(button(box, '2 decisions wait'))
    expect(went).toEqual(['approvals'])
    clean()
  })
})
