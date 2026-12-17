import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DRAFTABLE, draftMissionRequest, draftToMission, type DraftedInstruction, type DraftReply } from '../src/shared/aiDraft'
import { AIRCRAFT, ANSWERS, answerSchema, answersOf, fieldProblems, stagesProblem } from '../src/shared/answers'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import catalog from '../src/shared/missionCatalog.json'
import { buildImport, checkMission, emptyMission } from '../src/shared/mission'
import { readImport, writeImport } from '../src/shared/rw2/importDocument'
import { parseSqf } from '../src/shared/sqf/codec'
import { pairsOf } from '../src/shared/staticDefense'
import { emptyWorld } from '../src/shared/world'

const assets = startingCampaignAssets('nva_vc')
const state = emptyWorld()
const current = { ...emptyMission(2, 'rtbf_tien_giang'), guidance: '' }
const reply = (instructions: Partial<DraftedInstruction>[]): DraftReply => ({
  title: 'T',
  concept: 'C',
  instructions: instructions.map((i) => ({ system: 'footPatrol', name: 'X', grid: '01000100', targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'r', ...i }))
})
const draft = (instructions: Partial<DraftedInstruction>[], profile: 'seal' | 'sog' = 'seal', fields?: (p: [number, number], within: number) => { pos: [number, number]; size: [number, number]; dir: number }[]) =>
  draftToMission(reply(instructions), current, assets, state, profile, undefined, { random: () => 0, fields })
const errors = (mission: ReturnType<typeof draft>['mission']) => checkMission(mission, { campaign: { id: 'c', maps: ['rtbf_tien_giang'] }, assets, profileId: 'seal' }).filter((i) => i.level === 'error')

describe('what the planner may answer', () => {
  it('names only answers the app knows, and every system the author wants the AI to use is draftable', () => {
    for (const entry of catalog.systems) for (const a of entry.answers ?? []) expect(ANSWERS, `${entry.id}: ${a}`).toContain(a)
    const ids = DRAFTABLE.map((s) => s.id)
    for (const id of ['poo', 'boatRoute', 'waterwayAmbience', 'logisticsRoute', 'pow', 'kitCarson', 'convoy', 'civilianTraffic', 'civilianActivity', 'staticDefense']) expect(ids, id).toContain(id)
    expect(answersOf('logisticsRoute')).toEqual(['stages'])
  })

  it('the request asks for each answer, null where a system does not take it', () => {
    const request = draftMissionRequest({ campaign: { name: 'C', cycle: 1, gameTime: '', blufor: '', enemy: '' }, mission: current, assets, state, profileId: 'seal' })
    const item = (request.schema as { properties: { instructions: { items: { required: string[] } } } }).properties.instructions.items
    expect(item.required).toEqual(expect.arrayContaining(['startGrid', 'endGrid', 'waypoints', 'haltAt', 'loop', 'stages', 'people', 'informant']))
    // No more fields than before the faces: the API refused the planner's schema as too large a grammar at 21.
    expect(item.required).toHaveLength(19)
    expect(request.user).toContain('"answers"')
  })

  it('offers no system the enemy has switched off, and leaves out or hands on one drafted anyway', () => {
    // A SOG Bright Light call-out against the VC alone drafted trackers, which the VC do not use (12 December 2026).
    const vcOnly = assets.filter((f) => f.faction === 'vc')
    const off = vcOnly[0]!.unusedSystems
    expect(off).toContain('tracker')
    const request = draftMissionRequest({ campaign: { name: 'C', cycle: 1, gameTime: '', blufor: '', enemy: '' }, mission: current, assets: vcOnly, state, profileId: 'sog' })
    const offered = (request.schema as { properties: { instructions: { items: { properties: { system: { enum: string[] } } } } } }).properties.instructions.items.properties.system.enum
    for (const id of off) expect(offered).not.toContain(id)
    const alone = draftToMission(reply([{ system: 'tracker', name: 'Trackers', faction: 'vc' }]), current, vcOnly, state, 'sog', undefined, { random: () => 0, everySystem: true })
    expect(alone.mission.instructions).toEqual([])
    expect(alone.dropped[0]).toContain('Viet Cong do not use Tracker')
    // With the NVA in the campaign too, the trackers are theirs.
    const both = draftToMission(reply([{ system: 'tracker', name: 'Trackers', faction: 'vc' }]), current, assets, state, 'sog', undefined, { random: () => 0, everySystem: true })
    expect(both.mission.instructions.map((i) => [i.type, i.faction])).toEqual([['tracker', 'nva']])
    expect(checkMission(both.mission, { campaign: { id: 'c', maps: ['rtbf_tien_giang'] }, assets, profileId: 'sog' }).filter((i) => i.level === 'error' && i.message.includes('do not use'))).toEqual([])
  })

  it('keeps the map tools out of the planner’s grammar, so the answer has room for startTime', () => {
    // With the map tools strict the API refused the planner as too large a grammar once startTime was added (both
    // profiles, 12 December 2026). The tools take any input and say what is wrong with it.
    for (const profileId of ['seal', 'sog'] as const) {
      const request = draftMissionRequest({ campaign: { name: 'C', cycle: 1, gameTime: '', blufor: '', enemy: '' }, mission: current, assets, state, profileId })
      expect(request.tools!.length).toBeGreaterThan(0)
      expect(request.tools!.every((t) => t.strict === false)).toBe(true)
      expect((request.schema as { required: string[] }).required).toContain('startTime')
    }
  })
})

describe('routes', () => {
  it('Convoy: start, end and the grids it must pass', () => {
    const { mission, dropped } = draft([{ system: 'convoy', faction: 'nva', startGrid: 'edge', endGrid: '0637 0637', waypoints: ['07000700', 'bad'] }])
    expect(dropped).toEqual([])
    expect(mission.instructions[0]).toMatchObject({ overrides: { startGrid: 'edge', endGrid: '06370637' }, extra: { poiGrid: '["07000700"]' } })
    expect(errors(mission)).toEqual([])
  })

  it('Civilian Traffic: a start or end makes it a route; loop drives back', () => {
    const route = draft([{ system: 'civilianTraffic', faction: null, endGrid: 'edge', loop: true }]).mission.instructions[0]!
    expect(route.overrides).toMatchObject({ mode: 'route', endGrid: 'edge', routeMode: 'return' })
    const zone = draft([{ system: 'civilianTraffic', faction: null }]).mission.instructions[0]!
    expect(zone.overrides.mode).toBeUndefined()
  })

  it('Boat Route: waypoints on the water and the pauses among them', () => {
    const { mission } = draft([{ system: 'boatRoute', waypoints: ['00600279', '00730290', '00880304'], haltAt: [2, 9, 2], endGrid: 'edge' }])
    expect(mission.instructions[0]!.extra).toMatchObject({ waypointGrids: '["00600279", "00730290", "00880304"]', haltWaypoints: '[2]' })
    expect(errors(mission)).toEqual([])
  })

  it('Waterway Ambience: no waypoints, no instruction; loop sets the route mode', () => {
    expect(draft([{ system: 'waterwayAmbience', faction: null, waypoints: [] }]).dropped).toEqual(['X: civilian boats need waypoints on the water to follow.'])
    const { mission } = draft([{ system: 'waterwayAmbience', faction: null, waypoints: ['00600279', '00730290'], loop: true }])
    expect(mission.instructions[0]!.overrides.routeMode).toBe('loop')
    expect(errors(mission)).toEqual([])
  })
})

describe('Logistics Route', () => {
  const leg = (type: string, from: string | null, to: string | null, waypoints: string[] | null = null) => ({ type, from, to, grid: null, waypoints, composition: null, waitSeconds: null })
  const stop = (type: string, grid: string) => ({ type, from: null, to: null, grid, waypoints: null, composition: null, waitSeconds: type === 'drop' ? 90 : null })

  it('a chain that runs is written as the mod reads it', () => {
    const { mission, dropped } = draft([{ system: 'logisticsRoute', faction: 'vc', stages: [leg('boat', 'edge', null, ['00600279']), stop('stash', '00880304'), leg('carry', null, '00950330'), leg('truck', null, null), stop('drop', '01200410'), leg('truck', null, 'edge')] }])
    expect(dropped).toEqual([])
    const stages = parseSqf(mission.instructions[0]!.extra.stages!) as unknown[]
    expect(stages[0]).toEqual([['type', 'boat'], ['from', 'edge'], ['waypointGrids', ['00600279']]])
    expect(stages[4]).toEqual([['type', 'drop'], ['grid', '01200410'], ['waitTime', 90]])
    expect(errors(mission)).toEqual([])
  })

  it('a leg that ends at a stash or drop sends no "to" (2026-11-26 Ham Luong: RW_2 warned that it ignores it)', () => {
    const { mission, dropped } = draft([{ system: 'logisticsRoute', faction: 'vc', stages: [leg('boat', 'edge', '00880304', ['00600279']), stop('stash', '00880304'), leg('carry', null, '00950330'), leg('truck', null, '01200410'), stop('drop', '01200410'), leg('truck', null, 'edge')] }])
    expect(dropped).toEqual([])
    const stages = parseSqf(mission.instructions[0]!.extra.stages!) as [string, unknown][][]
    expect(stages[0]!.some(([k]) => k === 'to')).toBe(false)
    expect(stages[3]!.some(([k]) => k === 'to')).toBe(false)
    // A hand-over between two legs keeps it, and so does the last leg's edge.
    expect(stages[2]).toContainEqual(['to', '00950330'])
    expect(stages[5]).toContainEqual(['to', 'edge'])
  })

  it('a leg that starts at a stash or drop sends no "from" (2026-12-06 SOG run: RW_2 warned that it ignores it)', () => {
    const { mission, dropped } = draft([{ system: 'logisticsRoute', faction: 'vc', stages: [leg('boat', 'edge', null, ['00600279']), stop('stash', '00880304'), leg('carry', '00880304', '00950330'), leg('truck', '00950330', null), stop('drop', '01200410'), leg('truck', '01200410', 'edge')] }])
    expect(dropped).toEqual([])
    const stages = parseSqf(mission.instructions[0]!.extra.stages!) as [string, unknown][][]
    expect(stages[2]!.some(([k]) => k === 'from')).toBe(false)
    expect(stages[5]!.some(([k]) => k === 'from')).toBe(false)
    // A hand-over between two legs keeps it, and so does the first leg's edge.
    expect(stages[3]).toContainEqual(['from', '00950330'])
    expect(stages[0]).toContainEqual(['from', 'edge'])
    expect(errors(mission)).toEqual([])
  })

  it('one that would not run is left out and said why, and the mission check finds it in one built by hand', () => {
    expect(draft([{ system: 'logisticsRoute', stages: [leg('carry', 'edge', 'edge')] }]).dropped[0]).toMatch(/must start with a boat or truck leg from the map edge/)
    expect(stagesProblem([{ type: 'truck', from: 'edge' }, { type: 'stash', grid: '1' }, { type: 'drop', grid: '2' }, { type: 'truck', to: 'edge' }])).toMatch(/two stops in a row/)
    expect(stagesProblem([{ type: 'truck', from: 'edge' }, { type: 'drop', grid: '1' }, { type: 'boat', to: 'edge' }])).toMatch(/boat leg at stage 3 must start/)
    expect(stagesProblem([{ type: 'truck', from: 'edge' }, { type: 'truck', to: 'edge' }])).toMatch(/at least one drop/)
    expect(fieldProblems({ type: 'logisticsRoute', extra: { stages: '[[["type", "truck"], ["from", "edge"]]]' } })[0]).toMatch(/will not run/)
  })
})

describe('POW and Kit Carson', () => {
  it('POW: prisoners from the list only, at least one, each with his face', () => {
    const { mission, dropped } = draft([{ system: 'pow', faction: 'vc', prisoners: [{ classname: 'vn_b_men_aircrew_01', name: 'Lt Hale', person: '', role: 'Captain, USAF' }, { classname: 'B_Soldier_F', name: null }] }])
    // An American gets a US Advisors face and keeps his own voice; the face's name is his.
    expect(mission.instructions[0]!.extra.prisoners).toBe('[[["class", "vn_b_men_aircrew_01"], ["name", "Rafael Luis Ortega"], ["face", "rtbf_cc_us_rafael_ortega"]]]')
    expect(mission.instructions[0]!.people).toEqual([{ face: 'rtbf_cc_us_rafael_ortega', name: 'Rafael Luis Ortega', role: 'Captain, USAF', as: 'prisoner' }])
    expect(dropped).toEqual(['X: 1 prisoner(s) not in the list of who may be held were left out.'])
    expect(draft([{ system: 'pow', faction: 'vc', prisoners: [] }]).dropped).toEqual(['X: a POW camp needs at least one prisoner from the list.'])
    expect(fieldProblems({ type: 'pow', extra: {} })).toEqual(['a POW camp needs at least one prisoner'])
  })

  it('Kit Carson: his lines, what they need first, and tips that point at the mission’s own objectives', () => {
    const { mission, dropped } = draft([
      { system: 'destroy', name: 'Cache by the orchard', grid: '05260891', faction: null },
      {
        system: 'kitCarson',
        name: 'Informant',
        faction: null,
        grid: '05760381',
        informant: {
          name: 'Nguyen Van Ba',
          lines: [
            { id: 'cache', ask: 'Seen supplies moving?', reply: 'Boxes go north to the old orchard.', requires: [], payment: null, tipAbout: 'cache by the orchard' },
            { id: 'more', ask: 'Who guards it?', reply: 'Ask me again with something for my family.', requires: ['cache', 'nothing'], payment: 'rw_inv_gold', tipAbout: 'The colonel' }
          ]
        }
      }
    ])
    const kc = mission.instructions[1]!
    // A Vietnamese face of the age an informant mostly is, with one of the Chinese voices.
    expect(kc.overrides).toMatchObject({ class: 'vn_c_men_01', name: 'Nguyễn Hải Đăng', face: 'rtbf_cc_ldnn_01' })
    expect(kc.overrides.speaker).toMatch(/^Male0[123]CHI$/)
    expect(parseSqf(kc.extra.conversation!)).toEqual([
      [['id', 'cache'], ['text', 'Seen supplies moving?'], ['reply', 'Boxes go north to the old orchard.'], ['tip', [['about', mission.instructions[0]!.id], ['grid', '05260891']]]],
      [['id', 'more'], ['text', 'Who guards it?'], ['reply', 'Ask me again with something for my family.'], ['requires', ['cache']]]
    ])
    expect(dropped).toEqual(["Informant: the payment 'rw_inv_gold' is not one he takes, so that line is free.", "Informant: his tip about 'The colonel' names nothing in the mission, so it points nowhere."])
    expect(errors(mission)).toEqual([])
  })
})

describe('HVT and Bright Light', () => {
  it('the HVT is a Vietnamese man with his name, face and voice; a mixed camp gives each prisoner his own people’s face', () => {
    const { mission } = draft([
      { system: 'hvt', faction: 'vc', person: { person: 'rtbf_cc_vn_older_05', role: 'District party secretary' } },
      { system: 'pow', faction: 'vc', grid: '05000500', prisoners: [{ classname: 'vn_b_men_aircrew_01', name: null }, { classname: 'vn_i_men_army_01', name: null, person: 'rtbf_cc_vn_older_05' }] }
    ])
    const [hvt, pow] = mission.instructions
    expect(hvt!.overrides).toMatchObject({ hvtName: 'Võ Quốc Dư', hvtFace: 'rtbf_cc_vn_older_05' })
    expect(hvt!.overrides.hvtSpeaker).toMatch(/^Male0[123]CHI$/)
    expect(hvt!.people).toEqual([{ face: 'rtbf_cc_vn_older_05', name: 'Võ Quốc Dư', role: 'District party secretary', as: 'hvt' }])
    // The ARVN officer asked for the HVT's face, which is taken: he gets another Vietnamese face.
    const held = parseSqf(pow!.extra.prisoners!) as [string, string][][]
    expect(new Map(held[0]).get('face')).toBe('rtbf_cc_us_rafael_ortega')
    expect(new Map(held[1]).get('face')).toMatch(/^rtbf_cc_(ldnn|pru|vn_)/)
    expect(new Map(held[1]).get('face')).not.toBe('rtbf_cc_vn_older_05')
  })

  it('the downed airman gets his name, and his face once RW_2 takes one', () => {
    const { mission } = draft([{ system: 'brightlight', faction: 'vc', person: { person: 'rtbf_cc_us_advisors_05', role: '1st Lieutenant, USAF, F-4 back-seater' } }], 'sog')
    const bl = mission.instructions[0]!
    expect(bl.overrides.pilotName).toBe('Thomas Reed Malloy')
    expect(bl.people).toEqual([{ face: 'rtbf_cc_us_advisors_05', name: 'Thomas Reed Malloy', role: '1st Lieutenant, USAF, F-4 back-seater', as: 'pilot' }])
    if (!('pilotFace' in bl.overrides)) expect(bl.overrides.pilotSpeaker).toBeUndefined()
  })
})

describe('the aircraft a Bright Light lost', () => {
  const bright = (classname: string, extra: Partial<DraftedInstruction> = {}) =>
    draft([{ system: 'brightlight', faction: 'vc', grid: '07000700', people: [{ classname, person: 'rtbf_cc_us_advisors_05', role: 'Captain, USAF, Sandy lead' }], ...extra }], 'sog')

  it('sends the crash type the planner names, by code or by name, so the wreck is the aircraft in the story', () => {
    expect(bright('a1').mission.instructions[0]!.overrides.crashType).toBe('a1')
    expect(bright('  UH-1 Huey (slick) ').mission.instructions[0]!.overrides.crashType).toBe('uh1')
    expect(bright('uh1b').mission.instructions[0]!.overrides.crashType).toBe('uh1b')
    // His clothes are the aircraft's too: an empty pilot class is RW_2's "the pilot of the crash type".
    expect(bright('a1').mission.instructions[0]!.overrides.pilotClass).toBe('')
    expect(bright('O-1 Bird Dog').mission.instructions[0]!.overrides).not.toHaveProperty('pilotClass')
    expect(bright('', { composition: 'any/crash/ch47_crash', compositionTarget: null }).mission.instructions[0]!.overrides).not.toHaveProperty('pilotClass')
    // The airman is still who the planner named.
    expect(bright('a1').mission.instructions[0]!.overrides.pilotName).toBe('Thomas Reed Malloy')
  })

  it('keeps the mod’s default for an aircraft RW_2 has no wreck for, and says so', () => {
    const { mission, dropped } = bright('O-1 Bird Dog')
    expect(mission.instructions[0]!.overrides).not.toHaveProperty('crashType')
    expect(dropped).toEqual([expect.stringContaining("its aircraft 'O-1 Bird Dog' is not one RW_2 has a wreck for")])
    // Empty is no aircraft named, and no complaint.
    expect(bright('').dropped).toEqual([])
    expect(bright('').mission.instructions[0]!.overrides).not.toHaveProperty('crashType')
    // The C-1A is left out: its wreck needs the Unsung mod.
    expect(bright('c1a').mission.instructions[0]!.overrides).not.toHaveProperty('crashType')
  })

  it('gives way to a composition that sets its own crash type', () => {
    const { mission, dropped } = bright('f4', { composition: 'any/crash/ch47_crash', compositionTarget: null })
    expect(mission.instructions[0]).toMatchObject({ composition: 'any/crash/ch47_crash', overrides: { crashType: 'uh1' } })
    expect(dropped).toEqual(expect.arrayContaining([expect.stringContaining('its aircraft (f4) gives way to the crash type its composition needs (uh1)')]))
    expect(bright('uh1', { composition: 'any/crash/ch47_crash', compositionTarget: null }).dropped.some((d) => d.includes('gives way'))).toBe(false)
  })

  it('offers the list in the airman’s classname, with no new field in the planner’s grammar', () => {
    const people = (answerSchema('sog') as { people: { items: { properties: Record<string, { description: string }> } } }).people.items.properties
    expect(Object.keys(people)).toEqual(['classname', 'person', 'role'])
    for (const a of AIRCRAFT) expect(people.classname!.description).toContain(`${a.crashType} ${a.name}`)
    expect(people.classname!.description).not.toContain('c1a')
  })

  // RW_2's own list (its Eden Combo for Crash type), read-only: every type is offered or left out with a reason.
  const config = join(process.env.RW2_PATH ?? fileURLToPath(new URL('../../RW_2/', import.meta.url)), 'addons', 'rw_core', 'config.cpp')
  it.skipIf(!existsSync(config))('covers every crash type RW_2 has', () => {
    const text = readFileSync(config, 'utf8')
    const combo = text.slice(text.indexOf('class CrashType: Combo'))
    const values = [...combo.slice(0, combo.indexOf('class Composition')).matchAll(/value = "([^"]+)"/g)].map((m) => m[1])
    expect(values.length).toBeGreaterThan(3)
    const bl = catalog.systems.find((s) => s.id === 'brightlight') as { aircraft: { crashType: string }[]; aircraftLeftOut: { crashType: string }[] }
    expect([...bl.aircraft, ...bl.aircraftLeftOut].map((a) => a.crashType).sort()).toEqual([...values].sort())
  })
})

describe('the planner’s answer for a man', () => {
  it('takes the man from people for an HVT and an informant, and an older answer’s object still', () => {
    const { mission } = draft([
      { system: 'hvt', faction: 'vc', people: [{ classname: '', person: 'rtbf_cc_vn_older_05', role: 'District party secretary' }] },
      { system: 'kitCarson', faction: null, grid: '09000900', people: [{ classname: '', person: 'rtbf_cc_pru_01', role: 'Hamlet chief' }], informant: { lines: [{ id: 'a', ask: 'Q?', reply: 'A.', requires: [], payment: null, tipAbout: null }] } }
    ])
    // The HVT and the informant are the SEAL Teams' systems, the Bright Light MACV-SOG's (rules sog-not-used, seal-not-used).
    const [bl] = draft([{ system: 'brightlight', faction: 'vc', grid: '07000700', person: { person: 'rtbf_cc_us_advisors_05', role: 'F-4 back-seater' } }], 'sog').mission.instructions
    const [hvt, kc] = mission.instructions
    expect(hvt!.people).toEqual([{ face: 'rtbf_cc_vn_older_05', name: 'Võ Quốc Dư', role: 'District party secretary', as: 'hvt' }])
    expect(kc!.people?.[0]).toMatchObject({ role: 'Hamlet chief' })
    expect(kc!.overrides.name).toBe(kc!.people?.[0]?.name)
    expect(bl!.overrides.pilotName).toBe('Thomas Reed Malloy')
  })

  it('asks for every man in one people list, so the planner’s grammar stays small', () => {
    const schema = answerSchema('seal') as Record<string, { type: string; properties?: Record<string, unknown>; items?: { properties: Record<string, unknown> } }>
    expect(Object.keys(schema)).not.toContain('person')
    expect(Object.keys(schema)).not.toContain('prisoners')
    expect(Object.keys(schema.informant!.properties!)).toEqual(['lines'])
    expect(Object.keys(schema.people!.items!.properties)).toEqual(['classname', 'person', 'role'])
    const { mission } = draft([{ system: 'pow', faction: 'vc', grid: '05000500', people: [{ classname: 'vn_b_men_aircrew_01', person: '', role: 'Navy pilot' }, { classname: 'not a class', person: '', role: '' }] }])
    expect(parseSqf(mission.instructions[0]!.extra.prisoners!)).toHaveLength(1)
  })
})

describe('people in the file RW_2 reads', () => {
  it('names, faces and voices go out and come back whole, Vietnamese letters and all', () => {
    const { mission } = draft([
      { system: 'hvt', faction: 'vc', person: { person: 'rtbf_cc_vn_older_05', role: 'Cadre' } },
      { system: 'pow', faction: 'vc', grid: '05000500', prisoners: [{ classname: 'vn_b_men_aircrew_01', name: null }, { classname: 'vn_i_men_army_01', name: null }] },
      { system: 'kitCarson', faction: null, grid: '09000900', informant: { name: '', lines: [{ id: 'a', ask: 'Q?', reply: 'A.', requires: [], payment: null, tipAbout: null }] } }
    ])
    const text = writeImport(buildImport('RW_TEST', mission))
    const { doc, issues } = readImport(text)
    expect(issues.filter((i) => i.level === 'error')).toEqual([])
    const [hvt, pow, kc] = doc!.instructions
    expect(hvt!.params.get('hvtName')).toBe('Võ Quốc Dư')
    expect(hvt!.params.get('hvtFace')).toBe('rtbf_cc_vn_older_05')
    expect(String(hvt!.params.get('hvtSpeaker'))).toMatch(/^Male0[123]CHI$/)
    const held = (pow!.params.get('prisoners') as [string, string][][]).map((p) => new Map(p))
    expect(held.map((p) => p.get('face'))).toEqual(['rtbf_cc_us_rafael_ortega', expect.stringMatching(/^rtbf_cc_(ldnn|pru|vn_)/)])
    expect(held[1]!.get('speaker')).toMatch(/^Male0[123]CHI$/)
    expect(kc!.params.get('face')).toMatch(/^rtbf_cc_/)
    expect(text).toContain('Võ Quốc Dư')
  })
})

describe('Kit Carson payments', () => {
  it('a line paid with half of the Seiko watch names it in his items', () => {
    const { mission, dropped } = draft([
      { system: 'kitCarson', faction: null, informant: { name: 'Ba', lines: [{ id: 'a', ask: 'Q?', reply: 'Bring me the watch.', requires: [], payment: 'rtbf_sog_watch_1_top', tipAbout: null }] } }
    ])
    expect(dropped).toEqual([])
    expect(mission.instructions[0]!.extra.items).toBe('[["rtbf_sog_watch_1_top", "Seiko Watch top"]]')
    expect(parseSqf(mission.instructions[0]!.extra.conversation!)).toEqual([[['id', 'a'], ['text', 'Q?'], ['reply', 'Bring me the watch.'], ['item', 'rtbf_sog_watch_1_top']]])
  })
})

describe('POO, Civilian Activity and Static Defense pairs', () => {
  it('POO: the grid it shells', () => {
    const { mission } = draft([{ system: 'poo', faction: 'vc', targetGrid: '0976 0681' }])
    expect(mission.instructions[0]!.overrides.targetGrid).toBe('09760681')
    expect(errors(mission)).toEqual([])
  })

  it('Civilian Activity: the fields around the village from the map', () => {
    const { mission } = draft([{ system: 'civilianActivity', faction: null, grid: '04140450' }], 'seal', () => [{ pos: [3990.4, 4329], size: [182, 68.2], dir: 86 }])
    expect(mission.instructions[0]!.extra.fields).toBe('[[["pos", [3990, 4329]], ["size", [182, 68]], ["dir", 86]]]')
    expect(mission.instructions[0]!.overrides.fieldWorkerShare).toBeUndefined()
    expect(errors(mission)).toEqual([])
  })

  it('Civilian Activity: a village with no fields within 1 km sends nobody to work the land', () => {
    let asked = 0
    const { mission } = draft([{ system: 'civilianActivity', faction: null, grid: '06020417' }], 'seal', (_p, within) => {
      asked = within
      return []
    })
    expect(asked).toBe(1000)
    expect(mission.instructions[0]!.extra.fields).toBeUndefined()
    expect(mission.instructions[0]!.overrides.fieldWorkerShare).toBe(0)
    expect(mission.instructions[0]!.overrides.spawnFieldObjects).toBe(false)
    expect(errors(mission)).toEqual([])
  })

  it('Civilian Activity: a village with no waterway within 500 m sends nobody fishing; one near water keeps its fishermen', () => {
    const wet = (near: boolean) => {
      let asked = 0
      const { mission } = draftToMission(reply([{ system: 'civilianActivity', faction: null, grid: '06020417' }]), current, assets, state, 'seal', undefined, {
        random: () => 0,
        nearWater: (pos, within) => {
          asked = within
          return near ? { pos, distance: 120, least: 10, average: 20 } : undefined
        }
      })
      return { asked, overrides: mission.instructions[0]!.overrides, mission }
    }
    const dry = wet(false)
    expect(dry.asked).toBe(500)
    expect(dry.overrides.fishermanShare).toBe(0)
    expect(dry.overrides.spawnFishingObjects).toBe(false)
    expect(errors(dry.mission)).toEqual([])
    const river = wet(true)
    expect(river.overrides.fishermanShare).toBeUndefined()
    expect(river.overrides.spawnFishingObjects).toBeUndefined()
  })

  it('pairs guns within 200 m, nearest first; a lone gun stands alone', () => {
    expect(pairsOf(['10001000', '10101000', '10051000', '20002000'])).toEqual([[0, 2], [1], [3]])
  })
})
