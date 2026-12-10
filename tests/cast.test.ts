import { describe, expect, it } from 'vitest'
import { castOf, castView, FACES_OFFERED, choosePerson, shortRole, ROLE_MAX, withDraft, type CastEntry, type CastPerson } from '../src/shared/cast'
import { emptyMission, type Mission, type MissionInstruction } from '../src/shared/mission'
import type { ExportDocument } from '../src/shared/rw2/exportDocument'
import type { SqfValue } from '../src/shared/sqf/codec'

const first = () => 0
const entry = (face: string, as: CastPerson['as'], fate: CastEntry['fate'], busy = false): [string, CastEntry] => [face, { face, name: face, role: 'Old role', as, fate, cycle: 1, busy }]

describe('choosing who', () => {
  it('takes the planner’s person and role when he is free and of the right people', () => {
    const taken = new Set<string>()
    const chosen = choosePerson({ system: 'pow', people: 'american' }, { person: 'rtbf_cc_us_advisors_05', role: 'Sergeant, US Army, district advisor' }, new Map(), taken, first)
    expect(chosen.person).toEqual({ face: 'rtbf_cc_us_advisors_05', name: 'Thomas Reed Malloy', role: 'Sergeant, US Army, district advisor', as: 'prisoner' })
    expect(chosen.problem).toBeUndefined()
    expect(taken.has('rtbf_cc_us_advisors_05')).toBe(true)
  })

  it('never the wrong people, a face already in the mission, or a man who is done with', () => {
    const wrongPeople = choosePerson({ system: 'pow', people: 'american' }, { person: 'rtbf_cc_pru_03' }, new Map(), new Set(), first)
    expect(wrongPeople.person?.face).toBe('rtbf_cc_us_rafael_ortega')
    expect(wrongPeople.problem).toContain('cannot be an American prisoner')
    const twice = choosePerson({ system: 'brightlight' }, { person: 'rtbf_cc_us_rafael_ortega' }, new Map(), new Set(['rtbf_cc_us_rafael_ortega']), first)
    expect(twice.problem).toContain('already in this mission')
    expect(twice.person?.face).toBe('rtbf_cc_us_advisors_02')
    const rescued = choosePerson({ system: 'brightlight' }, { person: 'rtbf_cc_us_advisors_02' }, new Map([entry('rtbf_cc_us_advisors_02', 'prisoner', 'rescued')]), new Set(), first)
    expect(rescued.problem).toContain('is rescued and cannot come back')
    const busy = choosePerson({ system: 'pow', people: 'american' }, { person: 'rtbf_cc_us_advisors_02' }, new Map([entry('rtbf_cc_us_advisors_02', 'prisoner', 'held', true)]), new Set(), first)
    expect(busy.problem).toContain('another mission that is not over')
  })

  it('a man still held may come back as a prisoner, keeping his role; a missing airman may turn up in a camp', () => {
    const cast = new Map([entry('rtbf_cc_us_advisors_03', 'prisoner', 'held'), entry('rtbf_cc_us_advisors_04', 'pilot', 'missing')])
    expect(choosePerson({ system: 'pow', people: 'american' }, { person: 'rtbf_cc_us_advisors_03', role: '' }, cast, new Set(), first).person).toMatchObject({ face: 'rtbf_cc_us_advisors_03', role: 'Old role', as: 'prisoner' })
    expect(choosePerson({ system: 'pow', people: 'american' }, { person: 'rtbf_cc_us_advisors_04' }, cast, new Set(), first).problem).toBeUndefined()
    expect(choosePerson({ system: 'brightlight' }, { person: 'rtbf_cc_us_advisors_03' }, cast, new Set(), first).problem).toContain('cannot come back as the pilot')
  })

  it('a man kept in a revised draft keeps his role when the planner gives none', () => {
    const cast = withDraft(new Map(), [{ people: [{ face: 'rtbf_cc_vn_older_05', name: 'Võ Quốc Dư', role: 'District cadre', as: 'hvt' }] }], 4)
    expect(choosePerson({ system: 'hvt' }, { person: 'rtbf_cc_vn_older_05', role: '' }, cast, new Set(), first).person?.role).toBe('District cadre')
  })

  it('picks a free face of the age the system mostly has, and none when every face is used', () => {
    const hvt = choosePerson({ system: 'hvt' }, {}, new Map(), new Set(), first)
    expect(hvt.face!.age).toBeGreaterThanOrEqual(35)
    expect(hvt.speaker).toMatch(/^Male0[123]CHI$/)
    const americans = ['rtbf_cc_us_rafael_ortega', ...Array.from({ length: 9 }, (_, i) => `rtbf_cc_us_advisors_${String(i + 2).padStart(2, '0')}`)]
    const none = choosePerson({ system: 'brightlight' }, {}, new Map(), new Set(americans), first)
    expect(none.person).toBeUndefined()
    expect(none.problem).toContain('no face is left')
  })
})

describe('the campaign’s cast', () => {
  const pow = (people: CastPerson[]): MissionInstruction => ({ type: 'pow', id: 'P1', label: 'Camp', entity: null, faction: 'vc', tier: '', grid: '01000100', overrides: {}, extra: {}, people })
  const mission = (cycle: number, status: Mission['status'], instructions: MissionInstruction[]): Mission => ({ ...emptyMission(cycle, 'rtbf_tien_giang'), status, instructions })
  const results = (prisoners: [string, string][]): ExportDocument => ({
    header: { campaignId: 'c', map: 'rtbf_tien_giang', cycle: 1, formatVersion: 1 },
    results: new Map([['P1', new Map<string, SqfValue>([['prisoners', prisoners.map(([name, state]) => [['name', name], ['state', state]])]])]])
  })
  const ortega: CastPerson = { face: 'rtbf_cc_us_rafael_ortega', name: 'Rafael Luis Ortega', role: 'Captain', as: 'prisoner' }
  const brooks: CastPerson = { face: 'rtbf_cc_us_advisors_02', name: 'Walter James Brooks', role: 'Specialist', as: 'prisoner' }

  it('reads what became of each man from the results, later missions over earlier ones', () => {
    const all = [mission(1, 'closed', [pow([ortega, brooks])]), mission(3, 'closed', [pow([brooks])])]
    const docs: Record<number, ExportDocument> = { 1: results([['Rafael Luis Ortega', 'extracted'], ['Walter James Brooks', 'restrained']]), 3: results([['Walter James Brooks', 'dead']]) }
    const cast = castOf(all, mission(5, 'draft', []), (cycle) => docs[cycle])
    expect(cast.get(ortega.face)).toMatchObject({ fate: 'rescued', busy: false })
    expect(cast.get(brooks.face)).toMatchObject({ fate: 'dead', cycle: 3 })
  })

  it('a man in a mission not over is busy; the mission in hand and void ones are left out', () => {
    const cast = castOf([mission(1, 'issued', [pow([ortega])]), mission(2, 'void', [pow([brooks])]), mission(4, 'draft', [pow([brooks])])], mission(4, 'draft', []), () => undefined)
    expect(cast.get(ortega.face)).toMatchObject({ fate: 'held', busy: true })
    expect(cast.has(brooks.face)).toBe(false)
  })

  it('shows the planner who may come back and the faces still free', () => {
    const cast = new Map([entry('rtbf_cc_us_rafael_ortega', 'prisoner', 'held'), entry('rtbf_cc_us_advisors_02', 'prisoner', 'rescued'), entry('rtbf_cc_us_advisors_03', 'prisoner', 'held', true)])
    const view = castView(cast, ['pow', 'footPatrol']) as { returning: { person: string }[]; newFaces: { american: { person: string }[]; vietnamese: unknown[] } }
    expect(view.returning.map((r) => r.person)).toEqual(['rtbf_cc_us_rafael_ortega'])
    expect(view.newFaces.american.map((f) => f.person)).not.toContain('rtbf_cc_us_advisors_02')
    expect(view.newFaces.american).toHaveLength(7)
    expect(view.newFaces.vietnamese.length).toBeGreaterThan(0)
    expect(castView(cast, ['footPatrol'])).toBeUndefined()
  })

  it('offers a few free faces at random, so the planner does not pick the same man every time', () => {
    type View = { returning: { person: string }[]; newFaces: { american: { person: string }[]; vietnamese: { person: string; set: string }[] } }
    const cast = new Map([entry('rtbf_cc_us_rafael_ortega', 'prisoner', 'held')])
    let seed = 1
    const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
    const seen = new Set<string>()
    for (let n = 0; n < 20; n++) {
      const view = castView(cast, ['pow', 'brightlight', 'hvt'], random) as View
      expect(view.returning.map((r) => r.person)).toEqual(['rtbf_cc_us_rafael_ortega'])
      expect(view.newFaces.american).toHaveLength(FACES_OFFERED)
      // A few of each Vietnamese set, never more.
      const sets = new Map<string, number>()
      for (const f of view.newFaces.vietnamese) sets.set(f.set, (sets.get(f.set) ?? 0) + 1)
      for (const count of sets.values()) expect(count).toBeLessThanOrEqual(FACES_OFFERED)
      view.newFaces.american.forEach((f) => seen.add(f.person))
      seen.add(`first:${view.newFaces.american[0]!.person}`)
    }
    // Over twenty missions every free American face is offered, and not always first in the same order.
    const everyFree = (castView(cast, ['pow', 'brightlight', 'hvt']) as View).newFaces.american.map((f) => f.person)
    expect([...seen].filter((s) => !s.startsWith('first:')).sort()).toEqual(everyFree.sort())
    expect([...seen].filter((s) => s.startsWith('first:')).length).toBeGreaterThan(2)
  })
})

describe('a person’s role', () => {
  it('keeps a short role whole', () => {
    expect(shortRole('  Major, USAF,  pilot of Sandy 2 ')).toBe('Major, USAF, pilot of Sandy 2')
  })

  it('cuts a long one where a clause ends, never mid-word', () => {
    const long = 'Major, USAF, 602nd Special Operations Squadron. Pilot and only crew of the A-1 Skyraider Sandy 2, shot down while covering the extraction of another recon team in the western hills just before dark on the evening before, with his wingman watching him eject over the trees'
    const role = shortRole(long)
    expect(role.length).toBeLessThanOrEqual(ROLE_MAX)
    expect(long.startsWith(role)).toBe(true)
    expect([',', '.', ';'].includes(long[role.length]!)).toBe(true)
  })

  it('falls back to a word end when no clause ends late enough', () => {
    const role = shortRole('word '.repeat(80))
    expect(role.length).toBeLessThanOrEqual(ROLE_MAX)
    expect(role.endsWith('word')).toBe(true)
  })
})
