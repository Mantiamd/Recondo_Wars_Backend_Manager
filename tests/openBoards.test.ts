import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OpenBoardsService } from '../src/main/openBoards'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { SiteStore } from '../src/main/storage/siteStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { isE2eCampaign, setupFromCampaign } from '../src/shared/openBoards'

// docs/OPEN_BOARDS_PROPOSAL.md, build step 1: the app's setup, copied from a campaign, and Show on the site.

const HOOK_A = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABCDEF-111'
const HOOK_B = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABCDEF-222'
const INBOX = { url: 'https://rwbm-abc.mysub.workers.dev', key: 'secret-key', account: 'acc1', script: 'rwbm-abc', namespace: 'ns1' }

describe('the open boards setup', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let store: SiteStore
  let gm: boolean
  let service: OpenBoardsService
  let id: string

  const settingsOf = (campaignId: string): Record<string, string> =>
    Object.fromEntries(campaigns.withDb(campaignId, (db) => (db.prepare('SELECT key, value FROM setting').all() as { key: string; value: string }[]).map((r) => [r.key, r.value])))
  const putSetting = (campaignId: string, key: string, value: string) =>
    campaigns.withDb(campaignId, (db) => db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value))

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-openboards-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    store = new SiteStore(join(dir, 'players.sqlite'))
    gm = true
    service = new OpenBoardsService(campaigns, store, () => gm, { tokenStore: { has: () => true } })
    id = campaigns.create({ name: 'Co Chien', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_co_chien'] }).id
    const human = { actor: 'human' as const }
    world.apply(id, { op: 'create', table: 'team', values: { name: 'JSAR', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Bravo', status: 'active' } }, human)
    putSetting(id, 'players:repo', 'someone/co-chien-boards')
    putSetting(id, 'players:siteId', 'site123')
    putSetting(id, 'players:inbox', JSON.stringify(INBOX))
    putSetting(id, 'players:discord', JSON.stringify({ webhooks: { '2': HOOK_B, '1': HOOK_A }, places: { '1': { channel: 'c1', guild: 'g1' } }, off: ['report'], receipts: true, app: { id: '1234567890', publicKey: 'a'.repeat(64) } }))
    putSetting(id, 'players:level', 'full')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('copies a campaign setup into the app store and deletes nothing from the campaign', () => {
    const before = settingsOf(id)
    expect(service.view().sources.map((s) => s.id)).toEqual([id])
    const result = service.copyFrom(id, new Date('2026-12-12T00:00:00Z'))
    expect(result.ok).toBe(true)
    const setup = service.setup()
    expect(setup).toMatchObject({ repo: 'someone/co-chien-boards', siteId: 'site123', inbox: INBOX, webhook: HOOK_A, place: { channel: 'c1', guild: 'g1' }, off: ['report'], level: 'full', copiedFrom: { campaign: id, name: 'Co Chien' } })
    // The second team's channel is named, not dropped quietly.
    expect(result.ok && result.message).toContain("Bravo's channel")
    // Every old setting is still there, and the campaign is now shown, with a key of its own.
    const after = settingsOf(id)
    for (const [key, value] of Object.entries(before)) expect(after[key]).toBe(value)
    expect(after['site:show']).toBe('on')
    expect(after['site:key']).toMatch(/^[a-z0-9]{8,}$/)
    expect(after['site:key']).not.toContain(id.toLowerCase())
  })

  it('never shows the window a token, key or whole webhook', () => {
    service.copyFrom(id)
    const text = JSON.stringify(service.view())
    expect(text).not.toContain('secret-key')
    expect(text).not.toContain(HOOK_A)
    expect(text).not.toContain('abcdefghijklmnopqrstuvwxyz')
    expect(service.view()).toMatchObject({ live: false, available: true, repo: 'someone/co-chien-boards', inbox: INBOX.url, commands: { appId: '1234567890' } })
  })

  it('shows a new campaign only once the Game Master says so, and in Dev mode', () => {
    const other = campaigns.create({ name: 'Ham Luong', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_ham_luong'] }).id
    expect(service.isShown(other)).toBe(false)
    gm = false
    expect(service.setShown(other, true).ok).toBe(false)
    gm = true
    expect(service.setShown(other, true).ok).toBe(true)
    expect(service.isShown(other)).toBe(true)
    expect(service.setShown(other, false).ok).toBe(true)
    expect(service.isShown(other)).toBe(false)
  })

  it('a single mission needs no Dev mode, and an E2E campaign is never shown', () => {
    gm = false
    const single = campaigns.create({ name: 'Night Raid', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_co_chien'], kind: 'single' }).id
    expect(service.setShown(single, true).ok).toBe(true)
    gm = true
    const e2e = campaigns.create({ name: 'E2E 20261212-0101', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_co_chien'] }).id
    expect(service.setShown(e2e, true).ok).toBe(false)
    putSetting(e2e, 'site:show', 'on')
    expect(service.isShown(e2e)).toBe(false)
    putSetting(e2e, 'players:repo', 'someone/x')
    expect(service.sources().map((s) => s.id)).not.toContain(e2e)
    expect(isE2eCampaign('E2E SINGLE 1 2')).toBe(true)
    expect(isE2eCampaign('Eagle')).toBe(false)
  })

  it('has nothing without a store', () => {
    const none = new OpenBoardsService(campaigns, undefined, () => true)
    expect(none.view().available).toBe(false)
    expect(none.copyFrom(id).ok).toBe(false)
  })

  it('takes the first team channel by team id', () => {
    const { setup, left } = setupFromCampaign({ discord: { webhooks: { '10': HOOK_B, '3': HOOK_A } } }, [{ id: 10, name: 'Ten' }], { campaign: 'X', name: 'X' }, new Date())
    expect(setup.webhook).toBe(HOOK_A)
    expect(left).toEqual(["Ten's channel"])
  })
})
