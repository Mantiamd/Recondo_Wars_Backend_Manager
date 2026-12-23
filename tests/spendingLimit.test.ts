import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getGuidance } from '../src/shared/guidance'
import { aiHarness, CALL_COST } from './aiHarness'

const RAID_ON = getGuidance('seal').missionTypes.find((t) => t.id === 'raid')!.targets![0]!.kind
const TURN = { assessment: 'They will come back.', standingPlan: 'Wait.', intents: [] }
const ADVANCE = { summary: 'Quiet.', changes: [] }

describe('the spending limit for a cycle', () => {
  let h: Awaited<ReturnType<typeof aiHarness>>
  beforeAll(async () => void (h = await aiHarness()))
  afterAll(() => h.dispose())

  it('counts what is paid for in the cycle, whichever cycle it is about', () => {
    const c = h.campaign({})
    const run = (cycle: number, billed: number | null) =>
      c.campaigns.withDb(c.id, (db) => db.prepare("INSERT INTO ai_run (at, cycle, billed_cycle, job, model, effort, status, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost, duration_ms, prompt, reply, summary, error) VALUES ('', ?, ?, 'evaluateResults', 'm', 'high', 'ok', 1, 1, 0, 0, 1, 1, '', '', '', '')").run(cycle, billed))
    c.campaigns.withDb(c.id, (db) => db.exec('UPDATE campaign SET cycle = 5'))
    // One team's results from cycle 3, evaluated while the campaign was in cycle 5; and one from before runs were billed.
    run(3, 5)
    run(5, null)
    run(4, 4)
    expect(c.service.view(c.id)).toMatchObject({ cycle: 5, cycleCost: 2, runs: [{ cycle: 4, billedCycle: 4 }, { cycle: 5, billedCycle: 5 }, { cycle: 3, billedCycle: 5 }] })
  })

  it('stops a job partway, and what was already paid for is not asked, or paid, again', async () => {
    const c = h.campaign({}, (job) => (job === 'opforTurn' ? TURN : ADVANCE))
    expect(c.service.setCycleLimit(c.id, CALL_COST / 2)).toMatchObject({ ok: true })
    expect(await c.service.advanceWorld(c.id)).toMatchObject({ ok: false, message: expect.stringContaining('spending limit') })
    expect(c.calls).toEqual(['opforTurn'])
    c.service.setCycleLimit(c.id, null)
    expect(await c.service.advanceWorld(c.id)).toMatchObject({ ok: true })
    expect(c.calls).toEqual(['opforTurn', 'advanceWorld'])
  })

  it('an enemy turn kept for other hours or other orders is decided afresh', async () => {
    let broken = true
    const c = h.campaign({}, (job) => {
      if (job === 'opforTurn') return TURN
      if (broken) throw new Error('overloaded')
      return ADVANCE
    })
    expect(await c.service.advanceWorld(c.id)).toMatchObject({ ok: false })
    expect(c.service.setEnemyOrders(c.id, 'Hold the river.')).toMatchObject({ ok: true })
    broken = false
    expect(await c.service.advanceWorld(c.id)).toMatchObject({ ok: true })
    expect(c.calls).toEqual(['opforTurn', 'advanceWorld', 'opforTurn', 'advanceWorld'])
  })

  it.each([
    ['within the limit', null, 2],
    ['past the limit', CALL_COST / 2, 1]
  ])('a plan that misses the target is planned once more only %s', async (_when, limit, calls) => {
    const c = h.campaign({}, () => ({ title: 'P', concept: 'c', startTime: '', forecast: [], instructions: [{ system: 'footPatrol', name: 'Patrol', grid: '05000600', targetGrid: '', faction: 'vc', tier: '', entityId: null, reason: 'r' }] }))
    const team = c.team('Alpha')
    c.missions.setWorkingTeam(c.id, team)
    c.item({ status: 'accepted', team, map: 'rtbf_tien_giang', grid: '05000600', missionType: 'raid', targetKind: RAID_ON, target: 'The target' })
    c.service.setCycleLimit(c.id, limit)
    expect(await c.service.draftMission(c.id)).toMatchObject({ ok: true })
    expect(c.calls).toEqual(Array(calls).fill('draftMission'))
  })
})
