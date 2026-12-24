import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { EndingService } from '../src/main/ending'
import { StoryStore } from '../src/main/storage/storyStore'
import { chapterCycle, chapterNow } from '../src/shared/aiEnding'
import { gmStoryOf, journalText, opforStoryOf, playerStoryOf, type StoryEntry } from '../src/shared/aiStory'
import { newInstruction } from '../src/shared/mission'
import { aiHarness, CALL_COST } from './aiHarness'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }))

// The final chapter of an ended campaign (docs/CAMPAIGN_ENDING_PROPOSAL.md section 6, build step 3): the unit's own last
// entry, written from the players' side only, and the game master's account of how it really went.

const MAP = 'rtbf_tien_giang'
let h: Awaited<ReturnType<typeof aiHarness>>
beforeAll(async () => {
  h = await aiHarness()
})
afterAll(() => h.dispose())

const human = { actor: 'human' as const }

function start(over: { fails?: () => string | undefined } = {}) {
  const r = h.campaign({}, (job) => (over.fails?.() === job ? {} : job === 'writeEnding' ? { title: 'End of tour', entry: 'The platoon came home.' } : { title: 'How it ended', entry: 'GM-TRUTH The camp was never found.' }))
  const team = r.team('Alfa Squad')
  const miller = r.person('Miller', team)
  r.person('Ruiz', team)
  r.world.apply(r.id, { op: 'create', table: 'entity', values: { name: 'SECRET CAMP', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '0310 0410', status: 'active', description: 'SECRET CAMP notes' } }, human)
  r.world.apply(r.id, { op: 'create', table: 'entity', values: { name: 'Push', kind: 'goal', side: 'opfor', theater: 1, status: 'active', description: 'SECRET GOAL', measure: 'loads', number: 9, target: 12 } }, human)
  r.world.apply(r.id, { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'SECRET BELIEF', status: 'reported' } }, human)
  r.missions.setWorkingTeam(r.id, team)
  const gm = { on: true }
  const ending = new EndingService(r.campaigns, r.missions, r.service, r.world, { isGm: () => gm.on, waiting: () => 0, collect: async () => undefined, site: () => 'none' })
  const story = new StoryStore(r.campaigns)
  const play = (debrief: Record<string, unknown> = {}): number => {
    const mission = r.missions.view(r.id)!.mission
    const assets = r.campaigns.assets(r.id)!
    const task = { ...newInstruction('destroy', mission, assets, 'vc', 'localForce')!, label: 'The bunker', grid: '0460 0880' }
    const patrol = { ...newInstruction('areaPatrol', mission, assets, 'vc', 'localForce')!, label: 'SECRET PATROL', grid: '0470 0890', note: 'SECRET NOTE' }
    expect(r.missions.saveDraft(r.id, { ...mission, title: 'SECRET TITLE', missionType: 'raid', guidance: 'SECRET GUIDANCE', concept: 'SECRET CONCEPT', instructions: [task, patrol] })).toMatchObject({ ok: true })
    expect(r.missions.setBrief(r.id, { title: `Patrol order ${mission.cycle}`, sections: [{ heading: '1. SITUATION', body: 'Not needed here.' }, { heading: '2. MISSION', body: 'Destroy the bunker.' }], directorNotes: 'SECRET DIRECTOR', writtenAt: '' })).toMatchObject({ ok: true })
    expect(r.missions.issue(r.id)).toMatchObject({ ok: true })
    expect(r.missions.acceptExport(r.id, `[["header",[["type","export"],["campaignId","${r.id}"],["map","${MAP}"],["cycle",${mission.cycle}],["formatVersion",1]]],["results",[["${task.id}",[["type","destroy"],["status","pending"],["progress",[0,1]],["grid","04600880"],["kia",3]]],["${patrol.id}",[["type","areaPatrol"],["grid","04700890"],["kia",2],["detected",true]]]]]]`)).toMatchObject({ ok: true })
    expect(r.missions.close(r.id, { notes: 'Turned back by fire.', hours: 24, people: [], entities: [], ...debrief })).toMatchObject({ ok: true })
    return mission.cycle
  }
  const request = (job: string) => r.requests.filter((q) => q.job === job).at(-1)!
  return { ...r, miller, gm, ending, story, play, request }
}

describe('the final chapter', () => {
  it('is written once, in both views, and joins the journal and the record', async () => {
    const r = start()
    expect(await r.ending.write(r.id, undefined)).toMatchObject({ ok: false, message: expect.stringContaining('once the campaign has ended') })
    r.play()
    await r.ending.end(r.id, false)
    expect(await r.ending.write(r.id, undefined)).toMatchObject({ ok: true, message: expect.stringContaining('The final chapter is written') })
    expect(r.calls).toEqual(['writeEnding', 'writeEndingRecord'])
    expect(r.service.journal(r.id)!.entries.map((e) => [e.kind, e.text])).toEqual([['ending', 'The platoon came home.']])
    expect(r.service.campaignRecord(r.id)!.endings.map((e) => e.text)).toEqual(['GM-TRUTH The camp was never found.'])
    expect(journalText(r.service.journal(r.id)!)).toContain('END OF TOUR\n\nThe platoon came home.')
    expect(await r.ending.write(r.id, undefined)).toEqual({ ok: true, message: 'The final chapter is already written.' })
    expect(r.calls).toHaveLength(2)
    // Again: only the one asked for, in its own place.
    expect(await r.ending.write(r.id, 'blufor')).toMatchObject({ ok: true })
    expect(r.calls.slice(2)).toEqual(['writeEnding'])
    expect(r.service.journal(r.id)!.entries).toHaveLength(1)
  })

  it('is asked for with the players’ side only', async () => {
    const r = start()
    const cycle = r.play({ people: [{ id: r.miller, status: 'KIA', left: { grid: '0460 0880' } }] })
    r.play({ answers: { detection: { text: 'SECRET DOGS' } } })
    r.story.put(r.id, [
      { kind: 'backstory', view: 'blufor', cycle: 0, title: 'Background', text: 'The unit was sent to the delta.', gameTime: '', createdAt: '' },
      { kind: 'backstory', view: 'gm', cycle: 0, title: 'x', text: 'GM-TRUTH background', gameTime: '', createdAt: '' },
      { kind: 'mission', view: 'blufor', cycle, title: 'First patrol', text: 'The squad reached the canal.', gameTime: '', createdAt: '' },
      { kind: 'mission', view: 'gm', cycle, title: 'x', text: 'GM-TRUTH digest', gameTime: '', createdAt: '' },
      { kind: 'campaign', view: 'gm', cycle, title: 'x', text: 'GM-TRUTH account', gameTime: '', createdAt: '' },
      { kind: 'plan', view: 'opfor', cycle, title: 'x', text: 'SECRET PLAN', gameTime: '', createdAt: '' }
    ])
    r.item({ status: 'accepted', target: 'FLOWN' })
    r.item({ status: 'open', target: 'Boat shed at 0452 0873', summary: 'Sampans were heard.' })
    await r.ending.end(r.id, false)
    r.ending.setVerdict(r.id, 'SECRET VERDICT')
    await r.ending.write(r.id, undefined)
    // What must not be in it is really there to leak.
    expect(JSON.stringify(r.missions.allMissions(r.id))).toMatch(/SECRET DOGS.*SECRET DIRECTOR|SECRET DIRECTOR.*SECRET DOGS/)
    const sent = r.request('writeEnding')
    expect(`${sent.system}\n${sent.user}`).not.toMatch(/SECRET|GM-TRUTH|game master|areaPatrol|0310 ?0410|0470 ?0890|0452 ?0873|0460 ?0880/)
    for (const said of ['The unit was sent to the delta.', 'The squad reached the canal.', 'Turned back by fire.', 'Destroy the bunker.', 'Miller', 'Boat shed at', 'Sampans were heard.', 'this is simply the end of the tour']) expect(sent.user, said).toContain(said)
    expect(sent.user).not.toMatch(/Not needed here|FLOWN/)
    const truth = r.request('writeEndingRecord').user
    for (const said of ['GM-TRUTH background', 'GM-TRUTH digest', 'GM-TRUTH account', 'SECRET PLAN', 'SECRET CAMP', 'SECRET GOAL', 'SECRET VERDICT']) expect(truth, said).toContain(said)
  })

  it('leaves the main process by the same rule as the outcome', async () => {
    const r = start()
    r.play()
    await r.ending.end(r.id, false)
    await r.ending.write(r.id, undefined)
    expect(r.ending.outcome(r.id)).toMatchObject({ chapter: { view: 'blufor' }, gm: { chapter: { view: 'gm' } } })
    r.gm.on = false
    const players = r.ending.outcome(r.id)!
    expect(Object.keys(players)).toEqual(['players', 'chapter'])
    expect(JSON.stringify(players)).not.toMatch(/SECRET|GM-TRUTH/)
    expect(await r.ending.write(r.id, 'blufor')).toMatchObject({ ok: false, message: expect.stringContaining('Dev mode') })
    expect(r.ending.keep(r.id, 'blufor', { title: 'a', text: 'b' })).toMatchObject({ ok: false })
    expect(r.calls).toHaveLength(2)
  })

  it('stays when the campaign is reopened, and the next end adds its own', async () => {
    const r = start()
    r.play()
    await r.ending.end(r.id, false)
    await r.ending.write(r.id, undefined)
    expect(r.ending.reopen(r.id, {})).toMatchObject({ ok: true })
    // The campaign goes on: no job is told that the story is over.
    const entries = r.story.all(r.id)
    expect(entries.filter((e) => e.kind === 'ending')).toHaveLength(2)
    expect(JSON.stringify([gmStoryOf(entries), playerStoryOf(entries), opforStoryOf(entries)])).not.toMatch(/came home|never found/)
    // Ended again with nothing played since, the chapter still holds.
    await r.ending.end(r.id, false)
    expect(await r.ending.write(r.id, undefined)).toMatchObject({ message: 'The final chapter is already written.' })
    r.ending.reopen(r.id, {})
    r.play()
    await r.ending.end(r.id, false)
    expect(Object.keys(r.ending.outcome(r.id)!)).toEqual(['players', 'gm'])
    expect(await r.ending.write(r.id, undefined)).toMatchObject({ ok: true })
    expect(r.service.journal(r.id)!.entries.filter((e) => e.kind === 'ending')).toHaveLength(2)
    expect(r.service.campaignRecord(r.id)!.endings).toHaveLength(2)
  })

  it('never takes the place of an earlier end’s chapter, though the cycle is the same', () => {
    const old = { id: 1, kind: 'ending', view: 'blufor', cycle: 5, title: 't', text: 'x', gameTime: '', createdAt: '2026-12-23T10:00:00.000Z' } as StoryEntry
    expect(chapterNow([old], 'blufor', '2026-12-23T09:00:00.000Z')).toBe(old)
    expect(chapterNow([old], 'blufor', '2026-12-23T11:00:00.000Z')).toBeUndefined()
    expect(chapterNow([old], 'gm', undefined)).toBeUndefined()
    expect(chapterCycle([old], 'blufor', 5)).toBe(6)
    expect(chapterCycle([old], 'gm', 5)).toBe(5)
    expect(chapterCycle([old], 'blufor', 9)).toBe(9)
  })

  it('keeps what was written when the second account fails, and writes only what is missing next time', async () => {
    let failing: string | undefined = 'writeEndingRecord'
    const r = start({ fails: () => failing })
    r.play()
    await r.ending.end(r.id, false)
    expect(await r.ending.write(r.id, undefined)).toMatchObject({ ok: false, message: expect.stringContaining('The final chapter is written, but') })
    expect(r.ending.outcome(r.id)!.chapter).toBeDefined()
    failing = undefined
    expect(await r.ending.write(r.id, undefined)).toMatchObject({ ok: true })
    expect(r.calls).toEqual(['writeEnding', 'writeEndingRecord', 'writeEndingRecord'])
  })

  it('stops at the spending limit, between the two as well', async () => {
    const r = start()
    r.play()
    await r.ending.end(r.id, false)
    expect(r.service.setCycleLimit(r.id, CALL_COST / 2)).toMatchObject({ ok: true })
    expect(await r.ending.write(r.id, undefined)).toMatchObject({ ok: false, message: expect.stringContaining('spending limit') })
    expect(r.calls).toEqual(['writeEnding'])
    expect(await r.ending.write(r.id, undefined)).toMatchObject({ ok: false, message: expect.stringContaining('spending limit') })
    expect(r.calls).toHaveLength(1)
  })

  it('can be written and corrected by hand, and costs nothing with no mission played', async () => {
    const r = start()
    await r.ending.end(r.id, false)
    expect(await r.ending.write(r.id, undefined)).toMatchObject({ ok: false, message: 'No mission was played, so there is no final chapter to write.' })
    expect(r.calls).toEqual([])
    expect(r.ending.keep(r.id, 'blufor', { title: '', text: 'x' })).toMatchObject({ ok: false })
    expect(r.ending.keep(r.id, 'opfor', { title: 'a', text: 'x' })).toMatchObject({ ok: false })
    expect(r.ending.keep(r.id, 'blufor', { title: 'Home', text: 'Nobody went out.' })).toEqual({ ok: true })
    const mine = r.ending.outcome(r.id)!.chapter!
    expect(mine).toMatchObject({ title: 'Home', text: 'Nobody went out.' })
    expect(r.service.editStory(r.id, mine.id, { title: 'Home', text: 'Nobody ever went out.' })).toEqual({ ok: true })
    expect(r.ending.outcome(r.id)!.chapter!.text).toBe('Nobody ever went out.')
  })

  it('holds a reopening back while it is being written', async () => {
    const r = start()
    r.play()
    await r.ending.end(r.id, false)
    const writing = r.ending.write(r.id, undefined)
    expect(r.ending.reopen(r.id, {})).toMatchObject({ ok: false, message: expect.stringContaining('The AI is working') })
    expect(await writing).toMatchObject({ ok: true })
    expect(r.ending.reopen(r.id, {})).toMatchObject({ ok: true })
  })
})
