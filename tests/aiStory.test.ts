import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AiCall, AiProvider } from '../src/main/ai/provider'
import { AiService } from '../src/main/aiService'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { SCREENS } from '../src/renderer/navigation'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import { writeOpordRequest } from '../src/shared/aiBrief'
import { draftMissionRequest } from '../src/shared/aiDraft'
import { AI_JOBS, evaluateResultsRequest, JOB_LABELS, storyView, type AiJob, type GmStory } from '../src/shared/aiJobs'
import { checkCharacters, cleanStoryEdit, opforStoryOf, gmStoryOf, journalOf, journalText, playerStoryOf, readBackstory, readDigest, readJournal, recordOf, writeDigestRequest, writeJournalRequest, type StoryEntry } from '../src/shared/aiStory'
import { advanceWorldRequest, findOpportunitiesRequest, opforTurnRequest } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { prepareMission, prepareReport } from '../src/shared/briefing'
import { getGuidance } from '../src/shared/guidance'
import { emptyMission, newInstruction } from '../src/shared/mission'
import { getProfile } from '../src/shared/profiles'
import prompts from '../src/shared/prompts.json'
import { defaultTheater, emptyWorld, emptyWorldData } from '../src/shared/world'

const MAP = 'rtbf_tien_giang'

const BACKSTORY = JSON.stringify({
  title: 'Background: Detachment Golf, Nha Be',
  forThePlayers: 'The detachment arrived at Nha Be in January.\n\nLittle is held on the enemy in the district.',
  forTheGameMaster: 'GM-TRUTH The Viet Cong tax the canal villages to feed a main force battalion.',
  characters: [
    { name: 'Tran Van Hai', side: 'opfor', role: 'district cadre', areaName: 'Canal junction', description: 'Collects the rice tax.', reason: 'A recurring target.' },
    { name: 'Lt Hollis', side: 'blufor', role: 'NILO, Nha Be', areaName: null, description: 'Runs the agent net.', reason: 'The voice of the briefings.' },
    { name: 'Tran Van Hai', side: 'opfor', role: 'again', areaName: null, description: 'A repeat.', reason: 'Should be refused.' },
    { name: 'Nobody', side: 'martian', role: 'x', areaName: null, description: 'y', reason: 'z' }
  ]
})
const DIGEST = JSON.stringify({ missionDigest: 'GM-TRUTH The canal camp lost three men and now expects a second visit.', campaignSoFar: 'GM-TRUTH After one mission the cadre knows the SEALs work the canal.' })
const JOURNAL = JSON.stringify({ title: '25 Jan 1968. Alfa Platoon, canal patrol', entry: 'Alfa Platoon inserted at dusk.\n\nPhotographs were taken of the landing. PO2 Miller was wounded.' })

const entry = (over: Partial<StoryEntry>): StoryEntry => ({ id: 1, kind: 'mission', view: 'gm', cycle: 1, title: 't', text: 'x', gameTime: '1968-01-25T06:00', createdAt: '', ...over })

describe('the story as it is kept and handed on', () => {
  const entries = [
    entry({ id: 1, kind: 'backstory', view: 'gm', cycle: 0, text: 'gm background' }),
    entry({ id: 2, kind: 'backstory', view: 'blufor', cycle: 0, text: 'unit background' }),
    ...[1, 3, 4, 6, 7].flatMap((cycle, i) => [
      entry({ id: 10 + i * 3, cycle, text: `gm mission ${cycle}` }),
      entry({ id: 11 + i * 3, kind: 'campaign', cycle, text: `so far ${cycle}` }),
      entry({ id: 12 + i * 3, view: 'blufor', cycle, title: `entry ${cycle}`, text: `journal ${cycle}` })
    ])
  ]

  it('keeps the two views apart', () => {
    expect(journalOf(entries)).toMatchObject({ background: { text: 'unit background' }, entries: [{ text: 'journal 7' }, { text: 'journal 6' }, { text: 'journal 4' }, { text: 'journal 3' }, { text: 'journal 1' }] })
    expect(JSON.stringify(journalOf(entries))).not.toContain('gm ')
    expect(recordOf(entries)).toMatchObject({ background: { text: 'gm background' }, campaignSoFar: { text: 'so far 7' }, missions: [{ text: 'gm mission 7' }, {}, {}, {}, {}] })
    expect(JSON.stringify(recordOf(entries))).not.toContain('journal')
  })

  it('gives a job the background, the newest running account and only the last few missions', () => {
    expect(gmStoryOf(entries)).toEqual({ background: 'gm background', campaignSoFar: 'so far 7', recentMissions: [{ cycle: 4, title: 't', text: 'gm mission 4' }, { cycle: 6, title: 't', text: 'gm mission 6' }, { cycle: 7, title: 't', text: 'gm mission 7' }] })
    expect(playerStoryOf(entries)).toEqual({ background: 'unit background', journal: [{ title: 'entry 6', text: 'journal 6' }, { title: 'entry 7', text: 'journal 7' }] })
    expect(gmStoryOf([])).toBeUndefined()
    expect(playerStoryOf([])).toBeUndefined()
    expect(storyView(undefined)).toEqual({})
  })

  it('takes the running account written last, when a team finishes an earlier mission after a later one', () => {
    const late = [
      entry({ id: 1, kind: 'campaign', view: 'gm', cycle: 5, text: 'Alpha’s mission of cycle 5', createdAt: '2026-12-01T10:00:00.000Z' }),
      entry({ id: 2, kind: 'campaign', view: 'gm', cycle: 4, text: 'Alpha’s of cycle 5, then Bravo’s of cycle 4', createdAt: '2026-12-02T10:00:00.000Z' })
    ]
    expect(gmStoryOf(late)!.campaignSoFar).toBe('Alpha’s of cycle 5, then Bravo’s of cycle 4')
    expect(recordOf([...late].reverse()).campaignSoFar!.id).toBe(2)
  })

  it('hands the enemy commander only what it wrote itself', () => {
    const enemy = [
      ...entries,
      ...[2, 5, 6, 8].flatMap((cycle, i) => [entry({ id: 50 + i * 2, kind: 'turn', view: 'opfor', cycle, text: `turn ${cycle}` }), entry({ id: 51 + i * 2, kind: 'plan', view: 'opfor', cycle, text: `plan ${cycle}` })])
    ]
    expect(opforStoryOf(enemy)).toEqual({ standingPlan: 'plan 8', earlierTurns: [{ cycle: 5, text: 'turn 5' }, { cycle: 6, text: 'turn 6' }, { cycle: 8, text: 'turn 8' }] })
    expect(opforStoryOf(entries)).toBeUndefined()
    const request = opforTurnRequest({ campaign: { name: 'x', cycle: 9, gameTime: '1968-02-01T06:00', blufor: 'SEAL Teams', enemy: 'Viet Cong' }, hours: 24, assets: startingCampaignAssets('vc'), state: emptyWorld(), opforStory: opforStoryOf(enemy) })
    expect(request.user).toContain('plan 8')
    expect(request.user).not.toContain('gm ')
    expect(request.user).not.toContain('journal')
    // The enemy's record is the game master's to read, never the players'.
    expect(recordOf(enemy)).toMatchObject({ enemyPlan: { text: 'plan 8' }, enemyTurns: [{ text: 'turn 8' }, {}, {}, {}] })
    expect(JSON.stringify(journalOf(enemy))).not.toContain('plan')
    expect(JSON.stringify(gmStoryOf(enemy))).not.toContain('plan 8')
  })

  it('takes a correction by hand only with a heading and some words', () => {
    expect(cleanStoryEdit({ title: ' A ', text: ' B ' })).toEqual({ title: 'A', text: 'B' })
    expect(cleanStoryEdit({ title: '', text: 'B' })).toBeUndefined()
    expect(cleanStoryEdit({ title: 'A', text: 'x'.repeat(6001) })).toBeUndefined()
    expect(cleanStoryEdit('nope')).toBeUndefined()
  })

  it('copies out as plain text, background first and entries in the order they happened', () => {
    const text = journalText(journalOf(entries))
    expect(text.indexOf('unit background')).toBeLessThan(text.indexOf('journal 1'))
    expect(text.indexOf('journal 1')).toBeLessThan(text.indexOf('journal 7'))
  })

  it('reads only answers of the shape asked for', () => {
    expect(readBackstory(BACKSTORY)).toMatchObject({ title: 'Background: Detachment Golf, Nha Be', characters: [{ name: 'Tran Van Hai' }, {}, {}, {}] })
    expect(readBackstory('{"title":"x","forThePlayers":"y"}')).toBeUndefined()
    expect(readDigest(DIGEST)).toMatchObject({ missionDigest: expect.stringContaining('canal camp') })
    expect(readDigest('{"missionDigest":""}')).toBeUndefined()
    expect(readJournal(JOURNAL)).toMatchObject({ title: expect.stringContaining('Alfa Platoon') })
    expect(readJournal('not json')).toBeUndefined()
  })

  it('has a label, a prompt and the author’s rules line for every job', () => {
    for (const job of AI_JOBS) {
      expect(JOB_LABELS[job]).toBeTruthy()
      expect((prompts as Record<AiJob, { system: string[] }>)[job].system.at(-1)).toContain('rules from the campaign')
    }
  })

  it('turns characters into world entities, refusing a repeat', () => {
    const campaign = { name: 'Game Warden', maps: [MAP], cycle: 0 }
    const proposals = checkCharacters(readBackstory(BACKSTORY)!, defaultTheater(emptyWorldData(), campaign, new Date(0))!.data, campaign)
    expect(proposals.map((p) => [(p.change as { values: Record<string, unknown> }).values.side, p.problem !== undefined])).toEqual([['opfor', false], ['blufor', false], ['opfor', true], ['civilian', false]])
    expect(proposals[0]!.change).toMatchObject({ op: 'create', table: 'entity', areaName: 'Canal junction', values: { name: 'Tran Van Hai', kind: 'character', description: 'district cadre. Collects the rice tax.' } })
  })
})

describe('who is given which story', () => {
  const gm: GmStory = { background: 'GM-TRUTH background', campaignSoFar: 'GM-TRUTH so far', recentMissions: [{ cycle: 1, title: 'Canal', text: 'GM-TRUTH digest' }] }
  const campaign = { name: 'Game Warden', cycle: 2, gameTime: '1968-01-26T06:00', blufor: 'SEAL Teams', enemy: 'Viet Cong' }
  const assets = startingCampaignAssets('vc')
  const state = emptyWorld()
  const world = { campaign, hours: 24, assets, state, story: gm }

  it('gives the game master’s jobs the game master’s record', () => {
    const mission = emptyMission(2, MAP)
    for (const request of [
      evaluateResultsRequest({ campaign, mission, results: [], state, story: gm }),
      draftMissionRequest({ campaign, mission, assets, state, story: gm }),
      advanceWorldRequest(world, { assessment: '', intents: [] }),
      findOpportunitiesRequest({ ...world, guidance: getGuidance('seal'), briefer: getProfile('seal').briefer, reports: [], items: [], room: 1 })
    ]) {
      expect(request.user, request.job).toContain('theCampaignSoFar')
      expect(request.user, request.job).toContain('GM-TRUTH digest')
      expect(request.system, request.job).toContain('theCampaignSoFar')
    }
    // With no story yet the request is as it always was.
    expect(evaluateResultsRequest({ campaign, mission, results: [], state }).user).not.toContain('theCampaignSoFar')
  })

  it('never gives the enemy commander either story', () => {
    const request = opforTurnRequest(world)
    expect(request.user).not.toContain('GM-TRUTH')
    expect(request.user).not.toContain('theCampaignSoFar')
  })

  it('gives the order writer the unit’s own journal and nothing of the game master’s', () => {
    const request = writeOpordRequest({ campaign, profile: getProfile('seal'), guidance: getGuidance('seal'), mission: emptyMission(2, MAP), state, reports: [], items: [], places: [], story: { background: 'unit background', journal: [{ title: 'entry 1', text: 'journal 1' }] } })
    expect(request.user).toContain('theUnitsOwnRecord')
    expect(request.user).toContain('journal 1')
    expect(request.system).toContain('theUnitsOwnRecord')
  })
})

describe('writing the campaign’s story', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let missions: MissionService
  let service: AiService
  let id: string
  let calls: AiCall[]
  let failing: AiJob | undefined

  const SECRETS = ['SECRET CAMP', 'SECRET BELIEF', 'SECRET PATROL', 'SECRET GUIDANCE', 'SECRET CONCEPT', 'SECRET NOTE', 'SECRET DIRECTOR', 'GM-TRUTH']
  const asked = (job: AiJob) => calls.filter((c) => c.request.job === job)

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-story-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    calls = []
    failing = undefined
    const replies: Partial<Record<AiJob, string>> = { writeBackstory: BACKSTORY, writeDigest: DIGEST, writeJournal: JOURNAL, evaluateResults: JSON.stringify({ summary: 'GM-TRUTH The camp was surprised.', changes: [] }) }
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call) => {
        calls.push(call)
        const text = call.request.job === failing ? 'Sorry, no.' : (replies[call.request.job] ?? '{}')
        return { text, model: 'claude-opus-5-5', usage: { inputTokens: 2000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
      }
    }
    service = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  // Both sides in the world, an area, and a mission with one task for the team and one enemy patrol.
  function fill(): void {
    const human = { actor: 'human' as const }
    world.apply(id, { op: 'create', table: 'area', values: { name: 'Canal junction', theater: 1, map: MAP } }, human)
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Alfa Platoon', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', team: 1, status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'entity', values: { name: 'SECRET CAMP', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '0300 0400', status: 'active', description: 'SECRET CAMP notes' } }, human)
    world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'SECRET BELIEF', status: 'reported' } }, human)
    const campaign = campaigns.get(id)!
    const briefing = new BriefingStore(campaigns)
    const report = prepareReport({ source: 'agent-net', reliability: 'B', credibility: 3, map: MAP, grid: '0500 0600', subject: 'Sampans at night', body: 'Three sampans seen unloading.' }, campaign)
    if ('problem' in report) throw new Error(report.problem)
    briefing.addReport(id, { ...report.value, cycle: 1 })
    const lead = prepareMission({ missionType: 'ambush', target: 'Canal junction', map: MAP, grid: '0510 0610', summary: 'Tax collectors use the junction.' }, campaign, [], campaign.cycle)
    if ('problem' in lead) throw new Error(lead.problem)
    briefing.addMission(id, { ...lead.value, status: 'accepted' })
  }

  function play(): void {
    const mission = missions.view(id)!.mission
    const assets = campaigns.assets(id)!
    mission.title = 'Night watch'
    mission.guidance = 'SECRET GUIDANCE'
    mission.concept = 'SECRET CONCEPT'
    mission.instructions.push({ ...newInstruction('photograph', mission, assets, 'vc', 'localForce')!, label: 'River landing', grid: '0452 0873' })
    mission.instructions.push({ ...newInstruction('areaPatrol', mission, assets, 'vc', 'localForce')!, label: 'SECRET PATROL', grid: '0460 0880', note: 'SECRET NOTE' })
    expect(missions.saveDraft(id, mission)).toMatchObject({ ok: true })
    expect(missions.setBrief(id, { title: 'Patrol order 1', sections: [{ heading: '2. MISSION', body: 'Photograph the river landing.' }], directorNotes: 'SECRET DIRECTOR', writtenAt: new Date().toISOString() })).toMatchObject({ ok: true })
    expect(missions.setParty(id, 1, [1])).toMatchObject({ ok: true })
    expect(missions.issue(id, new Date(), join(dir, 'rw_import.txt'))).toMatchObject({ ok: true })
    const results =
      `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",1],["formatVersion",1]]],["results",[` +
      '["photograph_1_1",[["type","photograph"],["status","completed"],["grid","04520873"],["photoTaken",true],["photoTakenBy","Alfa"]]],' +
      '["areaPatrol_1_1",[["type","areaPatrol"],["grid","04600880"],["kia",2],["detected",true]]]]]]'
    expect(missions.acceptExport(id, results)).toMatchObject({ ok: true })
    expect(missions.close(id, { notes: 'Compromised on the way out.', hours: 24, people: [{ id: 1, status: 'wounded' }], entities: [] })).toMatchObject({ ok: true })
  }

  it('puts the journal in the Team Room and the record under Game Master', () => {
    expect(SCREENS.find((s) => s.id === 'journal')).toMatchObject({ group: 'Team Room' })
    expect(SCREENS.find((s) => s.id === 'journal')!.devOnly).toBeUndefined()
    expect(SCREENS.find((s) => s.id === 'record')).toMatchObject({ group: 'Game Master', devOnly: true })
  })

  it('writes the background from the world, once, with its characters as proposals', async () => {
    expect(await service.writeBackstory(id, '', false)).toEqual({ ok: false, message: 'Lay out the campaign world first: the background is written from it.' })
    fill()
    const written = await service.writeBackstory(id, 'A spring offensive is coming.', false)
    expect(written).toMatchObject({ ok: true, message: expect.stringContaining('The campaign background is written, with 4 characters proposed') })
    expect(asked('writeBackstory')).toHaveLength(1)
    // The game master sees the true world to write from.
    expect(calls[0]!.request.user).toContain('SECRET CAMP')
    expect(calls[0]!.request.user).toContain('A spring offensive is coming.')

    expect(service.journal(id)).toMatchObject({ background: { title: 'Background: Detachment Golf, Nha Be', text: expect.stringContaining('Little is held') }, entries: [] })
    expect(JSON.stringify(service.journal(id))).not.toContain('GM-TRUTH')
    expect(service.campaignRecord(id)).toMatchObject({ background: { text: expect.stringContaining('GM-TRUTH') }, missions: [] })

    // Characters go through the change service like anything else the model proposes.
    expect(service.settle(id)).toMatchObject({ ok: true, message: '3 applied, 1 set aside.' })
    const characters = world.state(id)!.entity.filter((e) => e.values.kind === 'character')
    expect(characters.map((c) => [c.values.name, c.values.side, c.values.area])).toEqual([['Tran Van Hai', 'opfor', 1], ['Lt Hollis', 'blufor', null], ['Nobody', 'civilian', null]])

    // Asked again, it is not written or paid for again unless asked to.
    expect(await service.writeBackstory(id, '', false)).toMatchObject({ ok: true, message: 'The campaign background is already written.' })
    expect(asked('writeBackstory')).toHaveLength(1)
    expect(await service.writeBackstory(id, '', true)).toMatchObject({ ok: true })
    expect(asked('writeBackstory')).toHaveLength(2)
    expect(asked('writeBackstory')[1]!.request.user).toContain('Tran Van Hai')
  })

  it('writes up a finished mission twice over: the truth for the game master, the unit’s own entry for the team', async () => {
    fill()
    expect(await service.writeStory(id, false)).toEqual({ ok: false, message: 'No mission has finished yet, so there is nothing to write up.' })
    await service.writeBackstory(id, '', false)
    play()
    expect(await service.evaluateResults(id)).toMatchObject({ ok: true })
    expect(await service.writeStory(id, false)).toMatchObject({ ok: true, message: expect.stringContaining('The mission of cycle 1 is written up') })

    // The game master's digest is written from everything, including its own evaluation and its background.
    const digest = asked('writeDigest')[0]!.request.user
    for (const text of ['SECRET PATROL', 'SECRET GUIDANCE', 'SECRET CONCEPT', 'The camp was surprised', 'Compromised on the way out.', 'Find and photograph the target', 'GM-TRUTH The Viet Cong tax']) expect(digest).toContain(text)

    // The journal is written from the players' picture only.
    const journal = asked('writeJournal')[0]!.request.user
    for (const secret of [...SECRETS, 'areaPatrol', '04600880', '03000400']) expect(journal, secret).not.toContain(secret)
    for (const text of ['Patrol order 1', 'Photograph the river landing.', 'Miller', 'wounded', 'Compromised on the way out.', 'Find and photograph the target', 'Sampans at night', 'Tax collectors use the junction.', 'Little is held on the enemy', 'Alfa Platoon']) expect(journal, text).toContain(text)
    expect(asked('writeJournal')[0]!.request.system).not.toContain('game master')

    expect(service.journal(id)).toMatchObject({ entries: [{ kind: 'mission', view: 'blufor', cycle: 1, title: '25 Jan 1968. Alfa Platoon, canal patrol', text: expect.stringContaining('PO2 Miller was wounded') }] })
    expect(JSON.stringify(service.journal(id))).not.toContain('GM-TRUTH')
    expect(service.campaignRecord(id)).toMatchObject({ campaignSoFar: { cycle: 1, text: expect.stringContaining('the cadre knows') }, missions: [{ cycle: 1, title: 'Night watch', text: expect.stringContaining('lost three men') }] })
    expect(service.view(id)!.runs.slice(0, 2).map((r) => [r.job, r.status])).toEqual([['writeJournal', 'ok'], ['writeDigest', 'ok']])

    // Written once: asking again costs nothing, and writing again replaces rather than adds.
    expect(await service.writeStory(id, false)).toMatchObject({ ok: true, message: 'The mission of cycle 1 is already written up.' })
    expect(calls.filter((c) => c.request.job === 'writeDigest' || c.request.job === 'writeJournal')).toHaveLength(2)
    expect(await service.writeStory(id, true)).toMatchObject({ ok: true })
    expect(service.journal(id)!.entries).toHaveLength(1)
    expect(service.campaignRecord(id)!.missions).toHaveLength(1)
    // Written again, a mission is not handed its own earlier account as if it were history.
    expect(asked('writeDigest')[1]!.request.user).not.toContain('lost three men')
  })

  it('feeds the story back: the next order is given the journal, and the next jobs of the game master its record', async () => {
    fill()
    await service.writeBackstory(id, '', false)
    play()
    await service.evaluateResults(id)
    await service.writeStory(id, false)

    const next = missions.view(id)!.mission
    next.instructions.push({ ...newInstruction('photograph', next, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Second landing', grid: '0462 0883' })
    expect(missions.saveDraft(id, next)).toMatchObject({ ok: true })
    expect(await service.writeOpord(id)).toMatchObject({ ok: false })
    const order = asked('writeOpord')[0]!.request.user
    expect(order).toContain('PO2 Miller was wounded')
    expect(order).toContain('Little is held on the enemy')
    expect(order).not.toContain('GM-TRUTH')
  })

  it('lets an entry be corrected by hand, and gives the AI the corrected words', async () => {
    fill()
    await service.writeBackstory(id, '', false)
    const background = service.campaignRecord(id)!.background!
    expect(service.editStory(id, background.id, { title: 'Background', text: 'CORRECTED The battalion is at half strength.' })).toEqual({ ok: true })
    expect(service.campaignRecord(id)!.background).toMatchObject({ title: 'Background', text: 'CORRECTED The battalion is at half strength.', kind: 'backstory', view: 'gm' })
    expect(service.editStory(id, background.id, { title: '', text: 'x' })).toMatchObject({ ok: false })
    expect(service.editStory(id, 999, { title: 'a', text: 'b' })).toEqual({ ok: false, message: 'That entry is no longer there.' })
    // The players' copy is its own entry and is not touched.
    expect(service.journal(id)!.background!.text).toContain('Little is held')
    play()
    await service.writeStory(id, false)
    expect(asked('writeDigest')[0]!.request.user).toContain('CORRECTED The battalion is at half strength.')
  })

  it('picks up where it left off when only the journal failed', async () => {
    fill()
    play()
    failing = 'writeJournal'
    const result = await service.writeStory(id, false)
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('The game master’s digest was written, but the journal entry was not') })
    expect(service.campaignRecord(id)!.missions).toHaveLength(1)
    expect(service.journal(id)!.entries).toHaveLength(0)
    failing = undefined
    expect(await service.writeStory(id, false)).toMatchObject({ ok: true })
    expect(asked('writeDigest')).toHaveLength(1)
    expect(asked('writeJournal')).toHaveLength(2)
    expect(service.journal(id)!.entries).toHaveLength(1)
  })

  it('writes the journal request from the players’ picture alone, whatever the mission holds', () => {
    fill()
    play()
    const operation = missions.lastOperation(id)!
    const briefing = new BriefingStore(campaigns).get(id)
    const request = writeJournalRequest({ campaign: { name: 'Game Warden', gameTime: campaigns.get(id)!.gameTime }, profile: getProfile('seal'), guidance: getGuidance('seal'), operation, state: world.state(id)!, reports: briefing.reports, items: briefing.missions })
    for (const secret of SECRETS) expect(request.user, secret).not.toContain(secret)
    expect(request.job).toBe('writeJournal')
  })

  it('gives the team’s debrief answers to the digest whole, and to the journal less those for the game master alone', () => {
    fill()
    play()
    const operation = missions.lastOperation(id)!
    const last = operation.days.at(-1)!
    last.debriefAnswers = [
      { id: 'route', section: 'Movement', question: 'Which way?', answer: 'Along the canal.' },
      { id: 'detection', section: 'Contact', question: 'Were you detected?', answer: 'Detected. Dogs on the far bank.', gameMasterOnly: true }
    ]
    const briefing = new BriefingStore(campaigns).get(id)
    const journal = writeJournalRequest({ campaign: { name: 'Game Warden', gameTime: campaigns.get(id)!.gameTime }, profile: getProfile('seal'), guidance: getGuidance('seal'), operation, state: world.state(id)!, reports: briefing.reports, items: briefing.missions })
    expect(journal.user).toContain('Along the canal.')
    expect(journal.user).not.toContain('Dogs on the far bank')
    const digest = writeDigestRequest({ campaign: { name: 'Game Warden', gameTime: campaigns.get(id)!.gameTime, blufor: 'SEAL Teams', enemy: 'VC' }, operation, state: world.state(id)!, evaluations: [], changes: [] })
    expect(digest.user).toContain('Dogs on the far bank')
  })
})
