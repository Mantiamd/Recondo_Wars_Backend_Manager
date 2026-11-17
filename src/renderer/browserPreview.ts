import { cleanAiSettings, cleanApiKey, DEFAULT_AI_SETTINGS, keyHint, type AiSettings, type AiStatus } from '../shared/ai'
import type { RwbmApi } from '../shared/api'
import { cleanNewCampaign, deleteConfirmed, makeCampaignId, type CampaignSummary } from '../shared/campaign'
import { error } from '../shared/rw2/issues'

// When the renderer is opened in a plain browser (the dev server URL) there is no Electron preload, so
// window.rwbm is missing. This stand-in lets the screens be previewed there: campaigns live in memory and vanish on
// reload, and anything that needs the main process says so instead of crashing.
export function installBrowserPreview(): void {
  if (window.rwbm) return
  const unavailable = error('Not available in a browser preview: start the app with npm run dev.')
  const campaigns: CampaignSummary[] = []
  let aiSettings: AiSettings = { ...DEFAULT_AI_SETTINGS }
  let aiKeyHint: string | undefined
  const aiStatus = (): AiStatus => ({ settings: aiSettings, hasKey: aiKeyHint !== undefined, keyHint: aiKeyHint, encryptionAvailable: true })

  const api: RwbmApi = {
    appVersion: async () => 'browser preview',
    listCampaigns: async () => [...campaigns].sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt)),
    createCampaign: async (input) => {
      const checked = cleanNewCampaign(input)
      if ('problem' in checked) return { ok: false, message: checked.problem }
      const now = new Date().toISOString()
      const campaign: CampaignSummary = { ...checked.campaign, id: makeCampaignId(checked.campaign.name), cycle: 0, createdAt: now, lastOpenedAt: now }
      campaigns.push(campaign)
      return { ok: true, campaign }
    },
    openCampaign: async (id) => {
      const campaign = campaigns.find((c) => c.id === id)
      if (!campaign) return { ok: false, message: 'Not found.' }
      campaign.lastOpenedAt = new Date().toISOString()
      return { ok: true, campaign: { ...campaign } }
    },
    deleteCampaign: async (id, confirmName) => {
      const index = campaigns.findIndex((c) => c.id === id)
      if (index === -1) return { ok: false, message: 'Not found.' }
      if (!deleteConfirmed(campaigns[index]!.name, confirmName)) return { ok: false, message: 'The name typed does not match the campaign.' }
      campaigns.splice(index, 1)
      return { ok: true }
    },
    // AI connection stand-in: remembers a key's hint in memory only, and the test never calls Anthropic.
    aiStatus: async () => aiStatus(),
    setAiKey: async (raw) => {
      const checked = cleanApiKey(raw)
      if ('problem' in checked) return { ok: false, message: checked.problem }
      aiKeyHint = keyHint(checked.key)
      return { ok: true, status: aiStatus() }
    },
    removeAiKey: async () => {
      aiKeyHint = undefined
      return { ok: true, status: aiStatus() }
    },
    updateAiSettings: async (change) => {
      aiSettings = cleanAiSettings(change, aiSettings)
      return { ok: true, status: aiStatus() }
    },
    testAiConnection: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    checkExport: async () => ({ ok: false, issues: [unavailable], results: [] }),
    inspectImportFile: async () => ({ status: 'error', issues: [unavailable], instructions: [], settingsSections: [] })
  }
  window.rwbm = api
}
