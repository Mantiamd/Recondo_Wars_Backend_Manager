import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AiCall, AiProvider, AiReply } from '../src/main/ai/provider'
import { AiService } from '../src/main/aiService'
import { seedMaps } from './seededMaps'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import type { AiJob } from '../src/shared/aiJobs'
import { getGuidance } from '../src/shared/guidance'
import { newInstruction, nextDay } from '../src/shared/mission'
import { STRIKE_QUESTION, strikesFrom } from '../src/shared/strikes'

// The strikes a MACV-SOG team calls in itself (the user, 27 December 2026): the day after it passes a target to air it
// is sent back to assess the damage, whether or not the target was destroyed, and the finding of the target counts as
// its work either way. Played through the services with recorded replies: no model and no game.

const MAP = 'rtbf_tien_giang'
const TARGET = '04550875'

const strike = (grid: string, time = '1015') => ({ method: 'Arc Light', grid, time })
const called = (...rows: Record<string, string>[]) => ({ [STRIKE_QUESTION]: { rows } })

describe('the strikes in the team’s answers', () => {
  it('are the rows with a grid that can be read; the rest are counted, not dropped unseen', () => {
    expect(strikesFrom(called(strike('0455 0875'), { method: 'Air strike', grid: '0455' }, { method: 'Air strike' }))).toEqual({ strikes: [{ grid: TARGET, what: 'Arc Light', time: '1015' }], unread: 2 })
    expect(strikesFrom({})).toEqual({ strikes: [], unread: 0 })
  })
})

describe('a strike the team calls in', () => {
  let dir: string
  let maps: MapStore
  let campaigns: CampaignStore
  let world: WorldStore
  let missions: MissionService
  let service: AiService
  let id: string
  let folder: string
  let calls: AiCall[]
  let replies: Partial<Record<AiJob, string>>
  let minute: number
  // Each step a minute after the last.
  const now = () => new Date(Date.UTC(2026, 11, 27, 12, minute++))
  const items = () => new BriefingStore(campaigns).get(id).missions
  const assessments = () => items().filter((m) => m.missionType === 'bda')
  const covey = () => new BriefingStore(campaigns).get(id).reports.filter((r) => r.source === 'covey')
  const asked = (job: AiJob) => calls.filter((c) => c.request.job === job).at(-1)!.request.user

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-called-'))
    maps = new MapStore(join(dir, 'maps'))
    seedMaps(maps)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  beforeEach(() => {
    const base = mkdtempSync(join(dir, 'run-'))
    folder = join(base, `Recon.${MAP}`)
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    campaigns = new CampaignStore(join(base, 'campaigns'))
    world = new WorldStore(campaigns)
    missions = new MissionService(campaigns, world, maps, missionIo(join(base, 'snapshots')))
    minute = 0
    calls = []
    replies = { draftMission: JSON.stringify({ title: 'Day two', concept: 'c', instructions: [] }), evaluateResults: JSON.stringify({ summary: 's', changes: [] }), opforTurn: JSON.stringify({ assessment: 'Quiet.', intents: [] }), advanceWorld: JSON.stringify({ summary: 'Quiet.', changes: [] }) }
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call): Promise<AiReply> => {
        calls.push(call)
        const text = replies[call.request.job]
        if (text === undefined) throw new Error(`No recorded reply for ${call.request.job}.`)
        return { text, model: 'claude-opus-5-6', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
      }
    }
    service = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
    begin('sog')
  })

  function begin(profileId: 'sog' | 'seal'): void {
    id = campaigns.create({ name: `Strikes ${profileId}`, profileId, aggressorId: profileId === 'sog' ? 'nva' : 'vc', maps: [MAP] }).id
    expect(missions.setFolder(id, MAP, folder)).toMatchObject({ ok: true })
  }

  // The tasking to find a truck park, planned with one, and gone out.
  function goOut(): string {
    new BriefingStore(campaigns).addMission(id, { kind: 'tasking', cycle: 1, missionType: 'target-acquisition', targetKind: 'strikeTarget', target: 'A suspected truck park', map: MAP, grid: '0452 0873', summary: 's', status: 'accepted', createdAt: '', updatedAt: '' })
    const mission = missions.view(id)!.mission
    const made = { ...newInstruction('destroy', mission, campaigns.assets(id)!, 'nva')!, label: 'SECRET TRUCK PARK 4', grid: '0455 0875' }
    expect(missions.saveDraft(id, { ...mission, instructions: [made] })).toMatchObject({ ok: true })
    const marked = missions.view(id)!.mission.instructions[0]!
    expect(marked.leadTarget).toBe(items()[0]!.id)
    send()
    return marked.id
  }

  function send(): void {
    const sent = missions.issue(id, now())
    expect(sent, sent.ok ? '' : sent.message).toMatchObject({ ok: true })
  }

  // The day's results: the target standing or destroyed, and a photo taken 100 m south of each grid, facing it.
  function results(target?: { id: string; destroyed: boolean }, photos: string[] = []): void {
    const cycle = missions.view(id)!.mission.cycle
    const spot = (grid: string) => `${grid.slice(0, 4)}${String(Number(grid.slice(4)) - 10).padStart(4, '0')}`
    const reconPhotos = photos.map((g) => [['takenBy', 'RT'], ['takenAt', [['clock', '09:01'], ['seconds', 85]]], ['grid', spot(g)], ['facing', 0], ['subjects', []]])
    const visit = [['player', 'One-Zero'], ['uid', '0'], ['group', 'RT'], ['items', []], ['photographs', []], ['reconPhotos', reconPhotos], ['soilSamples', []], ['blackboxes', []], ['at', [['clock', '10:15'], ['seconds', 900]]]]
    const rows = [
      ...(target ? [[target.id, [['type', 'destroy'], ['status', target.destroyed ? 'destroyed' : 'spawned'], ['progress', [target.destroyed ? 1 : 0, 1]], ['grid', TARGET], ['completedBy', ''], ['completedAt', []], ['kia', 0]]]] : []),
      ...(photos.length > 0 ? [['it_1', [['type', 'intelTurnIn'], ['grid', '01000100'], ['itemsTotal', 0], ['turnIns', [visit]]]]] : [])
    ]
    const text = JSON.stringify([['header', [['type', 'export'], ['campaignId', id], ['map', MAP], ['cycle', cycle], ['formatVersion', 1]]], ['results', rows]])
    expect(missions.acceptExport(id, text, now())).toMatchObject({ ok: true })
  }

  const remain = (landings?: ReturnType<typeof called>) => missions.remainOvernight(id, { people: [], hours: 24, ...(landings ? { landings } : {}) }, now())
  const close = (answers: Record<string, unknown> = {}) => missions.close(id, { notes: '', hours: 24, people: [], entities: [], answers }, now())

  it('sends the team back the next day to a target that still stands, and counts both days’ work done', async () => {
    const target = goOut()
    results({ id: target, destroyed: false })
    expect(remain(called(strike('0455 0875')))).toMatchObject({ ok: true })

    // Covey reports it, saying nothing of what was there.
    expect(covey()).toHaveLength(1)
    expect(covey()[0]).toMatchObject({ grid: TARGET, subject: 'Air strike' })
    const follow = assessments()[0]!
    expect(assessments()).toHaveLength(1)
    expect(follow).toMatchObject({ targetKind: 'airStrike', status: 'accepted', grid: TARGET, basis: [covey()[0]!.id], followOn: { mission: 1, day: 2 } })
    expect(follow.summary).toContain('grid square 0408')
    expect(JSON.stringify([covey(), follow])).not.toMatch(/SECRET|truck|0455 ?0875 on|\{squares\}/i)

    // The staff are not asked for another, and the FRAGO goes out though nothing is placed for it.
    expect(service.view(id)).toMatchObject({ followOnDue: false, fragoDue: true })
    expect(await service.draftMission(id, now())).toMatchObject({ ok: true, message: expect.not.stringContaining('No task was placed') })
    expect(asked('draftMission')).toContain('"followOnToday"')
    const form = getGuidance('sog').order.frago!
    replies.writeFrago = JSON.stringify({ title: 'FRAGO 1', ...Object.fromEntries(form.paragraphs.map((p) => [p.key, `${p.heading} text`])), notesForTheDirector: 'n' })
    expect(await service.writeFrago(id, now())).toMatchObject({ ok: true })
    const view = JSON.parse(asked('writeFrago').slice(asked('writeFrago').indexOf('{'))) as { whatTheTeamIsSentToDo: { task: string; grid: string }[] }
    expect(view.whatTheTeamIsSentToDo).toEqual([expect.objectContaining({ task: expect.stringMatching(/^Photograph the site/), grid: '0408' })])
    expect(asked('writeFrago')).not.toContain('SECRET')

    // It is still the team's when the day goes out, and a photo of the place completes it.
    send()
    expect(assessments()[0]!.status).toBe('accepted')
    results({ id: target, destroyed: false }, [TARGET])
    expect(close()).toMatchObject({ ok: true })
    expect(items().map((m) => [m.missionType, m.status])).toEqual(expect.arrayContaining([['target-acquisition', 'complete'], ['bda', 'complete']]))
    expect(assessments()).toHaveLength(1)
    const tasks = missions.view(id)!.afterAction!.report.tasks
    expect(tasks).toContainEqual(expect.objectContaining({ name: 'A suspected truck park', outcome: 'done', outcomeText: 'Found and struck, damage not assessed' }))
    expect(JSON.stringify(tasks)).not.toContain('SECRET')
  })

  it('sends the team back in the same words when the target was destroyed', () => {
    const words = (destroyed: boolean) => {
      begin('sog')
      const target = goOut()
      results({ id: target, destroyed })
      expect(remain(called(strike('0455 0875')))).toMatchObject({ ok: true })
      const { target: what, summary, targetKind } = assessments()[0]!
      return { what, summary, targetKind, report: covey()[0]!.body }
    }
    expect(words(true)).toEqual(words(false))
  })

  it('makes it the next tasking when the team came home after the strike, given once', () => {
    const target = goOut()
    results({ id: target, destroyed: true })
    expect(close(called(strike('0455 0875'), strike('0610 0720', '1130')))).toMatchObject({ ok: true, message: expect.stringMatching(/assess the air strikes/) })
    const [next] = assessments()
    expect(next).toMatchObject({ status: 'open', targetKind: 'airStrike', basis: covey().map((r) => r.id).sort((a, b) => a - b) })
    expect(next!.followOn).toBeUndefined()
    expect(next!.summary).toContain('grid squares 0408 and 0607')
    // It is what the next mission is planned to, so the staff are not asked for a tasking.
    expect(missions.view(id)!.activeItems).toBe(1)

    // One of the two places photographed is not enough; and a tasking not finished is not given again by the app.
    const mission = missions.view(id)!.mission
    expect(missions.saveDraft(id, { ...mission, instructions: [{ ...newInstruction('footPatrol', mission, campaigns.assets(id)!, 'nva')!, label: 'Clearing party', grid: '0460 0880' }] })).toMatchObject({ ok: true })
    new BriefingStore(campaigns).updateMission(id, next!.id, { status: 'accepted', updatedAt: '' })
    send()
    results(undefined, [TARGET])
    expect(close()).toMatchObject({ ok: true })
    expect(assessments()).toHaveLength(1)
    expect(assessments()[0]).toMatchObject({ status: 'cancelled', response: expect.stringMatching(/not every place that was struck was photographed/) })
  })

  it('makes it the next tasking when the team was brought home before it could assess the strike', () => {
    const target = goOut()
    results({ id: target, destroyed: false })
    expect(remain(called(strike('0455 0875')))).toMatchObject({ ok: true })
    send()
    results({ id: target, destroyed: false })
    // The last debrief gives the strike again: it is the same one, reported once.
    expect(close(called(strike('0455 0875')))).toMatchObject({ ok: true })
    expect(covey()).toHaveLength(1)
    expect(assessments().map((m) => [m.followOn !== undefined, m.status])).toEqual(expect.arrayContaining([[true, 'cancelled'], [false, 'open']]))
    expect(assessments()).toHaveLength(2)
  })

  it('counts no photo taken on the day of the strike', () => {
    const target = goOut()
    results({ id: target, destroyed: false }, [TARGET])
    expect(remain(called(strike('0455 0875')))).toMatchObject({ ok: true })
    send()
    results({ id: target, destroyed: false })
    expect(close()).toMatchObject({ ok: true })
    expect(assessments().find((m) => m.followOn)).toMatchObject({ status: 'cancelled' })
  })

  it('does not credit a strike put in well away from the target', () => {
    const target = goOut()
    results({ id: target, destroyed: false })
    expect(close(called(strike('0610 0720')))).toMatchObject({ ok: true })
    expect(items().find((m) => m.missionType === 'target-acquisition')).toMatchObject({ status: 'cancelled', response: expect.stringMatching(/neither destroyed nor struck/) })
  })

  it('asks for a strike’s grid rather than dropping it, and changes nothing until it is given', () => {
    const target = goOut()
    results({ id: target, destroyed: false })
    expect(remain(called({ method: 'Arc Light', grid: '0455' }))).toMatchObject({ ok: false, message: expect.stringMatching(/no 8-digit grid/) })
    expect(close(called({ method: 'Arc Light' }))).toMatchObject({ ok: false, message: expect.stringMatching(/no 8-digit grid/) })
    expect(missions.view(id)!.mission).toMatchObject({ status: 'results', cycle: 1 })
    expect(covey()).toHaveLength(0)
  })

  it('keeps a day’s strikes to that day', () => {
    const target = goOut()
    results({ id: target, destroyed: false })
    expect(remain(called(strike('0455 0875')))).toMatchObject({ ok: true })
    expect(missions.view(id)!.mission.strikes).toBeUndefined()
    expect(nextDay({ ...missions.view(id)!.mission, strikes: [{ grid: TARGET }] }, undefined).strikes).toBeUndefined()
    expect(missions.strikesCalled(id)).toEqual([{ map: MAP, grid: TARGET }])
  })

  it('is told to the game master and never to the enemy commander', async () => {
    const target = goOut()
    results({ id: target, destroyed: false })
    expect(remain(called(strike('0455 0875')))).toMatchObject({ ok: true })
    expect(await service.evaluateResults(id, now())).toMatchObject({ ok: true })
    expect(asked('evaluateResults')).toContain('"airStrikesTheTeamCalledIn"')
    expect(await service.advanceWorld(id, now())).toMatchObject({ ok: true })
    expect(asked('opforTurn')).not.toMatch(/airStrikesTheTeamCalledIn|Arc Light|Covey/)
  })

  it('never ends the campaign’s objective unless the target was destroyed', () => {
    const finish = (destroyed: boolean) => {
      begin('sog')
      world.apply(id, { op: 'create', table: 'entity', values: { name: 'Binh Tram 14', kind: 'installation', side: 'opfor', theater: 1, map: MAP, grid: TARGET, status: 'active' } }, { actor: 'human' })
      expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: 'Find the way station and see it destroyed.', finish: { missionType: 'target-acquisition', targetKind: 'strikeTarget' } } }, now())).toMatchObject({ ok: true })
      const target = goOut()
      // The lead is the objective's finish, given since the objective was set.
      campaigns.withDb(id, (db) => db.prepare("UPDATE mission_item SET stage = 'finish', created_at = ?").run(now().toISOString()))
      results({ id: target, destroyed })
      expect(close(called(strike('0455 0875')))).toMatchObject({ ok: true })
      expect(items().find((m) => m.missionType === 'target-acquisition')!.status).toBe('complete')
      return missions.chain(id)
    }
    expect(finish(false)).toBeDefined()
    expect(finish(true)).toBeUndefined()
  })

  it('is asked of MACV-SOG only', () => {
    const ids = () => missions.view(id)!.debrief?.questions.map((q) => q.id) ?? []
    const target = goOut()
    results({ id: target, destroyed: false })
    expect(ids()).toContain(STRIKE_QUESTION)
    begin('seal')
    const mission = missions.view(id)!.mission
    expect(missions.saveDraft(id, { ...mission, instructions: [{ ...newInstruction('generic', mission, campaigns.assets(id)!, 'vc')!, label: 'Cache', grid: '0455 0875' }] })).toMatchObject({ ok: true })
    send()
    results()
    expect(ids().length).toBeGreaterThan(0)
    expect(ids()).not.toContain(STRIKE_QUESTION)
  })
})
