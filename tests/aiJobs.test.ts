import { BriefingStore } from '../src/main/storage/briefingStore'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AiCall, AiProvider, AiReply } from '../src/main/ai/provider'
import { AiService } from '../src/main/aiService'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { DEFAULT_AI_SETTINGS, type AiSettings } from '../src/shared/ai'
import { checkProposal, cleanCycleLimit, estimateCost, formatCost, readEvaluation, type ProposedChange } from '../src/shared/aiJobs'
import { newInstruction } from '../src/shared/mission'
import { applyChange, defaultTheater, emptyWorldData, type WorldData } from '../src/shared/world'

const blank: Omit<ProposedChange, 'action' | 'reason'> = {
  entityId: null,
  name: null,
  kind: null,
  areaId: null,
  grid: null,
  description: null,
  status: null,
  strength: null,
  number: null,
  resultId: null,
  side: null,
  belief: null,
  beliefStatus: null,
  source: null
}

describe('cost', () => {
  it('is estimated from list prices per million tokens', () => {
    const usage = { inputTokens: 10_000, outputTokens: 2_000, cacheReadTokens: 0, cacheWriteTokens: 0 }
    expect(estimateCost('claude-opus-5-5', usage)).toBe(0.08)
    expect(estimateCost('claude-fable-5-2', usage)).toBe(0.16)
    expect(estimateCost('claude-opus-5-5', { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 })).toBe(5.2)
    expect(formatCost(0.004)).toBe('<$0.01')
    expect(formatCost(1.234)).toBe('$1.23')
    expect(formatCost(0)).toBe('$0.00')
  })

  it('takes a limit in dollars, or none', () => {
    expect(cleanCycleLimit(2.505)).toBe(2.51)
    expect(cleanCycleLimit(null)).toBeNull()
    expect(cleanCycleLimit('')).toBeNull()
    expect(cleanCycleLimit(0)).toBeUndefined()
    expect(cleanCycleLimit(-1)).toBeUndefined()
    expect(cleanCycleLimit('5')).toBeUndefined()
  })
})

describe('checking what the model proposes', () => {
  const campaign = { name: 'Test', maps: ['rtbf_oscar_eight'], cycle: 1 }
  const now = new Date('2026-11-20T12:00:00Z')
  let data: WorldData
  beforeEach(() => {
    data = defaultTheater(emptyWorldData(), campaign, now)!.data
    const add = (values: Record<string, unknown>) => (data = applyChange(data, campaign, { op: 'create', table: 'entity', values }, { actor: 'human' }, now).data)
    add({ name: 'Trail patrol', kind: 'force', side: 'opfor', theater: 1, status: 'active', strength: 'light' })
    add({ name: 'Old cache', kind: 'cache', side: 'opfor', theater: 1, status: 'destroyed' })
    add({ name: 'FOB 1', kind: 'base', side: 'blufor', theater: 1, status: 'active' })
  })
  const check = (proposed: Partial<ProposedChange> & Pick<ProposedChange, 'action'>) => checkProposal({ ...blank, reason: 'Because.', ...proposed }, data, campaign, 'rtbf_oscar_eight')

  it('turns a sound proposal into a change, with a line saying what it would do', () => {
    expect(check({ action: 'update_entity', entityId: 1, status: 'damaged', number: 3 })).toEqual({
      change: { op: 'update', table: 'entity', id: 1, values: { status: 'damaged', number: 3 } },
      summary: 'World entity "Trail patrol": status active → damaged; rough number none → 3.',
      reason: 'Because.'
    })
    expect(check({ action: 'add_belief', side: 'opfor', belief: 'Americans are on the trail.', beliefStatus: 'reported', source: 'patrol report', entityId: 1 })).toMatchObject({
      change: { op: 'create', table: 'knowledge', values: { side: 'opfor', subject: 1, status: 'reported' } },
      summary: 'Added belief "Americans are on the trail.".'
    })
    // A new entity is always the enemy's, on the mission's map, in the campaign's theater.
    expect(check({ action: 'add_entity', name: 'Bunker', kind: 'installation', grid: '10890805', strength: 'light' }).change).toMatchObject({
      op: 'create',
      values: { name: 'Bunker', side: 'opfor', theater: 1, map: 'rtbf_oscar_eight', grid: '10890805', status: 'active' }
    })
    // An entity met as one of the mission's results remembers that result's ID; an unknown ID is dropped.
    const met = (resultId: string) => checkProposal({ ...blank, reason: 'r', action: 'add_entity', name: 'Patrol', kind: 'force', resultId }, data, campaign, 'rtbf_oscar_eight', ['footPatrol_1_1'])
    expect(met('footPatrol_1_1').change).toMatchObject({ values: { instructionId: 'footPatrol_1_1' } })
    expect((met('made_up').change as { values: Record<string, unknown> }).values.instructionId).toBeUndefined()
  })

  it('marks what the app will not apply, and says why', () => {
    expect(check({ action: 'update_entity', entityId: 99, status: 'damaged' }).problem).toBe('It names a world entity that does not exist.')
    expect(check({ action: 'update_entity', entityId: 3, status: 'destroyed' }).problem).toBe('It would change something of your own side, which only you do, in the debrief.')
    expect(check({ action: 'update_entity', entityId: 2, status: 'active' }).problem).toBe('It would bring back something that was destroyed.')
    expect(check({ action: 'update_entity', entityId: 1 }).problem).toBe('It changes nothing.')
    expect(check({ action: 'update_entity', entityId: 1, strength: 'enormous' }).problem).toBe('Strength must be one of: none, light, moderate, heavy.')
    expect(check({ action: 'add_belief', side: 'opfor' }).problem).toBe('Belief is needed.')
    expect(check({ action: 'add_entity', name: 'Bunker', kind: 'installation', grid: '12' }).problem).toBe('Grid must be an 8-digit grid, such as 0452 1873.')
    expect(check({ action: 'launch_missiles' as never }).problem).toBe('The app does not know this kind of change.')
  })

  it('reads only an answer of the shape asked for', () => {
    expect(readEvaluation('{"summary":"Quiet.","changes":[]}')).toEqual({ summary: 'Quiet.', changes: [] })
    expect(readEvaluation('Sure! Here is the JSON')).toBeUndefined()
    expect(readEvaluation('{"summary":"x"}')).toBeUndefined()
    expect(readEvaluation('{"summary":"x","changes":[{"action":"update_entity"}]}')).toBeUndefined()
  })
})

// The reply a model gave for the first real cycle: a patrol that spotted the team and lost a man.
const RECORDED = JSON.stringify({
  summary: 'The trail patrol met the team within a minute of insertion and lost one man in the exchange. The survivors withdrew along the trail.',
  changes: [
    { ...blank, action: 'update_entity', entityId: 1, status: 'damaged', number: 3, reason: 'footPatrol_1_1 reports kia 1 from a group of 4.' },
    { ...blank, action: 'add_belief', entityId: null, side: 'opfor', belief: 'An American team was on the trail near grid 1089 0805 at about 0901.', beliefStatus: 'reported', source: 'patrol report', reason: 'footPatrol_1_1 detected the players at 10890805 and three of its men survived to report.' },
    { ...blank, action: 'update_entity', entityId: 42, status: 'destroyed', reason: 'A guess.' }
  ]
})

describe('the AI service', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let missions: MissionService
  let maps: MapStore
  let id: string
  let settings: AiSettings
  let key: string | undefined
  let calls: AiCall[]
  let answer: () => Promise<AiReply>
  let service: AiService
  const usage = { inputTokens: 3000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 }
  const reply = (text: string, extra: Partial<AiReply> = {}): AiReply => ({ text, model: 'claude-opus-5-5', usage, refused: false, toolCalls: [], ...extra })
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 20, 12, minute))

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-ai-'))
    const folder = join(dir, 'Recon.rtbf_oscar_eight')
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    maps = new MapStore(join(dir, 'maps'))
    missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Rhino', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] }).id

    // One cycle played by hand: a patrol that stands for a world entity, issued, with its export pasted.
    world.apply(id, { op: 'create', table: 'entity', values: { name: 'Trail patrol', kind: 'force', side: 'opfor', theater: 1, status: 'active', strength: 'light', number: 4 } }, { actor: 'human' })
    const mission = missions.view(id)!.mission
    mission.instructions.push({ ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'nva')!, grid: '1091 0805', entity: 1, label: 'Trail patrol' })
    missions.saveDraft(id, mission)
    missions.setFolder(id, 'rtbf_oscar_eight', folder)
    missions.issue(id, at(1))
    const pasted = missions.acceptExport(
      id,
      `[["header",[["type","export"],["campaignId","${id}"],["map","rtbf_oscar_eight"],["cycle",1],["formatVersion",1]]],["results",[["footPatrol_1_1",[["type","footPatrol"],["spawnCount",1],["detected",true],["kia",1],["enemyKilled",0],["contacts",[[["kind","detected"],["clock","09:01"],["seconds",62],["grid","10890805"]]]],["groupSize",4]]]]]]`,
      at(2)
    )
    expect(pasted.ok).toBe(true)

    settings = { ...DEFAULT_AI_SETTINGS, enabled: true }
    key = 'sk-ant-test-0000000000000000'
    calls = []
    answer = async () => reply(RECORDED)
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call) => {
        calls.push(call)
        return answer()
      }
    }
    service = new AiService(campaigns, world, missions, { settings: () => settings, key: () => key, provider: () => provider, describeError: (e) => `Could not reach the model: ${(e as Error).message}` }, maps)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('does nothing unless AI is on and a key is saved', async () => {
    settings = { ...settings, enabled: false }
    expect(await service.evaluateResults(id)).toEqual({ ok: false, message: 'AI is switched off. Turn it on under Settings.' })
    settings = { ...settings, enabled: true }
    key = undefined
    expect(await service.evaluateResults(id)).toEqual({ ok: false, message: 'No API key is saved. Add one under Settings.' })
    expect(service.view(id)).toMatchObject({ ready: false, runs: [] })
    expect(calls).toEqual([])
  })

  it('gives the model the mission, the results and the world, and never the key', async () => {
    await service.evaluateResults(id, at(3))
    const { request, model, effort } = calls[0]!
    expect([model, effort]).toEqual(['claude-opus-5-5', 'medium'])
    expect(request.user).toContain('"id": "footPatrol_1_1"')
    expect(request.user).toContain('"kia": "1"')
    expect(request.user).toContain('"name": "Trail patrol"')
    expect(request.system).toContain('never how hard anything is to fight')
    expect(request.user).toContain('"debriefNotesFromTheUser"')
    const line = service.view(id)!.runs[0]!
    expect(line).not.toHaveProperty('prompt')
    const run = service.run(id, line.id)!
    expect(run.prompt).toContain('Evaluate the results of the mission for cycle 1.')
    expect(JSON.stringify(service.view(id))).not.toContain('sk-ant-test')
  })

  it('holds every proposal for a decision and changes nothing until one is approved', async () => {
    const result = await service.evaluateResults(id, at(3))
    expect(result).toMatchObject({ ok: true, message: 'The AI proposed 3 changes. They are waiting under Approvals.', cycleCost: 0.022 })
    const view = service.view(id)!
    expect(view.runs).toMatchObject([{ job: 'evaluateResults', status: 'ok', cost: 0.022, cycle: 1, summary: expect.stringContaining('lost one man') }])
    expect(view.proposals.map((p) => [p.status, p.problem])).toEqual([
      ['pending', ''],
      ['pending', ''],
      ['pending', 'It names a world entity that does not exist.']
    ])
    expect(world.state(id)!.entity[0]!.values).toMatchObject({ status: 'active', number: 4 })
    expect(world.state(id)!.knowledge).toEqual([])
    expect(world.events(id).at(-1)).toMatchObject({ kind: 'note', actor: 'llm', summary: expect.stringContaining('proposed 3 changes') })
  })

  it('applies an approved change through the change service, recorded as the AI’s with its reason', async () => {
    await service.evaluateResults(id, at(3))
    expect(service.decide(id, 1, true, '', at(4))).toMatchObject({ ok: true })
    expect(world.state(id)!.entity[0]!.values).toMatchObject({ status: 'damaged', number: 3 })
    const event = world.events(id).at(-1)!
    expect(event).toMatchObject({ actor: 'llm', kind: 'update', reason: 'footPatrol_1_1 reports kia 1 from a group of 4.' })
    expect(service.view(id)!.proposals[0]).toMatchObject({ status: 'approved', eventId: event.id })
    // Like any change, it can be corrected afterwards.
    expect(world.correct(id, event.id, { actor: 'human', reason: 'He was only wounded.' })).toMatchObject({ ok: true })
    expect(world.state(id)!.entity[0]!.values.number).toBe(4)
  })

  it('rejects with a note, refuses what cannot be applied, and decides each proposal once', async () => {
    await service.evaluateResults(id, at(3))
    expect(service.decide(id, 2, false, 'They had no radio.')).toMatchObject({ ok: true })
    expect(service.view(id)!.proposals[1]).toMatchObject({ status: 'rejected', note: 'They had no radio.' })
    expect(world.state(id)!.knowledge).toEqual([])
    expect(service.decide(id, 2, true, '')).toEqual({ ok: false, message: 'That proposal has already been decided.' })
    expect(service.decide(id, 3, true, '')).toEqual({ ok: false, message: 'This proposal cannot be applied: It names a world entity that does not exist.' })
    expect(service.decide(id, 99, true, '')).toEqual({ ok: false, message: 'That proposal was not found.' })
  })

  it('approves everything that can be applied in one step', async () => {
    await service.evaluateResults(id, at(3))
    expect(service.approveAll(id, at(4))).toMatchObject({ ok: true })
    expect(service.view(id)!.proposals.map((p) => p.status)).toEqual(['approved', 'approved', 'pending'])
    expect(world.state(id)!.knowledge).toMatchObject([{ values: { side: 'opfor', status: 'reported', source: 'patrol report' } }])
  })

  it('hears from the enablers, and knows a day in the field from a mission’s end', async () => {
    new BriefingStore(campaigns).addReport(id, { cycle: 1, source: 'covey-relay', reliability: 'B', credibility: 2, subject: 'RT in contact', body: 'Team reports contact, breaking east.', createdAt: at(2).toISOString() })
    new BriefingStore(campaigns).addReport(id, { cycle: 1, source: 'rdf', reliability: 'C', credibility: 3, subject: 'Not an enabler', body: 'x', createdAt: at(2).toISOString() })
    await service.evaluateResults(id, at(3))
    const { request } = calls[0]!
    expect(request.user).toContain('"reportsFromEnablers"')
    expect(request.user).toContain('"source": "Covey (FAC) radio relay"')
    expect(request.user).toContain('Team reports contact, breaking east.')
    expect(request.user).not.toContain('Not an enabler')
    expect(request.user).not.toContain('theTeamRemainsInTheField')
    expect(request.system).toContain('do not treat tasks not yet done as failed')
  })

  it('settles everything when running straight through: applies what it can and sets the rest aside', async () => {
    await service.evaluateResults(id, at(3))
    expect(service.settle(id, at(4))).toMatchObject({ ok: true, message: '2 applied, 1 set aside.' })
    const proposals = service.view(id)!.proposals
    expect(proposals.map((p) => p.status)).toEqual(['approved', 'approved', 'rejected'])
    expect(proposals[0]!.note).toBe('Applied without review (running straight through).')
    expect(proposals[2]!.note).toBe('Set aside without review: It names a world entity that does not exist.')
    // Applied the same way an approval is: through the change service, as the AI's, and open to correction.
    expect(world.state(id)!.entity[0]!.values).toMatchObject({ status: 'damaged', number: 3 })
    expect(world.events(id).filter((e) => e.actor === 'llm' && e.kind === 'update')).toHaveLength(1)
    // Nothing is left waiting, so the next job can start.
    expect(service.settle(id, at(5))).toMatchObject({ ok: true, message: '0 applied.' })
  })

  it('will not ask again while proposals for the cycle are waiting', async () => {
    await service.evaluateResults(id, at(3))
    expect(await service.evaluateResults(id, at(4))).toEqual({ ok: false, message: 'Decide the 3 proposals already waiting for this cycle before asking again.' })
    expect(calls).toHaveLength(1)
  })

  it('stops calling the model once the cycle has spent its limit', async () => {
    expect(service.setCycleLimit(id, 0.02)).toMatchObject({ ok: true, cycleLimit: 0.02 })
    answer = async () => reply('{"summary":"Nothing changed.","changes":[]}')
    expect(await service.evaluateResults(id, at(3))).toMatchObject({ ok: true, message: 'The AI found nothing to change.' })
    expect(await service.evaluateResults(id, at(4))).toEqual({
      ok: false,
      message: 'This cycle has reached its spending limit ($0.02 of $0.02). Raise the limit to run the AI again.'
    })
    expect(calls).toHaveLength(1)
    expect(service.setCycleLimit(id, null)).toMatchObject({ ok: true, cycleLimit: null })
    expect(await service.evaluateResults(id, at(5))).toMatchObject({ ok: true })
    expect(service.setCycleLimit(id, -3)).toMatchObject({ ok: false })
  })

  it('keeps a failed, refused or unreadable run in the history and proposes nothing from it', async () => {
    answer = async () => reply('I think the patrol was damaged.')
    expect(await service.evaluateResults(id, at(3))).toMatchObject({ ok: false, message: expect.stringContaining('not in the form asked for') })
    answer = async () => reply('', { refused: true, problem: 'The model declined this request.' })
    expect(await service.evaluateResults(id, at(4))).toMatchObject({ ok: false, message: expect.stringContaining('declined') })
    answer = async () => {
      throw new Error('socket hang up')
    }
    expect(await service.evaluateResults(id, at(5))).toEqual({ ok: false, message: 'Could not reach the model: socket hang up' })
    const view = service.view(id)!
    expect(view.runs.map((r) => [r.status, r.cost])).toEqual([
      ['failed', 0],
      ['refused', 0.022],
      ['failed', 0.022]
    ])
    expect(view.proposals).toEqual([])
    // A failed run does not leave the campaign locked.
    answer = async () => reply(RECORDED)
    expect(await service.evaluateResults(id, at(6))).toMatchObject({ ok: true })
  })

  it('can evaluate the results of a cycle that has already been closed', async () => {
    missions.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(3))
    expect(await service.evaluateResults(id, at(4))).toMatchObject({ ok: true })
    expect(service.view(id)!.proposals[0]).toMatchObject({ cycle: 1 })
  })
})
