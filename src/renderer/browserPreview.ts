import { cleanCampaignAssets, startingCampaignAssets, type CampaignAssets } from '../shared/assets/campaign'
import { cleanAiSettings, cleanApiKey, DEFAULT_AI_SETTINGS, keyHint, type AiSettings, type AiStatus } from '../shared/ai'
import type { RwbmApi } from '../shared/api'
import type { BriefingData } from '../shared/briefing'
import { briefingApi } from '../shared/briefingService'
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

  // Briefing data per campaign, with one running ID per table as SQLite would give.
  const briefings = new Map<string, BriefingData>()
  let nextId = 1
  const briefingOf = (id: string): BriefingData => {
    if (!briefings.has(id)) briefings.set(id, { reports: [], missions: [] })
    return briefings.get(id)!
  }
  const snapshot = (id: string): BriefingData => {
    const b = briefingOf(id)
    return { reports: [...b.reports], missions: b.missions.map((m) => ({ ...m })) }
  }
  const briefing = briefingApi({
    campaign: (id) => campaigns.find((c) => c.id === id),
    get: snapshot,
    addReport: (id, report) => {
      briefingOf(id).reports.unshift({ ...report, id: nextId++ })
      return snapshot(id)
    },
    addMission: (id, item) => {
      briefingOf(id).missions.unshift({ ...item, id: nextId++ })
      return snapshot(id)
    },
    updateMission: (id, itemId, change) => {
      const item = briefingOf(id).missions.find((m) => m.id === itemId)
      if (item) Object.assign(item, change)
      return snapshot(id)
    },
    remove: (id, kind, itemId) => {
      const b = briefingOf(id)
      if (kind === 'report') b.reports = b.reports.filter((r) => r.id !== itemId)
      else b.missions = b.missions.filter((m) => m.id !== itemId)
      return snapshot(id)
    }
  })

  const campaignAssets = new Map<string, CampaignAssets>()

  const api: RwbmApi = {
    ...briefing,
    appVersion: async () => 'browser preview',
    listCampaigns: async () => [...campaigns].sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt)),
    createCampaign: async (input) => {
      const checked = cleanNewCampaign(input)
      if ('problem' in checked) return { ok: false, message: checked.problem }
      const now = new Date().toISOString()
      const { assets, ...rest } = checked.campaign
      const campaign: CampaignSummary = { ...rest, id: makeCampaignId(rest.name), cycle: 0, createdAt: now, lastOpenedAt: now }
      campaigns.push(campaign)
      campaignAssets.set(campaign.id, assets ?? startingCampaignAssets(campaign.aggressorId))
      return { ok: true, campaign }
    },
    campaignAssets: async (id) => campaignAssets.get(id),
    setCampaignAssets: async (id, assets) => {
      const campaign = campaigns.find((c) => c.id === id)
      if (!campaign) return { ok: false, message: 'Not found.' }
      const checked = cleanCampaignAssets(assets, campaign.aggressorId)
      if ('problem' in checked) return { ok: false, message: checked.problem }
      campaignAssets.set(id, checked.assets)
      return { ok: true, assets: checked.assets }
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
    inspectImportFile: async () => ({ status: 'error', issues: [unavailable], instructions: [], settingsSections: [] }),
    listMaps: async () => [],
    importMapIndex: async () => ({ status: 'error', fileName: 'Map import', issues: [unavailable] }),
    setMapNotes: async () => ({ ok: false, message: unavailable.message }),
    mapLayers: async () => undefined,
    probeMap: async () => undefined,
    routeOnMap: async () => ({ ok: false, message: unavailable.message }),
    addMapPlace: async () => ({ ok: false, message: unavailable.message }),
    removeMapPlace: async () => ({ ok: false, message: unavailable.message })
  }
  window.rwbm = api
}
