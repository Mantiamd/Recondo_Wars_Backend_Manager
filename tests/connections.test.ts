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
import { PlayerAccessService, scheduleResult } from '../src/main/playerAccess'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { connectionLines, worstOf, type ConnectionsInput } from '../src/shared/connections'
import { guideSteps, type GuideInput } from '../src/shared/guide'
import type { BoardsStatus, PlayerAccessView } from '../src/shared/playerAccess'
import { FakeGitHub } from './fakeGitHub'

const NOW = new Date('2026-11-24T18:00:00Z')
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString()

const BOARDS: BoardsStatus = { configured: true, auto: true, upToDate: true, version: 4, url: 'https://me.github.io/team-boards/', lastPublish: { at: minutesAgo(12), ok: true, message: 'ok', repo: 'me/team-boards', version: 4 } }
const VIEW: PlayerAccessView = {
  version: 4,
  people: [
    { id: 1, name: 'PO2 Miller', team: 1, teamName: 'Alpha', status: 'active', issuedAt: minutesAgo(600) },
    { id: 2, name: 'PO3 Jones', team: 1, teamName: 'Alpha', status: 'wounded' },
    { id: 3, name: 'PO1 Gone', team: 1, teamName: 'Alpha', status: 'KIA' }
  ],
  discord: { teams: [{ id: 1, name: 'Alpha' }], off: [], receipts: true, hasBotToken: false }
}
const input = (over: Partial<ConnectionsInput> = {}): ConnectionsInput => ({ now: NOW, boards: BOARDS, view: VIEW, schedule: { available: true, on: false }, ...over })
const line = (lines: ReturnType<typeof connectionLines>, id: string) => lines.find((l) => l.id === id)

describe('the Connections card', () => {
  it('shows nothing until publishing is set up', () => {
    expect(connectionLines(input({ boards: { ...BOARDS, configured: false } }))).toEqual([])
  })

  it('says the boards are up to date, and who still needs a code (not the dead)', () => {
    const lines = connectionLines(input())
    expect(line(lines, 'boards')).toEqual({ id: 'boards', label: 'Team boards', health: 'ok', text: 'up to date · published 12 min ago' })
    expect(line(lines, 'codes')).toMatchObject({ health: 'warn', text: '1 of 2 players; none yet for PO3 Jones', fix: true })
    expect(worstOf(lines)).toBe('warn')
  })

  it('turns red for a failed Publish or a token GitHub refuses, and amber for a token near its end', () => {
    expect(line(connectionLines(input({ boards: { ...BOARDS, lastPublish: { ...BOARDS.lastPublish!, ok: false, message: 'GitHub refused the token.' } } })), 'boards')).toMatchObject({ health: 'bad', fix: true })
    const checks = { at: minutesAgo(5), github: { ok: true, message: 'ok', expires: new Date(NOW.getTime() + 5 * 86_400_000).toISOString() } }
    expect(line(connectionLines(input({ checks })), 'github')).toMatchObject({ health: 'warn', text: 'expires in 5 days', fix: true })
    expect(line(connectionLines(input({ checks: { ...checks, github: { ok: true, message: 'ok', expires: minutesAgo(60) } } })), 'github')).toMatchObject({ health: 'bad' })
    expect(line(connectionLines(input({ checks: { at: checks.at, github: { ok: false, message: 'the token may read me/team-boards but not write to it' } } })), 'boards')).toMatchObject({ health: 'bad', text: expect.stringContaining('not write') })
  })

  it('names the inbox’s last senders, each team’s channel, the slash commands and the hourly run', () => {
    const view: PlayerAccessView = {
      ...VIEW,
      inbox: 'https://rwbm-x.me.workers.dev',
      lastCollect: { at: minutesAgo(3), ok: true, message: 'Nothing new in the inbox.', taken: 0, held: 0, dropped: 0 },
      lastBrought: { at: minutesAgo(40), ok: true, message: '1 report taken in. From PO2 Miller (1 report).', taken: 1, held: 0, dropped: 0 },
      discord: { teams: [{ id: 1, name: 'Alpha', webhook: '…1234' }, { id: 2, name: 'Bravo' }], off: [], receipts: true, hasBotToken: true, commands: { appId: '1', install: 'x', endpoint: 'y' } }
    }
    const lines = connectionLines(input({ view, schedule: { available: true, on: true }, checks: { at: minutesAgo(5), inbox: { ok: true, message: 'answering' }, webhooks: { '1': { ok: true, message: 'known' } }, commands: { ok: true, message: 'on the team’s server' }, schedule: { ok: true, message: 'last ran 11/24/2026 6:00:00 PM, completed' } } }))
    expect(line(lines, 'inbox')).toMatchObject({ health: 'ok', text: 'last brought in 40 min ago (PO2 Miller (1 report))' })
    expect(line(lines, 'discord')).toMatchObject({ health: 'warn', text: 'Alpha ✓ · Bravo ✗ no channel', fix: true })
    expect(line(lines, 'commands')).toMatchObject({ health: 'ok', text: 'on the team’s server' })
    expect(line(lines, 'schedule')).toMatchObject({ health: 'ok', text: expect.stringContaining('completed') })
    const gone = connectionLines(input({ view, checks: { at: minutesAgo(5), webhooks: { '1': { ok: false, message: 'webhook deleted in Discord' } } } }))
    expect(line(gone, 'discord')).toMatchObject({ health: 'bad', text: 'Alpha ✗ webhook deleted in Discord · Bravo ✗ no channel' })
    // A Cloudflare token that stops working only matters for setting the inbox up again: amber, not red.
    expect(line(connectionLines(input({ view, checks: { at: minutesAgo(5), cloudflare: { ok: false, message: 'Cloudflare no longer accepts the token' } } })), 'cloudflare')).toMatchObject({ health: 'warn' })
  })

  it('reads Task Scheduler’s last result', () => {
    expect(scheduleResult({ lastRun: '11/30/1999 12:00:00 AM', result: 267011 })).toEqual({ ok: true, message: 'on; not run yet' })
    expect(scheduleResult({ lastRun: '11/24/2026 6:00:00 PM', result: 0 })).toMatchObject({ ok: true, message: 'last ran 11/24/2026 6:00:00 PM, completed' })
    expect(scheduleResult({ lastRun: '11/24/2026 6:00:00 PM', result: 1 })).toMatchObject({ ok: false, message: expect.stringContaining('code 0x1') })
  })

  it('adds a step to the guide only when something is red, and it points at the Dashboard', () => {
    const base: GuideInput = { aiReady: true, people: 1, worldReady: true, mission: { status: 'draft', cycle: 1, instructions: 0, errors: 0, hasOrder: false, folderReady: true, results: 0 }, openItems: 0, briefer: 'NILO', flow: 'leads', item: 'lead', order: 'Order' }
    expect(guideSteps({ ...base, connections: 'warn' }).find((s) => s.id === 'connections')).toBeUndefined()
    const step = guideSteps({ ...base, connections: 'bad' }).find((s) => s.id === 'connections')
    // Offered, never done, and never made the step that holds the player up.
    expect(step).toMatchObject({ screen: 'dashboard', optional: true })
    expect(step?.state).not.toBe('done')
    expect(step?.state).not.toBe('next')
  })
})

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
  if (path === '/user/tokens/verify') return reply({ status: 'active' })
  return reply({})
}

describe('checking the connections', () => {
  const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABCDEF-123'
  let dir: string
  let campaigns: CampaignStore
  let service: PlayerAccessService
  let gh: FakeGitHub
  let id: string
  let discord: { method: string; url: string }[]
  let webhookGone: boolean

  const store = (file: string) => new KeyStore(join(dir, file), { isAvailable: () => true, encrypt: (plain) => Buffer.from(plain), decrypt: (b) => b.toString() })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-connections-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    const world = new WorldStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    const missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    gh = new FakeGitHub()
    const kv = new MemoryKv()
    discord = []
    webhookGone = false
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
      inboxFetch: async (url, init = {}) => {
        const key = (JSON.parse(campaigns.withDb(id, (db) => (db.prepare("SELECT value FROM setting WHERE key = 'players:inbox'").get() as { value: string }).value)) as { key: string }).key
        const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), { INBOX: kv, INBOX_KEY: key })
        return { status: response.status, json: () => response.json() }
      },
      discordFetch: async (url, init) => {
        discord.push({ method: init.method, url })
        if (init.method === 'GET') return webhookGone ? { status: 404, json: async () => ({}) } : { status: 200, json: async () => ({ channel_id: '900000000000000001', guild_id: '800000000000000001' }) }
        return { status: 204, json: async () => ({}) }
      },
      iterations: 1000
    })
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Alpha Squad', status: 'active' } }, { actor: 'human' })
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', team: 1, status: 'active' } }, { actor: 'human' })
    service.setToken(id, gh.token)
    service.setRepo(id, 'me/team-boards')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('reads only, and turns a webhook deleted in Discord red', async () => {
    await service.issue(id, 1)
    await service.publish(id)
    service.setCloudflareToken(id, 'cf-token-0000000000000000000000000000')
    await service.setupInbox(id)
    await service.setWebhook(id, 1, HOOK)
    const before = discord.length
    let view = await service.checkConnections(id)
    expect(view?.lines.map((l) => [l.id, l.health])).toEqual([
      ['boards', 'ok'],
      ['codes', 'ok'],
      ['inbox', 'ok'],
      ['discord', 'ok']
    ])
    // The checks only looked: nothing was posted to Discord.
    expect(discord.slice(before).every((c) => c.method === 'GET')).toBe(true)
    webhookGone = true
    view = await service.checkConnections(id)
    expect(view?.lines.find((l) => l.id === 'discord')).toMatchObject({ health: 'bad', text: 'Alpha Squad ✗ webhook deleted in Discord', fix: true })
    expect(view?.worst).toBe('bad')
    expect(view?.checkedAt).toBeDefined()
  })
})
