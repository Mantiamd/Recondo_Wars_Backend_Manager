import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
import { ROAD_WATCH } from '../src/shared/afterAction'
import type { AiJob } from '../src/shared/aiJobs'
import { DEFAULT_AUTONOMY } from '../src/shared/autonomy'
import { getGuidance } from '../src/shared/guidance'
import { newInstruction } from '../src/shared/mission'

// Step 5 of docs/CAMPAIGN_PLAN_PROPOSAL.md through the AI service, with recorded replies (no model is called): the
// staff's follow-on, the plan's step given in the field, the reach, a held one approved too late, the draft told of
// it only once, and the FRAGO.

const MAP = 'rtbf_tien_giang'

describe('a follow-on from the staff, through the AI service', () => {
  let dir: string
  let maps: MapStore
  let campaigns: CampaignStore
  let missions: MissionService
  let service: AiService
  let id: string
  let calls: AiCall[]
  let replies: Partial<Record<AiJob, string>>
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 12, minute))
  const exportText = (cycle: number, results: string[]) =>
    `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results.join(',')}]]]`
  const result = (instruction: string, status: string, grid: string) => `["${instruction}",[["type","generic"],["status","${status}"],["grid","${grid}"]]]`
  const items = () => new BriefingStore(campaigns).get(id).missions
  const pending = () => service.view(id)!.proposals.filter((p) => p.status === 'pending')
  const staff = (over: Record<string, unknown>) =>
    JSON.stringify({ give: true, missionType: 'wiretap', target: 'The line by the ford', grid: '0470 0880', summary: 'Tap the line.', basedOn: [], reason: 'It runs past the team.', ...over })

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-follow-ai-'))
    maps = new MapStore(join(dir, 'maps'))
    await seedBundledMaps(maps, join(__dirname, '..', 'resources', 'maps'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  beforeEach(() => {
    const base = mkdtempSync(join(dir, 'run-'))
    const folder = join(base, `Recon.${MAP}`)
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    campaigns = new CampaignStore(join(base, 'campaigns'))
    const world = new WorldStore(campaigns)
    missions = new MissionService(campaigns, world, maps, missionIo(join(base, 'snapshots')))
    id = campaigns.create({ name: 'Follow', profileId: 'sog', aggressorId: 'nva_vc', maps: [MAP] }).id
    expect(missions.setFolder(id, MAP, folder)).toMatchObject({ ok: true })
    calls = []
    replies = {}
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call): Promise<AiReply> => {
        calls.push(call)
        const text = replies[call.request.job]
        if (text === undefined) throw new Error(`No recorded reply for ${call.request.job}.`)
        return { text, model: 'claude-opus-5-5', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
      }
    }
    service = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
  })

  function place(label: string, grid: string): string {
    const mission = missions.view(id)!.mission
    const made = { ...newInstruction('generic', mission, campaigns.assets(id)!, 'nva')!, label, grid }
    expect(missions.saveDraft(id, { ...mission, instructions: [...mission.instructions, made] })).toMatchObject({ ok: true })
    return made.id
  }

  // Day 1: a road watch tasking (for the plan's first step when given) with a cache to find; the team remains overnight.
  function dayOne(planStep?: number): number {
    const own = new BriefingStore(campaigns).addMission(id, { kind: 'tasking', cycle: 1, missionType: ROAD_WATCH, target: 'Route 9', summary: 's', status: 'accepted', createdAt: '', updatedAt: '', ...(planStep ? { planStep } : {}) }).missions[0]!.id
    const cache = place('Cache', '0452 0873')
    expect(missions.issue(id, at(1))).toMatchObject({ ok: true })
    expect(missions.acceptExport(id, exportText(1, [result(cache, 'completed', '04520873')]), at(2))).toMatchObject({ ok: true })
    expect(missions.remainOvernight(id, { people: [], hours: 12 }, at(3))).toMatchObject({ ok: true })
    return own
  }

  it('gives the plan’s step due tonight even when the staff would give nothing, and asks only once a night', async () => {
    expect(
      missions.setPlan(id, {
        steps: [
          { missionType: ROAD_WATCH, about: 'Watch Route 9.' },
          { missionType: 'wiretap', about: 'Tap the line at the ford.', duringRon: true, grid: '0612 0911' }
        ]
      })
    ).toMatchObject({ ok: true })
    dayOne(1)
    expect(service.view(id)).toMatchObject({ followOnDue: true })
    replies.followOn = staff({ give: false, missionType: '', target: '', grid: '', summary: '' })
    expect(await service.followOn(id, at(4))).toMatchObject({ ok: true })
    expect(calls[0]!.request.user).toContain('Tap the line at the ford.')
    // Day 1's own result reaches the staff, though the after action report is shown only once the team is home.
    expect(calls[0]!.request.user).toContain('gameConfirmedSoFar')
    expect(pending()).toHaveLength(1)
    expect(pending()[0]).toMatchObject({ job: 'followOn' })
    expect(pending()[0]!.problem).toBeFalsy()
    expect(service.settle(id, at(4))).toMatchObject({ ok: true })
    const follow = items().find((m) => m.followOn)
    // A plan step given as it stands takes its type's first target kind.
    expect(follow).toMatchObject({ missionType: 'wiretap', targetKind: 'phoneLine', planStep: 2, status: 'accepted', followOn: { mission: 1, day: 2 } })
    // The staff are told what each type may be about, never what builds it.
    expect(calls[0]!.request.user).toContain('"targetKinds"')
    expect(follow?.grid?.replace(/\s/g, '')).toBe('06120911')
    // Asked once a night, given or not.
    expect(service.view(id)).toMatchObject({ followOnDue: false })
    expect(await service.followOn(id, at(5))).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
  })

  it('gives the plan’s step as it stands when the staff’s own version of it is out of reach', async () => {
    expect(missions.setPlan(id, { steps: [{ missionType: ROAD_WATCH, about: 'Watch Route 9.' }, { missionType: 'wiretap', about: 'Tap the line.', duringRon: true }] })).toMatchObject({ ok: true })
    dayOne(1)
    replies.followOn = staff({ grid: '0950 0100' })
    expect(await service.followOn(id, at(4))).toMatchObject({ ok: true })
    expect(pending()[0]!.problem).toBeFalsy()
    service.settle(id, at(4))
    const follow = items().find((m) => m.followOn)
    expect(follow).toMatchObject({ missionType: 'wiretap', planStep: 2, status: 'accepted' })
    expect(follow?.grid ?? '').not.toContain('0950')
  })

  it('keeps a follow-on to a target kind of its type', async () => {
    dayOne()
    replies.followOn = staff({ targetKind: 'A phone line' })
    expect(await service.followOn(id, at(4))).toMatchObject({ ok: true })
    expect(pending()[0]!.problem).toBeFalsy()
    service.settle(id, at(4))
    expect(items().find((m) => m.followOn)).toMatchObject({ missionType: 'wiretap', targetKind: 'phoneLine' })
  })

  it('refuses a follow-on the staff gave with no grid when its target kind needs one', async () => {
    dayOne()
    replies.followOn = staff({ grid: '' })
    expect(await service.followOn(id, at(4))).toMatchObject({ ok: true })
    expect(pending()[0]!.problem).toBe('A phone line needs a grid.')
  })

  it('refuses a task further from the team than a team in the field can be sent', async () => {
    dayOne()
    replies.followOn = staff({ grid: '0950 0100' })
    expect(await service.followOn(id, at(4))).toMatchObject({ ok: true })
    expect(pending()).toEqual([expect.objectContaining({ problem: expect.stringMatching(/km from the team's nearest task/) })])
    service.settle(id, at(4))
    expect(items().some((m) => m.followOn)).toBe(false)
  })

  it('refuses one held for the game master and approved after its day went to the game', async () => {
    expect(service.setAutonomy(id, { ...DEFAULT_AUTONOMY, followOns: 'hold' })).toMatchObject({ ok: true })
    dayOne()
    replies.followOn = staff({})
    expect(await service.followOn(id, at(4))).toMatchObject({ ok: true })
    expect(service.settle(id, at(4))).toMatchObject({ ok: true, held: 1 })
    expect(missions.issue(id, at(5))).toMatchObject({ ok: true })
    const held = pending()[0]!
    expect(service.decide(id, held.id, true, '', at(6))).toMatchObject({ ok: false })
    expect(items().some((m) => m.followOn)).toBe(false)
  })

  it('says a task is still wanted when a held one is approved after the night’s draft', async () => {
    expect(service.setAutonomy(id, { ...DEFAULT_AUTONOMY, followOns: 'hold' })).toMatchObject({ ok: true })
    dayOne()
    replies.followOn = staff({})
    expect(await service.followOn(id, at(4))).toMatchObject({ ok: true })
    service.settle(id, at(4))
    expect(service.decide(id, pending()[0]!.id, true, '', at(5))).toMatchObject({ ok: true, message: expect.stringMatching(/no task is placed for it yet/) })
    expect(items().find((m) => m.followOn)).toMatchObject({ status: 'accepted' })
  })

  it('tells the planner of the follow-on only while no task is placed for it, and writes the FRAGO once one is', async () => {
    dayOne()
    expect(missions.giveFollowOn(id, { missionType: 'wiretap', target: 'The line by the ford', summary: 'Tap the line.', grid: '0470 0880' }, at(4))).toMatchObject({ ok: true })
    replies.draftMission = JSON.stringify({ title: 'Day two', concept: 'c', instructions: [] })
    await service.draftMission(id, at(5))
    expect(calls.at(-1)!.request.user).toContain('"followOnToday"')
    // No task yet: no FRAGO.
    expect(service.view(id)).toMatchObject({ fragoDue: false })
    expect(await service.writeFrago(id, at(5))).toMatchObject({ ok: false, message: expect.stringMatching(/No task has been placed/) })

    place('Wiretap', '0470 0880')
    await service.draftMission(id, at(6))
    expect(calls.at(-1)!.request.user).not.toContain('"followOnToday"')

    expect(service.view(id)).toMatchObject({ fragoDue: true })
    const form = getGuidance('sog').order.frago!
    replies.writeFrago = JSON.stringify({ title: 'FRAGO 1', ...Object.fromEntries(form.paragraphs.map((p) => [p.key, `${p.heading} text`])), notesForTheDirector: 'n' })
    expect(await service.writeFrago(id, at(7))).toMatchObject({ ok: true })
    const follow = items().find((m) => m.followOn)!
    expect(missions.view(id)!.mission.fragos).toEqual([expect.objectContaining({ item: follow.id, day: 2, brief: expect.objectContaining({ title: 'FRAGO 1' }) })])
    expect(service.view(id)).toMatchObject({ fragoDue: false })
  })

  it('counts a follow-on placed when only its marked target stands for it, a party that is no task of the team’s', async () => {
    dayOne()
    expect(missions.giveFollowOn(id, { missionType: 'pow-snatch', targetKind: 'anySoldier', target: 'A man of the courier party', summary: 'Take one alive.', grid: '0470 0880' }, at(4))).toMatchObject({ ok: true })
    const mission = missions.view(id)!.mission
    const party = { ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'nva')!, label: 'Couriers', grid: '0472 0882' }
    expect(missions.saveDraft(id, { ...mission, instructions: [...mission.instructions, party] })).toMatchObject({ ok: true })
    const follow = items().find((m) => m.followOn)!
    const marked = missions.view(id)!.mission.instructions.find((i) => i.label === 'Couriers')!
    expect(marked).toMatchObject({ leadTarget: follow.id })
    expect(marked.followOn).toBeUndefined()
    expect(service.view(id)).toMatchObject({ fragoDue: true })
    replies.draftMission = JSON.stringify({ title: 'Day two', concept: 'c', instructions: [] })
    await service.draftMission(id, at(5))
    expect(calls.at(-1)!.request.user).not.toContain('"followOnToday"')
  })
})
