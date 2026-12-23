import { ipcMain } from 'electron'
import { cleanApiKey, type AiActionResult, type AiStatus, type AiTestResult } from '../../shared/ai'
import type { KeyStore } from './keyStore'
import { isCampaignId } from '../../shared/campaign'
import type { AiResult } from '../../shared/api'
import { AiService } from '../aiService'
import type { MissionService } from '../missionService'
import type { CampaignStore } from '../storage/campaignStore'
import type { MapStore } from '../storage/mapStore'
import { WorldStore } from '../storage/worldStore'
import { describeAnthropicError, PROVIDERS } from './provider'
import type { AiSettingsStore } from './settingsStore'

// AI connection handlers. The key arrives from the renderer once, when pasted, and is never sent back.
export function registerAiIpc(keys: KeyStore, settings: AiSettingsStore): void {
  const status = (): AiStatus => ({
    settings: settings.load(),
    hasKey: keys.has(),
    keyHint: keys.hint(),
    encryptionAvailable: keys.encryptionAvailable()
  })

  ipcMain.handle('ai:status', (): AiStatus => status())

  ipcMain.handle('ai:setKey', (_event, raw: unknown): AiActionResult => {
    const checked = cleanApiKey(raw)
    if ('problem' in checked) return { ok: false, message: checked.problem }
    try {
      keys.save(checked.key)
      return { ok: true, status: status() }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  })

  ipcMain.handle('ai:removeKey', (): AiActionResult => {
    keys.remove()
    return { ok: true, status: status() }
  })

  ipcMain.handle('ai:updateSettings', (_event, change: unknown): AiActionResult => {
    settings.update(change)
    return { ok: true, status: status() }
  })

  ipcMain.handle('ai:testConnection', async (): Promise<AiTestResult> => {
    const key = keys.load()
    if (!key) {
      return { ok: false, message: keys.has() ? 'The saved key could not be decrypted on this Windows account. Remove it and paste it again.' : 'Paste and save an API key first.' }
    }
    const { provider, model } = settings.load()
    return PROVIDERS[provider].testConnection(key, model)
  })
}

// AI job handlers. The key is read here in the main process and handed only to the provider.
export function registerAiJobsIpc(campaigns: CampaignStore, missions: MissionService, keys: KeyStore, settings: AiSettingsStore, maps: MapStore): AiService {
  const service = new AiService(campaigns, new WorldStore(campaigns), missions, {
    settings: () => settings.load(),
    key: () => keys.load() ?? undefined,
    provider: (current) => PROVIDERS[current.provider],
    describeError: describeAnthropicError
  }, maps)
  const bad: AiResult = { ok: false, message: 'That campaign was not found.' }

  ipcMain.handle('aijobs:view', (_event, id: unknown) => (isCampaignId(id) ? service.view(id) : undefined))
  ipcMain.handle('aijobs:run', (_event, id: unknown, runId: unknown) => (isCampaignId(id) ? service.run(id, runId) : undefined))
  ipcMain.handle('aijobs:evaluate', (_event, id: unknown) => (isCampaignId(id) ? service.evaluateResults(id) : bad))
  ipcMain.handle('aijobs:draft', (_event, id: unknown) => (isCampaignId(id) ? service.draftMission(id) : bad))
  ipcMain.handle('aijobs:advance', (_event, id: unknown) => (isCampaignId(id) ? service.advanceWorld(id) : bad))
  ipcMain.handle('aijobs:opportunities', (_event, id: unknown) => (isCampaignId(id) ? service.findOpportunities(id) : bad))
  ipcMain.handle('aijobs:opord', (_event, id: unknown) => (isCampaignId(id) ? service.writeOpord(id) : bad))
  ipcMain.handle('aijobs:setup', (_event, id: unknown, map: unknown, guidance: unknown) => (isCampaignId(id) ? service.setupCampaign(id, map, guidance) : bad))
  ipcMain.handle('aijobs:backstory', (_event, id: unknown, guidance: unknown, again: unknown) => (isCampaignId(id) ? service.writeBackstory(id, guidance, again) : bad))
  ipcMain.handle('aijobs:story', (_event, id: unknown, again: unknown) => (isCampaignId(id) ? service.writeStory(id, again) : bad))
  ipcMain.handle('aijobs:plan', (_event, id: unknown, words: unknown) => (isCampaignId(id) ? service.draftPlan(id, words) : bad))
  ipcMain.handle('aijobs:callOut', (_event, id: unknown) => (isCampaignId(id) ? service.callOut(id) : bad))
  ipcMain.handle('aijobs:followOn', (_event, id: unknown) => (isCampaignId(id) ? service.followOn(id) : bad))
  ipcMain.handle('aijobs:frago', (_event, id: unknown) => (isCampaignId(id) ? service.writeFrago(id) : bad))
  ipcMain.handle('story:journal', (_event, id: unknown) => (isCampaignId(id) ? service.journal(id) : undefined))
  ipcMain.handle('story:record', (_event, id: unknown) => (isCampaignId(id) ? service.campaignRecord(id) : undefined))
  ipcMain.handle('story:enemyOrders', (_event, id: unknown, text: unknown) => (isCampaignId(id) ? service.setEnemyOrders(id, text) : { ok: false, message: 'That campaign was not found.' }))
  ipcMain.handle('story:edit', (_event, id: unknown, entryId: unknown, change: unknown) => (isCampaignId(id) ? service.editStory(id, entryId, change) : { ok: false, message: 'That campaign was not found.' }))
  ipcMain.handle('aijobs:decide', (_event, id: unknown, proposalId: unknown, approve: unknown, note: unknown) => (isCampaignId(id) ? service.decide(id, proposalId, approve, note) : bad))
  ipcMain.handle('aijobs:approveAll', (_event, id: unknown) => (isCampaignId(id) ? service.approveAll(id) : bad))
  ipcMain.handle('aijobs:settle', (_event, id: unknown) => (isCampaignId(id) ? service.settle(id) : bad))
  ipcMain.handle('aijobs:autonomy', (_event, id: unknown, autonomy: unknown) => (isCampaignId(id) ? service.setAutonomy(id, autonomy) : bad))
  ipcMain.handle('aijobs:limit', (_event, id: unknown, limit: unknown) => (isCampaignId(id) ? service.setCycleLimit(id, limit) : bad))
  return service
}
