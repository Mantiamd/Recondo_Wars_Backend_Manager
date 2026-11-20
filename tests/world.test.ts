import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { WorldStore } from '../src/main/storage/worldStore'
import {
  annotate,
  applyChange,
  applyCorrection,
  ChangeRefused,
  defaultTheater,
  emptyWorldData,
  visibleTo,
  type Change,
  type WorldData
} from '../src/shared/world'

const campaign = { name: 'Test', maps: ['rtbf_oscar_eight', 'rtbf_tien_giang'], cycle: 2 }
const at = (minute: number) => new Date(Date.UTC(2026, 10, 20, 10, minute))
const human = { actor: 'human' as const }

// Applies changes one after another, a minute apart, and returns the data after the last.
function build(changes: Change[], start: WorldData = defaultTheater(emptyWorldData(), campaign, at(0))!.data): WorldData {
  return changes.reduce((data, change, i) => applyChange(data, campaign, change, human, at(i + 1)).data, start)
}
const refusal = (fn: () => unknown): string => {
  try {
    fn()
  } catch (e) {
    if (e instanceof ChangeRefused) return e.message
    throw e
  }
  return 'accepted'
}

const area: Change = { op: 'create', table: 'area', values: { name: 'Target Area Hotel-9', theater: 1, map: 'rtbf_oscar_eight', sw: '0400 0200', ne: '0800 0600' } }
const battalion: Change = {
  op: 'create',
  table: 'entity',
  values: { name: 'K-25 Battalion', kind: 'force', side: 'opfor', theater: 1, area: 1, status: 'active', strength: 'moderate', number: 300 }
}

describe('the change rules', () => {
  it('a campaign starts with one theater holding all its maps, made by the app', () => {
    const data = defaultTheater(emptyWorldData(), campaign, at(0))!.data
    expect(data.state.theater).toMatchObject([{ id: 1, values: { name: 'Test', status: 'active', maps: campaign.maps } }])
    expect(data.events).toMatchObject([{ id: 1, kind: 'create', actor: 'app', cycle: 2, scope: 'all', summary: 'Added theater "Test".' }])
    expect(defaultTheater(data, campaign, at(1))).toBeUndefined()
  })

  it('cleans what is entered and fills in every field', () => {
    const data = build([area, battalion])
    expect(data.state.area[0]!.values).toEqual({ name: 'Target Area Hotel-9', theater: 1, map: 'rtbf_oscar_eight', sw: '04000200', ne: '08000600', description: '' })
    // The entity takes its map from its area.
    expect(data.state.entity[0]!.values).toMatchObject({ map: 'rtbf_oscar_eight', grid: '', number: 300, instructionId: '', description: '' })
    expect(data.events.at(-1)).toMatchObject({ scope: 'opfor', summary: 'Added world entity "K-25 Battalion".', before: null })
  })

  it('refuses what breaks the rules, in plain words', () => {
    const data = build([area, battalion])
    const tryChange = (change: Change) => refusal(() => applyChange(data, campaign, change, human, at(9)))
    const entity = (values: Record<string, unknown>): Change => ({ op: 'create', table: 'entity', values: { ...battalion.values, ...values } })
    expect(tryChange(entity({ name: '  ' }))).toBe('Name is needed.')
    expect(tryChange(entity({ strength: 'huge' }))).toBe('Strength must be one of: none, light, moderate, heavy.')
    expect(tryChange(entity({ area: 99 }))).toBe('Area: that area does not exist.')
    expect(tryChange(entity({ map: 'rtbf_tien_giang' }))).toBe('That area is on a different map.')
    expect(tryChange(entity({ area: null, map: '', grid: '04521873' }))).toBe('A grid needs a map.')
    expect(tryChange(entity({ grid: '12' }))).toBe('Grid must be an 8-digit grid, such as 0452 1873.')
    expect(tryChange(entity({ colour: 'red' }))).toBe("'colour' is not a field of a world entity.")
    expect(tryChange({ op: 'create', table: 'area', values: { ...area.values, map: 'Altis' } })).toBe("Map must be one of this campaign's maps.")
    expect(tryChange({ op: 'create', table: 'area', values: { ...area.values, ne: '' } })).toBe('Give both corners of the area, or neither.')
    expect(tryChange({ op: 'create', table: 'area', values: { ...area.values, sw: '0900 0200' } })).toBe('The north-east corner must be north and east of the south-west corner.')
    expect(tryChange({ op: 'update', table: 'entity', id: 7, values: {} })).toBe('That world entity no longer exists.')
    expect(tryChange({ op: 'remove', table: 'area', id: 1 })).toBe('It is still used by world entity "K-25 Battalion". Change or remove those first.')
    expect(tryChange({ op: 'create', table: 'weather' as never, values: {} })).toBe('That is not a kind of record.')
  })

  it('an area must be on one of its theater’s maps', () => {
    const data = build([{ op: 'update', table: 'theater', id: 1, values: { maps: ['rtbf_tien_giang'] } }])
    expect(refusal(() => applyChange(data, campaign, area, human, at(5)))).toBe('That map is not part of the area’s theater.')
  })

  it('an update changes only what it names and says what changed', () => {
    const data = build([area, battalion, { op: 'update', table: 'entity', id: 1, values: { status: 'damaged', strength: 'light' } }])
    expect(data.state.entity[0]!.values).toMatchObject({ name: 'K-25 Battalion', status: 'damaged', strength: 'light', number: 300 })
    expect(data.events.at(-1)).toMatchObject({ kind: 'update', summary: 'World entity "K-25 Battalion": status active → damaged; strength moderate → light.' })
    expect(data.events.at(-1)!.before).toMatchObject({ status: 'active' })
  })

  it('never reuses an ID', () => {
    const team: Change = { op: 'create', table: 'team', values: { name: 'RT Python', status: 'active' } }
    const data = build([team, { op: 'remove', table: 'team', id: 1 }, team])
    expect(data.state.team.map((t) => t.id)).toEqual([2])
  })

  it('each side sees its own picture and the common ground', () => {
    const data = build([
      area,
      battalion,
      { op: 'create', table: 'team', values: { name: 'RT Python', status: 'active' } },
      { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'Americans are landing by helicopter near the river.', status: 'reported' } }
    ])
    expect(data.events.map((e) => e.scope)).toEqual(['all', 'all', 'opfor', 'blufor', 'opfor'])
    expect(data.events.filter((e) => visibleTo(e.scope, 'blufor')).map((e) => e.table)).toEqual(['theater', 'area', 'team'])
    expect(data.events.filter((e) => visibleTo(e.scope)).length).toBe(5)
  })
})

describe('corrections', () => {
  const wounded: Change = { op: 'update', table: 'person', id: 1, values: { status: 'wounded' } }
  const start = () => build([{ op: 'create', table: 'person', values: { name: 'SFC Jerry Shriver', rank: 'SFC', status: 'active' } }, wounded])

  it('put the record back, keep the corrected event, and say why', () => {
    const data = start()
    const corrected = applyCorrection(data, campaign, 3, { actor: 'human', reason: 'Wrong man: it was Spec. Brown.' }, at(10))
    expect(corrected.record!.values.status).toBe('active')
    expect(corrected.event).toMatchObject({ id: 4, kind: 'update', corrects: 3, reason: 'Wrong man: it was Spec. Brown.' })
    const events = annotate(corrected.data.events)
    expect(events.map((e) => [e.id, e.correctedBy])).toEqual([
      [1, null],
      [2, null],
      [3, 4],
      [4, null]
    ])
  })

  it('need a reason, and an event is corrected once', () => {
    const data = start()
    expect(refusal(() => applyCorrection(data, campaign, 3, human, at(10)))).toBe('A correction needs a reason.')
    expect(refusal(() => applyCorrection(data, campaign, 99, { actor: 'human', reason: 'x' }, at(10)))).toBe('That event was not found.')
    const once = applyCorrection(data, campaign, 3, { actor: 'human', reason: 'x' }, at(10)).data
    expect(refusal(() => applyCorrection(once, campaign, 3, { actor: 'human', reason: 'x' }, at(11)))).toBe('That event has already been corrected.')
  })

  it('undo an addition by removing it, and a removal by bringing the same record back', () => {
    const data = start()
    const removed = applyCorrection(data, campaign, 2, { actor: 'human', reason: 'Entered twice.' }, at(10))
    expect(removed.data.state.person).toEqual([])
    // Correcting the correction brings him back under the same ID.
    const back = applyCorrection(removed.data, campaign, removed.event.id, { actor: 'human', reason: 'He was right the first time.' }, at(11))
    expect(back.data.state.person).toMatchObject([{ id: 1, values: { name: 'SFC Jerry Shriver', status: 'wounded' } }])
  })

  it('flag later changes that were built on the corrected one', () => {
    const data = build([{ op: 'update', table: 'person', id: 1, values: { notes: 'Evacuated to Da Nang.' } }], start())
    const corrected = applyCorrection(data, campaign, 3, { actor: 'human', reason: 'He was not hit.' }, at(10)).data
    expect(annotate(corrected.events).filter((e) => e.needsReview).map((e) => e.id)).toEqual([4])
  })
})

describe('the change service', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let id: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-world-'))
    campaigns = new CampaignStore(dir)
    world = new WorldStore(campaigns)
    id = campaigns.create({ name: 'Prairie Fire', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] }).id
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('keeps the world and its history in the campaign file', () => {
    expect(world.state(id)!.theater).toMatchObject([{ id: 1, values: { name: 'Prairie Fire', maps: ['rtbf_oscar_eight'] } }])
    expect(world.apply(id, area, human)).toMatchObject({ ok: true, event: { id: 2, actor: 'human' } })
    expect(world.apply(id, battalion, { actor: 'human', reason: 'From the wall map.' })).toMatchObject({ ok: true, event: { reason: 'From the wall map.' } })

    // A second store on the same folder reads the same world: nothing is held in memory.
    const again = new WorldStore(new CampaignStore(dir))
    expect(again.state(id)!.entity).toMatchObject([{ id: 1, values: { name: 'K-25 Battalion' } }])
    expect(again.events(id).map((e) => e.summary)).toEqual(['Added theater "Prairie Fire".', 'Added area "Target Area Hotel-9".', 'Added world entity "K-25 Battalion".'])
  })

  it('a refused change writes nothing', () => {
    expect(world.apply(id, { ...battalion, values: { ...battalion.values, area: 5 } } as Change, human)).toEqual({ ok: false, message: 'Area: that area does not exist.' })
    expect(world.state(id)!.entity).toEqual([])
    expect(world.events(id)).toHaveLength(1)
    expect(world.apply('RW_MISSING_AAA', area, human)).toEqual({ ok: false, message: 'That campaign was not found.' })
  })

  it('corrects an event and keeps IDs unique afterwards', () => {
    world.apply(id, area, human)
    world.apply(id, battalion, human)
    const corrected = world.correct(id, 3, { actor: 'human', reason: 'It was never there.' })
    expect(corrected).toMatchObject({ ok: true, event: { corrects: 3 } })
    expect(world.state(id)!.entity).toEqual([])
    expect(world.apply(id, battalion, human)).toMatchObject({ ok: true, event: { recordId: 2 } })
    expect(world.events(id).find((e) => e.id === 3)!.correctedBy).toBe(4)
  })
})
