import { describe, expect, it } from 'vitest'
import { AI_ENTITY_KINDS, checkProposal, evaluateResultsRequest, type ProposedChange } from '../src/shared/aiJobs'
import { advanceWorldRequest, findOpportunitiesRequest, opforTurnRequest, type WorldInput } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { responsibilityOf } from '../src/shared/autonomy'
import { getGuidance } from '../src/shared/guidance'
import { emptyMission } from '../src/shared/mission'
import { getProfile } from '../src/shared/profiles'
import { applyChange, defaultTheater, emptyWorldData, type Change, type WorldData } from '../src/shared/world'

// The enemy's goals (the user, 2026-12-04): a sentence with a count, written by the game master, moved by the AI only
// through its count, and never shown to the players.
const campaign = { name: 'Rhino', maps: ['rtbf_oscar_eight'], cycle: 1 }
const now = new Date('2026-11-20T12:00:00Z')
const blank: Omit<ProposedChange, 'action' | 'reason'> = { entityId: null, name: null, kind: null, areaId: null, grid: null, description: null, status: null, strength: null, number: null, resultId: null, side: null, belief: null, beliefStatus: null, source: null }

function world(): WorldData {
  const changes: Change[] = [
    { op: 'create', table: 'entity', values: { name: 'K-25 trail patrol', kind: 'force', side: 'opfor', theater: 1, map: 'rtbf_oscar_eight', grid: '10910805', status: 'active', strength: 'light' } },
    { op: 'create', table: 'entity', values: { name: 'Valley push', kind: 'goal', side: 'opfor', theater: 1, status: 'active', description: 'Move supplies down the valley route before the rains.', measure: 'loads delivered', number: 40, target: 120, byTime: '1968-05-01T06:00' } }
  ]
  return changes.reduce((data, change) => applyChange(data, campaign, change, { actor: 'human' }, now).data, defaultTheater(emptyWorldData(), campaign, now)!.data)
}
const input = (): WorldInput => ({ campaign: { name: 'Rhino', cycle: 1, gameTime: '1968-02-01T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, hours: 24, assets: startingCampaignAssets('nva'), state: world().state })
const SECRET = 'valley route before the rains'

describe('enemy goals', () => {
  it('are given to the enemy commander and the game master as goals with their counts, and to no one else', () => {
    const opfor = opforTurnRequest(input())
    const view = JSON.parse(opfor.user.replace(/^[^{]*/, ''))
    expect(view.yourGoals).toEqual([{ id: 2, goal: 'Move supplies down the valley route before the rains.', counting: 'loads delivered', soFar: 40, target: 120, by: '1968-05-01T06:00', status: 'active' }])
    expect(view.yourEntities.map((e: { name: string }) => e.name)).toEqual(['K-25 trail patrol'])
    expect(opfor.system).toContain('yourGoals')

    const gm = advanceWorldRequest(input(), { assessment: 'Push on.', intents: [] })
    expect(JSON.parse(gm.user.replace(/^[^{]*/, '')).world.enemyGoals).toHaveLength(1)
    expect(gm.system).toContain('enemyGoals')
    const results = evaluateResultsRequest({ campaign: { ...campaign, gameTime: '1968-02-01T06:00' }, mission: emptyMission(1, 'rtbf_oscar_eight'), state: world().state, results: [], debrief: { hours: 0, notes: '' } } as unknown as Parameters<typeof evaluateResultsRequest>[0])
    expect(results.user).toContain(SECRET)
    expect(results.system).toContain('enemyGoals')

    // The briefing staff work for the players: the goal is not theirs to know.
    const staff = findOpportunitiesRequest({ ...input(), guidance: getGuidance('sog'), briefer: getProfile('sog').briefer, reports: [], items: [], room: 1 })
    expect(staff.user).not.toContain(SECRET)
  })

  // That a goal never reaches a team board is checked with the board's other secrets (board.test.ts, SECRET GOAL).

  it('may only have their count moved, or be given up, by the AI; never made by it', () => {
    const data = world()
    const check = (proposed: Partial<ProposedChange> & Pick<ProposedChange, 'action'>) => checkProposal({ ...blank, reason: 'Because.', ...proposed }, data, campaign, 'rtbf_oscar_eight')
    expect(check({ action: 'update_entity', entityId: 2, number: 55 }).problem).toBeUndefined()
    expect(check({ action: 'update_entity', entityId: 2, status: 'withdrawn' }).problem).toBeUndefined()
    expect(check({ action: 'update_entity', entityId: 2, grid: '11000800' }).problem).toMatch(/enemy goal/)
    expect(check({ action: 'update_entity', entityId: 2, description: 'Something else.' }).problem).toMatch(/enemy goal/)
    expect(check({ action: 'add_entity', name: 'New goal', kind: 'goal' }).problem).toMatch(/never proposed/)
    expect(AI_ENTITY_KINDS).not.toContain('goal')
  })

  it('a count moving belongs to its own responsibility, so the game master can hold it', () => {
    expect(responsibilityOf({ job: 'advanceWorld', change: { op: 'update', table: 'entity', id: 2, values: { number: 55 } } }, world().state)).toBe('enemyGoals')
    expect(responsibilityOf({ job: 'evaluateResults', change: { op: 'update', table: 'entity', id: 2, values: { number: 30 } } }, world().state)).toBe('enemyGoals')
    expect(responsibilityOf({ job: 'advanceWorld', change: { op: 'update', table: 'entity', id: 1, values: { number: 5 } } }, world().state)).toBe('enemyRoutine')
  })
})
