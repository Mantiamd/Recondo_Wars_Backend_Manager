import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { EndingService } from '../src/main/ending'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { StoryStore } from '../src/main/storage/storyStore'
import { ENEMY_SIDE_READ_KEY } from '../src/shared/ending'
import { newInstruction } from '../src/shared/mission'
import { ENEMY_FIRST_KEY, guardEnemyFirst, otherSideOpen, wordsOf, type OtherSidePage } from '../src/shared/otherSide'
import type { Change } from '../src/shared/world'
import { aiHarness } from './aiHarness'
import { worldOf } from './screenHarness'
import { inboxRig, MILLER } from './siteHarness'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }))

// The Other Side (docs/CAMPAIGN_ENDING_PROPOSAL.md sections 7, 10 and 11, build step 4): the enemy's side, shown to the
// players only once the campaign has ended and the game master has released it.
//
// TRUTH: the enemy's side, which a released page may show. NEVER: what no page ever shows.

const MAP = 'rtbf_tien_giang'
const STEAM = '76561198000000001'
let h: Awaited<ReturnType<typeof aiHarness>>
beforeAll(async () => {
  h = await aiHarness()
})
afterAll(() => h.dispose())

const human = { actor: 'human' as const }
const ACCOUNT = 'The patrol north of the canal never woke.'

function start(answer: (job: string) => unknown = () => ({ account: ACCOUNT })) {
  const r = h.campaign({}, answer)
  const team = r.team('Alfa')
  const miller = r.person('Miller', team)
  const make = (table: 'entity' | 'knowledge', values: Record<string, unknown>) => {
    const applied = r.world.apply(r.id, { op: 'create', table, values }, human)
    if (!applied.ok) throw new Error(applied.message)
    return applied.event.recordId!
  }
  expect(r.world.apply(r.id, { op: 'update', table: 'person', id: miller, values: { notes: 'NEVER PERSON NOTE' } }, human)).toMatchObject({ ok: true })
  // A later change to a record, which can be corrected once the campaign has ended.
  const change = (table: 'team' | 'entity', id: number, name: string): number => {
    const applied = r.world.apply(r.id, { op: 'update', table, id, values: { name } }, human)
    if (!applied.ok) throw new Error(applied.message)
    return applied.event.id
  }
  const teamNamed = change('team', team, 'Alfa Squad')
  const camp = make('entity', { name: 'TRUTH CAMP', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '0470 0890', status: 'active' })
  const tunnel = make('entity', { name: 'Tunnel complex', kind: 'installation', side: 'opfor', theater: 1, map: MAP, grid: '0320 0420', status: 'active' })
  const man = make('entity', { name: 'Tran Van', kind: 'character', side: 'opfor', theater: 1, map: MAP, grid: '0330 0430', status: 'active', description: `Ran the tax men. ${STEAM}` })
  const manNamed = change('entity', man, 'Tran')
  const village = make('entity', { name: 'Ap Bac', kind: 'village', side: 'opfor', theater: 1, map: MAP, grid: '0600 0600', status: 'active' })
  make('entity', { name: 'Push', kind: 'goal', side: 'opfor', theater: 1, status: 'active', description: 'TRUTH GOAL', measure: 'loads', number: 9, target: 12 })
  make('knowledge', { side: 'opfor', belief: 'NEVER ENEMY BELIEF', status: 'reported' })
  make('knowledge', { side: 'blufor', belief: 'A camp by the canal.', status: 'reported', map: MAP, grid: '0480 0890', subject: camp })
  r.missions.setWorkingTeam(r.id, team)
  r.service.setEnemyOrders(r.id, 'NEVER ENEMY ORDERS')
  const gm = { on: true }
  const ending = new EndingService(r.campaigns, r.missions, r.service, r.world, { isGm: () => gm.on, waiting: () => 0, collect: async () => undefined })
  const story = new StoryStore(r.campaigns)
  const play = (): number => {
    const mission = r.missions.view(r.id)!.mission
    const assets = r.campaigns.assets(r.id)!
    const task = { ...newInstruction('destroy', mission, assets, 'vc', 'localForce')!, label: 'The bunker', grid: '0460 0880' }
    const guard = { ...newInstruction('areaPatrol', mission, assets, 'vc', 'localForce')!, label: 'TRUTH PATROL', grid: '0470 0890', entity: camp, note: 'NEVER NOTE' }
    const quiet = { ...newInstruction('areaPatrol', mission, assets, 'vc', 'localForce')!, id: 'areaPatrol_1_2', label: 'QUIET PATROL', grid: '0600 0900' }
    const people = { ...newInstruction('civilianActivity', mission, assets, 'vc', 'localForce')!, label: 'VILLAGERS', grid: '0610 0900' }
    expect(r.missions.saveDraft(r.id, { ...mission, title: 'NEVER TITLE', missionType: 'raid', guidance: 'NEVER GUIDANCE', concept: 'NEVER CONCEPT', instructions: [task, guard, quiet, people] })).toMatchObject({ ok: true })
    expect(r.missions.setBrief(r.id, { title: `Patrol order ${mission.cycle}`, sections: [{ heading: '2. MISSION', body: 'Destroy the bunker.' }], directorNotes: 'NEVER DIRECTOR', writtenAt: '' })).toMatchObject({ ok: true })
    expect(r.missions.issue(r.id)).toMatchObject({ ok: true })
    const rows = [
      `["${task.id}",[["type","destroy"],["status","pending"],["progress",[0,1]],["grid","04600880"]]]`,
      `["${guard.id}",[["type","areaPatrol"],["grid","04700890"],["kia",2],["enemyKilled",1],["detected",true],["contacts",[[["kind","detected"],["clock","09:01"],["grid","04650885"]]]]]]`,
      `["${quiet.id}",[["type","areaPatrol"],["grid","06000900"],["kia",0],["detected",false]]]`
    ]
    expect(r.missions.acceptExport(r.id, `[["header",[["type","export"],["campaignId","${r.id}"],["map","${MAP}"],["cycle",${mission.cycle}],["formatVersion",1]]],["results",[${rows.join(',')}]]]`)).toMatchObject({ ok: true })
    const answers = { insertionPoints: { rows: [{ method: 'Helicopter', grid: '0450 0880', time: '0530' }] }, detection: { text: 'NEVER DEBRIEF ANSWER' } }
    expect(r.missions.close(r.id, { notes: `Turned back. ${STEAM}`, hours: 24, people: [], entities: [], answers })).toMatchObject({ ok: true })
    put(mission.cycle)
    return mission.cycle
  }
  const put = (cycle: number) =>
    story.put(r.id, [
      { kind: 'mission', view: 'blufor', cycle, title: 'First patrol', text: 'The squad reached the canal.', gameTime: '', createdAt: '' },
      { kind: 'mission', view: 'gm', cycle, title: 'x', text: 'NEVER DIGEST', gameTime: '', createdAt: '' },
      { kind: 'turn', view: 'opfor', cycle, title: 'The enemy’s turn', text: 'TRUTH TURN', gameTime: '', createdAt: '' },
      { kind: 'plan', view: 'opfor', cycle, title: 'x', text: 'TRUTH PLAN', gameTime: '1968-03-02T06:00', createdAt: '' }
    ])
  // Played, ended, prepared.
  const ended = async () => {
    const cycle = play()
    story.put(r.id, [{ kind: 'backstory', view: 'gm', cycle: 0, title: 'x', text: 'TRUTH BACKGROUND', gameTime: '', createdAt: '' }])
    expect(await ending.end(r.id, false)).toMatchObject({ ok: true })
    return cycle
  }
  const release = () => ending.releaseOtherSide(r.id, ending.otherSide(r.id)!.gm!.draft!.preparedAt)
  const players = () => {
    gm.on = false
    try {
      return ending.otherSide(r.id)
    } finally {
      gm.on = true
    }
  }
  const draft = () => ending.otherSide(r.id)!.gm!.draft!
  const setting = (key: string) => r.campaigns.withDb(r.id, (db) => (db.prepare('SELECT value FROM setting WHERE key = ?').get(key) as { value: string } | undefined)?.value)
  const correct = (event: number) => expect(r.world.correct(r.id, event, { actor: 'human', reason: 'Not so.' })).toMatchObject({ ok: true })
  return { ...r, teamNamed, manNamed, correct, camp, tunnel, man, village, ending, gm, play, ended, release, players, draft, setting }
}

describe('who may read it', () => {
  it('is decided by one rule: ended, and released at that very end, for that place', () => {
    const ended = { at: 'A', why: 'choice' as const }
    const release = { at: 'x', end: 'A', covers: ['app' as const] }
    expect(otherSideOpen(ended, release)).toBe(true)
    expect(otherSideOpen(undefined, release)).toBe(false)
    expect(otherSideOpen(ended, undefined)).toBe(false)
    expect(otherSideOpen({ ...ended, at: 'B' }, release)).toBe(false)
    expect(otherSideOpen(ended, { ...release, covers: [] })).toBe(false)
  })

  it('is locked in every state but Released', async () => {
    const r = start()
    // Running.
    expect(r.ending.otherSide(r.id)).toBeUndefined()
    expect(await r.ending.prepareOtherSide(r.id)).toMatchObject({ ok: false, message: expect.stringContaining('once the campaign has ended') })
    await r.ended()
    expect(r.players()).toEqual({})
    expect(r.ending.releaseOtherSide(r.id, 'x')).toMatchObject({ ok: false, message: 'Prepare the enemy’s side first.' })
    // Prepared: the players' view does not say that there is anything.
    expect(await r.ending.prepareOtherSide(r.id)).toMatchObject({ ok: true })
    expect(r.players()).toEqual({})
    expect(r.missions.ending(r.id)).not.toHaveProperty('released')
    // Released: the page, and nothing of the workroom.
    expect(r.release()).toMatchObject({ ok: true })
    expect(Object.keys(r.players()!)).toEqual(['released'])
    expect(r.missions.ending(r.id)).toMatchObject({ released: true, enemySideRead: true })
    // Taken back.
    expect(r.ending.takeBackOtherSide(r.id)).toMatchObject({ ok: true })
    expect(r.players()).toEqual({})
    expect(r.ending.takeBackOtherSide(r.id)).toMatchObject({ ok: false })
    expect(r.missions.ending(r.id)).not.toHaveProperty('released')
    // Released again, reopened, and ended again.
    expect(r.release()).toMatchObject({ ok: true })
    expect(r.ending.reopen(r.id, { enemyFirst: false })).toMatchObject({ ok: true })
    expect(r.players()).toBeUndefined()
    expect(await r.ending.end(r.id, false, new Date(Date.now() + 5000))).toMatchObject({ ok: true })
    expect(r.players()).toEqual({})
    expect(r.ending.otherSide(r.id)).toEqual({ gm: { outOfDate: true } })
    expect(r.release).toThrow()
    const said = r.world.events(r.id)!.map((e) => JSON.stringify(e)).join('\n')
    expect(said).toContain('released the enemy’s side to the players')
    expect(said).toContain('took back the enemy’s side')
  })

  it('stays locked by an old release even if its row were still there', async () => {
    const r = start()
    await r.ended()
    await r.ending.prepareOtherSide(r.id)
    r.release()
    r.campaigns.withDb(r.id, (db) => db.prepare("UPDATE setting SET value = json_set(value, '$.at', '2027-01-01T00:00:00.000Z') WHERE key = 'campaign.ended'").run())
    expect(r.players()).toEqual({})
    expect(r.missions.ending(r.id)).not.toHaveProperty('released')
  })

  it('is worked on in Dev mode only', async () => {
    const r = start()
    const cycle = await r.ended()
    await r.ending.prepareOtherSide(r.id)
    const seen = r.draft().preparedAt
    const calls = r.calls.length
    r.gm.on = false
    for (const [name, answer] of Object.entries({
      prepare: await r.ending.prepareOtherSide(r.id),
      account: await r.ending.writeAccount(r.id, cycle),
      words: r.ending.editOtherSide(r.id, {}),
      leaveOut: r.ending.leaveOut(r.id, `m${cycle}`, true),
      release: r.ending.releaseOtherSide(r.id, seen),
      takeBack: r.ending.takeBackOtherSide(r.id),
      reopen: r.ending.reopen(r.id, {})
    }))
      expect(answer, name).toMatchObject({ ok: false, message: expect.stringContaining('Dev mode') })
    expect(r.calls).toHaveLength(calls)
  })

  it('comes back locked from a snapshot taken while it was released, and from an imported file', async () => {
    const r = start()
    await r.ended()
    await r.ending.prepareOtherSide(r.id)
    r.release()
    expect(r.players()).toHaveProperty('released')
    const elsewhere = mkdtempSync(join(tmpdir(), 'rwbm-other-'))
    try {
      const copy = join(elsewhere, 'copy.sqlite')
      r.campaigns.withDb(r.id, (db) => db.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`))
      const kept = new DatabaseSync(copy)
      expect(kept.prepare("SELECT COUNT(*) AS n FROM other_side WHERE state = 'released'").get()).toEqual({ n: 1 })
      kept.close()
      const other = new CampaignStore(join(elsewhere, 'campaigns'), join(elsewhere, 'snapshots'))
      other.importFrom(copy)
      expect(other.withDb(r.id, (db) => db.prepare('SELECT state FROM other_side').all())).toEqual([{ state: 'draft' }])
      other.withDb(r.id, (db) => db.exec("INSERT INTO other_side (state, data, page) VALUES ('released', '{}', '{}')"))
      // Restoring keeps the campaign as it stands first: that copy holds the release too.
      other.keepBeforeEnding(r.id, new Date())
      const name = other.snapshots(r.id)[0]!.name
      other.restoreSnapshot(r.id, name)
      expect(other.withDb(r.id, (db) => db.prepare('SELECT state FROM other_side').all())).toEqual([{ state: 'draft' }])
    } finally {
      await Promise.resolve()
      rmSync(elsewhere, { recursive: true, force: true })
    }
  })

  it('never reaches the site or Discord, released or not', async () => {
    const posts: string[] = []
    const rig = inboxRig()
    try {
      const id = rig.h.campaign()
      await rig.ready([MILLER])
      rig.h.world.apply(id, { op: 'create', table: 'entity', values: { name: 'TRUTH CAMP', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '0310 0410', status: 'active' } }, human)
      const ending = new EndingService(rig.h.campaigns, rig.h.missions, { writeOtherSide: async () => ({ ok: true, message: '' }) } as never, rig.h.world, { isGm: () => true, waiting: () => 0, collect: async () => undefined })
      expect(await ending.end(id, false)).toMatchObject({ ok: true })
      await ending.prepareOtherSide(id)
      expect(ending.releaseOtherSide(id, ending.otherSide(id)!.gm!.draft!.preparedAt)).toMatchObject({ ok: true })
      expect(JSON.stringify(ending.otherSide(id)!.released)).toContain('TRUTH CAMP')
      await rig.h.service.publish()
      const boards = rig.boards(id)
      expect(boards.length).toBeGreaterThan(0)
      posts.push(JSON.stringify(boards))
      expect(posts.join()).not.toMatch(/TRUTH|other side|otherSide|released/i)
    } finally {
      // The stores let go of their files a moment after the last read.
      await Promise.resolve()
      rig.h.done()
    }
  })
})

describe('the page', () => {
  it('shows what the enemy had, what the players believed, and how it was seen from the other side', async () => {
    const r = start()
    const cycle = await r.ended()
    expect(await r.ending.prepareOtherSide(r.id)).toMatchObject({ ok: true, message: expect.stringContaining('One account is written') })
    r.release()
    const { page } = r.players()!.released!
    expect(page.missions).toHaveLength(1)
    const m = page.missions[0]!
    expect(m).toMatchObject({ cycle, title: `Patrol order ${cycle}`, map: MAP, team: 'Alfa Squad', days: 1, account: ACCOUNT })
    expect(m.enemy!.map((e) => [e.name, e.fate, e.lost, e.killed])).toEqual([
      ['The bunker', 'untouched', undefined, undefined],
      ['TRUTH PATROL', 'met', 2, 1],
      ['QUIET PATROL', 'untouched', undefined, undefined]
    ])
    expect(m.enemy![1]!.landing).toMatchObject({ use: 'in', metres: 220 })
    expect(m.believed).toMatchObject([{ text: 'A camp by the canal.', when: 'before', off: 100, grid: '04800890' }])
    expect(m.spotted).toEqual([{ by: 'TRUTH PATROL', day: 1, clock: '09:01', grid: '04650885' }])
    expect(m.landings).toMatchObject([{ use: 'in', method: 'Helicopter', grid: '04500880', time: '0530' }])
    expect(m.commander).toMatchObject([{ text: 'TRUTH TURN' }])
    expect(page.whole).toMatchObject({ background: 'TRUTH BACKGROUND', plan: [{ text: 'TRUTH PLAN' }], people: [{ name: 'Tran', role: 'Ran the tax men.', became: 'Still there on the last day' }] })
    expect(page.whole.outcome!.goals).toMatchObject([{ goal: 'TRUTH GOAL' }])
  })

  it('never holds what is kept from everyone, nor does the request for an account', async () => {
    const r = start()
    await r.ended()
    await r.ending.prepareOtherSide(r.id)
    r.release()
    // What must not be there is really there to leak.
    const all = JSON.stringify([r.missions.allMissions(r.id), r.world.state(r.id)])
    for (const word of ['NEVER TITLE', 'NEVER GUIDANCE', 'NEVER CONCEPT', 'NEVER DIRECTOR', 'NEVER NOTE', 'NEVER PERSON NOTE', 'NEVER ENEMY BELIEF', 'NEVER DEBRIEF ANSWER', STEAM]) expect(all, word).toContain(word)
    const never = new RegExp(`NEVER|${STEAM}|VILLAGERS|areaPatrol|localForce`)
    expect(JSON.stringify(r.players())).not.toMatch(never)
    expect(r.calls).toEqual(['writeOtherSide'])
    const sent = r.requests[0]!
    expect(sent.user).not.toMatch(never)
    for (const said of ['TRUTH PATROL', 'A camp by the canal.', 'TRUTH TURN', 'The squad reached the canal.', '09:01']) expect(sent.user, said).toContain(said)
  })

  it('is a frozen copy: what is corrected or changed later stays off it until it is released again', async () => {
    const r = start()
    const cycle = await r.ended()
    await r.ending.prepareOtherSide(r.id)
    r.release()
    const before = r.players()
    expect(r.draft().isReleased).toBe(true)
    expect(r.ending.editOtherSide(r.id, { 'whole/background/text': 'Changed since.' })).toMatchObject({ ok: true })
    r.correct(r.manNamed)
    r.ending.leaveOut(r.id, `m${cycle}/spotted`, true)
    expect(r.players()).toEqual(before)
    expect(r.draft().isReleased).toBe(false)
    await r.ending.prepareOtherSide(r.id)
    expect(r.players()).toEqual(before)
    expect(r.release()).toMatchObject({ ok: true })
    const after = r.players()!.released!.page
    expect(after.whole.background).toBe('Changed since.')
    expect(after.whole.people![0]!.name).toBe('Tran Van')
    expect(after.missions[0]).not.toHaveProperty('spotted')
  })

  it('leaves out what the game master leaves out, and what would tell of it', async () => {
    const r = start()
    const cycle = await r.ended()
    await r.ending.prepareOtherSide(r.id)
    const out = (key: string, yes = true) => r.ending.leaveOut(r.id, key, yes)
    expect(out(`m${cycle}/enemy`)).toMatchObject({ ok: true })
    expect(out('whole/plan')).toMatchObject({ ok: true })
    for (const bad of ['m99', 'whole', 'whole/x', 7, undefined]) expect(r.ending.leaveOut(r.id, bad, true), String(bad)).toMatchObject({ ok: false })
    expect(await r.ending.writeAccount(r.id, cycle)).toMatchObject({ ok: true })
    const sent = r.requests.at(-1)!.user
    expect(sent).not.toMatch(/QUIET PATROL|whatTheEnemyReallyHadThere|metresFromTheTruth/)
    let page = r.draft().asReleased
    expect(page.missions[0]).not.toHaveProperty('enemy')
    expect(page.missions[0]!.believed![0]).not.toHaveProperty('off')
    expect(page.whole).not.toHaveProperty('plan')
    // It is all still there for the game master, and can be put back.
    expect(r.draft().page.missions[0]!.enemy).toHaveLength(3)
    out(`m${cycle}/enemy`, false)
    out(`m${cycle}/landings`)
    page = r.draft().asReleased
    expect(page.missions[0]!.enemy).toHaveLength(3)
    expect(JSON.stringify(page.missions[0]!.enemy)).not.toContain('landing')
    // A whole mission.
    out(`m${cycle}`)
    expect(r.draft().asReleased.missions).toEqual([])
    for (const part of ['outcome', 'verdict', 'background', 'people']) out(`whole/${part}`)
    expect(r.release()).toMatchObject({ ok: false, message: expect.stringContaining('nothing to release') })
  })

  it('takes the game master’s own words, and keeps them when it is prepared again', async () => {
    const r = start()
    const cycle = await r.ended()
    await r.ending.prepareOtherSide(r.id)
    const calls = r.calls.length
    const at = (name: string) => wordsOf(r.draft().page).find((w) => w.key.includes(name))!
    const camp = at(`m${cycle}/enemy/e2`)
    expect(camp.text).toBe('TRUTH PATROL')
    expect(r.ending.editOtherSide(r.id, { [camp.key]: 'The camp guard', [`m${cycle}/account/text`]: 'My own account.', 'whole/background/text': 'My words.' })).toMatchObject({ ok: true })
    for (const bad of [{ 'whole/nothing': 'x' }, { [camp.key]: 5 }, { [camp.key]: 'x'.repeat(121) }, 'x', null, []]) expect(r.ending.editOtherSide(r.id, bad), JSON.stringify(bad)?.slice(0, 40)).toMatchObject({ ok: false })
    r.ending.leaveOut(r.id, 'whole/people', true)
    // The record's background changes; the rest stands.
    new StoryStore(r.campaigns).put(r.id, [{ kind: 'backstory', view: 'gm', cycle: 0, title: 'x', text: 'TRUTH REWRITTEN', gameTime: '', createdAt: '' }])
    expect(await r.ending.prepareOtherSide(r.id)).toEqual({ ok: true, message: 'The page is ready.' })
    expect(r.calls).toHaveLength(calls)
    const page = r.draft().page
    expect(page.missions[0]).toMatchObject({ account: 'My own account.', enemy: [{}, { name: 'The camp guard' }, {}] })
    // Words changed over a record that has changed since are not put over the new ones.
    expect(page.whole.background).toBe('TRUTH REWRITTEN')
    expect(r.draft().left).toEqual(['whole/people'])
    expect(r.draft().inDoubt).toEqual([])
    // By hand, it is said when the mission's record has changed; one of the AI's is written again.
    r.correct(r.teamNamed)
    await r.ending.prepareOtherSide(r.id)
    expect(r.draft().inDoubt).toEqual([cycle])
    expect(r.calls).toHaveLength(calls)
    expect(await r.ending.writeAccount(r.id, cycle)).toMatchObject({ ok: true })
    expect(r.draft()).toMatchObject({ inDoubt: [], noAccount: [] })
    expect(r.draft().page.missions[0]!.account).toBe(ACCOUNT)
  })

  it('is ready without the AI, says what is missing, and is not released unread', async () => {
    const r = start(() => 'not json')
    const cycle = await r.ended()
    const said = await r.ending.prepareOtherSide(r.id)
    expect(said).toMatchObject({ ok: true, message: expect.stringContaining('not every mission has its account') })
    expect(r.draft().noAccount).toEqual([cycle])
    expect(r.draft().asReleased.missions[0]).not.toHaveProperty('account')
    const seen = r.draft().preparedAt
    await r.ending.prepareOtherSide(r.id, new Date(Date.now() + 9000))
    expect(r.ending.releaseOtherSide(r.id, seen)).toMatchObject({ ok: false, message: expect.stringContaining('prepared again since you read it') })
    expect(await r.ending.writeAccount(r.id, 99)).toMatchObject({ ok: false })
    expect(r.release()).toMatchObject({ ok: true })
  })

  it('is not released, prepared or reopened while the AI is writing it', async () => {
    let during: unknown[] = []
    const r = start((job) => {
      if (job === 'writeOtherSide') during = [r.release(), r.ending.reopen(r.id, {}), r.ending.editOtherSide(r.id, { 'whole/background/text': 'Meanwhile.' })]
      return { account: ACCOUNT }
    })
    await r.ended()
    await r.ending.prepareOtherSide(r.id)
    expect(during).toMatchObject([{ ok: false }, { ok: false }, { ok: true }])
    // What was changed while it wrote is kept beside what it wrote.
    expect(r.draft().page).toMatchObject({ missions: [{ account: ACCOUNT }], whole: { background: 'Meanwhile.' } } satisfies { missions: Partial<OtherSidePage['missions'][number]>[]; whole: Partial<OtherSidePage['whole']> })
  })
})

const blank = { entityId: null, status: null, strength: null, number: null, description: null, areaId: null, grid: null, map: null, reason: 'The enemy moves first after the campaign was reopened.' }
const move = (entityId: number, grid: string, more: Record<string, unknown> = {}) => ({ ...blank, action: 'update_entity', entityId, grid, ...more })

describe('reopening after a release', () => {
  it('asks what the enemy does, even after it was taken back, and only once', async () => {
    const r = start()
    await r.ended()
    await r.ending.prepareOtherSide(r.id)
    r.release()
    r.ending.takeBackOtherSide(r.id)
    expect(r.missions.ending(r.id)).toMatchObject({ enemySideRead: true })
    for (const choice of [undefined, {}, { enemyFirst: 'yes' }]) expect(r.ending.reopen(r.id, choice), JSON.stringify(choice)).toMatchObject({ ok: false, message: expect.stringContaining('the enemy moves first') })
    expect(r.campaigns.get(r.id)!.ended).toBeDefined()
    expect(r.ending.reopen(r.id, { enemyFirst: false })).toMatchObject({ ok: true })
    expect(r.setting(ENEMY_FIRST_KEY)).toBeUndefined()
    expect(r.setting(ENEMY_SIDE_READ_KEY)).toBeUndefined()
    // Ended again and never released: nobody has read anything, so nothing is asked.
    await r.ending.end(r.id, false, new Date(Date.now() + 5000))
    expect(r.ending.reopen(r.id, { enemyFirst: true })).toMatchObject({ ok: true })
    expect(r.setting(ENEMY_FIRST_KEY)).toBeUndefined()
  })

  it('lets the enemy move first: moves only, without the enemy commander, and what cannot move stays', async () => {
    let changes: unknown[] = []
    const r = start((job) => (job === 'writeOtherSide' ? { account: ACCOUNT } : job === 'opforTurn' ? { assessment: 'x', standingPlan: 'x', intents: [] } : { summary: 'Moved.', changes }))
    r.play()
    // The world was advanced after the last mission, so no time has passed since.
    expect(await r.service.advanceWorld(r.id)).toMatchObject({ ok: true })
    await r.ending.end(r.id, false)
    await r.ending.prepareOtherSide(r.id)
    r.release()
    r.ending.reopen(r.id, { enemyFirst: true })
    expect(r.service.view(r.id)).toMatchObject({ worldDue: true })
    const plans = new StoryStore(r.campaigns).all(r.id).length
    const calls = r.calls.length
    changes = [move(r.camp, '0600 1000'), move(r.tunnel, '0500 0500'), move(r.village, '0500 0500'), move(r.man, '0400 0500', { description: 'He moved because the players had read where he was.' }), move(r.camp, '0600 1000', { strength: 'heavy' }), { ...blank, action: 'add_knowledge', side: 'opfor', belief: 'The Americans are gone.' }]
    expect(await r.service.advanceWorld(r.id)).toMatchObject({ ok: true })
    expect(r.calls.slice(calls)).toEqual(['advanceWorld'])
    const sent = r.requests.at(-1)!.user
    expect(sent).toContain('theEnemyMovesFirst')
    expect(sent).toContain('"noTimeHasPassed": true')
    expect(sent).not.toContain('whatTheEnemyIntends')
    expect(new StoryStore(r.campaigns).all(r.id)).toHaveLength(plans)
    const waiting = r.service.view(r.id)!.proposals.filter((p) => p.status === 'pending')
    expect(waiting.map((p) => p.problem === '' || p.problem === undefined)).toEqual([true, false, false, false, false, false])
    expect(waiting[1]!.problem).toContain('cannot be moved')
    expect(waiting[3]!.problem).toContain('why it moved')
    // Done with: the next turn is the ordinary one, once time has passed.
    expect(r.setting(ENEMY_FIRST_KEY)).toBeUndefined()
    expect(r.service.view(r.id)).toMatchObject({ worldDue: false })
  })

  it('does it with the ordinary turn when time has passed, and never tells the enemy commander', async () => {
    const r = start((job) => (job === 'writeOtherSide' ? { account: ACCOUNT } : job === 'opforTurn' ? { assessment: 'x', standingPlan: 'x', intents: [] } : { summary: 'Moved.', changes: [] }))
    await r.ended()
    await r.ending.prepareOtherSide(r.id)
    r.release()
    r.ending.reopen(r.id, { enemyFirst: true })
    expect(await r.service.advanceWorld(r.id)).toMatchObject({ ok: true })
    expect(r.calls.slice(-2)).toEqual(['opforTurn', 'advanceWorld'])
    const [commander, gameMaster] = r.requests.slice(-2)
    expect(`${commander!.system}${commander!.user}`).not.toMatch(/MovesFirst|moves first|reopened|released|has ended|had ended/i)
    expect(gameMaster!.user).toContain('theEnemyMovesFirst')
    expect(gameMaster!.user).toContain('whatTheEnemyIntends')
    expect(r.setting(ENEMY_FIRST_KEY)).toBeUndefined()
  })

  it('moves a force named after its village or a tunnel, but not the tunnel', () => {
    const { state } = worldOf({ entity: [{ name: 'Tunnel guard platoon', kind: 'force', side: 'opfor' }, { name: 'The Tunnel', kind: 'camp', side: 'opfor' }, { name: 'Route 4', kind: 'route', side: 'opfor' }] })
    const checked = [1, 2, 3].map((id) => ({ change: { op: 'update', table: 'entity', id, values: { grid: '05000500' } } as Change, summary: '', reason: '' }))
    expect(guardEnemyFirst(checked, state, true).map((p) => p.problem === undefined)).toEqual([true, false, false])
  })
})
