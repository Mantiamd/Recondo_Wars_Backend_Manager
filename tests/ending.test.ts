import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { EndingService } from '../src/main/ending'
import { RosterService } from '../src/main/roster'
import { RosterStore } from '../src/main/storage/rosterStore'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { ENDED_KEY, ENDED_TEXT, endSigns, readEnded, readPlayedOn } from '../src/shared/ending'
import { EMPTY_PLAN } from '../src/shared/campaignPlan'
import { briefingApi } from '../src/shared/briefingService'
import { aiHarness } from './aiHarness'
import { inboxRig, MILLER } from './siteHarness'

vi.mock('electron', () => ({ app: {}, BrowserWindow: {}, dialog: {}, shell: {}, ipcMain: { handle: () => {} } }))

// Ending a campaign, playing on and reopening it (docs/CAMPAIGN_ENDING_PROPOSAL.md, build step 1).

type Harness = Awaited<ReturnType<typeof aiHarness>>
type Run = ReturnType<Harness['campaign']>
let h: Harness
beforeAll(async () => {
  h = await aiHarness()
})
afterAll(() => h.dispose())

const FINISH = { missionType: 'raid', targetKind: 'site' }
function start(): Run & { ending: EndingService; gm: { on: boolean }; inbox: { answer?: string; read: number } } {
  const r = h.campaign({})
  r.team('Alfa Squad')
  r.world.apply(r.id, { op: 'create', table: 'entity', values: { name: 'Canal camp', kind: 'camp', side: 'opfor', theater: 1, map: 'rtbf_tien_giang', grid: '0310 0410', status: 'active' } }, { actor: 'human' })
  expect(r.missions.setWorkingTeam(r.id, 1)).toMatchObject({ ok: true })
  const gm = { on: true }
  const inbox: { answer?: string; read: number } = { read: 0 }
  const ending = new EndingService(r.campaigns, r.missions, r.service, r.world, {
    isGm: () => gm.on,
    waiting: (id) => r.service.view(id)?.proposals.filter((p) => p.status === 'pending' && !p.problem).length ?? 0,
    collect: async () => {
      inbox.read++
      return inbox.answer
    },
    site: () => 'none'
  })
  return { ...r, ending, gm, inbox }
}
const clock = (r: Run, time: string) => r.campaigns.withDb(r.id, (db) => db.prepare('UPDATE campaign SET game_time = ?').run(time))
const status = (r: Run, to: string) => {
  // A mission is stored only once something is written to it.
  if (to === 'issued') expect(r.missions.saveDraft(r.id, r.missions.view(r.id)!.mission)).toMatchObject({ ok: true })
  r.campaigns.withDb(r.id, (db) => db.prepare('UPDATE mission SET status = ?').run(to))
}
const briefingRepo = (r: Run) => {
  const store = new BriefingStore(r.campaigns)
  return {
    campaign: (id: string) => r.campaigns.get(id),
    get: (id: string) => store.get(id),
    leadCycle: () => 1,
    addReport: store.addReport.bind(store),
    addMission: store.addMission.bind(store),
    updateMission: store.updateMission.bind(store),
    remove: store.remove.bind(store)
  }
}
const signs = (r: Run) => r.missions.ending(r.id)!.signs.map((s) => s.why)
const finish = (r: Run) => {
  const set = r.missions.setObjective(r.id, { on: true, objective: { entity: 1, words: 'Destroy the canal camp.', finish: FINISH, yieldsNeeded: 1 } })
  expect(set).toMatchObject({ ok: true })
  for (const result of ['yield', 'fixed', 'finished']) expect(r.missions.countByHand(r.id, { result, note: 'Seen.' })).toEqual({ ok: true })
}

describe('the signs that a campaign could end', () => {
  it('are none at the start, and one for each of the three', () => {
    const r = start()
    expect(r.missions.ending(r.id)).toEqual({ signs: [] })
    finish(r)
    expect(signs(r)).toEqual(['objective'])
    // Finishing it is often what destroyed it.
    r.world.apply(r.id, { op: 'update', table: 'entity', id: 1, values: { status: 'destroyed' } }, { actor: 'human' })
    expect(signs(r)).toEqual(['objective'])
    r.missions.setEndDate(r.id, r.campaigns.get(r.id)!.gameTime.slice(0, 10))
    expect(signs(r)).toEqual(['objective'])
    clock(r, '1975-01-01T06:00')
    expect(signs(r)).toEqual(['objective', 'date'])
    expect(r.missions.view(r.id)).toMatchObject({ tourOver: true, ending: { signs: [{ why: 'objective' }, { why: 'date' }] } })
  })

  it('go once played on past, and a new one still shows', () => {
    const r = start()
    finish(r)
    expect(r.ending.playOn(r.id)).toMatchObject({ ok: true })
    expect(signs(r)).toEqual([])
    r.missions.setEndDate(r.id, r.campaigns.get(r.id)!.gameTime.slice(0, 10))
    clock(r, '1975-01-01T06:00')
    expect(signs(r)).toEqual(['date'])
  })

  it('are not given while a team is out', () => {
    const r = start()
    finish(r)
    status(r, 'issued')
    expect(r.missions.ending(r.id)).toMatchObject({ signs: [], blocked: expect.stringContaining('a mission that is not over') })
  })

  it('reads what is stored without failing on it', () => {
    expect(readEnded(undefined)).toBeUndefined()
    expect(readEnded('{"at":"x","why":"date"}')).toEqual({ at: 'x', why: 'date' })
    expect(readEnded('not json')).toEqual({ at: '', why: 'choice' })
    expect(readEnded('null')).toEqual({ at: '', why: 'choice' })
    expect(readPlayedOn('not json')).toEqual([])
    expect(readPlayedOn('["a",1]')).toEqual(['a'])
    expect(endSigns({ sessionsPlayed: 4 })).toEqual([{ why: 'sessions', mark: 'sessions:4' }])
  })
})

describe('End the Campaign', () => {
  it('ends it, takes the inbox in first, and keeps a snapshot that puts it back', async () => {
    const r = start()
    finish(r)
    expect(await r.ending.end(r.id, false)).toMatchObject({ ok: true, ending: { ended: { why: 'objective' } } })
    expect(r.inbox.read).toBe(1)
    expect(r.campaigns.get(r.id)!.ended).toMatchObject({ why: 'objective' })
    expect(r.campaigns.list().find((c) => c.id === r.id)!.ended).toBeDefined()
    const kept = r.campaigns.snapshots(r.id).find((s) => s.why === 'end')!
    r.campaigns.restoreSnapshot(r.id, kept.name)
    expect(r.campaigns.get(r.id)!.ended).toBeUndefined()
    expect(signs(r)).toEqual(['objective'])
  })

  it('can be done with no sign at all', async () => {
    const r = start()
    expect(await r.ending.end(r.id, false)).toMatchObject({ ok: true })
    expect(r.campaigns.get(r.id)!.ended).toMatchObject({ why: 'choice' })
    expect(await r.ending.end(r.id, false)).toMatchObject({ ok: false, message: expect.stringContaining('already ended') })
  })

  it('is refused in Player mode, for a single mission, and while a team is out or a change waits', async () => {
    const r = start()
    r.gm.on = false
    expect(await r.ending.end(r.id, false)).toMatchObject({ ok: false, message: expect.stringContaining('Dev mode') })
    expect(r.ending.playOn(r.id)).toMatchObject({ ok: false })
    r.gm.on = true
    const single = r.campaigns.create({ name: 'One', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'], kind: 'single' }).id
    expect(await r.ending.end(single, false)).toMatchObject({ ok: false, message: expect.stringContaining('single mission') })
    expect(r.missions.ending(single)).toBeUndefined()
    for (const s of ['issued', 'results']) {
      status(r, s)
      expect(await r.ending.end(r.id, true), s).toMatchObject({ ok: false, message: expect.stringContaining('a mission that is not over') })
    }
    status(r, 'draft')
    const waiting = new EndingService(r.campaigns, r.missions, r.service, r.world, { isGm: () => true, waiting: () => 2, collect: async () => undefined, site: () => 'none' })
    expect(await waiting.end(r.id, false)).toMatchObject({ ok: false, message: expect.stringContaining('2 changes are waiting') })
    expect(r.campaigns.get(r.id)!.ended).toBeUndefined()
    expect(r.campaigns.snapshots(r.id)).toEqual([])
  })

  it('stops when the inbox cannot be read, unless told to go on without it', async () => {
    const r = start()
    r.inbox.answer = 'The inbox did not answer.'
    expect(await r.ending.end(r.id, false)).toMatchObject({ ok: false, inbox: true, message: expect.stringContaining('The inbox did not answer.') })
    expect(r.campaigns.get(r.id)!.ended).toBeUndefined()
    expect(await r.ending.end(r.id, true)).toMatchObject({ ok: true })
    expect(r.inbox.read).toBe(1)
  })

  it('looks again after the inbox: a change it brought in, or a team sent out meanwhile, stops it', async () => {
    const r = start()
    let waiting = 0
    const brings = new EndingService(r.campaigns, r.missions, r.service, r.world, { isGm: () => true, waiting: () => waiting, collect: async () => void (waiting = 1), site: () => 'none' })
    expect(await brings.end(r.id, false)).toMatchObject({ ok: false, message: expect.stringContaining('1 change is waiting') })
    const sends = new EndingService(r.campaigns, r.missions, r.service, r.world, { isGm: () => true, waiting: () => 0, collect: async () => void status(r, 'issued'), site: () => 'none' })
    expect(await sends.end(r.id, false)).toMatchObject({ ok: false, message: expect.stringContaining('not over') })
    expect(r.campaigns.get(r.id)!.ended).toBeUndefined()
  })
})

describe('an ended campaign', () => {
  it('refuses every change, in the main process', async () => {
    const r = start()
    const item = r.item({ status: 'open' })
    const miller = r.person('Miller', 1)
    await r.ending.end(r.id, false)
    const refused = { ok: false, message: ENDED_TEXT }
    const { missions, service, world, id } = r
    const m = missions.view(id)!.mission
    const events = world.events(id)!.length
    const tries: Record<string, unknown> = {
      apply: world.apply(id, { op: 'create', table: 'team', values: { name: 'Late', status: 'active' } }, { actor: 'human' }),
      saveDraft: missions.saveDraft(id, m),
      setParty: missions.setParty(id, 1, [miller]),
      issue: missions.issue(id),
      acceptExport: missions.acceptExport(id, 'x'),
      voidMission: missions.voidMission(id, 'x'),
      takeCallOut: missions.takeCallOut(id),
      notTonight: missions.notTonight(id),
      setEndDate: missions.setEndDate(id, ''),
      setPlan: missions.setPlan(id, EMPTY_PLAN),
      setObjective: missions.setObjective(id, { on: true }),
      countByHand: missions.countByHand(id, { result: 'yield', note: 'x' }),
      uncountByHand: missions.uncountByHand(id, 1),
      withdrawUnstaged: missions.withdrawUnstaged(id, []),
      advanceWorld: await service.advanceWorld(id),
      findOpportunities: await service.findOpportunities(id),
      writeFrago: await service.writeFrago(id),
      evaluateResults: await service.evaluateResults(id),
      draftMission: await service.draftMission(id),
      setupCampaign: await service.setupCampaign(id, 'rtbf_tien_giang', ''),
      draftPlan: await service.draftPlan(id, 'x'),
      writeOpord: await service.writeOpord(id),
      writeBackstory: await service.writeBackstory(id, '', true),
      setEnemyOrders: service.setEnemyOrders(id, 'x'),
      decide: service.decide(id, 1, true, ''),
      settle: service.settle(id),
      approveAll: service.approveAll(id),
      respond: await briefingApi(briefingRepo(r)).respondToMission(id, item, 'accepted', '')
    }
    for (const [name, answer] of Object.entries(tries)) expect(answer, name).toMatchObject(refused)
    // These need a mission in play, or one closed and the next to come: an ended campaign has neither.
    expect(missions.close(id, { notes: '', hours: 24, people: [], entities: [] })).toMatchObject({ ok: false })
    expect(missions.callOutDue(id)).toBeUndefined()
    expect(missions.followOnDue(id)).toBeUndefined()
    await service.callOut(id)
    await service.followOn(id)
    expect(r.calls).toEqual([])
    expect(world.events(id)!.length).toBe(events)
    expect(service.takePlayerReport(id, { op: 'create', table: 'knowledge', values: {} } as never, 's', 'r')).toBeUndefined()
  })

  it('can still be read and corrected, and its teams looked through', async () => {
    const r = start()
    r.team('Bravo Squad')
    expect(r.world.apply(r.id, { op: 'update', table: 'entity', id: 1, values: { grid: '0500 0600' } }, { actor: 'human' })).toMatchObject({ ok: true })
    await r.ending.end(r.id, false)
    expect(r.missions.view(r.id)).toMatchObject({ tourOver: true, tourOverText: ENDED_TEXT })
    const moved = r.world.events(r.id)!.find((e) => e.table === 'entity' && e.kind === 'update')!
    expect(r.world.correct(r.id, moved.id, { actor: 'human', reason: 'It never moved.' })).toMatchObject({ ok: true })
    expect(r.world.state(r.id)!.entity[0]!.values.grid).toBe('03100410')
    expect(r.missions.setWorkingTeam(r.id, 2)).toMatchObject({ ok: true, workingTeam: 2 })
    expect(r.campaigns.get(r.id)!.ended).toBeDefined()
    // Writing up what has happened is no change to it.
    expect(await r.service.writeStory(r.id, false)).not.toMatchObject({ message: ENDED_TEXT })
  })
})

describe('Reopen the Campaign', () => {
  it('goes on from where it stood, and does not suggest the same end again', async () => {
    const r = start()
    finish(r)
    const before = r.missions.view(r.id)!
    await r.ending.end(r.id, false)
    r.gm.on = false
    expect(r.ending.reopen(r.id, {})).toMatchObject({ ok: false })
    r.gm.on = true
    expect(r.ending.reopen(r.id, {})).toMatchObject({ ok: true })
    const after = r.missions.view(r.id)!
    expect(after.mission).toEqual(before.mission)
    expect(after.time).toBe(before.time)
    expect(after.ending).toEqual({ signs: [] })
    expect(after.tourOver).toBeFalsy()
    expect(r.world.apply(r.id, { op: 'create', table: 'team', values: { name: 'New', status: 'active' } }, { actor: 'human' })).toMatchObject({ ok: true })
    expect(r.ending.reopen(r.id, {})).toMatchObject({ ok: false, message: 'The campaign has not ended.' })
    // It can be ended again.
    expect(await r.ending.end(r.id, false)).toMatchObject({ ok: true })
  })

  it('asks for a new end date once the old one is past', async () => {
    const r = start()
    r.missions.setEndDate(r.id, r.campaigns.get(r.id)!.gameTime.slice(0, 10))
    clock(r, '1975-01-02T06:00')
    await r.ending.end(r.id, false)
    expect(r.missions.ending(r.id)).toMatchObject({ ended: { why: 'date' }, reopen: { after: '1975-01-02' } })
    for (const choice of [undefined, {}, { endDate: '1975-01-01' }, { endDate: 'soon' }, { endDate: 7 }]) expect(r.ending.reopen(r.id, choice), JSON.stringify(choice)).toMatchObject({ ok: false, message: expect.stringContaining('1975-01-02') })
    expect(r.campaigns.get(r.id)!.ended).toBeDefined()
    expect(r.ending.reopen(r.id, { endDate: '1975-02-01' })).toMatchObject({ ok: true, endDate: '1975-02-01', tourOver: false })
    clock(r, '1975-03-01T06:00')
    // The new date is a new sign.
    expect(signs(r)).toEqual(['date'])
    await r.ending.end(r.id, false)
    expect(r.ending.reopen(r.id, { endDate: '' })).toMatchObject({ ok: true })
    expect(r.missions.view(r.id)!.endDate).toBeUndefined()
  })

  it('asks for a new length once the plan’s sessions are played', async () => {
    const r = start()
    expect(r.missions.setPlan(r.id, { ...EMPTY_PLAN, world: 'A quiet year.', sessions: { min: 1, max: 1 } })).toMatchObject({ ok: true })
    status(r, 'issued')
    status(r, 'closed')
    expect(signs(r)).toEqual(['sessions'])
    await r.ending.end(r.id, false)
    expect(r.missions.ending(r.id)).toMatchObject({ reopen: { played: 1 } })
    for (const sessions of [undefined, 1, 0, 2.5, 100]) expect(r.ending.reopen(r.id, { sessions }), String(sessions)).toMatchObject({ ok: false, message: expect.stringContaining('new length') })
    expect(r.ending.reopen(r.id, { sessions: 3 })).toMatchObject({ ok: true })
    expect(r.missions.plan(r.id)!.plan).toMatchObject({ world: 'A quiet year.', sessions: { min: 1, max: 3 } })
    expect(signs(r)).toEqual([])
  })
})

describe('around an ended campaign', () => {
  it('drops and counts what players send too late', async () => {
    const rig = inboxRig()
    try {
      const id = rig.h.campaign()
      const { keys } = await rig.ready([MILLER])
      const day = { size: '6 men', activity: 'carrying loads east', location: 'grid 0452 0873', unit: 'black pyjamas', time: '0600', equipment: 'AKs' }
      expect(await rig.send(keys[MILLER]!, 'spot', day)).toMatchObject({ status: 200 })
      expect(await rig.h.service.collectBeforeEnding(id)).toBeUndefined()
      expect(rig.kv.messages()).toHaveLength(0)
      expect(rig.h.missions.endCampaign(id)).toMatchObject({ ok: true })
      await rig.send(keys[MILLER]!, 'spot', { ...day, size: '9 men' })
      const events = rig.h.world.events(id)!.length
      expect(await rig.h.service.collect()).toMatchObject({ ok: true, taken: 0, held: 0, dropped: 0, message: expect.stringContaining('1 for a finished campaign, not taken in') })
      expect(rig.kv.messages()).toHaveLength(0)
      expect(rig.h.world.events(id)!.length).toBe(events)
      // Its board says so, and nothing else of the ending reaches it.
      await rig.h.service.publish()
      for (const board of rig.boards(id)) expect(board.ended).toBe(true)
      expect(JSON.stringify(rig.boards(id))).not.toContain('"why"')
    } finally {
      // The stores let go of their files a moment after the last read.
      await Promise.resolve()
      rig.h.done()
    }
  })

  it('has nothing to take in where the campaign is not shown or there is no inbox', async () => {
    const rig = inboxRig()
    try {
      expect(await rig.h.service.collectBeforeEnding(rig.h.campaign('Hidden', false))).toBeUndefined()
      expect(await rig.h.service.collectBeforeEnding(rig.h.campaign('No inbox'))).toBeUndefined()
    } finally {
      // The stores let go of their files a moment after the last read.
      await Promise.resolve()
      rig.h.done()
    }
  })

  it('keeps the roster’s names right, and brings nobody new in', async () => {
    const r = start()
    const dir = mkdtempSync(join(tmpdir(), 'rwbm-ending-'))
    try {
      const store = new RosterStore(join(dir, 'roster.sqlite'))
      const roster = new RosterService(r.campaigns, store)
      await r.ending.end(r.id, false)
      expect(roster.addToCampaign(r.id, [])).toMatchObject({ ok: false, message: ENDED_TEXT })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('is told apart in a file from before the setting table', () => {
    const r = start()
    r.campaigns.withDb(r.id, (db) => db.prepare('INSERT INTO setting (key, value) VALUES (?, ?)').run(ENDED_KEY, 'broken'))
    expect(r.campaigns.get(r.id)!.ended).toEqual({ at: '', why: 'choice' })
    const dir = mkdtempSync(join(tmpdir(), 'rwbm-ending-'))
    try {
      const file = join(dir, 'old.sqlite')
      copyFileSync(r.campaigns.fileFor(r.id)!, file)
      const db = new DatabaseSync(file)
      db.exec('DROP TABLE setting')
      db.close()
      const inspected = r.campaigns.inspectFile(file)
      expect(inspected).toMatchObject({ campaign: { id: r.id } })
      expect('campaign' in inspected && inspected.campaign.ended).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
