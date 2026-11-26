import { describe, expect, it } from 'vitest'
import { JOINED_MAP_TOOLS, runJoinedMapTool, type MapLookups } from '../src/shared/aiDraft'
import { checkProposal, type ProposedChange } from '../src/shared/aiJobs'
import { advanceWorldRequest, opforTurnRequest, type WorldInput } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { acrossTheEdges, joinedMapsView } from '../src/shared/mapLayout'
import { applyChange, defaultTheater, emptyWorldData, type WorldData } from '../src/shared/world'

// One world over the Mo Cay maps (mapSets.ts): the AI is told how the maps join, may move the enemy from one to the
// next, sees what lies just across an edge, and reads any of them with the map tools.

const MO_CAY = ['rtbf_co_chien', 'rtbf_thanh_thoi', 'rtbf_an_dinh', 'rtbf_nhuan_phu_tan', 'rtbf_dinh_thuy', 'rtbf_ham_luong']
const campaign = { name: 'Delta', maps: [...MO_CAY, 'rtbf_tien_giang'], cycle: 1 }
const now = new Date('2026-11-26T12:00:00Z')

const blank: Omit<ProposedChange, 'action' | 'reason'> = {
  entityId: null,
  name: null,
  kind: null,
  areaId: null,
  grid: null,
  map: '',
  description: null,
  status: null,
  strength: null,
  number: null,
  resultId: null,
  side: null,
  belief: null,
  beliefStatus: null,
  source: null
}

function world(): WorldData {
  let data = defaultTheater(emptyWorldData(), campaign, now)!.data
  const add = (values: Record<string, unknown>) => (data = applyChange(data, campaign, { op: 'create', table: 'entity', values }, { actor: 'human' }, now).data)
  // On Thanh Thoi, 500 m east of the Co Chien's east edge; and one far from any edge.
  add({ name: 'Canal company', kind: 'force', side: 'opfor', theater: 1, status: 'active', strength: 'moderate', map: 'rtbf_thanh_thoi', grid: '00500400' })
  add({ name: 'Pagoda camp', kind: 'camp', side: 'opfor', theater: 1, status: 'active', map: 'rtbf_thanh_thoi', grid: '05000400' })
  return data
}

describe('the joined maps in what the AI is told', () => {
  it('describes the maps that join, and nothing for maps that do not', () => {
    const view = joinedMapsView(campaign.maps)!
    expect(view.sets).toHaveLength(1)
    expect(view.sets[0]!.maps.find((m) => m.worldName === 'rtbf_co_chien')!.neighbours).toEqual({ north: 'rtbf_nhuan_phu_tan', east: 'rtbf_thanh_thoi' })
    expect(view.note).toContain('own grid')
    expect(joinedMapsView(['rtbf_tien_giang', 'rtbf_co_chien'])).toBeUndefined()
  })

  it('shows what lies just across a map’s edges, and not what is far off', () => {
    const near = acrossTheEdges(world().state, 'rtbf_co_chien')
    expect(near.map((e) => e.name)).toEqual(['Canal company'])
    expect(near[0]!.lies).toBe("505 m beyond this map's east edge")
    expect(acrossTheEdges(world().state, 'rtbf_tien_giang')).toEqual([])
  })

  it('gives the enemy commander the country and the game master the joined map tools', () => {
    const input = { campaign: { name: 'Delta', cycle: 1, gameTime: '1968-03-01T06:00', blufor: 'SEAL', enemy: 'VC' }, hours: 24, assets: startingCampaignAssets('vc'), state: world().state, joinedMaps: joinedMapsView(campaign.maps) } as WorldInput
    expect(opforTurnRequest(input).user).toContain('theCountry')
    const advance = advanceWorldRequest(input, { assessment: 'Hold.', intents: [] })
    expect(advance.tools).toBe(JOINED_MAP_TOOLS)
    expect(advance.user).toContain('joinedMaps')
  })
})

describe('moving the enemy between joined maps', () => {
  const check = (proposed: Partial<ProposedChange> & Pick<ProposedChange, 'action'>, data = world()) => checkProposal({ ...blank, reason: 'Because.', ...proposed }, data, campaign, 'rtbf_co_chien')

  it('moves an entity onto a joined map it names, with a grid there', () => {
    expect(check({ action: 'update_entity', entityId: 1, grid: '04000400', map: 'rtbf_dinh_thuy' })).toMatchObject({ change: { values: { grid: '04000400', map: 'rtbf_dinh_thuy' } } })
    expect((check({ action: 'update_entity', entityId: 1, grid: '04000400' }).change as { values: object }).values).not.toHaveProperty('map')
    expect(check({ action: 'add_entity', name: 'Sampan post', kind: 'installation', grid: '01000100', map: 'rtbf_an_dinh' }).change).toMatchObject({ values: { map: 'rtbf_an_dinh' } })
  })

  it('refuses a map that does not join, one not in the campaign, or a move with nowhere to go', () => {
    expect(check({ action: 'update_entity', entityId: 1, grid: '04000400', map: 'rtbf_tien_giang' }).problem).toContain('not one of this campaign')
    expect(check({ action: 'add_entity', name: 'X', kind: 'camp', grid: '01000100', map: 'rtbf_oscar_eight' }).problem).toContain('not one of this campaign')
    expect(check({ action: 'update_entity', entityId: 1, map: 'rtbf_dinh_thuy', status: 'active' }).problem).toContain('without saying where')
  })

  it('takes the map an entity is already on, even one that does not join the job’s map', () => {
    let data = world()
    data = applyChange(data, campaign, { op: 'create', table: 'entity', values: { name: 'Island post', kind: 'installation', side: 'opfor', theater: 1, status: 'active', map: 'rtbf_tien_giang', grid: '01000100' } }, { actor: 'human' }, now).data
    const moved = check({ action: 'update_entity', entityId: 3, grid: '02000200', map: 'rtbf_tien_giang' }, data)
    expect(moved.problem).toBeUndefined()
    expect(moved.change).toMatchObject({ values: { grid: '02000200' } })
  })
})

describe('the map tools across joined maps', () => {
  it('reads the map named, or the job’s own map for ""', () => {
    const lookups = (name: string): MapLookups => ({ squares: () => [], probe: () => undefined, flatSites: () => [], route: () => undefined, places: () => [{ name, kind: 'village' } as never] })
    const pick = (map: string) => (map === '' ? lookups('here') : map === 'rtbf_an_dinh' ? lookups('there') : `"${map}" is not one of the joined maps given.`)
    expect(runJoinedMapTool(pick, 'map_overview', { map: 'rtbf_an_dinh' })).toContain('there')
    expect(runJoinedMapTool(pick, 'map_overview', { map: '' })).toContain('here')
    expect(runJoinedMapTool(pick, 'map_overview', { map: 'rtbf_tien_giang' })).toContain('not one of the joined maps')
    for (const t of JOINED_MAP_TOOLS) expect((t.schema as { required: string[] }).required).toContain('map')
  })
})
