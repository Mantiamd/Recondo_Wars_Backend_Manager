import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AiCall, AiProvider } from '../src/main/ai/provider'
import { AiService } from '../src/main/aiService'
import { boardSources } from '../src/main/board'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import { writeOpordRequest } from '../src/shared/aiBrief'
import { schemaComplexity, SCHEMA_LIMITS, type AiJob } from '../src/shared/aiJobs'
import { writeBackstoryRequest } from '../src/shared/aiStory'
import { opforTurnRequest } from '../src/shared/aiWorld'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { teamBoard } from '../src/shared/board'
import { getGuidance } from '../src/shared/guidance'
import { emptyMission } from '../src/shared/mission'
import {
  cleanObjectiveSetting,
  finishesFor,
  finishId,
  finishLabel,
  objectiveCandidates,
  objectiveFromAnswer,
  objectiveProblem,
  playerObjective,
  readObjectiveSetting,
  resolveObjective,
  type ObjectiveSetting
} from '../src/shared/objective'
import { getProfile } from '../src/shared/profiles'
import { emptyWorld, type WorldState } from '../src/shared/world'

const MAP = 'rtbf_tien_giang'
const WORDS = 'Find the district finance cadre who runs the canal tax at 0452 0873, and take him alive.'

// A world with one enemy character, one enemy camp, one friendly base and one enemy cache.
function world(): WorldState {
  const state = emptyWorld()
  const add = (values: Record<string, string | null>) =>
    state.entity.push({ id: state.entity.length + 1, values: { theater: null, map: MAP, grid: '0300 0400', status: 'active', ...values }, createdAt: '', updatedAt: '' })
  add({ name: 'Tu Lanh', kind: 'character', side: 'opfor' })
  add({ name: 'Canal camp', kind: 'camp', side: 'opfor' })
  add({ name: 'Nha Be', kind: 'base', side: 'blufor' })
  add({ name: 'Rice cache', kind: 'cache', side: 'opfor' })
  return state
}

describe('the campaign objective', () => {
  const seal = getGuidance('seal')
  const sog = getGuidance('sog')
  const raidAlive = { missionType: 'raid', targetKind: 'namedManAlive' }

  it('may be finished only the ways each profile lists', () => {
    expect(finishesFor(seal).map(finishId)).toEqual(['raid/namedManAlive', 'raid/namedManEither', 'raid/site', 'cache-search/cache', 'pow-rescue/prisonersHeld'])
    expect(finishesFor(sog).map(finishId)).toEqual(['target-acquisition/strikeTarget'])
    // With the enemy's assets, only what it can be given now.
    const noHvt = startingCampaignAssets('vc').map((f) => ({ ...f, unusedSystems: [...f.unusedSystems, 'hvt'] }))
    expect(finishesFor(seal, noHvt).map(finishId)).not.toContain('raid/namedManAlive')
    expect(finishLabel(raidAlive, seal)).toMatch(/^Raid: /)
  })

  it('is one of the enemy’s people or sites, of a kind its finish allows', () => {
    const state = world()
    expect(objectiveCandidates(state, finishesFor(seal)).map((e) => e.values.name)).toEqual(['Tu Lanh', 'Canal camp', 'Rice cache'])
    const ctx = { guidance: seal, state }
    const ok = cleanObjectiveSetting({ on: true, objective: { entity: 1, words: WORDS, finish: raidAlive, yieldsNeeded: 2 } }, ctx)
    expect(ok).toEqual({ value: { on: true, objective: { entity: 1, entityName: 'Tu Lanh', words: WORDS, finish: raidAlive, yieldsNeeded: 2, by: 'user' } } })
    // A camp cannot be taken alive; a friendly base is never the objective; a way SEAL does not have is refused.
    expect(cleanObjectiveSetting({ on: true, objective: { entity: 2, words: WORDS, finish: raidAlive } }, ctx)).toMatchObject({ problem: expect.stringContaining('Canal camp cannot be finished that way') })
    expect(cleanObjectiveSetting({ on: true, objective: { entity: 3, words: WORDS, finish: { missionType: 'raid', targetKind: 'site' } } }, ctx)).toMatchObject({ problem: expect.stringContaining('cannot be finished') })
    expect(cleanObjectiveSetting({ on: true, objective: { entity: 1, words: WORDS, finish: { missionType: 'target-acquisition', targetKind: 'strikeTarget' } } }, ctx)).toMatchObject({ problem: expect.stringContaining('Choose how') })
    expect(cleanObjectiveSetting({ on: true, objective: { entity: 1, words: ' ', finish: raidAlive } }, ctx)).toMatchObject({ problem: expect.stringContaining('players’ words') })
    expect(cleanObjectiveSetting({ on: true, objective: { entity: 1, words: WORDS, finish: raidAlive, yieldsNeeded: 6 } }, ctx)).toMatchObject({ problem: expect.stringContaining('1 to 5') })
    // The switch alone.
    expect(cleanObjectiveSetting({ on: false }, ctx)).toEqual({ value: { on: false } })
  })

  it('is read leniently and tied by name to a character approved later', () => {
    expect(readObjectiveSetting(undefined)).toBeUndefined()
    expect(readObjectiveSetting('not json')).toBeUndefined()
    expect(readObjectiveSetting(JSON.stringify({ on: true, objective: { words: '' } }))).toEqual({ on: true })
    const proposed = objectiveFromAnswer({ target: 'tu lanh', finish: 'raid/namedManAlive', words: WORDS }, finishesFor(seal))!
    expect(proposed).toEqual({ entity: null, entityName: 'tu lanh', words: WORDS, finish: raidAlive, yieldsNeeded: 1, by: 'ai' })
    expect(objectiveFromAnswer({ target: 'Tu Lanh', finish: 'raid/nobody', words: WORDS }, finishesFor(seal))).toBeUndefined()
    expect(resolveObjective(proposed, emptyWorld()).entity).toBeNull()
    expect(resolveObjective(proposed, world()).entity).toBe(1)
    const setting: ObjectiveSetting = { on: true, objective: proposed }
    expect(objectiveProblem(setting, emptyWorld())).toMatch(/not in the world yet/)
    expect(objectiveProblem({ on: true }, emptyWorld())).toMatch(/no objective yet/)
  })

  it('reaches the players as its words only, with any grid cut to its square, and only while on', () => {
    const setting: ObjectiveSetting = { on: true, objective: { entity: 1, entityName: 'Tu Lanh', words: WORDS, finish: raidAlive, yieldsNeeded: 1, by: 'user' } }
    expect(playerObjective(setting)).not.toContain('0452 0873')
    expect(playerObjective(setting)).toContain('district finance cadre')
    expect(playerObjective({ ...setting, on: false })).toBeUndefined()
    expect(playerObjective(undefined)).toBeUndefined()
  })
})

describe('the objective in the AI’s requests', () => {
  const campaign = { name: 'Game Warden', cycle: 1, gameTime: '1968-01-26T06:00', blufor: 'SEAL Teams', enemy: 'Viet Cong', maps: [MAP] }
  const assets = startingCampaignAssets('vc')
  const ways = finishesFor(getGuidance('seal')).map((f) => ({ finish: finishId(f), means: finishLabel(f, getGuidance('seal')) }))

  it('is asked of the background only when the chain wants one, within the API’s limits', () => {
    const plain = writeBackstoryRequest({ campaign, profile: getProfile('seal'), assets, state: world() })
    expect(plain.user).not.toContain('theCampaignObjective')
    expect(JSON.stringify(plain.schema)).not.toContain('"objective"')
    const asked = writeBackstoryRequest({ campaign, profile: getProfile('seal'), assets, state: world(), objective: { ways } })
    expect(asked.user).toContain('theCampaignObjective')
    expect(asked.system).toContain('theCampaignObjective')
    expect((asked.schema as { required: string[] }).required).toContain('objective')
    const { unions, optional } = schemaComplexity(asked)
    expect(unions).toBeLessThanOrEqual(SCHEMA_LIMITS.unions)
    expect(optional).toBeLessThanOrEqual(SCHEMA_LIMITS.optional)
  })

  it('gives the order the words and never the enemy commander anything of it', () => {
    const base = { campaign, profile: getProfile('seal'), guidance: getGuidance('seal'), mission: emptyMission(1, MAP), state: world(), reports: [], items: [], places: [] }
    expect(writeOpordRequest(base).user).not.toContain('theCampaignObjective')
    const order = writeOpordRequest({ ...base, objective: 'Find the cadre.' })
    expect(order.user).toContain('theCampaignObjective')
    expect(order.user).toContain('Find the cadre.')
    const opfor = opforTurnRequest({ campaign, hours: 24, assets, state: world(), profileId: 'seal' })
    // The commander's request has no place for it at all.
    expect(opfor.user).not.toContain('theCampaignObjective')
    expect(opfor.system).not.toContain('theCampaignObjective')
  })
})

describe('the objective kept in a campaign', () => {
  let dir: string
  let campaigns: CampaignStore
  let worldStore: WorldStore
  let missions: MissionService
  let service: AiService
  let id: string
  let calls: AiCall[]
  let reply: unknown

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-objective-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    worldStore = new WorldStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    missions = new MissionService(campaigns, worldStore, maps, missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    calls = []
    reply = {
      title: 'Background',
      forThePlayers: 'The detachment arrived at Nha Be.',
      forTheGameMaster: 'The cadre taxes the canal.',
      characters: [{ name: 'Tu Lanh', side: 'opfor', role: 'district finance cadre', areaName: null, description: 'Runs the canal tax.', reason: 'The objective.' }],
      objective: { target: 'Tu Lanh', finish: 'raid/namedManAlive', words: WORDS }
    }
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call) => {
        calls.push(call)
        return { text: JSON.stringify(reply), model: 'claude-opus-5-5', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
      }
    }
    service = new AiService(campaigns, worldStore, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
    worldStore.apply(id, { op: 'create', table: 'team', values: { name: 'Alfa Platoon', status: 'active' } }, { actor: 'human' })
    worldStore.apply(id, { op: 'create', table: 'entity', values: { name: 'Canal camp', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '0300 0400', status: 'active' } }, { actor: 'human' })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const asked = (job: AiJob) => calls.filter((c) => c.request.job === job)

  it('runs as before in a campaign with no chain', async () => {
    expect(missions.objective(id)).toMatchObject({ setting: { on: false }, single: false })
    expect(missions.view(id)!.objective).toBeUndefined()
    await service.writeBackstory(id, '', false)
    expect(asked('writeBackstory')[0]!.request.user).not.toContain('theCampaignObjective')
    expect(missions.objectiveSetting(id)).toBeUndefined()
  })

  it('takes the game master’s proposal with the background, ties it to the character once approved, and tells the players the words', async () => {
    expect(missions.setObjective(id, { on: true })).toMatchObject({ ok: true, setting: { on: true }, problem: expect.stringContaining('no objective yet') })
    expect(await service.writeBackstory(id, '', false)).toMatchObject({ ok: true })
    expect(asked('writeBackstory')[0]!.request.user).toContain('theCampaignObjective')
    // Kept by name until the character is in the world.
    expect(missions.objective(id)).toMatchObject({ setting: { on: true, objective: { entity: null, entityName: 'Tu Lanh', by: 'ai' } }, problem: expect.stringContaining('not in the world yet') })
    service.settle(id)
    const tuLanh = worldStore.state(id)!.entity.find((e) => e.values.name === 'Tu Lanh')!
    expect(missions.objective(id)).toMatchObject({ setting: { objective: { entity: tuLanh.id } } })
    // A character the background made has no place yet: the game master's world turn gives it one.
    expect(missions.objective(id)!.problem).toMatch(/no place on the map yet/)
    expect(missions.objective(id)!.candidates.map((c) => c.name)).toEqual(['Canal camp', 'Tu Lanh'])

    // The players: the words, square only, in the S-3 Shop's view, the board and the order.
    expect(missions.view(id)!.objective).toContain('district finance cadre')
    expect(missions.view(id)!.objective).not.toContain('0452 0873')
    const board = teamBoard(boardSources(campaigns, { get: () => undefined }, missions, id)!, 1, { version: 1, publishedAt: '2026-12-18T00:00:00.000Z' })!
    expect(board.objective).toBe(missions.view(id)!.objective)
    expect(JSON.stringify(board)).not.toContain('Tu Lanh')

    // Written again, the background does not ask for another.
    await service.writeBackstory(id, '', true)
    expect(asked('writeBackstory')[1]!.request.user).not.toContain('theCampaignObjective')
  })

  it('keeps no objective the world could never tie to its target', async () => {
    missions.setObjective(id, { on: true })
    // A camp cannot be taken alive.
    reply = { ...(reply as object), objective: { target: 'Canal camp', finish: 'raid/namedManAlive', words: WORDS } }
    expect(await service.writeBackstory(id, '', false)).toMatchObject({ ok: true, message: expect.stringContaining('No objective was kept') })
    expect(missions.objective(id)!.setting.objective).toBeUndefined()
    // Nobody of that name, in the world or among the characters.
    reply = { ...(reply as object), objective: { target: 'Nguyen Van Ba', finish: 'raid/namedManAlive', words: WORDS } }
    expect(await service.writeBackstory(id, '', true)).toMatchObject({ ok: true, message: expect.stringContaining('No objective was kept') })
    // An enemy site already in the world, by a way that fits it: kept, spelled as the world spells it, and tied at once.
    reply = { ...(reply as object), objective: { target: 'canal CAMP', finish: 'raid/site', words: 'Destroy the canal camp.' } }
    expect(await service.writeBackstory(id, '', true)).toMatchObject({ ok: true, message: expect.stringContaining('The objective is Canal camp') })
    expect(missions.objective(id)!.setting.objective).toMatchObject({ entity: 1, entityName: 'Canal camp', by: 'ai' })
  })

  it('is changed and switched by the game master, and switching off keeps it', () => {
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: 'Destroy the canal camp.', finish: { missionType: 'raid', targetKind: 'site' }, yieldsNeeded: 3 } })).toMatchObject({ ok: true, setting: { on: true, objective: { entity: 1, yieldsNeeded: 3, by: 'user' } } })
    expect(missions.setObjective(id, { on: false })).toMatchObject({ ok: true, setting: { on: false, objective: { entity: 1 } } })
    expect(missions.view(id)!.objective).toBeUndefined()
    expect(missions.setObjective(id, { on: true })).toMatchObject({ ok: true, setting: { on: true, objective: { words: 'Destroy the canal camp.' } } })
    expect(missions.setObjective(id, { on: true, objective: { entity: 1, words: 'x', finish: { missionType: 'raid', targetKind: 'namedManAlive' } } })).toMatchObject({ ok: false })
    // The AI never replaces one already there.
    expect(missions.keepAiObjective(id, { entity: null, entityName: 'Someone', words: 'y', finish: { missionType: 'raid', targetKind: 'site' }, yieldsNeeded: 1, by: 'ai' })).toBe(false)
    // A single mission has none.
    const single = campaigns.create({ name: 'One', profileId: 'seal', aggressorId: 'vc', maps: [MAP], kind: 'single' }).id
    expect(missions.setObjective(single, { on: true })).toMatchObject({ ok: false })
    expect(missions.objective(single)).toMatchObject({ single: true })
  })
})
