import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fillIn } from '../src/renderer/afterActionDraft'
import { CampaignStore, schemaVersion } from '../src/main/storage/campaignStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { writeOpordRequest } from '../src/shared/aiBrief'
import { evaluateResultsRequest } from '../src/shared/aiJobs'
import { advanceWorldRequest, findOpportunitiesRequest, opforTurnRequest } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { beliefsHeld, MAX_BELIEFS } from '../src/shared/beliefs'
import { getGuidance } from '../src/shared/guidance'
import { emptyMission } from '../src/shared/mission'
import { getProfile } from '../src/shared/profiles'
import { applyChange, applyCorrection, defaultTheater, emptyWorldData, type Change, type WorldData } from '../src/shared/world'

// When a side learned what it believes: kept with the belief, told to every AI job that is given beliefs.

const human = { actor: 'human' as const }
const maps = ['rtbf_tien_giang']
const on = (day: number) => ({ name: 'Test', maps, cycle: day, gameTime: `1968-02-0${day}T06:00` })
const at = new Date(0)
const held = (side: 'blufor' | 'opfor', belief: string, status = 'reported'): Change => ({ op: 'create', table: 'knowledge', values: { side, belief, status } })
const set = (id: number, values: Record<string, unknown>): Change => ({ op: 'update', table: 'knowledge', id, values })
const run = (steps: [number, Change][]): WorldData =>
  steps.reduce((data, [day, change]) => applyChange(data, on(day), change, human, at).data, defaultTheater(emptyWorldData(), on(1), at)!.data)
const learned = (data: WorldData, id: number) => data.state.knowledge.find((k) => k.id === id)!.values.learned

describe('the day a belief was learned', () => {
  it('is the game time it was added at, whatever the change says', () => {
    const data = run([[2, { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'A', status: 'reported', learned: '1970-01-01T00:00' } }]])
    expect(learned(data, 1)).toBe('1968-02-02T06:00')
  })

  it('moves on when the belief is graded anew, not when its words are put right or it is set aside', () => {
    const start: [number, Change][] = [[1, held('blufor', 'A camp')]]
    expect(learned(run([...start, [3, set(1, { status: 'confirmed' })]]), 1)).toBe('1968-02-03T06:00')
    expect(learned(run([...start, [3, set(1, { belief: 'A large camp' })]]), 1)).toBe('1968-02-01T06:00')
    expect(learned(run([...start, [3, set(1, { status: 'superseded' })]]), 1)).toBe('1968-02-01T06:00')
  })

  it('comes back as it was when a change is corrected', () => {
    const why = { ...human, reason: 'A slip.' }
    const confirmed = run([[1, held('blufor', 'A camp')], [3, set(1, { status: 'confirmed' })]])
    expect(learned(applyCorrection(confirmed, on(4), confirmed.events.at(-1)!.id, why, at).data, 1)).toBe('1968-02-01T06:00')
    const removed = run([[1, held('blufor', 'A camp')], [3, { op: 'remove', table: 'knowledge', id: 1 }]])
    expect(learned(applyCorrection(removed, on(4), removed.events.at(-1)!.id, why, at).data, 1)).toBe('1968-02-01T06:00')
  })
})

describe('what an AI job is given', () => {
  const data = run([[1, held('opfor', 'They came by boat')], [1, held('blufor', 'A camp')], [3, held('opfor', 'They came by air')], [3, held('blufor', 'A bunker')], [4, held('opfor', 'Set aside', 'superseded')]])
  const { state } = data
  const input = { campaign: { ...on(4), blufor: 'SEAL Teams', enemy: 'Viet Cong' }, hours: 24, assets: startingCampaignAssets('vc'), state }
  const viewOf = (request: { user: string }) => JSON.parse(request.user.slice(request.user.indexOf('{')))
  const enemy = [{ belief: 'They came by air', learned: '3 Feb 1968, 0600' }, { belief: 'They came by boat', learned: '1 Feb 1968, 0600' }]
  const ours = [{ belief: 'A bunker', learned: '3 Feb 1968, 0600' }, { belief: 'A camp', learned: '1 Feb 1968, 0600' }]

  it('tells the enemy commander when each of its own beliefs reached it, newest first, and nothing of the players’', () => {
    const request = opforTurnRequest(input)
    expect(viewOf(request).whatYouBelieve).toMatchObject(enemy)
    expect(viewOf(request).whatYouBelieve).toHaveLength(2)
    expect(request.user).not.toContain('A bunker')
    expect(request.system).toContain('learned')
  })

  it('dates both sides’ beliefs for the game master and the players’ for the staff', () => {
    for (const request of [
      advanceWorldRequest(input, { assessment: '', intents: [] }),
      evaluateResultsRequest({ campaign: input.campaign, mission: emptyMission(4, maps[0]!), results: [], state })
    ]) {
      expect(viewOf(request).world.enemyBeliefs).toMatchObject(enemy)
      expect(viewOf(request).world.playerBeliefs).toMatchObject(ours)
      expect(request.system).toContain('learned')
    }
    const staff = findOpportunitiesRequest({ ...input, guidance: getGuidance('seal'), briefer: getProfile('seal').briefer, reports: [], items: [], room: 1 })
    expect(viewOf(staff).whatThePlayersAlreadyHave.beliefs).toMatchObject(ours)
    expect(viewOf(staff).theTrueWorld.enemyBeliefs).toEqual(enemy)
    const order = writeOpordRequest({ campaign: input.campaign, profile: getProfile('seal'), guidance: getGuidance('seal'), mission: emptyMission(4, maps[0]!), state, reports: [], items: [], places: [] })
    expect(viewOf(order).whatWeBelieve).toMatchObject(ours)
    expect(order.user).not.toContain('They came by')
    for (const request of [staff, order]) expect(request.system).toContain('learned')
  })

  it('leaves the day out when it is not known, puts those last, and gives no more than the newest', () => {
    const old = applyChange(data, { maps, cycle: 1 }, held('opfor', 'Nobody knows when'), human, at).data
    expect(beliefsHeld(old.state, 'opfor').at(-1)!.values.belief).toBe('Nobody knows when')
    expect(JSON.stringify(viewOf(opforTurnRequest({ ...input, state: old.state })).whatYouBelieve.at(-1))).not.toContain('learned')
    const many = run(Array.from({ length: MAX_BELIEFS + 5 }, (_, i) => [i < 5 ? 1 : 2, held('opfor', `Belief ${i}`)]))
    const given = beliefsHeld(many.state, 'opfor')
    expect(given).toHaveLength(MAX_BELIEFS)
    expect(given.every((k) => k.values.learned === '1968-02-02T06:00')).toBe(true)
  })
})

describe('beliefs from before their day was kept', () => {
  let dir: string
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'rwbm-beliefs-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('are dated from the mission out when they were added', async () => {
    const store = new CampaignStore(join(dir, 'campaigns'))
    const world = new WorldStore(store)
    const id = store.create({ name: 'Old', profileId: 'seal', aggressorId: 'nva_vc', maps }).id
    const start = store.get(id)!.gameTime
    const add = (cycle: number, belief: string) => {
      store.withDb(id, (db) => db.prepare('UPDATE campaign SET cycle = ?').run(cycle))
      world.apply(id, held('opfor', belief), human)
    }
    const mission = (cycle: number, time?: string) => store.withDb(id, (db) => db.prepare("INSERT INTO mission VALUES (?, 'closed', ?, '', '')").run(cycle, JSON.stringify({ cycle, ...(time ? { time } : {}) })))
    add(0, 'Before the first')
    add(1, 'On the first')
    // Cycle 3's mission never went out, so it has no clock of its own.
    add(3, 'After the second')
    const dates = () => world.state(id)!.knowledge.map((k) => k.values.learned)
    const undate = async () => {
      store.withDb(id, (db) => db.exec(`UPDATE world_record SET data = json_remove(data, '$.learned'); PRAGMA user_version = ${schemaVersion() - 1}`))
      await Promise.resolve()
    }
    await undate()
    expect(dates()).toEqual([start, start, start])

    mission(1, '1968-03-01T06:00')
    mission(2, '1968-03-04T05:00')
    mission(3)
    store.withDb(id, (db) => db.exec("INSERT INTO intel_report (cycle, source, reliability, credibility, map, grid, subject, body, game_time, created_at) VALUES (0, 'x', 'B', '2', NULL, NULL, 's', 'b', '1968-02-28T06:00', '')"))
    await undate()
    expect(dates()).toEqual(['1968-02-28T06:00', '1968-03-01T06:00', '1968-03-04T05:00'])
  })
})

describe('the debrief when corrected results are pasted', () => {
  const dump = { what: 'cache', count: 1, grid: '0452 1873', how: 'demolition', note: 'The cache' }
  const guns = { ...dump, grid: '0500 1900', note: 'The guns' }
  const first = { killed: { counts: { confirmed: 3 } }, brought: { text: 'Two documents.' }, destroyed: { rows: [dump] } }
  const filled = fillIn({}, {}, first)

  it('changes what the app filled in, and takes out what the new results do not say', () => {
    expect(filled).toEqual({ answers: first, prefill: first })
    const second = { killed: { counts: { confirmed: 5 } }, destroyed: { rows: [guns] } }
    expect(fillIn(filled.answers, filled.prefill, second)).toEqual({ answers: second, prefill: second })
    expect(fillIn(filled.answers, filled.prefill, {})).toEqual({ answers: {}, prefill: {} })
  })

  it('keeps what the team gave: its own numbers, words, rows added, changed and removed', () => {
    const mine = {
      killed: { counts: { confirmed: 3, estimated: 4 } },
      brought: { text: 'Two documents and a map.' },
      destroyed: { rows: [{ ...dump, how: 'airStrike' }, { what: 'hut', grid: '0400 1800' }] },
      seen: { text: 'Men on the trail.' }
    }
    const second = { killed: { counts: { confirmed: 5 } }, brought: { text: 'One document.' }, destroyed: { rows: [dump, guns] } }
    expect(fillIn(mine, filled.prefill, second).answers).toEqual({
      ...mine,
      killed: { counts: { confirmed: 5, estimated: 4 } },
      destroyed: { rows: [...mine.destroyed.rows, guns] }
    })
    // One taken out by hand is not put back by results that still say it.
    expect(fillIn({ destroyed: { rows: [] } }, filled.prefill, { destroyed: { rows: [dump] } }).answers.destroyed?.rows).toBeUndefined()
  })

  it('never touches an answer that was there before the first results', () => {
    const mine = { killed: { counts: { confirmed: 9 } } }
    const once = fillIn(mine, {}, first)
    expect(once.answers.killed).toEqual(mine.killed)
    expect(fillIn(once.answers, once.prefill, { killed: { counts: { confirmed: 5 } } }).answers.killed).toEqual(mine.killed)
  })
})
