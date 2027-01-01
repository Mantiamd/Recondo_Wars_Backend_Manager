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
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import { briefText, operatingArea, PLAYER_TASKS, readBrief, writeOpordRequest, orderLines } from '../src/shared/aiBrief'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import type { IntelReport } from '../src/shared/briefing'
import { getGuidance } from '../src/shared/guidance'
import { cleanBrief, cleanMission, emptyMission, newInstruction, type Mission } from '../src/shared/mission'
import { getProfile } from '../src/shared/profiles'
import { systemFor } from '../src/shared/rw2/registry'
import { applyChange, defaultTheater, emptyWorldData, type Change } from '../src/shared/world'

const assets = startingCampaignAssets('nva')
const campaign = { name: 'Rhino', maps: ['rtbf_oscar_eight'], cycle: 1 }
const now = new Date('2026-11-20T12:00:00Z')

// A mission with one task for the team and three things of the enemy's the team must not be told about.
function mission(): Mission {
  const m: Mission = { ...emptyMission(2, 'rtbf_oscar_eight'), title: 'Trail watch', guidance: 'The enemy knows a team was here yesterday; make them hunt.', concept: 'A hidden camp at 1141 0796 and an ambush east of the contact.' }
  const add = (type: string, label: string, grid: string) => m.instructions.push({ ...newInstruction(type, m, assets, 'nva')!, label, grid })
  add('wiretap', 'Line along the valley trail', '1102 0811')
  add('camp', 'Hidden patrol base', '1141 0796')
  add('nearAmbush', 'Ambush on the eastern trail', '1160 0812')
  add('tracker', 'Tracker zone', '1065 0796')
  return m
}

function state() {
  const changes: Change[] = [
    { op: 'create', table: 'entity', values: { name: 'K-25 trail patrol', kind: 'force', side: 'opfor', theater: 1, map: 'rtbf_oscar_eight', grid: '10910805', status: 'damaged', strength: 'light' } },
    { op: 'create', table: 'entity', values: { name: 'FOB Kontum launch site', kind: 'base', side: 'blufor', theater: 1, map: 'rtbf_oscar_eight', grid: '17802038', status: 'active' } },
    { op: 'create', table: 'team', values: { name: 'RT Python', status: 'active' } },
    { op: 'create', table: 'person', values: { name: 'Shriver', rank: 'SFC', role: 'One-Zero', team: 1, status: 'active' } },
    { op: 'create', table: 'person', values: { name: 'Brown', rank: 'SP4', status: 'KIA' } },
    { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'Enemy commandos were seen near 1089 0805 and will return.', status: 'reported' } },
    { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'NVA foot patrols of about four men use the valley trail.', status: 'confirmed', source: 'recon team contact' } }
  ]
  return changes.reduce((data, change) => applyChange(data, campaign, change, { actor: 'human' }, now).data, defaultTheater(emptyWorldData(), campaign, now)!.data).state
}

const report: IntelReport = { id: 1, cycle: 1, source: 'covey', reliability: 'B', credibility: 3, map: 'rtbf_oscar_eight', grid: '11000810', subject: 'Smoke in the valley', body: 'Covey saw cooking smoke at first light.', createdAt: '' }
const input = () => ({
  campaign: { name: 'Rhino', cycle: 2, gameTime: '1964-01-25T06:00' },
  profile: getProfile('sog'),
  guidance: getGuidance('sog'),
  mission: mission(),
  state: state(),
  reports: [report],
  items: [],
  places: [{ name: 'Launch Site', kind: 'base', grid: '17802038' }]
})

describe('what the briefing officer is given', () => {
  it('gives a patrol no lead or tasking, only its type (the user, 2026-12-04)', () => {
    const tasking = { id: 1, kind: 'tasking' as const, cycle: 1, missionType: 'area-recon', target: 'SECRET TASKING TARGET', summary: 'Look.', status: 'accepted' as const, createdAt: '', updatedAt: '' }
    const withTasking = writeOpordRequest({ ...input(), items: [tasking] })
    expect(withTasking.user).toContain('SECRET TASKING TARGET')
    const patrol = writeOpordRequest({ ...input(), mission: { ...mission(), missionType: 'patrol' }, items: [tasking] })
    expect(patrol.user).not.toContain('SECRET TASKING TARGET')
    expect(patrol.user).toContain('"typeOfMission": "Patrol, no tasking"')
  })

  it('lists as tasks only the systems that are something the team is sent to do', () => {
    for (const id of Object.keys(PLAYER_TASKS)) expect(systemFor('instruction', id), id).toBeDefined()
    for (const id of ['camp', 'footPatrol', 'nearAmbush', 'tracker', 'reinforcements', 'boobyTrapArea']) expect(PLAYER_TASKS[id], id).toBeUndefined()
  })

  it('is the team’s own picture: the roster, their intel, their beliefs and their tasks', () => {
    const request = writeOpordRequest(input())
    expect(request.job).toBe('writeOpord')
    expect(request.tools).toBeUndefined()
    expect(request.user).toContain('Write the Operation Order for cycle 2.')
    for (const known of ['MACV-SOG', 'FOB Operations Officer (S-3)', '25 Jan 1964, 0600', 'Oscar Eight', 'RT Python', 'Shriver', 'One-Zero', 'FOB Kontum launch site', 'Launch Site', 'NVA foot patrols of about four men', 'Covey (FAC) overflight', 'B-3', 'Smoke in the valley']) {
      expect(request.user, known).toContain(known)
    }
    // The one task, with its 1 km square only: finding the place is the team's work (squares.ts).
    expect(request.user).toContain('Find the enemy telephone line and tap it')
    expect(request.user).toContain('"grid": "1108"')
    expect(request.user).not.toContain('11020811')
    // Men who are not going are not on it.
    expect(request.user).not.toContain('Brown')
  })

  it('holds nothing the team’s side does not know', () => {
    const request = writeOpordRequest(input())
    const hidden = [
      // The enemy's real forces and what the enemy believes.
      'K-25',
      '10910805',
      'commandos were seen',
      // The enemy placements in the mission: their names and their grids.
      'Hidden patrol base',
      '11410796',
      '1141 0796',
      'Ambush on the eastern trail',
      '11600812',
      'Tracker zone',
      '10650796',
      // The user's private guidance and the AI's concept for the draft.
      'make them hunt',
      'A hidden camp',
      // Classnames.
      'O_hssn'
    ]
    for (const secret of hidden) expect(request.user, secret).not.toContain(secret)
    expect(request.system).toContain('Do not invent enemy positions')
    expect(request.system).toContain('Do not mention difficulty')
  })

  it('names the men the team is sent for, by their looks, and never an informant or the face itself', () => {
    const m = mission()
    m.instructions.push({ ...newInstruction('pow', m, assets, 'nva')!, label: 'Camp in the draw', grid: '1120 0820', extra: { prisoners: '[[["class", "vn_b_men_aircrew_01"], ["name", "Thomas Reed Malloy"], ["face", "rtbf_cc_us_advisors_05"]]]' }, people:[{ face: 'rtbf_cc_us_advisors_05', name: 'Thomas Reed Malloy', role: 'Sergeant, US Army', as: 'prisoner' }] })
    m.instructions.push({ ...newInstruction('kitCarson', m, assets, '')!, label: 'Old man at the well', grid: '1080 0800', people: [{ face: 'rtbf_cc_vn_older_02', name: 'Trần Đức Thiện', role: 'Hamlet chief', as: 'informant' }] })
    const request = writeOpordRequest({ ...input(), mission: m })
    for (const known of ['Thomas Reed Malloy', 'Sergeant, US Army', 'light freckles']) expect(request.user, known).toContain(known)
    for (const hidden of ['Trần Đức Thiện', 'Hamlet chief', 'rtbf_cc_']) expect(request.user, hidden).not.toContain(hidden)
  })

  it('describes a man by his looks only when the game is sent his face', () => {
    const m = mission()
    // A Bright Light's airman has his name in the game, but no face until RW_2 takes one.
    m.instructions.push({ ...newInstruction('brightlight', m, assets, 'nva')!, label: 'Crash site', grid: '1120 0820', overrides: { pilotName: 'Thomas Reed Malloy' }, people: [{ face: 'rtbf_cc_us_advisors_05', name: 'Thomas Reed Malloy', role: '1LT, USAF', as: 'pilot' }] })
    const request = writeOpordRequest({ ...input(), mission: m })
    expect(request.user).toContain('Thomas Reed Malloy')
    expect(request.user).not.toContain('light freckles')
  })

  it('gives the operating area as a block of 1 km squares, never as the points inside it', () => {
    expect(operatingArea(mission())).toEqual({ southWest: '1007', northEast: '1209' })
    expect(operatingArea(emptyMission(1, 'rtbf_oscar_eight'))).toBeUndefined()
    expect(writeOpordRequest(input()).user).toContain('"southWest": "1007"')
  })
})

const ORDER = getGuidance('sog').order

const REPLY = JSON.stringify({
  title: 'OPERATION ORDER: OPERATION RHINO, RT PYTHON',
  situation: 'a. Enemy Forces. NVA foot patrols of about four men use the valley trail (confirmed, RT contact). Covey reported cooking smoke at first light (B-3).\nb. Friendly Forces. RT Python, SFC Shriver One-Zero, launches from the launch site.\nc. Weather and Terrain. To be issued.',
  mission: 'RT Python taps the enemy telephone line near 1102 0811 to learn what moves on the valley trail.',
  execution: 'a. Concept of Operation. Infiltrate into the operating area, locate the line and tap it.\nb. Tasks. (1) Tap the line at 1102 0811.\nc. Coordinating Instructions. LZs to be issued.',
  administration: 'To be issued.',
  command: 'a. Command. One-Zero, then One-One.\nb. Signal. To be issued.',
  notesForTheDirector: 'No call signs, frequencies or landing zone were given.'
})

describe('the form of the order', () => {
  it('MACV-SOG is issued an operation order by the S-3; a SEAL squad is given a patrol leader\u2019s order', () => {
    const sog = getGuidance('sog').order
    const seal = getGuidance('seal').order
    expect([sog.document, seal.document]).toEqual(['Operation Order', "Patrol Leader's Order"])
    // Both are the five-paragraph order of the period, with its fourth paragraph named as it then was.
    for (const order of [sog, seal]) {
      expect(order.paragraphs.map((p) => p.heading)).toEqual(['1. SITUATION', '2. MISSION', '3. EXECUTION', '4. ADMINISTRATION AND LOGISTICS', '5. COMMAND AND SIGNAL'])
      expect(order.style.length).toBeGreaterThanOrEqual(4)
    }
    // What differs is what each dwells on and the words it uses.
    expect(sog.paragraphs[2]!.covers).toContain('landing zones primary and alternate')
    expect(sog.style.join(' ')).toContain('One-Zero')
    expect(seal.paragraphs[2]!.covers).toContain('Actions at the Objective')
    expect(seal.paragraphs[0]!.covers).toContain('Tide')
    expect(seal.style.join(' ')).toContain('Hoi Chanh')
  })

  it('is given to the model with the request, and shapes the answer it must give', () => {
    const sog = writeOpordRequest(input())
    expect(sog.user).toContain('"document": "Operation Order"')
    expect(sog.user).toContain('One-Zero for the team leader')
    expect(Object.keys((sog.schema as { properties: object }).properties)).toEqual(['title', 'situation', 'mission', 'execution', 'administration', 'command', 'notesForTheDirector'])

    const seal = writeOpordRequest({ ...input(), profile: getProfile('seal'), guidance: getGuidance('seal') })
    expect(seal.user).toContain("Write the Patrol Leader's Order for cycle 2.")
    expect(seal.user).toContain('Actions at the Objective')
    expect(seal.user).not.toContain('One-Zero for the team leader')
    expect(sog.system).toContain('lettered sub-paragraphs')
  })
})

describe('the team going out', () => {
  it('is who the order is addressed to, and the only people named in it', () => {
    const s = state()
    s.team.push({ id: 2, values: { name: 'RT Viper', status: 'active' }, createdAt: '', updatedAt: '' })
    s.person.push({ id: 9, values: { name: 'SSG Cole', status: 'active', team: 2 }, createdAt: '', updatedAt: '' })
    const all = writeOpordRequest({ ...input(), state: s })
    expect(all.user).toContain('RT Viper')
    expect(all.user).not.toContain('theTeamGoingOut')
    const one = writeOpordRequest({ ...input(), state: s, mission: { ...mission(), team: 2, party: [9] } })
    expect(one.user).toContain('"theTeamGoingOut": "RT Viper"')
    expect(one.user).toContain('SSG Cole')
    for (const other of s.person.filter((p) => p.id !== 9)) expect(one.user).not.toContain(`"name": "${String(other.values.name)}"`)
    expect(one.system).toContain('the people listed are exactly who goes')
  })

  it('is given the hour the game starts at, as issuing will start it', () => {
    const planned = writeOpordRequest({ ...input(), mission: { ...mission(), startTime: '03:00', sections: { weather: { defaultWeather: 'clear', defaultTime: 'none' } } } })
    const view = JSON.parse(planned.user.slice(planned.user.indexOf('{'))) as { weatherAndTimeOfDay: { timeOfDay: string }; theTeamSetsOutFromBase?: string }
    expect(view.weatherAndTimeOfDay.timeOfDay).toBe('03:00')
    expect(view.theTeamSetsOutFromBase).toMatch(/0300$/)
    expect(planned.system).toContain('theTeamSetsOutFromBase')
    expect(writeOpordRequest(input()).user).not.toContain('theTeamSetsOutFromBase')
  })

  it('is addressed to the team with no one named when who goes is not chosen yet', () => {
    const s = state()
    s.team.push({ id: 2, values: { name: 'RT Viper', status: 'active' }, createdAt: '', updatedAt: '' })
    s.person.push({ id: 9, values: { name: 'SSG Cole', status: 'active', team: 2 }, createdAt: '', updatedAt: '' })
    const request = writeOpordRequest({ ...input(), state: s, mission: { ...mission(), team: 2 } })
    const friendly = (JSON.parse(request.user.slice(request.user.indexOf('{'))) as { friendly: { theTeamGoingOut: string; whoGoes?: string; people?: unknown } }).friendly
    expect(friendly.theTeamGoingOut).toBe('RT Viper')
    expect(friendly.whoGoes).toContain('Not chosen yet')
    expect(friendly.people).toBeUndefined()
    expect(request.user).not.toContain('SSG Cole')
    expect(request.system).toContain('friendly.whoGoes')
  })

  it('names the pilots and boat crews in support apart from the team', () => {
    const s = state()
    s.team.push({ id: 2, values: { name: 'RT Viper', status: 'active' }, createdAt: '', updatedAt: '' })
    s.team.push({ id: 3, values: { name: 'Kingbee Flight', status: 'active', kind: 'support' }, createdAt: '', updatedAt: '' })
    s.person.push({ id: 9, values: { name: 'SSG Cole', status: 'active', team: 2 }, createdAt: '', updatedAt: '' })
    s.person.push({ id: 10, values: { name: 'CPT Ward', role: 'Pilot, Kingbee 2', status: 'active', team: 3 }, createdAt: '', updatedAt: '' })
    const request = writeOpordRequest({ ...input(), state: s, mission: { ...mission(), team: 2, party: [9], support: [10] } })
    const friendly = (JSON.parse(request.user.slice(request.user.indexOf('{'))) as { friendly: { people: { name: string }[]; inSupport: { name: string; role: string }[] } }).friendly
    expect(friendly.people.map((p) => p.name)).toEqual(['SSG Cole'])
    expect(friendly.inSupport).toEqual([{ name: 'CPT Ward', role: 'Pilot, Kingbee 2', team: 'Kingbee Flight' }])
    expect(request.system).toContain('friendly.inSupport')
    // A team standing down lends its people out: they are named with the team they go with, or with the pilots.
    s.team.push({ id: 4, values: { name: 'JSAR', status: 'standing down' }, createdAt: '', updatedAt: '' })
    s.person.push({ id: 11, values: { name: 'Hondo', status: 'active', team: 4 }, createdAt: '', updatedAt: '' })
    s.person.push({ id: 12, values: { name: 'Dexter', status: 'active', team: 4 }, createdAt: '', updatedAt: '' })
    const lent = writeOpordRequest({ ...input(), state: s, mission: { ...mission(), team: 2, party: [11], support: [12] } }).user
    const names = (JSON.parse(lent.slice(lent.indexOf('{'))) as { friendly: { people: { name: string; team: string }[]; inSupport: { name: string; team: string }[] } }).friendly
    expect(names.people).toMatchObject([{ name: 'Hondo', team: 'RT Viper' }])
    expect(names.inSupport).toMatchObject([{ name: 'Dexter', team: 'Kingbee Flight' }])
    expect(lent).not.toContain('JSAR')
    // With no one in support the request has no such list.
    expect(writeOpordRequest({ ...input(), state: s, mission: { ...mission(), team: 2, party: [9] } }).user).not.toContain('inSupport')
  })
})

describe('the weather forecast in the order', () => {
  it('is given to the briefing officer day by day, in plain words', () => {
    const forecast = [{ weather: 'fog', note: 'Valley fog.' }, { weather: 'lightrain', note: '' }, { weather: 'clear', note: '' }, { weather: 'clear', note: '' }, { weather: 'thunderstorm', note: 'Late.' }]
    const request = writeOpordRequest({ ...input(), mission: { ...mission(), forecast } })
    expect(request.user).toContain('"weatherForecast"')
    expect(request.user).toContain('"weather": "Light rain"')
    expect(request.user).toContain('"forecasterAdds": "Valley fog."')
    expect(request.system).toContain('all five days')
    expect(writeOpordRequest(input()).user).not.toContain('weatherForecast')
  })
})

describe('the outline of the order', () => {
  it('indents a., (1) and (a) under one another, and keeps run-on lines with the sub-paragraph before them', () => {
    const body = 'a. Enemy Forces.\n(1) One report is held.\n(a) Graded B-3.\n(b) Not confirmed.\n(2) Nothing else is held.\nIt is assessed only.\nb. Friendly Forces.\n(1) RT Python.\nc. Weather and Terrain.'
    expect(orderLines(body).map((l) => [l.depth, l.text.slice(0, 4)])).toEqual([
      [1, 'a. E'],
      [2, '(1) '],
      [3, '(a) '],
      [3, '(b) '],
      [2, '(2) '],
      [2, 'It i'],
      [1, 'b. F'],
      [2, '(1) '],
      [1, 'c. W']
    ])
    // Plain text with no outline stays at the paragraph's own level.
    expect(orderLines('RT Python taps the line.')).toEqual([{ depth: 0, text: 'RT Python taps the line.' }])
  })

  it('copies out indented the same way', () => {
    const brief = { title: 'OPORD', sections: [{ heading: '1. SITUATION', body: 'a. Enemy Forces.\n(1) One report.\n(a) B-3.' }], directorNotes: '', writtenAt: '' }
    expect(briefText(brief).split('\n').slice(2)).toEqual(['1. SITUATION', '    a. Enemy Forces.', '        (1) One report.', '            (a) B-3.'])
  })
})

describe('the heading of the order', () => {
  it('may run to several lines, as a period order does, and is still kept', () => {
    const title = ['OPERATION ORDER - SMOKE AT THE RIVER BEND', 'Operation DROPKICK', 'Recon Team JSAR', 'Issued: FOB, 240600 Jan 64', 'Map: OSCAR EIGHT', 'Issued by: FOB Operations Officer (S-3), with S-2 intelligence, to One-Zero RT JSAR'].join('\n')
    expect(title.length).toBeGreaterThan(200)
    const brief = readBrief(JSON.stringify({ ...JSON.parse(REPLY), title }), new Date('2026-01-01T00:00:00Z'), ORDER)!
    expect(cleanBrief(brief)?.title).toBe(title)
    expect(briefText(brief).split('\n').slice(0, 2)).toEqual(['OPERATION ORDER - SMOKE AT THE RIVER BEND', 'OPERATION DROPKICK'])
  })
})

describe('the brief', () => {
  it('is read into the five paragraphs, with the director’s notes kept apart', () => {
    const brief = readBrief(REPLY, now, ORDER)!
    expect(brief.title).toBe('OPERATION ORDER: OPERATION RHINO, RT PYTHON')
    expect(brief.sections.map((s) => s.heading)).toEqual(['1. SITUATION', '2. MISSION', '3. EXECUTION', '4. ADMINISTRATION AND LOGISTICS', '5. COMMAND AND SIGNAL'])
    // The lettered sub-paragraphs keep their own lines.
    expect(brief.sections[0]!.body.split('\n')).toHaveLength(3)
    expect(brief.directorNotes).toBe('No call signs, frequencies or landing zone were given.')
    expect(readBrief('Here is your brief', now, ORDER)).toBeUndefined()
    expect(readBrief('{"title":"x","mission":"y"}', now, ORDER)).toBeUndefined()
  })

  it('copies out as plain text without the director’s notes', () => {
    const text = briefText(readBrief(REPLY, now, ORDER)!)
    expect(text.split('\n')[0]).toBe('OPERATION ORDER: OPERATION RHINO, RT PYTHON')
    expect(text).toContain('2. MISSION\nRT Python taps the enemy telephone line')
    expect(text).not.toContain('No call signs')
  })

  it('stays with the mission when the draft is edited', () => {
    const m = { ...mission(), brief: readBrief(REPLY, now, ORDER)! }
    expect(cleanMission(JSON.parse(JSON.stringify(m)), 2)!.brief).toEqual(m.brief)
    expect(cleanMission({ ...m, brief: { title: 5 } }, 2)!.brief).toBeUndefined()
  })
})

describe('writing the brief', () => {
  let dir: string
  let campaigns: CampaignStore
  let missions: MissionService
  let service: AiService
  let id: string
  let calls: AiCall[]

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-brief-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    const world = new WorldStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Rhino', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] }).id
    calls = []
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call) => {
        calls.push(call)
        return { text: REPLY, model: 'claude-opus-5-5', usage: { inputTokens: 4000, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
      }
    }
    service = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('needs a mission to brief', async () => {
    expect(await service.writeOpord(id)).toEqual({ ok: false, message: 'The mission has no instructions yet, so there is nothing to brief. Build or draft the mission first.' })
    expect(calls).toEqual([])
  })

  it('keeps the brief with the mission, sends nothing to the game, and can be edited or removed', async () => {
    const draft = missions.view(id)!.mission
    missions.saveDraft(id, { ...draft, ...mission(), cycle: draft.cycle })
    new BriefingStore(campaigns).addReport(id, { ...report })

    expect(await service.writeOpord(id, now)).toMatchObject({ ok: true, message: expect.stringContaining('The Operation Order is written (about $0.04)') })
    expect(calls[0]!.request.user).toContain('Smoke in the valley')
    expect(calls[0]!.request.user).not.toContain('Hidden patrol base')
    const view = missions.view(id)!
    expect(view.mission).toMatchObject({ status: 'draft', brief: { title: 'OPERATION ORDER: OPERATION RHINO, RT PYTHON', directorNotes: expect.stringContaining('No call signs') } })
    expect(view.mission.instructions).toHaveLength(4)
    expect(service.view(id)!.runs[0]).toMatchObject({ job: 'writeOpord', status: 'ok', summary: expect.stringContaining('taps the enemy telephone line') })

    // Editing the draft afterwards does not throw the brief away.
    missions.saveDraft(id, { ...view.mission, title: 'Trail watch, revised' })
    expect(missions.view(id)!.mission.brief!.title).toBe('OPERATION ORDER: OPERATION RHINO, RT PYTHON')

    const edited = { ...view.mission.brief!, title: 'Operation Rhino' }
    expect(missions.setBrief(id, edited)).toMatchObject({ ok: true, mission: { brief: { title: 'Operation Rhino' } } })
    expect(missions.setBrief(id, { title: 5 })).toEqual({ ok: false, message: 'The brief could not be read.' })
    expect(missions.setBrief(id, null).ok && missions.view(id)!.mission.brief).toBeUndefined()
  })
})
