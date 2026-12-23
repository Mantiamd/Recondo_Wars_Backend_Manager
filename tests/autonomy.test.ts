import { describe, expect, it } from 'vitest'
import { costSummary, type AiJob, type Proposal, type ProposalChange } from '../src/shared/aiJobs'
import { cleanAutonomy, DEFAULT_AUTONOMY, isHeld, RESPONSIBILITIES, responsibilityOf } from '../src/shared/autonomy'
import { applyChange, defaultTheater, emptyWorldData, scopeToTheater, theaterOfMap, type Change, type WorldData } from '../src/shared/world'

const campaign = { name: 'Two wars', maps: ['rtbf_oscar_eight', 'rtbf_tien_giang'], cycle: 0 }
const now = new Date(0)

function world(changes: Change[]): WorldData {
  let data = defaultTheater(emptyWorldData(), campaign, now)!.data
  for (const change of changes) data = applyChange(data, campaign, change, { actor: 'human' }, now).data
  return data
}

describe('who decides what', () => {
  const { state } = world([{ op: 'create', table: 'entity', values: { name: 'K-25', kind: 'force', side: 'opfor', theater: 1, status: 'active', strength: 'light' } }])
  const of = (job: AiJob, change: ProposalChange) => responsibilityOf({ job, change } as Pick<Proposal, 'job' | 'change'>, state)

  it('files a proposal by what it would change, not by what the model says of it', () => {
    expect(of('findOpportunities', { op: 'report', report: {} as never })).toBe('intel')
    expect(of('findOpportunities', { op: 'lead', item: {} as never })).toBe('intel')
    expect(of('setupCampaign', { op: 'create', table: 'area', values: { name: 'Valley' } })).toBe('setup')
    expect(of('setupCampaign', { op: 'create', table: 'entity', values: { kind: 'camp', side: 'opfor' } })).toBe('setup')
    expect(of('writeBackstory', { op: 'create', table: 'entity', values: { kind: 'character', side: 'opfor' } })).toBe('characters')
    expect(of('evaluateResults', { op: 'update', table: 'entity', id: 1, values: { status: 'destroyed' } })).toBe('results')
    expect(of('evaluateResults', { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'x' } })).toBe('results')
    // What the enemy comes to believe is its own responsibility, whichever job proposed it.
    expect(of('evaluateResults', { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'x' } })).toBe('enemyLearns')
    expect(of('advanceWorld', { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'x' } })).toBe('enemyLearns')
  })

  it('tells the enemy’s routine from a reinforcement or a new site by the change itself', () => {
    expect(of('advanceWorld', { op: 'update', table: 'entity', id: 1, values: { grid: '10000900' } })).toBe('enemyRoutine')
    expect(of('advanceWorld', { op: 'update', table: 'entity', id: 1, values: { status: 'withdrawn' } })).toBe('enemyRoutine')
    expect(of('advanceWorld', { op: 'update', table: 'entity', id: 1, values: { strength: 'none' } })).toBe('enemyRoutine')
    expect(of('advanceWorld', { op: 'update', table: 'entity', id: 1, values: { strength: 'light' } })).toBe('enemyRoutine')
    expect(of('advanceWorld', { op: 'update', table: 'entity', id: 1, values: { strength: 'moderate' } })).toBe('enemyMajor')
    expect(of('advanceWorld', { op: 'create', table: 'entity', values: { kind: 'camp', side: 'opfor' } })).toBe('enemyMajor')
  })

  it('applies everything on its own unless told to hold it', () => {
    expect(Object.values(DEFAULT_AUTONOMY).every((m) => m === 'auto')).toBe(true)
    expect(Object.keys(DEFAULT_AUTONOMY)).toEqual(RESPONSIBILITIES.map((r) => r.id))
    expect(cleanAutonomy(undefined)).toEqual(DEFAULT_AUTONOMY)
    expect(cleanAutonomy({ enemyMajor: 'hold', intel: 'nonsense', other: 'hold' })).toEqual({ ...DEFAULT_AUTONOMY, enemyMajor: 'hold' })
    const move = { job: 'advanceWorld', change: { op: 'update', table: 'entity', id: 1, values: { grid: '10000900' } } } as Pick<Proposal, 'job' | 'change'>
    const grow = { job: 'advanceWorld', change: { op: 'update', table: 'entity', id: 1, values: { strength: 'heavy' } } } as Pick<Proposal, 'job' | 'change'>
    const autonomy = cleanAutonomy({ enemyMajor: 'hold' })
    expect(isHeld(move, state, autonomy)).toBe(false)
    expect(isHeld(grow, state, autonomy)).toBe(true)
    expect(isHeld(grow, state, DEFAULT_AUTONOMY)).toBe(false)
  })
})

describe('what the AI has cost', () => {
  it('adds the runs up by cycle and by job, and says what a usual cycle costs', () => {
    const runs = [
      { billedCycle: 0, job: 'setupCampaign' as const, cost: 0.4 },
      { billedCycle: 1, job: 'draftMission' as const, cost: 0.2 },
      { billedCycle: 1, job: 'writeOpord' as const, cost: 0.1 },
      { billedCycle: 2, job: 'draftMission' as const, cost: 0.3 },
      { billedCycle: 3, job: 'opforTurn' as const, cost: 0 }
    ]
    expect(costSummary(runs)).toEqual({
      total: 1,
      calls: 5,
      // Three cycles spent something; the one that cost nothing does not bring the average down.
      perCycle: 0.3333,
      byCycle: [{ cycle: 3, cost: 0, calls: 1 }, { cycle: 2, cost: 0.3, calls: 1 }, { cycle: 1, cost: 0.3, calls: 2 }, { cycle: 0, cost: 0.4, calls: 1 }],
      byJob: [{ job: 'draftMission', cost: 0.5, calls: 2 }, { job: 'setupCampaign', cost: 0.4, calls: 1 }, { job: 'writeOpord', cost: 0.1, calls: 1 }, { job: 'opforTurn', cost: 0, calls: 1 }]
    })
    expect(costSummary([])).toEqual({ total: 0, calls: 0, perCycle: 0, byCycle: [], byJob: [] })
  })
})

describe('a theater as the scope of a job', () => {
  const two = world([
    { op: 'update', table: 'theater', id: 1, values: { name: 'Laos', maps: ['rtbf_oscar_eight'] } },
    { op: 'create', table: 'theater', values: { name: 'Delta', status: 'active', maps: ['rtbf_tien_giang'] } },
    { op: 'create', table: 'area', values: { name: 'Valley', theater: 1, map: 'rtbf_oscar_eight' } },
    { op: 'create', table: 'area', values: { name: 'Canal', theater: 2, map: 'rtbf_tien_giang' } },
    { op: 'create', table: 'entity', values: { name: 'Way station', kind: 'camp', side: 'opfor', theater: 1, status: 'active' } },
    { op: 'create', table: 'entity', values: { name: 'Tax post', kind: 'camp', side: 'opfor', theater: 2, status: 'active' } },
    { op: 'create', table: 'team', values: { name: 'RT Python', status: 'active' } },
    { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'about the way station', status: 'reported', subject: 1 } },
    { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'about the tax post', status: 'reported', subject: 2 } },
    { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'seen on the canal', status: 'reported', grid: '0100 0200', map: 'rtbf_tien_giang' } },
    { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'the Americans use helicopters', status: 'reported' } }
  ]).state

  it('finds a map’s theater', () => {
    expect(theaterOfMap(two, 'RTBF_Tien_Giang')?.values.name).toBe('Delta')
    expect(theaterOfMap(two, 'altis')).toBeUndefined()
  })

  it('keeps a theater’s own areas, entities and beliefs, and the unit whole', () => {
    const laos = scopeToTheater(two, 1)
    expect(laos.area.map((a) => a.values.name)).toEqual(['Valley'])
    expect(laos.entity.map((e) => e.values.name)).toEqual(['Way station'])
    // Beliefs about its own entities, and ones that belong to no place; not the other theater's.
    expect(laos.knowledge.map((k) => k.values.belief)).toEqual(['about the way station', 'the Americans use helicopters'])
    expect(laos.team).toBe(two.team)
    expect(scopeToTheater(two, 2).knowledge.map((k) => k.values.belief)).toEqual(['about the tax post', 'seen on the canal', 'the Americans use helicopters'])
  })

  it('never narrows a campaign with one theater, or a map in none', () => {
    const one = world([{ op: 'create', table: 'entity', values: { name: 'Camp', kind: 'camp', side: 'opfor', theater: 1, status: 'active' } }]).state
    expect(scopeToTheater(one, 1)).toBe(one)
    expect(scopeToTheater(two, undefined)).toBe(two)
    expect(scopeToTheater(two, 99)).toBe(two)
  })
})
