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
import { writeOpordRequest } from '../src/shared/aiBrief'
import { callOutRequest, readCallOut, toCallOut } from '../src/shared/aiCallOut'
import { advanceWorldRequest, opforTurnRequest, type WorldInput } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { responsibilityOf } from '../src/shared/autonomy'
import { allowedResponses, isLiveItem, prepareCallOut, prepareMission, type MissionItem } from '../src/shared/briefing'
import type { CampaignSummary } from '../src/shared/campaign'
import { getGuidance, missionTypesFor } from '../src/shared/guidance'
import { emptyMission, newInstruction } from '../src/shared/mission'
import { getProfile } from '../src/shared/profiles'
import { markHunted, playerTask } from '../src/shared/tasks'
import { tocNotes } from '../src/shared/tocMap'
import { defaultTheater, emptyWorld, emptyWorldData } from '../src/shared/world'

// Call-outs (the user's choices of 4 December 2026): an emergency that replaces the team's planned mission, about one
// in nine, judged by the game master; a Bright Light for MACV-SOG, a mortar hunt near the base for the SEAL Teams. The
// team answers it or says "not tonight", and then another unit answers it off screen.
const MAP = 'rtbf_tien_giang'
const seal = { id: 'RW_TEST', name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: [MAP], cycle: 2, gameTime: '1968-02-10T06:00' } as unknown as CampaignSummary
const stamp = '2026-11-20T12:00:00.000Z'
const item = (over: Partial<MissionItem>): MissionItem => ({ id: 1, kind: 'leads', cycle: 1, missionType: 'raid', target: 'Canal', summary: 'x', status: 'open', createdAt: stamp, updatedAt: stamp, ...over })

describe('the data', () => {
  it('each profile has a call-out of one in nine; the mortar hunt is never offered as a lead', () => {
    expect(getGuidance('sog').callOut).toMatchObject({ missionType: 'bright-light', oneIn: 9, nearBase: false })
    expect(getGuidance('seal').callOut).toMatchObject({ missionType: 'counter-mortar', oneIn: 9, nearBase: true })
    expect(missionTypesFor(getGuidance('seal'), undefined).map((t) => t.id)).not.toContain('counter-mortar')
    expect(getGuidance('seal').missionTypes.find((t) => t.id === 'counter-mortar')?.needsSystems).toEqual(['mobileMortar', 'poo'])
  })
})

describe('a hunted mortar is the team’s task only in a mortar hunt', () => {
  const assets = startingCampaignAssets('vc')
  const mission = emptyMission(3, MAP)
  const mortar = { ...newInstruction('mobileMortar', mission, assets, 'vc')!, grid: '04600880', label: 'Mortar crew' }
  it('an ordinary mortar is the enemy’s; a hunted one is a task; scenery never is', () => {
    expect(playerTask(mortar)).toBeUndefined()
    expect(playerTask({ ...mortar, hunted: true })).toBe('Find and destroy the mortar team')
    expect(playerTask({ ...mortar, hunted: true, scenery: true })).toBeUndefined()
    expect(playerTask({ type: 'destroy' })).toBe('Find and destroy the target')
  })

  it('markHunted marks only a call-out mission’s needed systems', () => {
    const needs = ['mobileMortar', 'poo']
    const plain = { ...mission, instructions: [mortar] }
    expect(markHunted(plain, needs)).toBe(plain)
    expect(markHunted({ ...plain, callOut: 4 }, needs).instructions[0]!.hunted).toBe(true)
    expect(markHunted({ ...plain, callOut: 4 }, ['brightlight']).instructions[0]!.hunted).toBeUndefined()
  })

  it('the order gives the suspected area, never the tube’s grid, and the map pins no task there', () => {
    const callOut = item({ id: 4, missionType: 'counter-mortar', target: 'Mortars on the base', grid: '04700900', callOut: {}, status: 'accepted' })
    const hunted = { ...mission, callOut: 4, missionType: 'counter-mortar', instructions: [{ ...mortar, hunted: true }], brief: { title: 'x', sections: [], directorNotes: '', writtenAt: stamp } }
    const request = writeOpordRequest({ campaign: { name: 'x', cycle: 3, gameTime: '1968-02-10T06:00' }, profile: getProfile('seal'), guidance: getGuidance('seal'), mission: hunted, state: emptyWorld(), reports: [], items: [callOut, item({ id: 9, status: 'open' })], places: [] })
    // The suspected area, as the 2 x 2 block of squares it lies in the middle of (squares.ts).
    expect(request.user).toContain('"grid": "0408-0509"')
    expect(request.user).not.toContain('04700900')
    expect(request.user).not.toContain('04600880')
    expect(request.user).toContain('Find and destroy the mortar team')
    // The call-out alone, not the other lead on offer.
    expect(request.user).toContain('Mortars on the base')
    expect(request.user).not.toContain('"Canal"')
    const sources = { campaign: seal, profile: getProfile('seal'), guidance: getGuidance('seal'), state: emptyWorld(), reports: [], items: [callOut], pins: [] }
    const { notes } = tocNotes({ ...sources, operations: [{ mission: { ...hunted, status: 'issued' } }] })
    expect(notes.some((n) => n.key.startsWith('task:'))).toBe(false)
    // An ordinary task is pinned at its grid, as before.
    const destroy = { ...newInstruction('destroy', mission, assets, 'vc')!, grid: '04600880', label: 'Cache' }
    expect(tocNotes({ ...sources, operations: [{ mission: { ...hunted, status: 'issued', instructions: [destroy] } }] }).notes.some((n) => n.key.startsWith('task:'))).toBe(true)
  })
})

describe('a call-out on the briefing screens', () => {
  it('needs no room, never counts against it, and is answered only in the S-3 Shop', () => {
    const room = getGuidance('seal').rules.maxActive
    const full = Array.from({ length: room }, (_, i) => item({ id: i + 1, status: i === 0 ? 'accepted' : 'open' }))
    // A SEAL platoon's room is full of leads...
    expect('problem' in prepareMission({ missionType: 'raid', target: 'x', summary: 'y', grid: '04600880' }, seal, full, 2)).toBe(true)
    // ...yet a call-out still comes in, of the profile's own type, one at a time.
    const ok = prepareCallOut({ missionType: 'counter-mortar', target: 'Mortars on the base', summary: 'Six rounds at 0200.', map: MAP, grid: '0470 0900', team: 1 }, seal, full)
    // The app gives it its type's target kind (recipes.ts).
    expect(ok).toMatchObject({ value: { callOut: {}, status: 'open', missionType: 'counter-mortar', targetKind: 'mortar', grid: '04700900', team: 1 } })
    expect(prepareCallOut({ missionType: 'raid', target: 'x', summary: 'y', grid: '04700900' }, seal, [])).toMatchObject({ problem: expect.stringContaining('counter-mortar') })
    expect(prepareCallOut({ missionType: 'counter-mortar', target: 'x', summary: 'y', grid: '04700900', team: 1 }, seal, [item({ callOut: {}, team: 1 })])).toMatchObject({ problem: 'The team already has a call-out waiting.' })
    expect(isLiveItem(item({ callOut: {} }), 1)).toBe(false)
    expect(allowedResponses(item({ callOut: {} }), 1)).toEqual(['cancelled'])
  })

  it('belongs to its own responsibility, so a game master can hold it', () => {
    expect(responsibilityOf({ job: 'callOut', change: { op: 'lead', item: { missionType: 'counter-mortar', target: 'x', summary: 'y', callOut: {} } } }, emptyWorld())).toBe('callOuts')
    expect(responsibilityOf({ job: 'findOpportunities', change: { op: 'lead', item: { missionType: 'raid', target: 'x', summary: 'y' } } }, emptyWorld())).toBe('intel')
  })
})

describe('the game master’s call-out job', () => {
  const input = {
    campaign: { name: 'Game Warden', cycle: 2, gameTime: '1968-02-10T06:00', blufor: 'SEAL Teams', enemy: 'Viet Cong' },
    guidance: getGuidance('seal'),
    team: 'Alpha Squad',
    maps: [MAP],
    bases: [{ name: 'Nha Be', grid: '05000500', metres: 500, map: MAP }],
    missionsSinceLastCallOut: 6,
    justFinished: { map: MAP, title: 'Canal raid' },
    state: emptyWorld(),
    rules: ['Be fair.']
  }
  it('is told the rate, the bases, the rules and the true world, and answers within the maps it may use', () => {
    const request = callOutRequest(input)
    expect(request.job).toBe('callOut')
    const view = JSON.parse(request.user.replace(/^[^{]*/, ''))
    expect(view.theCallOut).toMatchObject({ kind: 'Mortar hunt (call-out)', about: 'About one mission in 9.', missionsSinceTheLastCallOut: 6, nearTheBase: true })
    expect(view.friendlyBases).toEqual([{ name: 'Nha Be', map: MAP, grid: '05000500' }])
    expect(view.rulesFromTheCampaignAuthor).toEqual(['Be fair.'])
    expect(request.schema).toMatchObject({ properties: { map: { enum: [MAP] } } })
  })

  it('sees the enemy that names no map in a campaign of one map, and only the maps it may use in one of several', () => {
    let state = emptyWorld()
    const add = (values: Record<string, unknown>) => {
      state = { ...state, entity: [...state.entity, { id: state.entity.length + 1, values } as never] }
    }
    add({ name: 'Mortar section', kind: 'force', side: 'opfor', status: 'active' })
    add({ name: 'Trail watchers', kind: 'force', side: 'opfor', status: 'active', map: 'rtbf_oscar_eight' })
    expect(callOutRequest({ ...input, state, campaignMaps: [MAP] }).user).toContain('Mortar section')
    const several = callOutRequest({ ...input, state, campaignMaps: [MAP, 'rtbf_oscar_eight'] }).user
    expect(several).not.toContain('Mortar section')
    expect(several).not.toContain('Trail watchers')
  })

  it('reads a “no” and a call-out, and makes the call-out a briefing item for the team', () => {
    expect(readCallOut('{"comes":false,"map":"","grid":"","target":"","summary":"","reason":"Quiet week."}')).toMatchObject({ comes: false })
    expect(readCallOut('{"comes":true,"map":"","grid":"","target":"","summary":"","reason":"x"}')).toBeUndefined()
    const reply = readCallOut(`{"comes":true,"map":"${MAP}","grid":"0470 0900","target":"Mortars on Nha Be","summary":"Six rounds at 0200 from the north-east.","reason":"The VC company has a tube."}`)!
    expect(toCallOut(reply, getGuidance('seal'), 1)).toEqual({ missionType: 'counter-mortar', target: 'Mortars on Nha Be', map: MAP, grid: '04700900', summary: 'Six rounds at 0200 from the north-east.', callOut: {}, team: 1 })
  })

  it('a call-out left to another unit reaches the game master’s world turn, never the enemy commander', () => {
    const state = defaultTheater(emptyWorldData(), { name: 'Rhino', maps: [MAP], cycle: 1 }, new Date(stamp))!.data.state
    const world: WorldInput = { campaign: input.campaign, hours: 24, assets: startingCampaignAssets('vc'), state, callOutsHandledElsewhere: [{ kind: 'Mortar hunt (call-out)', map: MAP, grid: '04700900', target: 'Mortars on Nha Be', whatTheTocKnew: 'Six rounds.', cameIn: stamp }] }
    expect(advanceWorldRequest(world, { assessment: 'Hold.', intents: [] }).user).toContain('Mortars on Nha Be')
    expect(opforTurnRequest(world).user).not.toContain('Mortars on Nha Be')
  })
})

describe('answering a call-out, or not tonight', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let service: MissionService
  let id: string
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 20, 12, minute))
  const exportText = (cycle: number, results: string) =>
    `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results}]]]`

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-callout-'))
    const folder = join(dir, `Recon.${MAP}`)
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    service = new MissionService(campaigns, world, new MapStore(join(dir, 'maps')), missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    service.setFolder(id, MAP, folder)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const callOut = (): number => {
    const briefing = new BriefingStore(campaigns)
    const checked = prepareCallOut({ missionType: 'counter-mortar', target: 'Mortars on the base', summary: 'Six rounds at 0200.', map: MAP, grid: '04700900' }, campaigns.get(id)!, briefing.get(id).missions, at(0))
    if (!('value' in checked)) throw new Error(checked.problem)
    return briefing.addMission(id, checked.value).missions.find((m) => m.callOut && m.status === 'open')!.id
  }

  it('waits in the S-3 Shop; answering it replaces the planned mission and puts a selected lead back on offer', () => {
    const briefing = new BriefingStore(campaigns)
    briefing.addMission(id, { kind: 'leads', cycle: 0, missionType: 'raid', target: 'Canal cache', summary: 'Destroy it.', status: 'accepted', createdAt: stamp, updatedAt: stamp })
    const planned = service.view(id)!.mission
    planned.instructions.push({ ...newInstruction('destroy', planned, campaigns.assets(id)!, 'vc')!, label: 'Canal cache', grid: '0460 0880' })
    service.saveDraft(id, planned, at(1))
    const callOutId = callOut()
    expect(service.view(id)!.callOut).toMatchObject({ id: callOutId, target: 'Mortars on the base', answered: false })

    const taken = service.takeCallOut(id, at(2))
    expect(taken).toMatchObject({ ok: true, mission: { callOut: callOutId, missionType: 'counter-mortar', instructions: [] }, callOut: { answered: true }, choice: { selected: true, wanted: 0 } })
    const items = new BriefingStore(campaigns).get(id).missions
    expect(items.find((m) => m.target === 'Canal cache')).toMatchObject({ status: 'open' })
    expect(items.find((m) => m.id === callOutId)).toMatchObject({ status: 'accepted' })
    expect(service.takeCallOut(id, at(3))).toMatchObject({ ok: false, message: 'There is no call-out waiting.' })
  })

  it('is judged at the close by the hunted mortar, and the lead left on offer is not', () => {
    const callOutId = callOut()
    service.takeCallOut(id, at(1))
    const mission = service.view(id)!.mission
    mission.instructions.push({ ...newInstruction('mobileMortar', mission, campaigns.assets(id)!, 'vc')!, label: 'Mortar crew', grid: '0460 0880', hunted: true })
    expect(service.saveDraft(id, mission, at(2))).toMatchObject({ ok: true, mission: { callOut: callOutId } })
    // A hunted mortar is the team's task, so the mission needs no other.
    expect(service.view(id)!.issues.filter((i) => /no task of its own/.test(i.message))).toEqual([])
    expect(service.issue(id, at(3))).toMatchObject({ ok: true })
    const mortarId = service.view(id)!.mission.instructions[0]!.id
    service.acceptExport(id, exportText(service.view(id)!.mission.cycle, `["${mortarId}",[["type","mobileMortar"],["status","eliminated"],["grid","04600880"],["kia",3]]]`), at(4))
    expect(service.close(id, { notes: '', hours: 12, people: [], entities: [] }, at(5))).toMatchObject({ ok: true })
    expect(service.view(id)!.afterAction?.report.tasks).toEqual([expect.objectContaining({ task: 'Find and destroy the mortar team', outcome: 'done' })])
    expect(new BriefingStore(campaigns).get(id).missions.find((m) => m.id === callOutId)).toMatchObject({ status: 'complete' })
  })

  // A call-out answered and a mortar hunt sent out, with a lead the team selected meanwhile.
  function huntOut(): { callOutId: number; mortarId: string } {
    const callOutId = callOut()
    service.takeCallOut(id, at(1))
    const mission = service.view(id)!.mission
    mission.instructions.push({ ...newInstruction('mobileMortar', mission, campaigns.assets(id)!, 'vc')!, label: 'Mortar crew', grid: '0460 0880', hunted: true })
    service.saveDraft(id, mission, at(2))
    service.issue(id, at(3))
    new BriefingStore(campaigns).addMission(id, { kind: 'leads', cycle: 1, missionType: 'raid', target: 'Canal cache', summary: 'Destroy it.', status: 'accepted', createdAt: stamp, updatedAt: stamp })
    return { callOutId, mortarId: service.view(id)!.mission.instructions[0]!.id }
  }

  it('a failed hunt is closed as unfinished without the tube’s grid, and a lead selected meanwhile is left alone', () => {
    const { callOutId, mortarId } = huntOut()
    service.acceptExport(id, exportText(service.view(id)!.mission.cycle, `["${mortarId}",[["type","mobileMortar"],["status","spawned"],["grid","04600880"],["kia",0]]]`), at(4))
    expect(service.close(id, { notes: '', hours: 12, people: [], entities: [] }, at(5))).toMatchObject({ ok: true })
    const items = new BriefingStore(campaigns).get(id).missions
    const judged = items.find((m) => m.id === callOutId)!
    expect(judged.status).toBe('cancelled')
    expect(items.find((m) => m.target === 'Canal cache')).toMatchObject({ status: 'accepted' })
    const said = JSON.stringify([judged.response, service.lastUnfinished(id), service.view(id)!.afterAction])
    expect(said).toContain('Find and destroy the mortar team')
    expect(said).not.toMatch(/0460 ?0880/)
  })

  it('a call-out mission abandoned puts the call-out back to be answered again', () => {
    const { callOutId } = huntOut()
    expect(service.voidMission(id, 'Server crashed.', at(4))).toMatchObject({ ok: true })
    expect(new BriefingStore(campaigns).get(id).missions.find((m) => m.id === callOutId)).toMatchObject({ status: 'open' })
    expect(service.view(id)!.callOut).toMatchObject({ id: callOutId, answered: false })
  })

  it('“not tonight” leaves it to another unit, for the game master’s next turn, and the mission in hand as it was', () => {
    const callOutId = callOut()
    const before = service.view(id)!.mission
    expect(service.notTonight(id, at(1))).toMatchObject({ ok: true, mission: { cycle: before.cycle, instructions: [] } })
    expect(service.view(id)!.callOut).toBeUndefined()
    expect(new BriefingStore(campaigns).get(id).missions.find((m) => m.id === callOutId)).toMatchObject({ status: 'cancelled', callOut: { handledElsewhere: 'pending' } })
  })

  it('is asked about once per finished mission, and never while one waits', () => {
    expect(service.callOutDue(id)).toBeUndefined()
    const mission = service.view(id)!.mission
    mission.instructions.push({ ...newInstruction('destroy', mission, campaigns.assets(id)!, 'vc')!, label: 'Canal cache', grid: '0460 0880' })
    service.saveDraft(id, mission, at(1))
    service.issue(id, at(2))
    service.close(id, { notes: '', hours: 12, people: [], entities: [] }, at(3))
    const due = service.callOutDue(id)
    expect(due).toMatchObject({ since: 1, mission: { cycle: 1 } })
    service.markCallOutAsked(id, due!.key)
    expect(service.callOutDue(id)).toBeUndefined()
  })
})
