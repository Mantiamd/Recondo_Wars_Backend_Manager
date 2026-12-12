import type { DatabaseSync } from 'node:sqlite'
import { ipcMain } from 'electron'
import { ANNOUNCE_KINDS } from '../shared/announce'
import { toBase64 } from '../shared/boardCrypto'
import { isCampaignId } from '../shared/campaign'
import { EMPTY_SETUP, isE2eCampaign, setupFromCampaign, type CampaignAccessSettings, type OpenBoardsResult, type OpenBoardsView, type SetupSourceCampaign, type SiteSetup } from '../shared/openBoards'
import { nameOf } from '../shared/world'
import type { KeyStore } from './ai/keyStore'
import { webhookHint } from './discord'
import { siteUrl } from './github'
import type { CampaignStore } from './storage/campaignStore'
import type { SiteStore } from './storage/siteStore'
import { WorldStore } from './storage/worldStore'

// The open boards' setup (docs/OPEN_BOARDS_PROPOSAL.md, build step 1): Player Access kept once for the app, and which
// campaigns are shown on the site. Nothing here runs on a timer, publishes, collects or posts: until the switch-over
// (proposal section 10) the per-campaign PlayerAccessService does all of that as before, and this only keeps and
// shows the app's setup.
//
// In the app's store (SiteStore, players.sqlite):
//   site:setup   the app's setup (SiteSetup), copied from a campaign or set here
//   site:live    'on' once the open boards are in use (not before the switch-over)
// In each campaign's setting table:
//   site:show    'on' when the campaign is shown on the site (off for a new campaign; never for an E2E one)
//   site:key     a random id for the campaign on the site, made the first time it is shown; never its file name

const SETUP = 'site:setup'
const LIVE = 'site:live'
export const SHOW = 'site:show'
export const SITE_KEY = 'site:key'

const get = (db: DatabaseSync, key: string): string | undefined => (db.prepare('SELECT value FROM setting WHERE key = ?').get(key) as { value: string } | undefined)?.value
const put = (db: DatabaseSync, key: string, value: string): void => {
  db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
}
const parse = <T>(text: string | undefined): T | undefined => {
  if (!text) return undefined
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}

export interface OpenBoardsOptions {
  tokenStore?: Pick<KeyStore, 'has'>
  cfTokenStore?: Pick<KeyStore, 'has'>
  discordBotStore?: Pick<KeyStore, 'has'>
}

export class OpenBoardsService {
  private readonly world: WorldStore

  constructor(
    private readonly campaigns: CampaignStore,
    // The app's store; none in the e2e runner and the agent entry, which then have no open boards setup at all.
    private readonly store: SiteStore | undefined,
    // Whether the campaign is open in Dev mode: a campaign is shown or hidden only by the Game Master.
    private readonly isGm: (campaignId: string) => boolean,
    private readonly options: OpenBoardsOptions = {}
  ) {
    this.world = new WorldStore(campaigns)
  }

  setup(): SiteSetup {
    const stored = parse<Partial<SiteSetup>>(this.store?.get(SETUP)) ?? {}
    return { ...EMPTY_SETUP, ...stored, off: (stored.off ?? []).filter((k) => ANNOUNCE_KINDS.includes(k)), receipts: stored.receipts !== false }
  }

  // A campaign's own Player Access settings, as the per-campaign service keeps them. Read only.
  private campaignSettings(id: string): CampaignAccessSettings & { handedOver: boolean } {
    return this.campaigns.withDb(id, (db) => ({
      ...(get(db, 'players:repo') ? { repo: get(db, 'players:repo')! } : {}),
      ...(get(db, 'players:siteId') ? { siteId: get(db, 'players:siteId')! } : {}),
      ...(parse<SiteSetup['inbox']>(get(db, 'players:inbox')) ? { inbox: parse<SiteSetup['inbox']>(get(db, 'players:inbox'))! } : {}),
      ...(parse<CampaignAccessSettings['discord']>(get(db, 'players:discord')) ? { discord: parse<CampaignAccessSettings['discord']>(get(db, 'players:discord'))! } : {}),
      ...(get(db, 'players:level') ? { level: get(db, 'players:level')! } : {}),
      handedOver: get(db, 'players:handedOver') !== undefined
    }))
  }

  // The campaigns whose own setup the app's may be copied from: set up to publish, not handed over, not E2E.
  sources(): SetupSourceCampaign[] {
    return this.campaigns
      .list()
      .filter((c) => c.kind !== 'single' && !isE2eCampaign(c.name))
      .flatMap((c) => {
        const s = this.campaignSettings(c.id)
        if (!s.repo || s.handedOver) return []
        return [{ id: c.id, name: c.name, repo: s.repo, inbox: s.inbox !== undefined, channels: Object.keys(s.discord?.webhooks ?? {}).length, commands: s.discord?.app !== undefined }]
      })
  }

  isShown(campaignId: string): boolean {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign || isE2eCampaign(campaign.name)) return false
    return this.campaigns.withDb(campaignId, (db) => get(db, SHOW) === 'on')
  }

  view(): OpenBoardsView {
    const setup = this.setup()
    return {
      live: this.store?.get(LIVE) === 'on',
      available: this.store !== undefined,
      ...(setup.repo ? { repo: setup.repo, url: siteUrl(setup.repo) } : {}),
      ...(setup.inbox ? { inbox: setup.inbox.url } : {}),
      ...(setup.webhook ? { webhook: webhookHint(setup.webhook) } : {}),
      ...(setup.app ? { commands: { appId: setup.app.id } } : {}),
      ...(setup.level ? { level: setup.level } : {}),
      ...(setup.copiedFrom ? { copiedFrom: setup.copiedFrom } : {}),
      tokens: { github: this.options.tokenStore?.has() ?? false, cloudflare: this.options.cfTokenStore?.has() ?? false, bot: this.options.discordBotStore?.has() ?? false },
      campaigns: this.campaigns.list().map((c) => ({ id: c.id, name: c.name, single: c.kind === 'single', shown: this.isShown(c.id), e2e: isE2eCampaign(c.name) })),
      sources: this.sources()
    }
  }

  // Copies a campaign's Player Access setup into the app's: its site, inbox, slash commands, headline choices and
  // level, and one team channel as the group's. Nothing is deleted from the campaign, which goes on publishing as
  // before until the switch-over, and the campaign is shown on the site, so going live does not take it off.
  copyFrom(campaignId: unknown, now = new Date()): OpenBoardsResult {
    if (!this.store) return { ok: false, message: 'Not available here.' }
    if (this.store.get(LIVE) === 'on') return { ok: false, message: 'The open boards are in use already: change their setup here instead.' }
    const source = this.sources().find((s) => s.id === campaignId)
    if (!source) return { ok: false, message: 'That campaign has no Player Access setup to copy.' }
    const teams = (this.world.state(source.id)?.team ?? []).map((t) => ({ id: t.id, name: nameOf('team', t.values) }))
    const { setup, left } = setupFromCampaign(this.campaignSettings(source.id), teams, { campaign: source.id, name: source.name }, now)
    this.store.put(SETUP, JSON.stringify(setup))
    this.campaigns.withDb(source.id, (db) => {
      put(db, SHOW, 'on')
      this.siteKey(db)
    })
    const copied = [`the site (${source.repo})`, ...(source.inbox ? ['the inbox'] : []), ...(setup.webhook ? ['the Discord channel'] : []), ...(source.commands ? ['the slash commands'] : [])]
    const message = `Copied from ${source.name}: ${copied.join(', ')}. ${source.name} is shown on the site, and goes on publishing as now until the switch-over.${left.length > 0 ? ` Not copied, since the group has one channel: ${left.join(', ')}.` : ''}`
    return { ok: true, message, view: this.view() }
  }

  private siteKey(db: DatabaseSync): string {
    let key = get(db, SITE_KEY)
    if (!key) {
      key = toBase64(globalThis.crypto.getRandomValues(new Uint8Array(9))).replace(/[+/=]/g, '').toLowerCase()
      put(db, SITE_KEY, key)
    }
    return key
  }

  // Shows or hides a campaign or single mission on the site: a campaign in Dev mode only (a single mission has no
  // modes). An E2E campaign is never shown.
  setShown(campaignId: unknown, on: unknown): OpenBoardsResult {
    if (!isCampaignId(campaignId)) return { ok: false, message: 'That campaign was not found.' }
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return { ok: false, message: 'That campaign was not found.' }
    if (campaign.kind !== 'single' && !this.isGm(campaignId)) return { ok: false, message: 'A campaign is shown on the site in Dev mode.' }
    if (on === true && isE2eCampaign(campaign.name)) return { ok: false, message: 'An E2E test campaign is never shown on the site.' }
    this.campaigns.withDb(campaignId, (db) => {
      put(db, SHOW, on === true ? 'on' : 'off')
      if (on === true) this.siteKey(db)
    })
    return { ok: true, message: on === true ? `${campaign.name} will be shown on the site.` : `${campaign.name} will not be shown on the site.`, view: this.view() }
  }
}

export function registerOpenBoardsIpc(campaigns: CampaignStore, store: SiteStore | undefined, isGm: (id: string) => boolean, options: OpenBoardsOptions): OpenBoardsService {
  const service = new OpenBoardsService(campaigns, store, isGm, options)
  ipcMain.handle('site:view', () => service.view())
  ipcMain.handle('site:copyFrom', (_e, id) => service.copyFrom(id))
  ipcMain.handle('site:setShown', (_e, id, on) => service.setShown(id, on === true))
  return service
}
