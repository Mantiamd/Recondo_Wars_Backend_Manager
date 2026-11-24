import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker, { type InboxKv } from '../worker/index.js'
import workerSource from '../worker/index.js?raw'
import { KeyStore } from '../src/main/ai/keyStore'
import type { CfFetch } from '../src/main/cloudflare'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { PlayerAccessService } from '../src/main/playerAccess'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { openSite, signSubmission } from '../src/shared/boardCrypto'
import { FakeGitHub } from './fakeGitHub'

const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABCDEF-123'

class MemoryKv implements InboxKv {
  readonly data = new Map<string, string>()
  async put(key: string, value: string) {
    this.data.set(key, value)
  }
  async get(key: string) {
    return this.data.get(key) ?? null
  }
  async list({ prefix = '', limit = 1000 }: { prefix?: string; limit?: number }) {
    const names = [...this.data.keys()].filter((k) => k.startsWith(prefix)).sort()
    return { keys: names.slice(0, limit).map((name) => ({ name })), list_complete: names.length <= limit }
  }
  async delete(key: string) {
    this.data.delete(key)
  }
}

const fakeCloudflare = (): CfFetch => async (url, init = {}) => {
  const path = url.replace('https://api.cloudflare.com/client/v4', '')
  const reply = (result: unknown) => ({ status: 200, json: async () => ({ success: true, result, errors: [] }) })
  if (path.startsWith('/accounts?')) return reply([{ id: 'acc1', name: 'My account' }])
  if (path === '/accounts/acc1/workers/subdomain') return reply({ subdomain: 'mysub' })
  if (path.startsWith('/accounts/acc1/storage/kv/namespaces')) return init.method === 'POST' ? reply({ id: 'ns1', title: 'x' }) : reply([])
  return reply({})
}

describe('moving Player Access to a new campaign', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let service: PlayerAccessService
  let gh: FakeGitHub
  let kv: MemoryKv
  let oldId: string
  let newId: string
  let inboxOf: string

  const store = (file: string) => new KeyStore(join(dir, file), { isAvailable: () => true, encrypt: (plain) => Buffer.from(plain), decrypt: (b) => b.toString() })

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-handover-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    const missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    gh = new FakeGitHub()
    kv = new MemoryKv()
    const webDir = join(dir, 'web')
    mkdirSync(webDir)
    writeFileSync(join(webDir, 'index.html'), '<title>Team Board</title>')
    service = new PlayerAccessService(campaigns, maps, missions, () => true, {
      webDir,
      tokenStore: store('gh.bin'),
      cfTokenStore: store('cf.bin'),
      workerSource,
      fetch: gh.fetch,
      cfFetch: fakeCloudflare(),
      // Whichever campaign holds the inbox now answers with its key.
      inboxFetch: async (url, init = {}) => {
        const key = (JSON.parse(campaigns.withDb(inboxOf, (db) => (db.prepare("SELECT value FROM setting WHERE key = 'players:inbox'").get() as { value: string }).value)) as { key: string }).key
        const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), { INBOX: kv, INBOX_KEY: key })
        return { status: response.status, json: () => response.json() }
      },
      // Spot reports are taken in as the app would; what they become is not this test's business.
      reports: { take: () => ({ outcome: 'applied' }) },
      discordFetch: async (_url, init) => (init.method === 'GET' ? { status: 200, json: async () => ({ channel_id: '900000000000000001', guild_id: '800000000000000001' }) } : { status: 204, json: async () => ({}) }),
      iterations: 1000
    })
    const human = { actor: 'human' as const }
    oldId = campaigns.create({ name: 'Operation Cherry', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    world.apply(oldId, { op: 'create', table: 'team', values: { name: 'JSAR', status: 'active' } }, human)
    world.apply(oldId, { op: 'create', table: 'person', values: { name: 'Miller', team: 1, status: 'active' } }, human)
    newId = campaigns.create({ name: 'Second Tour', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    world.apply(newId, { op: 'create', table: 'team', values: { name: 'Alpha', status: 'active' } }, human)
    world.apply(newId, { op: 'create', table: 'team', values: { name: 'jsar', status: 'active' } }, human)
    world.apply(newId, { op: 'create', table: 'person', values: { name: 'Miller', team: 2, status: 'active' } }, human)
    inboxOf = oldId
    service.setToken(oldId, gh.token)
    service.setRepo(oldId, 'me/team-boards')
    service.setCloudflareToken(oldId, 'cf-token-0000000000000000000000000000')
    await service.setupInbox(oldId)
    await service.setWebhook(oldId, 1, HOOK)
    await service.setSetupLevel(oldId, 'full')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('moves the site, inbox, channels and level, collecting what was waiting first, and the old campaign stops', async () => {
    // A report sent to the old campaign before the move.
    const issued = await service.issue(oldId, 1)
    if (!issued.ok || !issued.code) throw new Error('no code')
    await service.publish(oldId)
    const files = gh.files()
    const opened = await openSite(issued.code, async (p) => files[p])
    if (!opened.ok) throw new Error(opened.message)
    const signed = await signSubmission(opened.keys, { kind: 'spot', boardVersion: 1, sentAt: new Date().toISOString(), payload: { activity: 'Sampans at dusk' } })
    await worker.fetch(new Request('https://x.workers.dev/submit', { method: 'POST', body: JSON.stringify(signed) }), { INBOX: kv, INBOX_KEY: 'k' })

    expect(service.setupSources(newId).map((s) => [s.name, s.repo, s.inbox, s.channels])).toEqual([['Operation Cherry', 'me/team-boards', true, 1]])
    const moved = await service.takeOver(newId, oldId)
    if (!moved.ok) throw new Error(moved.message)
    inboxOf = newId
    expect(moved.message).toContain('Operation Cherry no longer publishes')
    // The old campaign took in its waiting report before its inbox moved.
    expect(service.view(oldId)!.lastBrought).toMatchObject({ taken: 1 })

    const after = service.view(newId)!
    expect(after).toMatchObject({ repo: 'me/team-boards', inbox: expect.stringMatching(/workers\.dev$/) })
    // The JSAR channel went to this campaign's jsar team (same name, any case), not Alpha.
    expect(after.discord.teams.find((t) => t.name === 'jsar')!.webhook).toBeDefined()
    expect(after.discord.teams.find((t) => t.name === 'Alpha')!.webhook).toBeUndefined()
    expect((await service.setup(newId))!.level).toBe('full')

    // The old campaign is handed over: no site, no inbox, no Publish.
    expect(service.view(oldId)).toMatchObject({ handedOver: { name: 'Second Tour' } })
    expect(service.view(oldId)!.repo).toBeUndefined()
    expect(await service.publish(oldId)).toEqual({ ok: false, message: 'This campaign’s team boards moved to Second Tour.' })
    expect(service.setupSources(newId)).toEqual([])

    // The new campaign publishes over the same site without being asked, since the site's id moved with it.
    await service.issue(newId, 1)
    expect(await service.publish(newId)).toMatchObject({ ok: true })
    // Its codes open its boards; the old campaign's code no longer does.
    const site = gh.files()
    expect(await openSite(issued.code, async (p) => site[p])).toMatchObject({ ok: false })
  })

  it('moves nothing onto a campaign that is set up already, or from one that is not', async () => {
    service.setRepo(newId, 'me/other-boards')
    expect(await service.takeOver(newId, oldId)).toEqual({ ok: false, message: expect.stringContaining('set up already') })
    const third = campaigns.create({ name: 'Third', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    expect(await service.takeOver(third, 'RW_NOPE_XXX')).toEqual({ ok: false, message: 'That campaign has no setup to move.' })
  })
})
