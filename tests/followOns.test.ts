import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { ROAD_WATCH } from '../src/shared/afterAction'
import { followOnFor, followOnHeard, isLiveItem, isOrdinary, missionBuiltTo, missionTypesBuiltTo, prepareFollowOn, type MissionItem } from '../src/shared/briefing'
import { planProgress, ronStepDue, type CampaignPlan } from '../src/shared/campaignPlan'
import { questionsFor, ROAD_WATCH_QUESTION } from '../src/shared/debrief'
import { emptyMission, newInstruction, type Mission } from '../src/shared/mission'
import { writeFragoRequest } from '../src/shared/aiBrief'
import { followOnRequest, metresFromTheTeam, readFollowOn, toFollowOn } from '../src/shared/aiFollowOn'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { getGuidance } from '../src/shared/guidance'
import { getProfile } from '../src/shared/profiles'
import { emptyWorld, type WorldRecord } from '../src/shared/world'

// Step 5 of docs/CAMPAIGN_PLAN_PROPOSAL.md: a follow-on given to a team in the field during a night out, with a FRAGO,
// played the next day of the same mission and judged on its own tasks (the user's choices of 8 December 2026).

const MAP = 'rtbf_tien_giang'
const item = (over: Partial<MissionItem>): MissionItem => ({ id: 1, kind: 'tasking', cycle: 1, missionType: ROAD_WATCH, target: 'Route 9', summary: 's', status: 'accepted', createdAt: '', updatedAt: '', ...over })

describe('a follow-on among the leads and taskings', () => {
  const mission = { ...emptyMission(5, MAP), firstCycle: 3, day: 2, team: 2 }
  const own = item({ id: 1, team: 2 })
  const follow = item({ id: 9, team: 2, missionType: 'wiretap', followOn: { mission: 3, day: 2 } })

  it('is not an ordinary lead or tasking: never live, never what the mission was built to', () => {
    expect(isOrdinary(follow)).toBe(false)
    expect(isLiveItem(follow, 3)).toBe(false)
    // The store reads newest first: the newer follow-on must not be taken for the mission's own tasking.
    expect(missionBuiltTo(mission, [follow, own])).toBe(ROAD_WATCH)
    expect(missionTypesBuiltTo(mission, [follow, own])).toEqual([ROAD_WATCH, 'wiretap'])
    expect(missionTypesBuiltTo(mission, [{ ...follow, status: 'cancelled' }, own])).toEqual([ROAD_WATCH])
    expect(followOnFor([follow], mission)?.id).toBe(9)
    expect(followOnFor([follow], { ...mission, day: 3 })).toBeUndefined()
    expect(followOnFor([follow], { ...mission, team: 1 })).toBeUndefined()
  })

  it('is heard of by the team only once its FRAGO is on its mission', () => {
    expect(followOnHeard(own, [mission])).toBe(true)
    expect(followOnHeard(follow, [mission])).toBe(false)
    expect(followOnHeard(follow, [{ ...mission, fragos: [{ item: 9 }] }])).toBe(true)
    // Another team's mission, not among those given: shown.
    expect(followOnHeard(follow, [])).toBe(true)
  })

  it('the debrief asks the questions of every type the mission was built to', () => {
    expect(questionsFor('sog', ['wiretap', ROAD_WATCH]).map((q) => q.id)).toContain(ROAD_WATCH_QUESTION)
    expect(questionsFor('sog', ['wiretap']).map((q) => q.id)).not.toContain(ROAD_WATCH_QUESTION)
  })

  it('is given only to a team in the field, before its next day goes out, one a day, of a type the enemy can be given, on its map', () => {
    const campaign = { id: 'C', name: 'C', profileId: 'sog' as const, aggressorId: 'nva_vc' as const, maps: [MAP, 'rtbf_oscar_eight'], cycle: 5, gameTime: '1968-01-01T06:00', createdAt: '', lastOpenedAt: '' }
    const given = { missionType: 'wiretap', target: 'The line by the ford', summary: 'Tap it.', grid: '0452 0873' }
    const offered = ['wiretap', ROAD_WATCH]
    const ok = prepareFollowOn(given, campaign, [], { ...mission, status: 'draft' }, offered)
    expect(ok).toMatchObject({ value: { status: 'accepted', team: 2, followOn: { mission: 3, day: 2 }, map: MAP, grid: '04520873' } })
    expect(prepareFollowOn(given, campaign, [], { ...mission, status: 'issued' }, offered)).toMatchObject({ problem: expect.stringMatching(/in the field/) })
    expect(prepareFollowOn(given, campaign, [], { ...mission, day: 1, status: 'draft' }, offered)).toMatchObject({ problem: expect.stringMatching(/in the field/) })
    expect(prepareFollowOn(given, campaign, [follow], { ...mission, status: 'draft' }, offered)).toMatchObject({ problem: expect.stringMatching(/already has a follow-on/) })
    expect(prepareFollowOn({ ...given, missionType: 'patrol' }, campaign, [], { ...mission, status: 'draft' }, offered)).toMatchObject({ problem: expect.stringMatching(/type of mission/) })
    expect(prepareFollowOn({ ...given, map: 'rtbf_oscar_eight' }, campaign, [], { ...mission, status: 'draft' }, offered)).toMatchObject({ problem: expect.stringMatching(/map the team is on/) })
    // One proposed for a day that has since gone to the game is refused.
    expect(prepareFollowOn({ ...given, followOn: { mission: 3, day: 1 } }, campaign, [], { ...mission, status: 'draft' }, offered)).toMatchObject({ problem: expect.stringMatching(/already gone to the game/) })
  })
})

describe('the plan’s step given during a night out', () => {
  const plan: CampaignPlan = {
    stepsMade: 3,
    steps: [
      { id: 1, missionType: ROAD_WATCH, about: 'Watch the road.' },
      { id: 2, missionType: 'wiretap', about: 'Tap the line.', duringRon: true },
      { id: 3, missionType: 'eldest-son', about: 'Rig the cache.' }
    ],
    rules: [],
    settings: {},
    world: ''
  }
  const inHand = [item({ id: 1, planStep: 1 })]

  it('is the step after the one the mission went out to, when marked for the night out', () => {
    const progress = planProgress(plan, inHand, [], 1, 1)
    expect(ronStepDue(progress, [1], MAP)?.id).toBe(2)
    // A team out on another lead, or on the wiretap already, is given nothing from the plan.
    expect(ronStepDue(progress, [], MAP)).toBeUndefined()
    expect(ronStepDue(planProgress(plan, [...inHand, item({ id: 2, planStep: 2, followOn: { mission: 1, day: 2 } })], [], 1, 1), [1, 2], MAP)).toBeUndefined()
    // A step not marked for the night out comes as a session's mission.
    expect(ronStepDue(planProgress({ ...plan, steps: plan.steps.map((s) => ({ ...s, duringRon: undefined })) }, inHand, [], 1, 1), [1], MAP)).toBeUndefined()
    // A dropped step is passed over.
    expect(ronStepDue(planProgress({ ...plan, steps: [plan.steps[0]!, { ...plan.steps[1]!, dropped: true }, { ...plan.steps[2]!, duringRon: true }] }, inHand, [], 1, 1), [1], MAP)?.id).toBe(3)
    // Not before its session, and not on another map than the team's.
    const later = (more: Partial<CampaignPlan['steps'][number]>) => planProgress({ ...plan, steps: [plan.steps[0]!, { ...plan.steps[1]!, ...more }, plan.steps[2]!] }, inHand, [], 1, 1)
    expect(ronStepDue(later({ session: 5 }), [1], MAP)).toBeUndefined()
    expect(ronStepDue(later({ session: 2 }), [1], MAP)?.id).toBe(2)
    expect(ronStepDue(later({ map: 'rtbf_oscar_eight' }), [1], MAP)).toBeUndefined()
    expect(ronStepDue(later({ map: MAP }), [1], MAP)?.id).toBe(2)
  })
})

describe('a follow-on through the mission loop', () => {
  let dir: string
  let folder: string
  let campaigns: CampaignStore
  let service: MissionService
  let id: string
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 12, minute))
  const exportText = (cycle: number, results: string[]) =>
    `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results.join(',')}]]]`
  const result = (instruction: string, status: string, grid: string) => `["${instruction}",[["type","generic"],["status","${status}"],["grid","${grid}"]]]`
  const statusOf = (itemId: number) => new BriefingStore(campaigns).get(id).missions.find((m) => m.id === itemId)!

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-follow-'))
    folder = join(dir, `Recon.${MAP}`)
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    service = new MissionService(campaigns, new WorldStore(campaigns), new MapStore(join(dir, 'maps')), missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Follow', profileId: 'sog', aggressorId: 'nva_vc', maps: [MAP] }).id
    expect(service.setFolder(id, MAP, folder)).toMatchObject({ ok: true })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function place(label: string, grid: string): string {
    const mission = service.view(id)!.mission
    const made = { ...newInstruction('generic', mission, campaigns.assets(id)!, 'nva')!, label, grid }
    expect(service.saveDraft(id, { ...mission, instructions: [...mission.instructions, made] })).toMatchObject({ ok: true })
    return made.id
  }

  // Day 1: a road watch tasking with a cache to find; the team remains overnight.
  function dayOne(): { own: number; cache: string } {
    const own = new BriefingStore(campaigns).addMission(id, { kind: 'tasking', cycle: 1, missionType: ROAD_WATCH, target: 'Route 9', summary: 's', status: 'accepted', createdAt: '', updatedAt: '' }).missions[0]!.id
    const cache = place('Cache', '0452 0873')
    expect(service.issue(id, at(1))).toMatchObject({ ok: true })
    expect(service.acceptExport(id, exportText(1, [result(cache, 'completed', '04520873')]), at(2))).toMatchObject({ ok: true })
    expect(service.remainOvernight(id, { people: [], hours: 12 }, at(3))).toMatchObject({ ok: true })
    return { own, cache }
  }

  it('is given in the field, its new task is marked as its own, and each tasking is judged on its own tasks', () => {
    const { own, cache } = dayOne()
    expect(service.followOnDue(id)).toMatchObject({ nights: 1, given: 0 })
    const given = service.giveFollowOn(id, { missionType: 'wiretap', target: 'The line by the ford', summary: 'Tap the line.', grid: '0612 0911' }, at(4))
    expect(given).toMatchObject({ ok: true })
    expect(service.followOnDue(id)).toBeUndefined()
    expect(service.giveFollowOn(id, { missionType: 'wiretap', target: 'Another', summary: 's' }, at(4))).toMatchObject({ ok: false, message: expect.stringMatching(/already has a follow-on/) })
    const follow = new BriefingStore(campaigns).get(id).missions.find((m) => m.followOn)!
    expect(follow).toMatchObject({ status: 'accepted', followOn: { mission: 1, day: 2 } })

    // Placed by hand in the Mission Builder: the new task is the follow-on's, the cache carried from day 1 is not.
    const drop = place('Dead drop', '0612 0911')
    const day2 = service.view(id)!.mission
    expect(day2.instructions.find((i) => i.id === drop)?.followOn).toBe(follow.id)
    expect(day2.instructions.find((i) => i.id === cache)?.followOn).toBeUndefined()
    // The debrief asks the questions of both.
    expect(service.issue(id, at(5))).toMatchObject({ ok: true })
    expect(service.acceptExport(id, exportText(day2.cycle, [result(cache, 'completed', '04520873'), result(drop, 'active', '06120911')]), at(6))).toMatchObject({ ok: true })
    expect(service.view(id)!.debrief?.questions.map((q) => q.id)).toContain(ROAD_WATCH_QUESTION)

    // The road watch saw no traffic but its cache was found; the follow-on's drop was not done.
    const closed = service.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(7))
    expect(closed).toMatchObject({ ok: true, message: expect.stringMatching(/complete\. The follow-on was not finished/) })
    expect(statusOf(own).status).toBe('complete')
    expect(statusOf(follow.id)).toMatchObject({ status: 'cancelled', response: expect.stringMatching(/in grid square 0609: not done/) })
    const last = closed.ok ? closed.mission : undefined
    expect(last?.status).toBe('draft')
  })

  it('a follow-on that got no task is withdrawn when its day goes out, and judges nothing', () => {
    const { own } = dayOne()
    service.giveFollowOn(id, { missionType: 'wiretap', target: 'The line', summary: 's' }, at(4))
    const follow = new BriefingStore(campaigns).get(id).missions.find((m) => m.followOn)!
    const day2 = service.view(id)!.mission
    expect(service.issue(id, at(5))).toMatchObject({ ok: true })
    expect(service.acceptExport(id, exportText(day2.cycle, []), at(6))).toMatchObject({ ok: true })
    expect(service.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(7))).toMatchObject({ ok: true })
    expect(statusOf(follow.id)).toMatchObject({ status: 'cancelled', response: expect.stringMatching(/no task was placed/) })
    expect(statusOf(own).status).toBe('complete')
  })

  it('goes with the mission when it is abandoned, and is never asked for twice in a night', () => {
    dayOne()
    expect(service.markFollowOnAsked(id, at(4))).toMatchObject({ ok: true })
    expect(service.followOnDue(id)).toBeUndefined()
    service.giveFollowOn(id, { missionType: 'wiretap', target: 'The line', summary: 's' }, at(4))
    const follow = new BriefingStore(campaigns).get(id).missions.find((m) => m.followOn)!
    place('Wiretap', '0612 0911')
    expect(service.issue(id, at(5))).toMatchObject({ ok: true })
    expect(service.voidMission(id, 'Rained off.', at(6))).toMatchObject({ ok: true })
    expect(statusOf(follow.id)).toMatchObject({ status: 'cancelled', response: expect.stringMatching(/abandoned/) })
  })
})

describe('what the staff and the FRAGO are given', () => {
  const assets = startingCampaignAssets('nva_vc')
  const record = (id: number, values: WorldRecord['values']): WorldRecord => ({ id, values, createdAt: '', updatedAt: '' })
  const state = emptyWorld()
  state.team.push(record(1, { name: 'RT Viper', status: 'active' }))
  state.entity.push(record(1, { name: 'SECRET CAMP', kind: 'camp', side: 'opfor', map: MAP, grid: '0300 0400', status: 'active', description: 'SECRET CAMP notes' }))
  state.entity.push(record(2, { name: 'FOB 2', kind: 'base', side: 'blufor', map: MAP, grid: '0100 0100', status: 'active' }))
  state.knowledge.push(record(1, { side: 'opfor', belief: 'SECRET BELIEF', status: 'reported', map: MAP }))
  state.knowledge.push(record(2, { side: 'blufor', belief: 'Wire seen along the trail', status: 'reported', map: MAP }))
  const base = emptyMission(5, MAP)
  const cache = { ...newInstruction('generic', base, assets, 'nva')!, label: 'Cache', grid: '0452 0873' }
  const patrol = { ...newInstruction('areaPatrol', base, assets, 'vc', 'localForce')!, label: 'SECRET PATROL', grid: '0470 0890', note: 'SECRET NOTE' }
  const drop = { ...newInstruction('generic', base, assets, 'nva')!, label: 'Dead drop', grid: '0612 0911', followOn: 9 }
  const mission: Mission = {
    ...base,
    day: 2,
    firstCycle: 3,
    team: 1,
    guidance: 'SECRET GUIDANCE',
    concept: 'SECRET CONCEPT',
    instructions: [cache, patrol, drop],
    brief: { title: 'OPORD 7', sections: [{ heading: '2. MISSION', body: 'Watch Route 9.' }], directorNotes: 'SECRET DIRECTOR', writtenAt: '' },
    fragos: [{ item: 8, day: 2, brief: { title: 'FRAGO 0', sections: [], directorNotes: 'SECRET FRAGO NOTES', writtenAt: '' } }]
  }
  const follow = item({ id: 9, team: 1, missionType: 'wiretap', target: 'The line', grid: '06120911', followOn: { mission: 3, day: 2 } })
  const profile = getProfile('sog')
  const guidance = getGuidance('sog')
  const report = { id: 12, cycle: 4, source: 'covey', reliability: 'B' as const, credibility: 2 as const, map: MAP, grid: '06100910', subject: 'Wire', body: 'A line runs north.', createdAt: '' }
  const SECRETS = ['SECRET CAMP', 'SECRET BELIEF', 'SECRET PATROL', 'SECRET NOTE', 'SECRET GUIDANCE', 'SECRET CONCEPT', 'SECRET DIRECTOR', 'SECRET FRAGO NOTES']

  it('the staff’s request is the players’ own picture: nothing of the enemy, the guidance, the concept or the director’s notes', () => {
    const request = followOnRequest({ campaign: { name: 'C', gameTime: '1968-02-01T06:00' }, profile, guidance, mission, state, reports: [report], items: [item({ team: 1 }), follow], offered: guidance.missionTypes, nights: 3, given: 0, rules: [] })
    for (const secret of SECRETS) expect(request.user, secret).not.toContain(secret)
    expect(request.user).toContain('Wire seen along the trail')
    expect(request.user).toContain('"ref": "R12"')
    expect(request.user).toContain('"name": "Cache"')
    expect(request.job).toBe('followOn')
  })

  it('the FRAGO is given the order and only the follow-on’s own task', () => {
    const request = writeFragoRequest({ campaign: { name: 'C', cycle: 5, gameTime: '1968-02-01T06:00' }, profile, guidance, mission, state, reports: [report], items: [follow], places: [], followOn: follow })
    for (const secret of SECRETS) expect(request.user, secret).not.toContain(secret)
    expect(request.user).toContain('Watch Route 9.')
    expect(request.user).toContain('"name": "Dead drop"')
    expect(request.user).not.toContain('"name": "Cache"')
    expect(request.user).toContain('Fragmentary Order')
  })

  it('reads the staff’s answer, keeps only reports it was shown, and measures how far it is from the team', () => {
    expect(readFollowOn('{"give":true,"missionType":"","target":"x","grid":"","summary":"x","basedOn":[],"reason":"r"}')).toBeUndefined()
    const reply = readFollowOn('{"give":true,"missionType":"wiretap","target":"The line","grid":"0612 0911","summary":"Tap it.","basedOn":["R12","R99","N1"],"reason":"r"}')!
    expect(toFollowOn(reply, mission, [report])).toMatchObject({ missionType: 'wiretap', grid: '06120911', basis: [12], team: 1, map: MAP, followOn: { mission: 3, day: 2 } })
    expect(Math.round(metresFromTheTeam('0452 0873', mission)!)).toBe(0)
    expect(Math.round(metresFromTheTeam('0752 0873', mission)!)).toBeGreaterThan(1000)
  })
})
