import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AiProvider } from '../src/main/ai/provider'
import { AiService } from '../src/main/aiService'
import { seedMaps } from './seededMaps'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import type { AiRequest } from '../src/shared/aiJobs'
import type { MissionItem, NewMissionItem } from '../src/shared/briefing'
import { newInstruction, type MissionInstruction } from '../src/shared/mission'

// The campaign services over a temp folder, with a recorded model whose answer each test gives by job. A call costs
// CALL_COST. The answer may do things of its own first, as a person at the window may while the model works.
export const CALL_COST = 0.75
export type Answer = (job: string) => unknown

export async function aiHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'rwbm-ai-'))
  const maps = new MapStore(join(dir, 'maps'))
  seedMaps(maps)

  const campaign = (options: { profileId?: 'seal' | 'sog'; maps?: string[] }, answer: Answer = () => ({})) => {
    const base = mkdtempSync(join(dir, 'run-'))
    const mapList = options.maps ?? ['rtbf_tien_giang']
    const campaigns = new CampaignStore(join(base, 'campaigns'))
    const world = new WorldStore(campaigns)
    const missions = new MissionService(campaigns, world, maps, missionIo(join(base, 'snapshots')))
    const id = campaigns.create({ name: 'Test', profileId: options.profileId ?? 'seal', aggressorId: 'nva_vc', maps: mapList }).id
    for (const map of mapList) {
      const folder = join(base, `Test.${map}`)
      mkdirSync(folder)
      writeFileSync(join(folder, 'mission.sqm'), '')
      missions.setFolder(id, map, folder)
    }
    const calls: string[] = []
    const requests: AiRequest[] = []
    const provider: AiProvider = {
      id: 'anthropic',
      label: 'Recorded',
      testConnection: async () => ({ ok: true, message: '' }),
      run: async (call) => {
        calls.push(call.request.job)
        requests.push(call.request)
        return { text: JSON.stringify(await answer(call.request.job)), model: 'claude-opus-5-5', usage: { inputTokens: 100_000, outputTokens: 10_000, cacheReadTokens: 0, cacheWriteTokens: 0 }, refused: false, toolCalls: [] }
      }
    }
    const service = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => provider, describeError: (e) => (e as Error).message }, maps)
    const create = (table: 'team' | 'person', values: Record<string, unknown>): number => {
      const applied = world.apply(id, { op: 'create', table, values }, { actor: 'human' })
      if (!applied.ok) throw new Error(applied.message)
      return applied.event.recordId!
    }
    const briefing = new BriefingStore(campaigns)
    return {
      id,
      campaigns,
      world,
      missions,
      service,
      provider,
      calls,
      // What the model was sent, in the order of `calls`.
      requests,
      team: (name: string) => create('team', { name, status: 'active' }),
      person: (name: string, team: number) => create('person', { name, team, status: 'active' }),
      items: () => briefing.get(id).missions,
      item: (over: Partial<NewMissionItem> & Pick<MissionItem, 'status'>): number => {
        const { missions: all } = briefing.addMission(id, { kind: 'leads', cycle: 1, missionType: 'area-recon', target: 'A target', summary: 'What is known.', createdAt: '', updatedAt: '', ...over } as Omit<MissionItem, 'id'>)
        return Math.max(...all.map((m) => m.id))
      },
      objective: (label: string, grid = '0500 0600'): MissionInstruction => ({ ...newInstruction('generic', missions.view(id)!.mission, campaigns.assets(id)!, 'vc')!, label, grid })
    }
  }
  return { campaign, dispose: () => rmSync(dir, { recursive: true, force: true }) }
}
