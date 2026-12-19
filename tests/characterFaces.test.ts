import { describe, expect, it } from 'vitest'
import { draftToMission, type DraftedInstruction, type DraftReply } from '../src/shared/aiDraft'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { castOf, choosePerson, faceOf, type CastEntry } from '../src/shared/cast'
import { emptyMission, type Mission } from '../src/shared/mission'
import { emptyWorld, type WorldState } from '../src/shared/world'

// A world character the campaign has named keeps his own name and, once given one, one face for the whole campaign
// (the user, 19 December 2026: Tu Lanh keeps his name and one face).

const first = () => 0
const TU_LANH = { id: 9, name: 'Tu Lanh, District Finance Cadre' }
const assets = startingCampaignAssets('nva_vc')
const at = '2026-12-19T00:00:00.000Z'
const world = (): WorldState => ({
  ...emptyWorld(),
  entity: [
    { id: 9, values: { name: TU_LANH.name, kind: 'character', side: 'opfor' }, createdAt: at, updatedAt: at },
    { id: 12, values: { name: 'Ba Ghe, ferryman', kind: 'character', side: 'opfor' }, createdAt: at, updatedAt: at }
  ]
})
const reply = (instructions: Partial<DraftedInstruction>[]): DraftReply => ({
  title: 'T',
  concept: 'C',
  instructions: instructions.map((i) => ({ system: 'hvt', name: 'The money man', grid: '02800250', targetGrid: null, faction: 'vc', tier: null, entityId: null, reason: 'r', ...i }))
})
const draft = (instructions: Partial<DraftedInstruction>[], cast?: Map<string, CastEntry>, objectiveMan?: typeof TU_LANH) =>
  draftToMission(reply(instructions), { ...emptyMission(3, 'rtbf_co_chien'), guidance: '' }, assets, world(), 'seal', undefined, { random: first, ...(cast ? { cast } : {}), ...(objectiveMan ? { objectiveMan } : {}) }).mission

describe('a character keeps his name and one face', () => {
  it('the first time he is needed he gets a free face, under his own name', () => {
    const chosen = choosePerson({ system: 'hvt' }, {}, new Map(), new Set(), first, TU_LANH)
    expect(chosen.face).toBeDefined()
    expect(chosen.person).toEqual({ face: chosen.face!.face, name: 'Tu Lanh', entity: 9, role: 'District Finance Cadre', as: 'hvt' })
  })

  it('takes the planner’s face for him only when it is free, never another man’s', () => {
    expect(choosePerson({ system: 'hvt' }, { person: 'rtbf_cc_vn_older_05', role: 'Finance cadre' }, new Map(), new Set(), first, TU_LANH).person).toMatchObject({ face: 'rtbf_cc_vn_older_05', name: 'Tu Lanh', role: 'Finance cadre' })
    const someoneElse = new Map<string, CastEntry>([['rtbf_cc_vn_older_05', { face: 'rtbf_cc_vn_older_05', name: 'Võ Quốc Dư', role: 'Cadre', as: 'hvt', fate: 'atLarge', cycle: 1, busy: false }]])
    const chosen = choosePerson({ system: 'hvt' }, { person: 'rtbf_cc_vn_older_05' }, someoneElse, new Set(), first, TU_LANH)
    expect(chosen.person?.face).not.toBe('rtbf_cc_vn_older_05')
    expect(chosen.person?.name).toBe('Tu Lanh')
    expect(chosen.problem).toContain('cannot be Tu Lanh’s face'.replace('’', "'"))
  })

  it('once he has a face he always gets it back, whatever face the planner asks for', () => {
    const his = new Map<string, CastEntry>([['rtbf_cc_vn_older_02', { face: 'rtbf_cc_vn_older_02', name: 'Tu Lanh', entity: 9, role: 'District Finance Cadre', as: 'hvt', fate: 'atLarge', cycle: 2, busy: false }]])
    const chosen = choosePerson({ system: 'hvt' }, { person: 'rtbf_cc_vn_older_05' }, his, new Set(), first, TU_LANH)
    expect(chosen.person).toMatchObject({ face: 'rtbf_cc_vn_older_02', name: 'Tu Lanh', entity: 9 })
    expect(chosen.problem).toBeUndefined()
  })

  it('the cast remembers which character a face is', () => {
    const m: Mission = { ...emptyMission(2, 'rtbf_co_chien'), status: 'closed', instructions: [{ type: 'hvt', id: 'H1', label: 'House', entity: 9, faction: 'vc', tier: '', grid: '02800250', overrides: {}, extra: {}, people: [{ face: 'rtbf_cc_vn_older_02', name: 'Tu Lanh', entity: 9, role: 'Cadre', as: 'hvt' }] }] }
    expect(castOf([m], undefined, () => undefined).get('rtbf_cc_vn_older_02')).toMatchObject({ name: 'Tu Lanh', entity: 9 })
  })
})

describe('the HVT the planner places for a character', () => {
  it('an HVT the planner ties to a character is sent under his name, with his face', () => {
    const [hvt] = draft([{ entityId: 9 }]).instructions
    expect(hvt!.overrides.hvtName).toBe('Tu Lanh')
    expect(faceOf(String(hvt!.overrides.hvtFace))).toBeDefined()
    expect(hvt!.people).toEqual([expect.objectContaining({ name: 'Tu Lanh', entity: 9, face: hvt!.overrides.hvtFace })])
  })

  it('a mission built to finishing the objective gives its one unnamed HVT to the objective’s man', () => {
    const [hvt] = draft([{}], undefined, TU_LANH).instructions
    expect(hvt!.entity).toBe(9)
    expect(hvt!.overrides.hvtName).toBe('Tu Lanh')
  })

  it('but not when the plan holds two unnamed HVTs, or already ties one to him', () => {
    const two = draft([{ name: 'A' }, { name: 'B', grid: '03000300' }], undefined, TU_LANH).instructions
    expect(two.map((i) => i.overrides.hvtName)).not.toContain('Tu Lanh')
    const tied = draft([{ entityId: 9 }, { name: 'B', grid: '03000300' }], undefined, TU_LANH).instructions
    expect(tied.filter((i) => i.overrides.hvtName === 'Tu Lanh')).toHaveLength(1)
  })

  it('an HVT with no character keeps a face’s own name, as before', () => {
    const [hvt] = draft([{}]).instructions
    expect(hvt!.overrides.hvtName).toBe(faceOf(String(hvt!.overrides.hvtFace))!.name)
    expect(hvt!.people![0]!.entity).toBeUndefined()
  })
})

describe('a character’s face is never another man’s', () => {
  it('the planner giving his face to an HVT it did not tie to him still gets Tu Lanh', () => {
    const his = new Map<string, CastEntry>([['rtbf_cc_vn_older_02', { face: 'rtbf_cc_vn_older_02', name: 'Tu Lanh', entity: 9, role: 'District Finance Cadre', as: 'hvt', fate: 'atLarge', cycle: 2, busy: false }]])
    expect(choosePerson({ system: 'hvt' }, { person: 'rtbf_cc_vn_older_02' }, his, new Set(), first).person).toMatchObject({ face: 'rtbf_cc_vn_older_02', name: 'Tu Lanh', entity: 9 })
  })
})
