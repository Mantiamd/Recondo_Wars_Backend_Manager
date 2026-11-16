import type { RwbmApi } from '../shared/api'
import { cleanCampaignName, makeCampaignId, type CampaignSummary } from '../shared/campaign'
import { error } from '../shared/rw2/issues'

// When the renderer is opened in a plain browser (the dev server URL) there is no Electron preload, so
// window.rwbm is missing. This stand-in lets the screens be previewed there: campaigns live in memory and vanish on
// reload, and anything that needs the main process says so instead of crashing.
export function installBrowserPreview(): void {
  if (window.rwbm) return
  const unavailable = error('Not available in a browser preview: start the app with npm run dev.')
  const campaigns: CampaignSummary[] = []

  const api: RwbmApi = {
    appVersion: async () => 'browser preview',
    listCampaigns: async () => [...campaigns].sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt)),
    createCampaign: async (rawName, profileId) => {
      const name = cleanCampaignName(rawName)
      if (!name) return { ok: false, message: 'Give the campaign a name.' }
      const now = new Date().toISOString()
      const campaign: CampaignSummary = { id: makeCampaignId(name), name, profileId, cycle: 0, createdAt: now, lastOpenedAt: now }
      campaigns.push(campaign)
      return { ok: true, campaign }
    },
    openCampaign: async (id) => {
      const campaign = campaigns.find((c) => c.id === id)
      if (!campaign) return { ok: false, message: 'Not found.' }
      campaign.lastOpenedAt = new Date().toISOString()
      return { ok: true, campaign: { ...campaign } }
    },
    checkExport: async () => ({ ok: false, issues: [unavailable], results: [] }),
    inspectImportFile: async () => ({ status: 'error', issues: [unavailable], instructions: [], settingsSections: [] })
  }
  window.rwbm = api
}
