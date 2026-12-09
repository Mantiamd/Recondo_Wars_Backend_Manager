import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AiCall, AiProvider, AiReply } from '../src/main/ai/provider'
import { AiService } from '../src/main/aiService'
import { seedBundledMaps } from '../src/main/mapLibrary'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import { draftPlanRequest, planFromDraft, readPlanDraft, settingValue, type DraftPlanReply } from '../src/shared/aiPlan'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { cleanPlan, planProgress, type CampaignPlan, type PlanContext } from '../src/shared/campaignPlan'
import { systemFor } from '../src/shared/rw2/registry'

// Build step 3 of docs/CAMPAIGN_PLAN_PROPOSAL.md: the user's words to a campaign plan. The model's answer is checked
// part by part, what cannot be held is listed, and the draft waits for the user: never in force until saved.

const MAP = 'rtbf_oscar_eight'
const WORDS =
  'I want you to create a 4-6 play session campaign where a MACV SOG recon team is inserted into Oscar Eight with the initial mission to observe and report vehicle traffic along a MSR. ' +
  'They RON and then are given a follow on mission to conduct a Wiretap. Another play session they are given a mission to conduct an eldest son placement into a NVA cache. ' +
  'If at anytime they are detected by opfor forces reinforcements should spawn. Additional AA assets should also spawn IF a ground team is detected by OPFOR since it is assumed air support will respond and assist the detected recon team.'

const step = (missionType: string, about: string, more: Partial<DraftPlanReply['steps'][number]> = {}) => ({ id: 0, missionType, about, map: '', grid: '', session: 0, duringRon: false, ...more })
const REPLY: DraftPlanReply = {
  summary: 'A road watch on the MSR, a wiretap after it, and an Eldest Son placement in an NVA cache.',
  sessionsMin: 4,
  sessionsMax: 6,
  steps: [
    step('road-watch', 'Observe and report vehicle traffic on the main supply route.', { map: 'Oscar Eight' }),
    step('wiretap', 'Tap the telephone line along the same route.', { duringRon: true }),
    step('eldest-son', 'Plant rigged rounds in an NVA cache.', { session: 4 }),
    step('river-raid', 'A boat raid.'),
    step('patrol', 'A patrol.')
  ],
  directions: [{ text: 'Whenever the team is detected, send reinforcements towards it.', forbidSystems: [] }, { text: '   ', forbidSystems: [] }],
  settings: [
    { system: 'staticDefense', setting: 'spawnMode', value: 'Detected' },
    { system: 'staticDefense', setting: 'spawnMode', value: 'sometimes' },
    { system: 'mobileMortar', setting: 'moveMin', value: '100' },
    { system: 'reinforcements', setting: 'nonsense', value: '1' }
  ],
  world: 'A main supply route with truck traffic, a telephone line beside it, and an NVA cache near it.',
  notPossible: ['A patrol is the team’s own choice, not a step.']
}

const ctx = (usedStepIds = 0): PlanContext => ({ profileId: 'sog', maps: [MAP], assets: startingCampaignAssets('nva'), usedStepIds })

describe('the user’s words to a plan', () => {
  it('asks with the words, the mission types, the maps and the systems, in a schema of plain required fields', () => {
    const request = draftPlanRequest({ campaign: { name: 'C', gameTime: '1968-01-01T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, profileId: 'sog', maps: [MAP], assets: startingCampaignAssets('nva'), words: WORDS, rules: [] })
    expect(request.job).toBe('draftPlan')
    expect(request.user).toContain('eldest son placement')
    expect(request.user).toContain('"eldest-son"')
    expect(request.user).toContain('"staticDefense"')
    // The author's forbidden systems are not offered.
    expect(request.user).not.toContain('"system": "mobileMortar"')
    expect(request.user).not.toContain('thePlanSoFar')
    expect(JSON.stringify(request.schema)).not.toMatch(/anyOf|null/)
  })

  it('keeps what holds and lists everything else, never leaving a part out quietly', () => {
    const { plan, notPossible } = planFromDraft(readPlanDraft(JSON.stringify(REPLY))!, ctx())
    expect(plan.steps.map((s) => [s.missionType, s.map, s.session])).toEqual([['road-watch', MAP, undefined], ['wiretap', undefined, undefined], ['eldest-son', undefined, 4]])
    // The user's own example: the wiretap is given during the road watch's night out.
    expect(plan.steps.map((s) => s.duringRon === true)).toEqual([false, true, false])
    expect(plan.sessions).toEqual({ min: 4, max: 6 })
    expect(plan.rules.map((r) => r.text)).toEqual(['Whenever the team is detected, send reinforcements towards it.'])
    expect(plan.settings).toEqual({ staticDefense: { spawnMode: 'detected' } })
    expect(plan.world).toContain('telephone line')
    const text = notPossible.join('\n')
    expect(notPossible[0]).toBe(REPLY.notPossible[0])
    expect(text).toMatch(/'river-raid' is not a mission type/)
    expect(text).toMatch(/Patrol.*” cannot be a step of a plan \(it is the team’s own choice\)/)
    expect(text).toMatch(/spawnMode = sometimes/)
    expect(text).toMatch(/moveMin = 100: .*not used in this campaign/)
    expect(text).toMatch(/no such setting/)
    // What holds is a plan setPlan would take as it is.
    expect(cleanPlan(plan, ctx())).toEqual({ value: plan })
  })

  it('keeps a step of an unfielded type and says so', () => {
    const assets = startingCampaignAssets('nva').map((f) => ({ ...f, unusedSystems: [...f.unusedSystems, 'generic'] }))
    const { plan, notPossible } = planFromDraft(REPLY, { ...ctx(), assets })
    expect(plan.steps.map((s) => s.missionType)).toContain('eldest-son')
    expect(notPossible.join('\n')).toMatch(/Eldest Son .*does not field what it needs/)
  })

  it('reads settings in their own type', () => {
    const setting = (system: string, key: string) => systemFor('instruction', system)!.settings.find((s) => s.key === key)!
    expect(settingValue(setting('staticDefense', 'spawnMode'), ' Detected ')).toBe('detected')
    expect(settingValue(setting('staticDefense', 'spawnMode'), 'sometimes')).toBeUndefined()
    const bool = systemFor('instruction', 'staticDefense')!.settings.find((s) => s.type === 'bool')!
    expect(settingValue(bool, 'On')).toBe(true)
    expect(settingValue(bool, 'maybe')).toBeUndefined()
    const num = systemFor('instruction', 'staticDefense')!.settings.find((s) => s.type === 'number')!
    expect(settingValue(num, '12.5')).toBe(12.5)
    expect(settingValue(num, 'many')).toBeUndefined()
  })

  it('on a redraft keeps the ids of steps the leads point at, and never takes an invented or repeated one', () => {
    const current: CampaignPlan = { stepsMade: 3, steps: [{ id: 1, missionType: 'road-watch', about: 'Old road watch.' }, { id: 2, missionType: 'wiretap', about: 'Old wiretap.' }, { id: 3, missionType: 'pow-snatch', about: 'Old snatch.' }], rules: [], settings: {}, world: '' }
    const items = [{ id: 1, kind: 'tasking' as const, cycle: 1, missionType: 'road-watch', target: 'MSR', summary: 's', status: 'complete' as const, planStep: 1, createdAt: '', updatedAt: '' }]
    const progress = planProgress(current, items, [1], 1, 2)
    const reply: DraftPlanReply = {
      ...REPLY,
      settings: [],
      notPossible: [],
      steps: [step('road-watch', 'A new road watch, with an id the plan never had.', { id: 77 }), step('wiretap', 'The wiretap, reworded.', { id: 2 }), step('wiretap', 'A second wiretap claiming the same id.', { id: 2 })]
    }
    const { plan, notPossible } = planFromDraft(reply, ctx(5), { plan: current, progress })
    // The done road watch (id 1) was left out of the answer: it is kept as it was, first.
    expect(plan.steps[0]).toEqual(current.steps[0])
    expect(notPossible.join('\n')).toMatch(/already given to the team was kept/)
    const ids = plan.steps.map((s) => s.id)
    expect(plan.steps.find((s) => s.about === 'The wiretap, reworded.')!.id).toBe(2)
    // New steps take ids past every one the plan or a lead has used.
    for (const s of plan.steps.filter((x) => x.about !== 'The wiretap, reworded.' && x.id !== 1)) expect(s.id).toBeGreaterThan(5)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).not.toContain(77)
  })

  it('a done step the answer rewrites stays as it was', () => {
    const current: CampaignPlan = { stepsMade: 1, steps: [{ id: 1, missionType: 'road-watch', about: 'Old road watch.' }], rules: [], settings: {}, world: '' }
    const items = [{ id: 1, kind: 'tasking' as const, cycle: 1, missionType: 'road-watch', target: 'MSR', summary: 's', status: 'complete' as const, planStep: 1, createdAt: '', updatedAt: '' }]
    const { plan } = planFromDraft({ ...REPLY, settings: [], steps: [step('wiretap', 'Changed into a wiretap.', { id: 1 })] }, ctx(1), { plan: current, progress: planProgress(current, items, [1], 1, 2) })
    expect(plan.steps).toEqual(current.steps)
  })

  it('leaves off only the field that does not hold, naming the step by its own words', () => {
    const reply: DraftPlanReply = {
      ...REPLY,
      settings: [],
      notPossible: [],
      steps: [step('wiretap', 'Tap the line by the ford.', { grid: '12 34', session: 400, duringRon: true }), step('road-watch', 'w'.repeat(700))],
      directions: [{ text: 'd'.repeat(700), forbidSystems: ['notASystem', 'convoy'] }]
    }
    const { plan, notPossible } = planFromDraft(reply, ctx())
    expect(plan.steps).toHaveLength(2)
    expect(plan.steps[0]).toMatchObject({ missionType: 'wiretap', about: 'Tap the line by the ford.' })
    expect(plan.steps[0]).not.toHaveProperty('grid')
    expect(plan.steps[0]).not.toHaveProperty('session')
    expect(plan.steps[0]).not.toHaveProperty('duringRon')
    expect(plan.steps[1]!.about).toHaveLength(600)
    expect(plan.rules[0]).toMatchObject({ enforce: { forbidSystems: ['convoy'] } })
    expect(plan.rules[0]!.text).toHaveLength(600)
    const text = notPossible.join('\n')
    expect(text).toMatch(/The Wiretap step "Tap the line by the ford\.": 12 34 is not an 8-digit grid/)
    expect(text).toMatch(/session 400 is past the most/)
    expect(text).toMatch(/notASystem is not a system the app knows/)
    expect(text).toMatch(/cut to 600 characters/)
    expect(text).toMatch(/the first step has no step before it/)
  })

  it('counts a system the author allows only after detection, and keeps a dropped step dropped', () => {
    const reply: DraftPlanReply = { ...REPLY, notPossible: [], settings: [{ system: 'tracker', setting: 'debug', value: 'true' }], steps: [step('wiretap', 'Again.', { id: 2 })] }
    expect(draftPlanRequest({ campaign: { name: 'C', gameTime: '1968-01-01T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, profileId: 'sog', maps: [MAP], assets: startingCampaignAssets('nva'), words: 'x', rules: [] }).user).toContain('"system": "tracker"')
    const current: CampaignPlan = { stepsMade: 2, steps: [{ id: 2, missionType: 'wiretap', about: 'Old.', dropped: true }], rules: [], settings: {}, world: '' }
    const { plan, notPossible } = planFromDraft(reply, ctx(), { plan: current, progress: planProgress(current, [], [], 0, 1) })
    expect(plan.steps).toEqual([{ id: 2, missionType: 'wiretap', about: 'Again.', dropped: true }])
    // debug is never a plan's to set.
    expect(notPossible.join('\n')).toMatch(/debug = true: it cannot be set from a plan/)
  })

  it('refuses an answer not in the form asked for', () => {
    expect(readPlanDraft('not json')).toBeUndefined()
    expect(readPlanDraft(JSON.stringify({ ...REPLY, steps: [{ missionType: 'wiretap' }] }))).toBeUndefined()
  })
})

describe('drafting a plan through the AI service', () => {
  let dir: string
  let maps: MapStore
  let campaigns: CampaignStore
  let missions: MissionService
  let service: AiService
  let id: string
  let calls: AiCall[]

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-plandraft-'))
    maps = new MapStore(join(dir, 'maps'))
    await seedBundledMaps(maps, join(__dirname, '..', 'resources', 'maps'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  beforeEach(() => {
    const base = mkdtempSync(join(dir, 'run-'))
    campaigns = new CampaignStore(join(base, 'campaigns'))
    const world = new WorldStore(campaigns)
    missions = new MissionService(campaigns, world, maps, missionIo(join(base, 'snapshots')))
    id = campaigns.create({ name: 'Plan', profileId: 'sog', aggressorId: 'nva', maps: [MAP] }).id
    calls = []
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call): Promise<AiReply> => {
        calls.push(call)
        return { text: JSON.stringify(REPLY), model: 'claude-opus-5-5', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
      }
    }
    service = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
  })

  it('keeps the draft for the screen and never puts it in force', async () => {
    expect(await service.draftPlan(id, WORDS)).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
    const view = missions.plan(id)!
    expect(view.draft).toMatchObject({ words: WORDS, plan: { steps: [{ missionType: 'road-watch' }, { missionType: 'wiretap' }, { missionType: 'eldest-son' }] } })
    expect(view.draft!.notPossible.length).toBeGreaterThan(1)
    // No plan is in force: no progress, no campaign directions in the mission check, nothing in the team's view.
    expect(view.progress).toBeUndefined()
    expect(view.plan.steps).toEqual([])
    expect(missions.historyFor(id)).not.toHaveProperty('campaignRules')
    expect(JSON.stringify(missions.view(id))).not.toContain('Eldest Son placement')
    expect(JSON.stringify(missions.view(id))).not.toContain('send reinforcements')
    // The run is kept like any other, under its own job.
    expect(service.view(id)!.runs.some((r) => r.job === 'draftPlan')).toBe(true)
  })

  it('saving a plan or throwing the draft away clears it', async () => {
    await service.draftPlan(id, WORDS)
    expect(missions.setPlan(id, missions.plan(id)!.draft!.plan)).toMatchObject({ ok: true, progress: { due: { missionType: 'road-watch' } } })
    expect(missions.plan(id)!.draft).toBeUndefined()
    await service.draftPlan(id, WORDS)
    expect(missions.discardPlanDraft(id)).toMatchObject({ ok: true })
    expect(missions.plan(id)!.draft).toBeUndefined()
    expect(missions.plan(id)!.progress).toBeDefined()
  })

  it('gives the plan so far on a redraft, and keeps a lead’s step', async () => {
    expect(missions.setPlan(id, { steps: [{ missionType: 'road-watch', about: 'The first road watch.' }], rules: [], settings: {}, world: '' })).toMatchObject({ ok: true })
    new BriefingStore(campaigns).addMission(id, { kind: 'tasking', cycle: 1, missionType: 'road-watch', target: 'MSR', summary: 's', status: 'open', planStep: 1, createdAt: '', updatedAt: '' })
    await service.draftPlan(id, 'Add a wiretap after it.')
    expect(calls[0]!.request.user).toContain('thePlanSoFar')
    expect(calls[0]!.request.user).toContain('The first road watch.')
    expect(missions.plan(id)!.draft!.plan.steps[0]).toEqual({ id: 1, missionType: 'road-watch', about: 'The first road watch.' })
  })

  it('refuses before any call: no words, too many, or a single mission', async () => {
    expect(await service.draftPlan(id, '   ')).toMatchObject({ ok: false })
    expect(await service.draftPlan(id, 'x'.repeat(5000))).toMatchObject({ ok: false })
    const single = campaigns.create({ name: 'One', profileId: 'sog', aggressorId: 'nva', maps: [MAP], kind: 'single' }).id
    expect(await service.draftPlan(single, WORDS)).toMatchObject({ ok: false })
    expect(calls).toHaveLength(0)
  })
})
