import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { EndingService } from '../src/main/ending'
import { getGuidance } from '../src/shared/guidance'
import { countAnswered } from '../src/shared/debrief'
import { newInstruction } from '../src/shared/mission'
import { cleanVerdict, enemyOutcome, suggestedVerdict, VERDICT_MAX } from '../src/shared/outcome'
import { objectiveCandidates } from '../src/shared/objective'
import { aiHarness } from './aiHarness'
import { worldOf } from './screenHarness'

vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }))

// How an ended campaign came out (docs/CAMPAIGN_ENDING_PROPOSAL.md section 5, build step 2).

const MAP = 'rtbf_tien_giang'
let h: Awaited<ReturnType<typeof aiHarness>>
beforeAll(async () => {
  h = await aiHarness()
})
afterAll(() => h.dispose())

const human = { actor: 'human' as const }
const camp = (over: Record<string, unknown> = {}) => ({ name: 'SECRET CAMP', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '0310 0410', status: 'active', ...over })
const goal = (over: Record<string, unknown> = {}) => ({ name: 'Push', kind: 'goal', side: 'opfor', theater: 1, status: 'active', description: 'SECRET GOAL', measure: 'loads delivered', number: 9, target: 12, ...over })

function start() {
  const r = h.campaign({})
  const team = r.team('Alfa Squad')
  const miller = r.person('Miller', team)
  const ruiz = r.person('Ruiz', team)
  r.world.apply(r.id, { op: 'create', table: 'entity', values: camp() }, human)
  r.missions.setWorkingTeam(r.id, team)
  const gm = { on: true }
  const ending = new EndingService(r.campaigns, r.missions, r.service, r.world, { isGm: () => gm.on, waiting: () => 0, collect: async () => undefined, site: () => 'none' })
  // One mission out and home: a target, a day's results (none when undefined) and the debrief.
  const play = (results: ((id: string) => string) | undefined, debrief: Record<string, unknown> = {}) => {
    const mission = r.missions.view(r.id)!.mission
    const task = { ...newInstruction('destroy', mission, r.campaigns.assets(r.id)!, 'vc', 'localForce')!, label: 'The bunker', grid: '0460 0880' }
    expect(r.missions.saveDraft(r.id, { ...mission, missionType: 'raid', instructions: [task] })).toMatchObject({ ok: true })
    expect(r.missions.issue(r.id)).toMatchObject({ ok: true })
    if (results) expect(r.missions.acceptExport(r.id, `[["header",[["type","export"],["campaignId","${r.id}"],["map","${MAP}"],["cycle",${mission.cycle}],["formatVersion",1]]],["results",[${results(task.id)}]]]`)).toMatchObject({ ok: true })
    expect(r.missions.close(r.id, { notes: '', hours: 24, people: [], entities: [], ...debrief })).toMatchObject({ ok: true })
  }
  return { ...r, miller, ruiz, gm, ending, play }
}
const destroyed = (id: string) => `["${id}",[["type","destroy"],["status","destroyed"],["progress",[1,1]],["grid","04600880"],["kia",3],["civiliansKilled",1]]]`

describe('the players’ half', () => {
  it('counts what the record holds', async () => {
    const r = start()
    expect(r.ending.outcome(r.id)).toBeUndefined()
    r.play(destroyed, { people: [{ id: r.miller, status: 'KIA', left: { grid: '0460 0880' } }, { id: r.ruiz, status: 'wounded' }], answers: { prisoners: { counts: { brought: 2 } } } })
    // Closed with no results: its task was given and not done.
    r.play(undefined)
    expect(await r.ending.end(r.id, false)).toMatchObject({ ok: true })
    expect(r.ending.outcome(r.id)!.players).toEqual({
      missions: 2,
      tasks: { given: 2, done: 1 },
      days: 2,
      nights: 0,
      enemyKilled: 3,
      prisoners: 2,
      civiliansKilled: 1,
      wounded: 1,
      killed: 1,
      missing: [],
      fallen: [{ name: 'Miller', home: false }]
    })
  })

  it('counts a target judged at the close of a mission with no results, once', async () => {
    const r = start()
    r.play(undefined)
    r.campaigns.withDb(r.id, (db) => {
      const day = JSON.parse((db.prepare('SELECT data FROM mission').get() as { data: string }).data) as Record<string, unknown>
      const own = { name: 'The bunker', grid: '04600880' }
      const line = { task: 'Destroy it', ...own, outcome: 'done', outcomeText: 'Done' }
      db.prepare('UPDATE mission SET data = ?').run(JSON.stringify({ ...day, judged: [{ ...line, replaces: own }, { ...line, name: 'A prisoner', outcome: 'notDone' }] }))
    })
    await r.ending.end(r.id, false)
    expect(r.ending.outcome(r.id)!.players.tasks).toEqual({ given: 2, done: 1 })
  })

  it('changes when a past result is corrected', async () => {
    const r = start()
    r.play(destroyed, { people: [{ id: r.ruiz, status: 'wounded' }] })
    await r.ending.end(r.id, false)
    expect(r.ending.outcome(r.id)!.players.wounded).toBe(1)
    const event = r.world.events(r.id).find((e) => e.table === 'person' && e.kind === 'update' && e.after?.status === 'wounded')!
    expect(r.world.correct(r.id, event.id, { actor: 'human', reason: 'It was a graze.' })).toMatchObject({ ok: true })
    expect(r.ending.outcome(r.id)!.players.wounded).toBe(0)
  })

  it('gives a mission of two days once, and its night', async () => {
    const r = start()
    r.play(destroyed)
    r.campaigns.withDb(r.id, (db) => {
      const { data } = db.prepare('SELECT data FROM mission').get() as { data: string }
      const day = JSON.parse(data) as Record<string, unknown>
      db.prepare('UPDATE mission SET data = ?').run(JSON.stringify({ ...day, ron: true }))
      db.prepare("INSERT INTO mission (cycle, status, data, created_at, updated_at) VALUES (2, 'closed', ?, '', '')").run(JSON.stringify({ ...day, cycle: 2, day: 2, firstCycle: day.cycle }))
    })
    await r.ending.end(r.id, false)
    expect(r.ending.outcome(r.id)!.players).toMatchObject({ missions: 1, days: 2, nights: 1, tasks: { given: 1, done: 1 }, enemyKilled: 3 })
  })

  it('says the objective was met, or not, in the players’ words', async () => {
    for (const met of [true, false]) {
      const r = start()
      const target = objectiveCandidates(r.world.state(r.id)!, [{ missionType: 'raid', targetKind: 'site' }])[0]!
      expect(r.missions.setObjective(r.id, { on: true, objective: { entity: target.id, words: 'Destroy the camp near 0310 0410.', finish: { missionType: 'raid', targetKind: 'site' } } })).toMatchObject({ ok: true })
      for (const result of met ? ['yield', 'fixed', 'finished'] : ['yield']) expect(r.missions.countByHand(r.id, { result, note: 'Seen.' })).toEqual({ ok: true })
      await r.ending.end(r.id, false)
      const { objective } = r.ending.outcome(r.id)!.players
      expect(objective).toMatchObject({ met })
      expect(objective!.words).not.toContain('0310 0410')
    }
  })

  it('reads a count back from a kept debrief', () => {
    const answer = (text: string) => [{ id: 'prisoners', section: 'Results', question: 'q', answer: text }]
    expect(getGuidance('seal')).toBeDefined()
    expect(countAnswered(answer('Prisoners brought back: 12. One of them talked.'), 'prisoners', 'brought')).toBe(12)
    expect(countAnswered(answer('None that lived.'), 'prisoners', 'brought')).toBe(0)
    expect(countAnswered(undefined, 'prisoners', 'brought')).toBe(0)
  })
})

describe('the enemy’s half and the verdict', () => {
  it('give the goals and how everything stood', () => {
    const { state } = worldOf({
      entity: [
        goal(),
        goal({ number: 12 }),
        goal({ target: undefined }),
        camp({ name: 'B', status: 'destroyed' }),
        camp({ name: 'A', status: 'damaged' }),
        camp({ name: 'C', kind: 'force', status: 'withdrawn' }),
        camp({ name: 'Wreck', kind: 'wreck' }),
        camp({ name: 'Ours', side: 'blufor' })
      ] as never
    })
    const enemy = enemyOutcome(state)
    expect(enemy.goals.map((g) => g.reached)).toEqual([false, true, undefined])
    expect(enemy.goals[0]).toMatchObject({ goal: 'SECRET GOAL', counting: 'loads delivered', soFar: 9, target: 12 })
    expect(enemy.places.map((p) => [p.name, p.stood])).toEqual([['A', 'standing'], ['C', 'withdrawn'], ['B', 'destroyed']])
    expect(enemy.places[0]!.damaged).toBe(true)
    expect(enemy.counts).toEqual({ standing: 1, destroyed: 1, withdrawn: 1 })
  })

  it('suggest one of four, or none', () => {
    const [no, yes, unknown] = [{ reached: false }, { reached: true }, {}]
    expect(suggestedVerdict(true, [no])).toBe('Mission accomplished')
    expect(suggestedVerdict(true, [no, yes])).toBe('Won, at a price')
    expect(suggestedVerdict(false, [no, unknown])).toBe('Unfinished business')
    expect(suggestedVerdict(false, [yes])).toBe('The enemy’s campaign')
    expect(suggestedVerdict(undefined, [yes])).toBeUndefined()
    expect(suggestedVerdict(true, [])).toBeUndefined()
    expect(suggestedVerdict(true, [unknown])).toBeUndefined()
    expect(cleanVerdict(' Won,\n at a  price ')).toBe('Won, at a price')
    expect(cleanVerdict('x'.repeat(500))).toHaveLength(VERDICT_MAX)
    expect(cleanVerdict(7)).toBeUndefined()
  })

  it('leave the main process in Dev mode only', async () => {
    const r = start()
    r.world.apply(r.id, { op: 'create', table: 'entity', values: goal() }, human)
    expect(r.ending.setVerdict(r.id, 'Early')).toMatchObject({ ok: false })
    await r.ending.end(r.id, false)
    expect(r.ending.setVerdict(r.id, ' SECRET VERDICT ')).toEqual({ ok: true })
    expect(JSON.stringify(r.ending.outcome(r.id))).toMatch(/SECRET CAMP.*SECRET VERDICT|SECRET VERDICT.*SECRET CAMP/)
    r.gm.on = false
    const players = r.ending.outcome(r.id)!
    expect(Object.keys(players)).toEqual(['players'])
    expect(JSON.stringify(players)).not.toMatch(/SECRET/)
    expect(r.ending.setVerdict(r.id, 'Mine')).toMatchObject({ ok: false, message: expect.stringContaining('Dev mode') })
    expect(JSON.stringify(r.missions.view(r.id))).not.toContain('SECRET VERDICT')
    r.gm.on = true
    // Reopening drops it, and it is asked for afresh.
    expect(r.ending.reopen(r.id, {})).toMatchObject({ ok: true })
    expect(r.ending.outcome(r.id)).toBeUndefined()
    await r.ending.end(r.id, false)
    expect(r.ending.outcome(r.id)!.gm!.verdict).toBe('')
    expect(r.ending.setVerdict(r.id, 'Again')).toEqual({ ok: true })
    expect(r.ending.setVerdict(r.id, '')).toEqual({ ok: true })
    expect(r.ending.outcome(r.id)!.gm!.verdict).toBe('')
  })
})
