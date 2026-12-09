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
import { draftMissionRequest, draftToMission, type DraftReply } from '../src/shared/aiDraft'
import { advanceWorldRequest, findOpportunitiesRequest, opforTurnRequest, planStepOf, type WorldInput } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import type { MissionItem } from '../src/shared/briefing'
import { cleanPlan, gmPlanView, planProgress, planRules, planStepsOf, readPlan, staffPlanView, type CampaignPlan } from '../src/shared/campaignPlan'
import { getGuidance } from '../src/shared/guidance'
import { emptyMission } from '../src/shared/mission'
import { getProfile } from '../src/shared/profiles'
import { forbiddenSystems, ruleIssues, ruleTexts, RULES } from '../src/shared/rules'
import { emptyWorld } from '../src/shared/world'

const SOG = { profileId: 'sog' as const, maps: ['rtbf_oscar_eight'] }
const SECRET = 'SECRET-PLAN-WORDS'
const label = (t: string) => t

// The user's example (8 December 2026): a road watch, then a wiretap, then later an Eldest Son placement (here an
// area recon, as Eldest Son is not a mission type yet), with reinforcements and AA when the team is detected.
const example = (): CampaignPlan => {
  const cleaned = cleanPlan(
    {
      sessions: { min: 4, max: 6 },
      steps: [
        { missionType: 'road-watch', about: 'Watch and report vehicle traffic on the main supply route.' },
        { missionType: 'wiretap', about: 'Tap the line along the same route.' },
        { missionType: 'area-recon', about: 'Find the NVA cache.', session: 4 }
      ],
      rules: [{ text: 'Whenever the team is detected, reinforcements respond.', enforce: { cover: { systems: ['reinforcements'], withinMetres: 1000 } } }],
      settings: { staticDefense: { spawnMode: 'Detected' } },
      world: 'A main supply route with truck traffic.'
    },
    SOG
  )
  if ('problem' in cleaned) throw new Error(cleaned.problem)
  return cleaned.value
}

const item = (over: Partial<MissionItem>): MissionItem => ({ id: 1, kind: 'tasking', cycle: 1, missionType: 'road-watch', target: 'Route', summary: 's', status: 'open', createdAt: '', updatedAt: '', ...over })

describe('a campaign plan is checked before it is kept', () => {
  it('gives each step and direction an id, and matches settings to the mod’s own spelling', () => {
    const plan = example()
    expect(plan.steps.map((s) => s.id)).toEqual([1, 2, 3])
    expect(plan.rules.map((r) => r.id)).toEqual([1])
    expect(plan.settings).toEqual({ staticDefense: { spawnMode: 'detected' } })
    // Saved again, the ids stay.
    const again = cleanPlan(plan, SOG)
    expect('value' in again && again.value).toEqual(plan)
  })

  it('never gives a new step the id of one removed, or of one a lead or tasking still points at', () => {
    const plan = example()
    // Step 3 removed and a new one added: it is step 4, not 3 again.
    const fewer = cleanPlan({ ...plan, steps: [...plan.steps.slice(0, 2), { id: 0, missionType: 'area-recon', about: 'New.' }] }, SOG)
    expect('value' in fewer && fewer.value.steps.map((s) => s.id)).toEqual([1, 2, 4])
    // A plan taken away and written again starts above the steps its old taskings name.
    const fresh = cleanPlan({ steps: [{ missionType: 'area-recon', about: 'x' }] }, { ...SOG, usedStepIds: 7 })
    expect('value' in fresh && fresh.value.steps[0]!.id).toBe(8)
  })

  it('reads a stored plan whole even when part of it no longer reads', () => {
    const stored = JSON.stringify({ ...example(), settings: { staticDefense: { spawnMode: 'detected', renamedByTheMod: 3 } }, rules: [{ id: 1, text: 'Keep it.', enforce: { someNewCheck: true } }] })
    const plan = readPlan(stored, SOG)!
    expect(plan.steps).toHaveLength(3)
    expect(plan.settings).toEqual({ staticDefense: { spawnMode: 'detected' } })
    expect(plan.rules).toEqual([{ id: 1, text: 'Keep it.' }])
  })

  it('refuses what the app could not use', () => {
    const bad = (v: unknown, ctx: Partial<typeof SOG & { kind: 'single' }> = {}) => {
      const r = cleanPlan(v, { ...SOG, ...ctx })
      return 'problem' in r ? r.problem : undefined
    }
    // No lead: a patrol is the team's own choice; a call-out (the SEALs' mortar hunt) is the game master's.
    expect(bad({ steps: [{ missionType: 'patrol', about: 'x' }] })).toMatch(/mission type/)
    expect(cleanPlan({ steps: [{ missionType: 'counter-mortar', about: 'x' }] }, { profileId: 'seal', maps: SOG.maps })).toMatchObject({ problem: expect.stringMatching(/mission type/) })
    expect(bad({ steps: [{ missionType: 'road-watch', about: '' }] })).toMatch(/about/)
    expect(bad({ steps: [{ missionType: 'road-watch', about: 'x', map: 'rtbf_tien_giang' }] })).toMatch(/map/)
    expect(bad({ settings: { staticDefense: { spawnMode: 'sometimes' } } })).toMatch(/one of/)
    expect(bad({ settings: { staticDefense: { noSuchKey: 1 } } })).toMatch(/not one of/)
    expect(bad({ settings: { nothing: {} } })).toMatch(/instruction type/)
    expect(bad({ rules: [{ text: 'x', enforce: { clearOfBases: { minMetres: 1 } } }] })).toMatch(/not an app check/)
    expect(bad({ rules: [{ text: 'x', enforce: { cover: { systems: ['nope'], withinMetres: 5 } } }] })).toMatch(/instruction type/)
    expect(bad({ sessions: { min: 6, max: 4 } })).toMatch(/sessions/)
    expect(bad(example(), { kind: 'single' })).toMatch(/single mission/)
  })
})

describe('where the plan stands, worked out from the leads and taskings', () => {
  const plan = example()

  it('gives the steps in order, waits on a step in hand, and leaves an unfinished one to the game master', () => {
    // Nothing given yet: the road watch is due.
    expect(planProgress(plan, [], [], 0, 1)).toMatchObject({ due: { id: 1 }, nextSession: 1, over: false })
    // Its tasking is out: nothing more is due while it is in hand.
    const inHand = planProgress(plan, [item({ planStep: 1, status: 'accepted' })], [], 1, 2)
    expect(inHand.due).toBeUndefined()
    expect(inHand.steps[0]!.status).toBe('inHand')
    // The mission went out and did not finish it (the game cannot confirm a road watch yet): settled, and the wiretap
    // is due, with the unfinished step offered to the game master for a follow-up.
    const failed = planProgress(plan, [item({ planStep: 1, status: 'cancelled' })], [1], 2, 3)
    expect(failed.steps[0]!.status).toBe('notFinished')
    expect(failed).toMatchObject({ due: { id: 2 }, notFinished: { id: 1 } })
    // The wiretap done: the cache waits for session 4, and the sessions before it run from the intel.
    const done = [item({ planStep: 1, status: 'cancelled' }), item({ id: 2, planStep: 2, missionType: 'wiretap', status: 'complete' })]
    expect(planProgress(plan, done, [1, 2], 2, 4).due).toBeUndefined()
    expect(planProgress(plan, done, [1, 2], 3, 5).due).toMatchObject({ id: 3 })
    // Six sessions played: the plan is over.
    expect(planProgress(plan, done, [1, 2], 6, 9).over).toBe(true)
  })

  it('counts a follow-up of an unfinished step as in hand, and waits on it', () => {
    const followUp = planProgress(plan, [item({ planStep: 1, status: 'cancelled' }), item({ id: 2, planStep: 1, status: 'open' })], [1], 2, 3)
    expect(followUp.steps[0]!.status).toBe('inHand')
    expect(followUp.due).toBeUndefined()
    expect(followUp.notFinished).toBeUndefined()
  })

  it('passes over a step whose mission type the enemy cannot be given now, and keeps it in the plan', () => {
    const offered = getGuidance('sog').missionTypes.map((t) => t.id).filter((t) => t !== 'road-watch')
    const progress = planProgress(plan, [], [], 0, 1, offered)
    expect(progress.steps[0]!.status).toBe('unavailable')
    expect(progress.due).toMatchObject({ id: 2 })
    expect(progress.notFinished).toBeUndefined()
  })

  it('offers a passed-over lead’s step again, and skips a dropped step', () => {
    const passed = planProgress(plan, [item({ kind: 'leads', planStep: 1, status: 'declined' })], [], 1, 2)
    expect(passed.due).toMatchObject({ id: 1 })
    const dropped = planProgress({ ...plan, steps: plan.steps.map((s) => (s.id === 1 ? { ...s, dropped: true } : s)) }, [], [], 0, 1)
    expect(dropped.due).toMatchObject({ id: 2 })
    expect(dropped.notFinished).toBeUndefined()
  })
})

describe('the plan’s directions and settings', () => {
  it('are game master rules for this campaign only, and checked like the author’s', () => {
    const rules = planRules(example())
    expect(rules).toEqual([expect.objectContaining({ role: 'gameMaster', scope: 'overall', text: 'Whenever the team is detected, reinforcements respond.' })])
    expect(ruleTexts('sog', 'gameMaster', undefined, [...RULES, ...rules])).toContain('Whenever the team is detected, reinforcements respond.')
    expect(ruleTexts('sog', 'bluforToc', undefined, [...RULES, ...rules])).not.toContain('Whenever the team is detected, reinforcements respond.')
    const camp = { type: 'camp', id: 'c1', label: 'Camp', grid: '10001000' }
    expect(ruleIssues([camp], 'sog', { playersDetected: true }).some((i) => i.message.includes('reinforcements respond'))).toBe(false)
    expect(ruleIssues([camp], 'sog', { playersDetected: true, campaignRules: rules }).some((i) => i.message.includes('reinforcements respond'))).toBe(true)
    const forbid = planRules({ ...example(), rules: [{ id: 1, text: 'No foot patrols.', enforce: { forbidSystems: ['footPatrol'] } }] })
    expect(forbiddenSystems('sog', { playersDetected: true })).not.toContain('footPatrol')
    expect(forbiddenSystems('sog', { playersDetected: true, campaignRules: forbid })).toContain('footPatrol')
  })

  it('lay the plan’s settings over the author’s on what the AI drafts', () => {
    const reply: DraftReply = { title: 'x', concept: 'x', instructions: [{ system: 'footPatrol', name: 'Patrol', grid: '1091 0805', targetGrid: null, faction: 'nva', tier: null, entityId: null, reason: 'x' }] } as DraftReply
    const assets = startingCampaignAssets('nva')
    const plain = draftToMission(reply, emptyMission(1, 'rtbf_oscar_eight'), assets, emptyWorld(), 'sog').mission.instructions[0]!
    expect(plain.overrides.spawnMode).toBe('trigger')
    const planned = draftToMission(reply, emptyMission(1, 'rtbf_oscar_eight'), assets, emptyWorld(), 'sog', undefined, { campaignSettings: { footPatrol: { spawnMode: 'timer', minGroupSize: 6 } } }).mission.instructions[0]!
    expect(planned.overrides).toMatchObject({ spawnMode: 'timer', minGroupSize: 6 })
  })

  it('brings a MACV-SOG campaign’s AA guns up on detection when the plan says so, and tells the planner', () => {
    const guns = { title: 'x', concept: 'x', instructions: [{ system: 'staticDefense', name: 'AA', grid: '', sites: ['10000900', '10050905'], targetGrid: null, faction: 'nva', tier: null, entityId: null, reason: 'x' }] } as unknown as DraftReply
    const assets = startingCampaignAssets('nva')
    const settings = example().settings
    const plain = draftToMission(guns, emptyMission(1, 'rtbf_oscar_eight'), assets, emptyWorld(), 'sog').mission.instructions[0]!
    expect(plain.overrides.spawnMode).toBe('timer')
    const planned = draftToMission(guns, emptyMission(1, 'rtbf_oscar_eight'), assets, emptyWorld(), 'sog', undefined, { campaignSettings: settings }).mission.instructions[0]!
    expect(planned.overrides.spawnMode).toBe('detected')
    const base = { campaign: { name: 'x', cycle: 1, gameTime: '1968-01-26T06:00', blufor: 'MACV-SOG', enemy: 'NVA' }, mission: emptyMission(1, 'rtbf_oscar_eight'), assets, state: emptyWorld(), profileId: 'sog' as const }
    expect(draftMissionRequest(base).user).not.toContain('setForThisCampaign')
    const told = draftMissionRequest({ ...base, campaignSettings: settings }).user
    expect(told).toContain('setForThisCampaign')
    expect(told).toContain('"spawnMode": "detected"')
  })
})

describe('what each AI job is told of the plan', () => {
  const profile = getProfile('sog')
  const guidance = getGuidance('sog')
  const world: WorldInput = { campaign: { name: 'x', cycle: 2, gameTime: '1968-01-26T06:00', blufor: profile.label, enemy: 'NVA' }, hours: 24, assets: startingCampaignAssets('nva'), state: emptyWorld(), profileId: 'sog' }
  const secretPlan = (): CampaignPlan => ({ ...example(), world: SECRET, steps: example().steps.map((s) => ({ ...s, about: `${s.about} ${SECRET}` })) })

  it('changes nothing for a campaign with no plan', () => {
    const request = findOpportunitiesRequest({ ...world, guidance, briefer: profile.briefer, reports: [], items: [], room: 1 })
    expect(request.user).not.toContain('theCampaignPlan')
    expect(JSON.stringify(request.schema)).not.toContain('planStep')
    expect(advanceWorldRequest(world, { assessment: '', intents: [] }).user).not.toContain('theCampaignPlan')
  })

  it('gives the staff the step due now and asks which one each tasking is for, and never the steps to come', () => {
    const plan = secretPlan()
    const staffPlan = staffPlanView(planProgress(plan, [], [], 0, 1), label)!
    const request = findOpportunitiesRequest({ ...world, guidance, briefer: profile.briefer, reports: [], items: [], room: 1, staffPlan })
    expect(request.user).toContain('theCampaignPlan')
    expect(request.user).toContain('Watch and report vehicle traffic')
    expect(request.user).not.toContain('Tap the line')
    expect(request.user).not.toContain('Find the NVA cache')
    expect(JSON.stringify(request.schema)).toContain('planStep')
    // Only a step the staff were shown is taken.
    expect(planStepOf({ planStep: 1 }, staffPlan)).toBe(1)
    expect(planStepOf({ planStep: 2 }, staffPlan)).toBeUndefined()
    expect(planStepOf({ planStep: 0 }, staffPlan)).toBeUndefined()
  })

  it('gives the game master the whole plan, and the enemy commander none of it', () => {
    const plan = secretPlan()
    const gmPlan = gmPlanView(plan, planProgress(plan, [], [], 0, 1), label)
    const input = { ...world, gmPlan }
    expect(advanceWorldRequest(input, { assessment: '', intents: [] }).user).toContain(SECRET)
    expect(opforTurnRequest(input).user).not.toContain(SECRET)
    expect(opforTurnRequest(input).user).not.toContain('theCampaignPlan')
  })

  it('tells the planner what the step behind the lead or tasking is about', () => {
    const plan = example()
    const items = [item({ id: 9, planStep: 2, missionType: 'wiretap', status: 'accepted' })]
    const base = { campaign: world.campaign, mission: emptyMission(2, 'rtbf_oscar_eight'), assets: world.assets, state: emptyWorld(), profileId: 'sog' as const, items }
    expect(draftMissionRequest(base).user).not.toContain('campaignPlanStep')
    const request = draftMissionRequest({ ...base, ...planStepsOf(items, plan) })
    expect(request.user).toContain('"campaignPlanStep": "Tap the line along the same route."')
    expect(request.user).toContain('aboutTheCampaignPlan')
  })
})

describe('the campaign plan, kept by the mission service and used by the AI service', () => {
  let dir: string
  let maps: MapStore
  let campaigns: CampaignStore
  let missions: MissionService
  let service: AiService
  let id: string
  let calls: AiCall[]
  let staffAnswer: string

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-plan-'))
    maps = new MapStore(join(dir, 'maps'))
    await seedBundledMaps(maps, join(__dirname, '..', 'resources', 'maps'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  beforeEach(() => {
    const base = mkdtempSync(join(dir, 'run-'))
    campaigns = new CampaignStore(join(base, 'campaigns'))
    const world = new WorldStore(campaigns)
    missions = new MissionService(campaigns, world, maps, missionIo(join(base, 'snapshots')))
    id = campaigns.create({ name: 'Plan', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] }).id
    calls = []
    staffAnswer = JSON.stringify({
      reports: [],
      items: [{ missionType: 'road-watch', target: 'Route 92', grid: '10910805', summary: 'Watch the route.', basedOn: [], replaces: 0, planStep: 1, reason: 'The plan’s first step.' }]
    })
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call): Promise<AiReply> => {
        calls.push(call)
        return { text: staffAnswer, model: 'claude-opus-5-5', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
      }
    }
    service = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
  })

  it('has none by default, keeps one, and takes it away when emptied', () => {
    expect(missions.plan(id)).toMatchObject({ single: false, plan: { steps: [] } })
    expect(missions.plan(id)!.progress).toBeUndefined()
    expect(missions.historyFor(id)).not.toHaveProperty('campaignRules')
    expect(missions.setPlan(id, { steps: [{ missionType: 'patrol', about: 'x' }] })).toMatchObject({ ok: false })
    expect(missions.setPlan(id, example())).toMatchObject({ ok: true, progress: { due: { id: 1 } } })
    expect(missions.historyFor(id)!.campaignRules).toHaveLength(1)
    expect(missions.setPlan(id, { steps: [], rules: [], settings: {}, world: '' })).toMatchObject({ ok: true })
    expect(missions.plan(id)!.progress).toBeUndefined()
  })

  it('refuses a plan on a single mission', () => {
    const single = campaigns.create({ name: 'One', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'], kind: 'single' }).id
    expect(missions.setPlan(single, example())).toMatchObject({ ok: false })
    expect(missions.plan(single)).toMatchObject({ single: true })
  })

  it('never puts the plan in the view the team’s screens are given', () => {
    expect(missions.setPlan(id, { ...example(), world: SECRET })).toMatchObject({ ok: true })
    expect(JSON.stringify(missions.view(id))).not.toContain(SECRET)
    expect(JSON.stringify(missions.view(id))).not.toContain('Watch and report vehicle traffic')
  })

  it('has the staff give the step due, and ties the tasking to it', async () => {
    expect(missions.setPlan(id, example())).toMatchObject({ ok: true })
    expect(await service.findOpportunities(id)).toMatchObject({ ok: true })
    expect(calls[0]!.request.user).toContain('stepDueNow')
    // The plan's directions are the game master's: the staff, who also feed the order, never get them.
    expect(calls[0]!.request.user).not.toContain('Whenever the team is detected, reinforcements respond.')
    service.settle(id)
    const issued = new BriefingStore(campaigns).get(id).missions
    expect(issued).toEqual([expect.objectContaining({ missionType: 'road-watch', planStep: 1, status: 'open' })])
    // In hand now: the plan waits on it.
    expect(missions.plan(id)!.progress).toMatchObject({ steps: [{ status: 'inHand' }, { status: 'waiting' }, { status: 'waiting' }] })
    expect(missions.plan(id)!.progress!.due).toBeUndefined()
  })

  it('without a plan asks the staff nothing of one', async () => {
    staffAnswer = JSON.stringify({ reports: [], items: [{ missionType: 'road-watch', target: 'Route 92', grid: '10910805', summary: 'Watch the route.', basedOn: [], replaces: 0, reason: 'x' }] })
    expect(await service.findOpportunities(id)).toMatchObject({ ok: true })
    expect(calls[0]!.request.user).not.toContain('theCampaignPlan')
    expect(JSON.stringify(calls[0]!.request.schema)).not.toContain('planStep')
    service.settle(id)
    expect(new BriefingStore(campaigns).get(id).missions[0]).not.toHaveProperty('planStep')
  })
})
