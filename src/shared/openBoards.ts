// The open boards (docs/OPEN_BOARDS_PROPOSAL.md): Player Access set up once for the app, one site for every campaign
// shown on it, one Discord channel, one code per player. Pure code shared by main, the window and the tests.
//
// Build step 1 keeps only the app's setup and which campaigns are shown. It runs nothing on its own: the old per-
// campaign Player Access publishes and collects as before until the Game Master switches over (proposal section 10).

import type { AnnounceKind } from './announce'

// What the app keeps of the outside services, in its own store (players.sqlite beside the roster). The tokens are
// not here: they stay in KeyStore.
export interface SiteSetup {
  // The GitHub repository the site goes to (owner/name), and the random id marking the site on its gh-pages branch.
  repo?: string
  siteId?: string
  // The inbox Worker: its address, the app's key to read it, and where it lives on Cloudflare.
  inbox?: { url: string; key: string; account: string; script: string; namespace: string }
  // The group's one Discord channel: its webhook, and the channel and server it posts to.
  webhook?: string
  place?: { channel: string; guild: string }
  // The Discord application whose slash commands the inbox answers.
  app?: { id: string; publicKey: string }
  // The headline kinds switched off, and whether the inbox posts receipts.
  off: AnnounceKind[]
  receipts: boolean
  // The setup wizard's level.
  level?: string
  // Where the setup was copied from, once it was.
  copiedFrom?: { campaign: string; name: string; at: string }
}

export const EMPTY_SETUP: SiteSetup = { off: [], receipts: true }

// A campaign's Player Access settings, as the per-campaign service keeps them in its setting table.
export interface CampaignAccessSettings {
  repo?: string
  siteId?: string
  inbox?: SiteSetup['inbox']
  discord?: {
    webhooks?: Record<string, string>
    places?: Record<string, { channel: string; guild: string }>
    off?: AnnounceKind[]
    receipts?: boolean
    app?: { id: string; publicKey: string }
  }
  level?: string
}

// The app's setup copied from a campaign's: its site, inbox, slash commands, headline choices and level, and one of
// its team channels as the group's channel. With several team channels the first team's (by team id) is taken and the
// others are named in `left`, so nothing is dropped quietly.
export function setupFromCampaign(
  settings: CampaignAccessSettings,
  teams: { id: number; name: string }[],
  from: { campaign: string; name: string },
  now: Date
): { setup: SiteSetup; left: string[] } {
  const discord = settings.discord ?? {}
  const hooks = Object.entries(discord.webhooks ?? {}).sort(([a], [b]) => Number(a) - Number(b))
  const teamName = (id: string) => teams.find((t) => String(t.id) === id)?.name ?? `team ${id}`
  const [first, ...rest] = hooks
  const place = first ? discord.places?.[first[0]] : undefined
  return {
    setup: {
      ...(settings.repo ? { repo: settings.repo } : {}),
      ...(settings.siteId ? { siteId: settings.siteId } : {}),
      ...(settings.inbox ? { inbox: settings.inbox } : {}),
      ...(first ? { webhook: first[1] } : {}),
      ...(place ? { place } : {}),
      ...(discord.app ? { app: discord.app } : {}),
      off: [...(discord.off ?? [])],
      receipts: discord.receipts !== false,
      ...(settings.level ? { level: settings.level } : {}),
      copiedFrom: { campaign: from.campaign, name: from.name, at: now.toISOString() }
    },
    left: rest.map(([team]) => `${teamName(team)}'s channel`)
  }
}

// An end-to-end test campaign (the e2e runner names each one "E2E <runId>" or "E2E SINGLE ..."): never on the site.
export const isE2eCampaign = (name: string): boolean => /^E2E\b/.test(name.trim())

// A campaign as the open boards setup lists it.
export interface SiteCampaign {
  id: string
  name: string
  single: boolean
  shown: boolean
  e2e: boolean
}

// A campaign whose own Player Access is set up, which the app's setup may be copied from.
export interface SetupSourceCampaign {
  id: string
  name: string
  repo: string
  inbox: boolean
  channels: number
  commands: boolean
}

// What the window sees of the app's setup: never a token, a key or a whole webhook.
export interface OpenBoardsView {
  // Whether the open boards are in use. False until the switch-over (proposal section 10).
  live: boolean
  // Whether this app has a store for it (the e2e runner and the agent entry have none).
  available: boolean
  repo?: string
  url?: string
  inbox?: string
  // The channel's webhook, by its last digits only.
  webhook?: string
  commands?: { appId: string }
  level?: string
  copiedFrom?: SiteSetup['copiedFrom']
  tokens: { github: boolean; cloudflare: boolean; bot: boolean }
  campaigns: SiteCampaign[]
  sources: SetupSourceCampaign[]
}

export type OpenBoardsResult = { ok: true; message: string; view: OpenBoardsView } | { ok: false; message: string }
