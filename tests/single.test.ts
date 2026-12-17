import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { writeOpordRequest } from '../src/shared/aiBrief'
import { draftMissionRequest } from '../src/shared/aiDraft'
import type { AiView } from '../src/shared/aiJobs'
import type { AiResult, MissionResult, MissionView, WorldResult } from '../src/shared/api'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { cleanNewCampaign, type CampaignSummary } from '../src/shared/campaign'
import { getGuidance } from '../src/shared/guidance'
import { cleanMission, emptyMission, type Mission } from '../src/shared/mission'
import { getProfile } from '../src/shared/profiles'
import { generateSingle, type SingleApi } from '../src/shared/runThrough'
import { membersFrom, setUpSingle, singleKind, singleKinds, singleSetupProblem, singleTypes } from '../src/shared/single'
import { emptyWorld, type Change } from '../src/shared/world'

const dir = mkdtempSync(join(tmpdir(), 'rwbm-single-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const NEW = { name: 'Road watch', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'], kind: 'single', gameTime: '1968-11-02T04:30' }

describe('a single mission is a save of its own kind', () => {
  it('takes one map and its own date and time', () => {
    expect(cleanNewCampaign(NEW)).toMatchObject({ campaign: { kind: 'single', gameTime: '1968-11-02T04:30', maps: ['rtbf_oscar_eight'] } })
    expect(cleanNewCampaign({ ...NEW, maps: ['rtbf_oscar_eight', 'rtbf_tien_giang'] })).toMatchObject({ problem: expect.stringContaining('one map') })
    expect(cleanNewCampaign({ ...NEW, gameTime: 'tomorrow' })).toMatchObject({ problem: expect.stringContaining('date and time') })
    // A campaign is not a single mission, but it may name the day it starts.
    const campaign = cleanNewCampaign({ ...NEW, kind: undefined })
    expect('campaign' in campaign && campaign.campaign).not.toHaveProperty('kind')
    expect('campaign' in campaign && campaign.campaign).toMatchObject({ gameTime: '1968-11-02T04:30' })
    expect(cleanNewCampaign({ ...NEW, kind: undefined, gameTime: '1968-02-30T06:00' })).toMatchObject({ problem: expect.stringContaining('campaign starts') })
    expect('campaign' in cleanNewCampaign({ ...NEW, kind: undefined, gameTime: undefined }) && cleanNewCampaign({ ...NEW, kind: undefined, gameTime: undefined })).not.toHaveProperty('campaign.gameTime')
  })

  it('is kept in the file and listed with its kind, beside campaigns that have none', () => {
    const store = new CampaignStore(dir)
    const checked = cleanNewCampaign(NEW)
    const single = store.create('campaign' in checked ? checked.campaign : (undefined as never))
    const campaign = store.create({ name: 'Prairie Fire', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] })
    expect(store.get(single.id)).toMatchObject({ kind: 'single', gameTime: '1968-11-02T04:30' })
    expect(store.get(campaign.id)).not.toHaveProperty('kind')
    expect(store.list().filter((c) => c.kind === 'single').map((c) => c.id)).toEqual([single.id])
    // A copy of the file read from elsewhere says what it is too.
    const copy = join(dir, 'copy.bin')
    store.exportTo(single.id, copy)
    expect(store.inspectFile(copy)).toMatchObject({ campaign: { kind: 'single' }, here: true })
  })

  it('keeps the type of mission on the mission', () => {
    expect(cleanMission({ ...emptyMission(1, 'rtbf_oscar_eight'), missionType: 'wiretap' }, 1)).toMatchObject({ missionType: 'wiretap' })
    expect(cleanMission(emptyMission(1, 'rtbf_oscar_eight'), 1)).not.toHaveProperty('missionType')
    expect(cleanMission({ ...emptyMission(1, 'rtbf_oscar_eight'), missionType: 7 }, 1)).not.toHaveProperty('missionType')
  })
})

describe('what the single mission wizard collects', () => {
  it('reads the names one to a line', () => {
    expect(membersFrom(' SFC  Miller \n\nSSG Ortiz\n')).toEqual(['SFC Miller', 'SSG Ortiz'])
    expect(membersFrom(Array.from({ length: 30 }, (_, i) => `Man ${i}`).join('\n'))).toHaveLength(12)
  })

  it('needs a team and nothing else', () => {
    expect(singleSetupProblem({ missionType: '', notes: '', team: ' ', members: [] })).toContain('Name the team')
    expect(singleSetupProblem({ missionType: '', notes: '', team: 'RT Python', members: [] })).toBeUndefined()
    // Picked from the roster, the team comes with them.
    expect(singleSetupProblem({ missionType: '', notes: '', team: '', members: [], rosterMembers: ['1111111111111111'] })).toBeUndefined()
  })

  it('puts the team, its people, the type and the notes into the new mission through the app’s own calls', async () => {
    const changes: Change[] = []
    let mission: Mission = emptyMission(1, 'rtbf_oscar_eight')
    let party: { team: number; people: number[] } | undefined
    const view = () => ({ mission }) as MissionView
    const api: Parameters<typeof setUpSingle>[0] = {
      world: async () => ({ state: emptyWorld(), events: [] }),
      // Nobody is picked from the roster here, so it is never asked.
      addFromRoster: async () => ({ ok: false, message: 'not used' }),
      changeWorld: async (_id, change) => {
        changes.push(change)
        const state = emptyWorld()
        const made = changes.filter((c) => c.table === change.table).map((_, i) => ({ id: i + 1, values: {}, createdAt: '', updatedAt: '' }))
        if (change.table === 'team') state.team = made
        else state.person = made
        return { ok: true, state, events: [] } as WorldResult
      },
      mission: async () => view(),
      saveMission: async (_id, saved) => {
        mission = saved
        return { ok: true, ...view() } as MissionResult
      },
      setMissionParty: async (_id, team, people) => {
        party = { team, people }
        return { ok: true, ...view() } as MissionResult
      }
    }
    const campaign = { id: 'RW_TEST_AAA', profileId: 'sog' } as CampaignSummary
    expect(await setUpSingle(api, campaign, { missionType: 'wiretap', notes: ' Somewhere in the hills. ', team: ' RT Python ', members: ['SFC Miller', 'SSG Ortiz'] })).toEqual({ ok: true })
    expect(changes).toEqual([
      { op: 'create', table: 'team', values: { name: 'RT Python', status: 'active' } },
      { op: 'create', table: 'person', values: { name: 'SFC Miller', team: 1, status: 'active' } },
      { op: 'create', table: 'person', values: { name: 'SSG Ortiz', team: 1, status: 'active' } }
    ])
    // A type with one target kind takes it.
    expect(mission).toMatchObject({ missionType: 'wiretap', targetKind: 'phoneLine', guidance: 'Somewhere in the hills.' })
    expect(party).toEqual({ team: 1, people: [1, 2] })

    // No names given: the team alone, and no one is put on the mission.
    party = undefined
    expect(await setUpSingle(api, campaign, { missionType: '', notes: '', team: 'RT Adder', members: [] })).toEqual({ ok: true })
    expect(mission).not.toHaveProperty('missionType')
    expect(mission).not.toHaveProperty('targetKind')
    expect(party).toBeUndefined()

    // A kind chosen is kept; one not of the type falls back to the type's first.
    await setUpSingle(api, { ...campaign, profileId: 'seal' }, { missionType: 'raid', targetKind: 'namedManAlive', notes: '', team: 'Squad 2', members: [] })
    expect(mission).toMatchObject({ missionType: 'raid', targetKind: 'namedManAlive' })
    await setUpSingle(api, { ...campaign, profileId: 'seal' }, { missionType: 'raid', targetKind: 'party', notes: '', team: 'Squad 2', members: [] })
    expect(mission).toMatchObject({ missionType: 'raid', targetKind: 'site' })
    // A patrol has no target.
    await setUpSingle(api, { ...campaign, profileId: 'seal' }, { missionType: 'patrol', targetKind: 'site', notes: '', team: 'Squad 2', members: [] })
    expect(mission).not.toHaveProperty('targetKind')
    expect(await setUpSingle(api, campaign, { missionType: '', notes: '', team: '', members: [] })).toMatchObject({ ok: false })
  })

  it('takes who goes from the roster: the first one’s team is the mission’s, and the rest go with them', async () => {
    let asked: { members: string[]; teams?: string } | undefined
    let party: { team: number; people: number[] } | undefined
    const record = (id: number, values: Record<string, unknown>) => ({ id, values: values as never, createdAt: '', updatedAt: '' })
    const brought = emptyWorld()
    brought.team = [record(1, { name: 'JSAR', status: 'active' })]
    brought.person = [record(1, { name: 'Miller', team: 1, member: 'aaaaaaaaaaaaaaaa' }), record(2, { name: 'Ortiz', team: null, member: 'bbbbbbbbbbbbbbbb' })]
    const api: Parameters<typeof setUpSingle>[0] = {
      world: async () => ({ state: emptyWorld(), events: [] }),
      addFromRoster: async (_id, members, teams) => {
        asked = { members, ...(teams ? { teams } : {}) }
        return { ok: true, state: brought, message: '' }
      },
      changeWorld: async () => ({ ok: false, message: 'not expected' }) as WorldResult,
      mission: async () => ({ mission: emptyMission(1, 'rtbf_oscar_eight') }) as MissionView,
      saveMission: async () => ({ ok: true }) as MissionResult,
      setMissionParty: async (_id, team, people) => {
        party = { team, people }
        return { ok: true } as MissionResult
      }
    }
    const result = await setUpSingle(api, { id: 'RW_TEST_AAA' } as CampaignSummary, { missionType: '', notes: '', team: '', members: [], rosterMembers: ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'] })
    expect(result).toEqual({ ok: true })
    expect(asked).toEqual({ members: ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'], teams: 'first' })
    expect(party).toEqual({ team: 1, people: [1, 2] })
  })
})

describe('what a single mission may be about', () => {
  it('offers only types and kinds the enemy can be given, and never the recovery of the fallen', () => {
    const all = startingCampaignAssets('vc')
    expect(singleTypes('seal', all).map((t) => t.id)).not.toContain('recover-remains')
    expect(singleKinds('seal', 'raid', all).map((k) => k.kind)).toContain('namedManAlive')
    // With the HVT switched off a raid is about a site only, and the kind chosen falls back to it.
    const noHvt = all.map((f) => ({ ...f, unusedSystems: [...f.unusedSystems, 'hvt'] }))
    expect(singleKinds('seal', 'raid', noHvt).map((k) => k.kind)).toEqual(['site'])
    expect(singleKind('seal', 'raid', 'namedManAlive', noHvt)).toBe('site')
    // A type none of whose kinds can be given is not offered at all.
    const noBoats = all.map((f) => ({ ...f, unusedSystems: [...f.unusedSystems, 'boatRoute'] }))
    expect(singleTypes('seal', noBoats).map((t) => t.id)).not.toContain('river-interdiction')
    expect(singleKind('seal', 'patrol', 'site', all)).toBeUndefined()
  })

  it('tells the planner what its own target is, and the mission check wants it', () => {
    const own = { ...emptyMission(1, 'rtbf_tien_giang'), missionType: 'raid', targetKind: 'namedManAlive', guidance: '' }
    const request = draftMissionRequest({ campaign: { name: 'One', cycle: 1, gameTime: '1968-11-02T04:30', blufor: 'SEAL Teams', enemy: 'VC' }, mission: own, assets: startingCampaignAssets('vc'), state: emptyWorld(), profileId: 'seal', standAlone: true })
    expect(request.user).toContain('"whatItIsAbout"')
    expect(request.user).toMatch(/"buildItWith": \[\s*"hvt"\s*\]/)
    expect(cleanMission(own, 1)).toMatchObject({ targetKind: 'namedManAlive' })
  })
})

describe('what the AI is told for a single mission', () => {
  const mission = { ...emptyMission(1, 'rtbf_oscar_eight'), missionType: 'wiretap', guidance: 'Put a heavy camp on the northern ridge.' }

  it('tells the planner there is no campaign behind it, and the type asked for', () => {
    const input = { campaign: { name: 'Road watch', cycle: 1, gameTime: '1968-11-02T04:30', blufor: 'MACV-SOG', enemy: 'NVA' }, mission, assets: startingCampaignAssets('nva'), state: emptyWorld(), profileId: 'sog' as const }
    const request = draftMissionRequest({ ...input, standAlone: true })
    expect(request.user).toContain('"aStandAloneMission": "This is a single mission with no campaign behind it.')
    expect(request.user).toContain('"typeOfMissionAskedFor": "Wiretap"')
    expect(request.user).toContain('Put a heavy camp on the northern ridge.')
    // With a type and no notes the planner is not told the choice is all its own.
    expect(draftMissionRequest({ ...input, mission: { ...mission, guidance: '' }, standAlone: true }).user).toContain('Build a mission of the type asked for.')
    // A campaign's mission is told neither.
    const campaign = draftMissionRequest({ ...input, mission: emptyMission(1, 'rtbf_oscar_eight') })
    expect(campaign.user).not.toContain('aStandAloneMission')
    expect(campaign.user).not.toContain('typeOfMissionAskedFor')
  })

  it('gives the order writer the type of mission and never the user’s notes', () => {
    const input = { campaign: { name: 'Road watch', cycle: 1, gameTime: '1968-11-02T04:30' }, profile: getProfile('sog'), guidance: getGuidance('sog'), mission, state: emptyWorld(), reports: [], items: [], places: [] }
    const request = writeOpordRequest({ ...input, standAlone: true })
    expect(request.user).toContain('"typeOfMission": "Wiretap"')
    expect(request.user).toContain('"aStandAloneMission": "This is a single mission with no campaign behind it')
    expect(request.user).not.toContain('northern ridge')
    expect(writeOpordRequest({ ...input, mission: emptyMission(1, 'rtbf_oscar_eight') }).user).not.toContain('aStandAloneMission')
  })
})

describe('generating a single mission', () => {
  function fake(start: { instructions?: number; errors?: number; brief?: boolean; status?: string; ready?: boolean; targetsMissing?: number } = {}) {
    const calls: string[] = []
    const state = { instructions: start.instructions ?? 0, errors: start.errors ?? 0, brief: start.brief ?? false }
    const runs: { id: number; cost: number }[] = []
    const ai = () => ({ ready: start.ready ?? true, notReady: start.ready === false ? 'No API key is saved.' : undefined, runs, proposals: [] }) as unknown as AiView
    const mission = (): MissionView =>
      ({
        mission: { cycle: 1, status: start.status ?? 'draft', title: 'x', instructions: Array.from({ length: state.instructions }, () => ({})), ...(state.brief ? { brief: {} } : {}) },
        issues: Array.from({ length: state.errors }, () => ({ level: 'error', message: 'x' })),
        ...(start.targetsMissing ? { targetsMissing: start.targetsMissing } : {})
      }) as unknown as MissionView
    const job = (name: string, cost: number, then: () => void) => async (): Promise<AiResult> => {
      calls.push(name)
      runs.push({ id: runs.length + 1, cost })
      then()
      return { ok: true, ...ai() } as AiResult
    }
    const api: SingleApi = {
      aiView: async () => ai(),
      mission: async () => mission(),
      aiSettle: async () => ({ ok: true, ...ai() }) as AiResult,
      saveMission: async (_id, saved) => {
        calls.push('clear')
        state.instructions = saved.instructions.length
        state.brief = saved.brief !== undefined
        return { ok: true, ...mission() } as MissionResult
      },
      aiDraftMission: job('draftMission', 0.2, () => (state.instructions = 6)),
      aiWriteOpord: job('writeOpord', 0.1, () => (state.brief = true))
    }
    return { api, calls }
  }
  const WORDS = { briefer: 'Ops Officer', order: 'Operation Order' }
  const quiet = () => {}

  it('plans the mission, then writes the order, and nothing else', async () => {
    const { api, calls } = fake()
    expect(await generateSingle(api, 'RW_TEST', WORDS, quiet)).toEqual({ ok: true, message: 'The Operation Order is ready.', cost: 0.3 })
    expect(calls).toEqual(['draftMission', 'writeOpord'])
  })

  it('picks up where it left off, and pays for nothing twice', async () => {
    const planned = fake({ instructions: 6 })
    expect(await generateSingle(planned.api, 'RW_TEST', WORDS, quiet)).toMatchObject({ ok: true, cost: 0.1 })
    expect(planned.calls).toEqual(['writeOpord'])
    const whole = fake({ instructions: 6, brief: true })
    expect(await generateSingle(whole.api, 'RW_TEST', WORDS, quiet)).toMatchObject({ ok: true, cost: 0 })
    expect(whole.calls).toEqual([])
  })

  it('throws the old one away first when asked for a new one', async () => {
    const { api, calls } = fake({ instructions: 6, brief: true })
    expect(await generateSingle(api, 'RW_TEST', WORDS, quiet, true)).toMatchObject({ ok: true, cost: 0.3 })
    expect(calls).toEqual(['clear', 'draftMission', 'writeOpord'])
  })

  it('stops before the order when the plan has a problem, and when the mission is already in the game', async () => {
    const broken = fake({ instructions: 6, errors: 1 })
    expect(await generateSingle(broken.api, 'RW_TEST', WORDS, quiet)).toMatchObject({ ok: false, message: expect.stringContaining('Enemy placements') })
    expect(broken.calls).toEqual([])
    const missing = fake({ targetsMissing: 1 })
    expect(await generateSingle(missing.api, 'RW_TEST', WORDS, quiet)).toMatchObject({ ok: false, message: expect.stringMatching(/does not hold what the team is being sent against.*Enemy placements/) })
    expect(missing.calls).toEqual(['draftMission'])
    expect(await generateSingle(fake({ status: 'issued' }).api, 'RW_TEST', WORDS, quiet, true)).toMatchObject({ ok: false, message: expect.stringContaining('already been sent') })
    expect(await generateSingle(fake({ ready: false }).api, 'RW_TEST', WORDS, quiet)).toEqual({ ok: false, message: 'No API key is saved.', cost: 0 })
  })
})
