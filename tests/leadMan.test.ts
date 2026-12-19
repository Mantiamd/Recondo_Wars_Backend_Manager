import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { boardSources } from '../src/main/board'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { teamBoard } from '../src/shared/board'
import { choosePerson, type CastEntry } from '../src/shared/cast'
import { faceForCharacter, leadCharacter, leadPerson, withCharacterFaces } from '../src/shared/leadMan'
import { emptyWorld, type WorldState } from '../src/shared/world'

// A lead about a campaign character shows his name and file photo (the user, 19 December 2026: "show his name and
// photo on the lead"), and the face he is shown with is the one every mission gives him.

const at = '2026-12-19T00:00:00.000Z'
const TU_LANH = { id: 9, name: 'Tu Lanh, District Finance Cadre' }
const world = (kind = 'character'): WorldState => ({ ...emptyWorld(), entity: [{ id: 9, values: { name: TU_LANH.name, kind, side: 'opfor' }, createdAt: at, updatedAt: at }] })
const finish = { stage: 'finish' as const, targetKind: 'namedManEither' }

describe('the man a lead is about', () => {
  it('is the objective’s character, on an HVT lead of the finish only', () => {
    expect(leadCharacter(finish, { entity: 9 }, world())).toEqual(TU_LANH)
    expect(leadCharacter({ ...finish, targetKind: 'namedManAlive' }, { entity: 9 }, world())).toEqual(TU_LANH)
    expect(leadCharacter({ ...finish, stage: 'fix' }, { entity: 9 }, world())).toBeUndefined()
    expect(leadCharacter({ ...finish, targetKind: 'site' }, { entity: 9 }, world())).toBeUndefined()
    expect(leadCharacter(finish, undefined, world())).toBeUndefined()
    expect(leadCharacter(finish, { entity: 9 }, world('camp'))).toBeUndefined()
  })

  it('keeps his face once given, and the planner then gives him the same one', () => {
    const picked = faceForCharacter(TU_LANH, new Map(), () => 0)!
    expect(picked.known).toBe(false)
    const cast = withCharacterFaces(new Map(), { 9: picked.face }, (id) => (id === 9 ? TU_LANH : undefined))
    expect(cast.get(picked.face)).toMatchObject({ name: 'Tu Lanh', entity: 9, role: 'District Finance Cadre', as: 'hvt', busy: false })
    expect(faceForCharacter(TU_LANH, cast)).toEqual({ face: picked.face, known: true })
    expect(choosePerson({ system: 'hvt' }, { person: 'rtbf_cc_vn_older_05' }, cast, new Set(), () => 0.9, TU_LANH).person?.face).toBe(picked.face)
    // A face a mission gave him wins over the stored one.
    const fromMission = new Map<string, CastEntry>([['rtbf_cc_vn_older_02', { face: 'rtbf_cc_vn_older_02', name: 'Tu Lanh', entity: 9, role: 'Cadre', as: 'hvt', fate: 'atLarge', cycle: 2, busy: false }]])
    expect([...withCharacterFaces(fromMission, { 9: picked.face }, () => TU_LANH).keys()]).toEqual(['rtbf_cc_vn_older_02'])
  })

  it('shows his name, role and photo, never the face', () => {
    const person = leadPerson(TU_LANH, 'rtbf_cc_vn_older_02', (p) => (p.endsWith('_uniform') ? 'data:image/jpeg;base64,AAAA' : undefined))
    expect(person).toEqual({ name: 'Tu Lanh', role: 'District Finance Cadre', caption: expect.any(String), image: 'data:image/jpeg;base64,AAAA' })
    expect(leadPerson(TU_LANH, 'rtbf_cc_vn_older_02', () => undefined)).not.toHaveProperty('image')
  })
})

describe('the lead in a campaign', () => {
  let dir: string
  let campaigns: CampaignStore
  let worldStore: WorldStore
  let missions: MissionService
  let id: string
  const MAP = 'rtbf_co_chien'

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-leadman-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    worldStore = new WorldStore(campaigns)
    missions = new MissionService(campaigns, worldStore, new MapStore(join(dir, 'maps')), missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    worldStore.apply(id, { op: 'create', table: 'team', values: { name: 'Alfa Platoon', status: 'active' } }, { actor: 'human' })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('gives the character one face, kept for the planner, and shows it on the lead and the board', () => {
    worldStore.apply(id, { op: 'create', table: 'entity', values: { name: TU_LANH.name, kind: 'character', side: 'opfor', theater: 1, map: MAP, grid: '0280 0250', status: 'active' } }, { actor: 'human' })
    const tu = worldStore.state(id)!.entity.find((e) => e.values.kind === 'character')!
    expect(missions.setObjective(id, { on: true, objective: { entity: tu.id, words: 'Take the district finance cadre.', finish: { missionType: 'raid', targetKind: 'namedManEither' }, yieldsNeeded: 1 } })).toMatchObject({ ok: true })
    const store = new BriefingStore(campaigns)
    const { missions: items } = store.addMission(id, { kind: 'leads', cycle: 1, missionType: 'raid', target: 'The money man’s house', map: MAP, grid: '02800250', summary: 'He sleeps there.', targetKind: 'namedManEither', stage: 'finish', status: 'open', createdAt: at, updatedAt: at })
    store.addMission(id, { kind: 'leads', cycle: 1, missionType: 'recon', target: 'A canal', map: MAP, summary: 'Boats.', status: 'open', createdAt: at, updatedAt: at })
    const all = store.get(id).missions
    const lead = items.find((i) => i.stage === 'finish')!

    const people = missions.leadPeople(id, all)
    expect(Object.keys(people)).toEqual([String(lead.id)])
    expect(people[lead.id]).toMatchObject({ name: 'Tu Lanh', role: 'District Finance Cadre' })
    // The same face every time, and the cast the planner is given has him under it.
    const cast = [...missions.castFor(id).values()].filter((c) => c.entity === tu.id)
    expect(cast).toHaveLength(1)
    expect(missions.leadPeople(id, all)).toEqual(people)
    expect([...missions.castFor(id).values()].filter((c) => c.entity === tu.id)).toEqual(cast)

    // The board's lead carries his name, never his face.
    const board = teamBoard(boardSources(campaigns, { get: () => undefined }, missions, id)!, 1, { version: 1, publishedAt: at })!
    const onBoard = board.items.find((i) => i.id === lead.id)!
    expect(onBoard.who).toMatchObject({ name: 'Tu Lanh', role: 'District Finance Cadre' })
    expect(JSON.stringify(board)).not.toContain(cast[0]!.face)
    expect(board.items.find((i) => i.id !== lead.id)!.who).toBeUndefined()
  })

  it('shows nobody while the campaign works toward no character', () => {
    const store = new BriefingStore(campaigns)
    store.addMission(id, { kind: 'leads', cycle: 1, missionType: 'raid', target: 'A house', map: MAP, summary: 'A man.', targetKind: 'namedManEither', stage: 'finish', status: 'open', createdAt: at, updatedAt: at })
    expect(missions.leadPeople(id, store.get(id).missions)).toEqual({})
    expect(missions.castFor(id).size).toBe(0)
  })
})
