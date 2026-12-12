import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker, { type InboxKv } from '../worker/index.js'
import workerSource from '../worker/index.js?raw'
import type { CfFetch } from '../src/main/cloudflare'
import { scheduleResult } from '../src/main/playerAccess'
import { connectionLines, worstOf, type ConnectionsInput } from '../src/shared/connections'
import { guideSteps, type GuideInput } from '../src/shared/guide'
import type { BoardsStatus, PlayerAccessView } from '../src/shared/playerAccess'
import { FakeGitHub } from './fakeGitHub'
import { MILLER, plainKeyStore, RUIZ, siteHarness, type SiteHarness } from './siteHarness'

const NOW = new Date('2026-11-24T18:00:00Z')
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString()

const BOARDS: BoardsStatus = { configured: true, auto: true, upToDate: true, version: 4, url: 'https://me.github.io/team-boards/', lastPublish: { at: minutesAgo(12), ok: true, message: 'ok', repo: 'me/team-boards', version: 4 } }
const VIEW: PlayerAccessView = {
  version: 4,
  people: [
    { id: '1000000000000001', name: 'Miller', team: 'a1', teamName: 'Alpha', plays: true, issuedAt: minutesAgo(600), discord: false },
    { id: '2000000000000002', name: 'Jones', team: 'a1', teamName: 'Alpha', plays: true, discord: false },
    // Not in an active roster team: needs no code.
    { id: '3000000000000003', name: 'Gone', plays: false, discord: false }
  ],
  campaigns: [],
  sources: [],
  discord: { off: [], receipts: true, hasBotToken: false }
}
const input = (over: Partial<ConnectionsInput> = {}): ConnectionsInput => ({ now: NOW, boards: BOARDS, view: VIEW, schedule: { available: true, on: false }, ...over })
const line = (lines: ReturnType<typeof connectionLines>, id: string) => lines.find((l) => l.id === id)

describe('the Connections card', () => {
  it('shows nothing until publishing is set up', () => {
    expect(connectionLines(input({ boards: { ...BOARDS, configured: false } }))).toEqual([])
  })

  it('says the boards are up to date, and who still needs a code (only those who play)', () => {
    const lines = connectionLines(input())
    expect(line(lines, 'boards')).toEqual({ id: 'boards', label: 'Team boards', health: 'ok', text: 'up to date · published 12 min ago' })
    expect(line(lines, 'codes')).toMatchObject({ health: 'warn', text: '1 of 2 players; none yet for Jones', fix: true })
    expect(worstOf(lines)).toBe('warn')
    const all = connectionLines(input({ view: { ...VIEW, people: VIEW.people.map((p) => (p.plays ? { ...p, issuedAt: minutesAgo(5) } : p)) } }))
    expect(line(all, 'codes')).toEqual({ id: 'codes', label: 'Player codes', health: 'ok', text: '2 of 2 players' })
    // No one who plays: no line.
    expect(line(connectionLines(input({ view: { ...VIEW, people: [VIEW.people[2]!] } })), 'codes')).toBeUndefined()
  })

  it('turns red for a failed Publish or a token GitHub refuses, and amber for a token near its end', () => {
    expect(line(connectionLines(input({ boards: { ...BOARDS, lastPublish: { ...BOARDS.lastPublish!, ok: false, message: 'GitHub refused the token.' } } })), 'boards')).toMatchObject({ health: 'bad', fix: true })
    const checks = { at: minutesAgo(5), github: { ok: true, message: 'ok', expires: new Date(NOW.getTime() + 5 * 86_400_000).toISOString() } }
    expect(line(connectionLines(input({ checks })), 'github')).toMatchObject({ health: 'warn', text: 'expires in 5 days', fix: true })
    expect(line(connectionLines(input({ checks: { ...checks, github: { ok: true, message: 'ok', expires: minutesAgo(60) } } })), 'github')).toMatchObject({ health: 'bad' })
    expect(line(connectionLines(input({ checks: { at: checks.at, github: { ok: false, message: 'the token may read me/team-boards but not write to it' } } })), 'boards')).toMatchObject({ health: 'bad', text: expect.stringContaining('not write') })
  })

  it('names the inbox’s last senders, the one channel, the slash commands and the hourly run', () => {
    const view: PlayerAccessView = {
      ...VIEW,
      inbox: 'https://rwbm-x.me.workers.dev',
      lastCollect: { at: minutesAgo(3), ok: true, message: 'Nothing new in the inbox.', taken: 0, held: 0, dropped: 0 },
      lastBrought: { at: minutesAgo(40), ok: true, message: '1 report taken in. From PO2 Miller (1 report).', taken: 1, held: 0, dropped: 0 },
      discord: { webhook: '…1234', off: [], receipts: true, hasBotToken: true, commands: { appId: '1', install: 'x', endpoint: 'y' } }
    }
    const lines = connectionLines(input({ view, schedule: { available: true, on: true }, checks: { at: minutesAgo(5), inbox: { ok: true, message: 'answering' }, webhook: { ok: true, message: 'known' }, commands: { ok: true, message: 'on the group’s server' }, schedule: { ok: true, message: 'last ran 11/24/2026 6:00:00 PM, completed' } } }))
    expect(line(lines, 'inbox')).toMatchObject({ health: 'ok', text: 'last brought in 40 min ago (PO2 Miller (1 report))' })
    expect(line(lines, 'discord')).toEqual({ id: 'discord', label: 'Discord', health: 'ok', text: 'the channel ✓' })
    expect(lines.filter((l) => l.id === 'discord')).toHaveLength(1)
    expect(line(lines, 'commands')).toMatchObject({ health: 'ok', text: 'on the group’s server' })
    expect(line(lines, 'schedule')).toMatchObject({ health: 'ok', text: expect.stringContaining('completed') })
    const gone = connectionLines(input({ view, checks: { at: minutesAgo(5), webhook: { ok: false, message: 'webhook deleted in Discord' } } }))
    expect(line(gone, 'discord')).toEqual({ id: 'discord', label: 'Discord', health: 'bad', text: "the channel's webhook: webhook deleted in Discord", fix: true })
    // A post that failed is red too.
    const failed = connectionLines(input({ view: { ...view, discord: { ...view.discord, lastAnnounce: { at: minutesAgo(2), ok: false, message: 'Discord answered 500.' } } } }))
    expect(line(failed, 'discord')).toMatchObject({ health: 'bad', text: 'the last post failed: Discord answered 500.', fix: true })
    // No webhook: no Discord line.
    expect(line(connectionLines(input()), 'discord')).toBeUndefined()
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
  readonly data = new Map<string, { value: string; metadata?: Record<string, string> }>()
  async put(key: string, value: string, options: { metadata?: Record<string, string> } = {}) {
    this.data.set(key, { value, ...(options.metadata ? { metadata: options.metadata } : {}) })
  }
  async get(key: string) {
    return this.data.get(key)?.value ?? null
  }
  async list({ prefix = '', limit = 1000 }: { prefix?: string; limit?: number }) {
    const names = [...this.data.keys()].filter((k) => k.startsWith(prefix)).sort()
    return { keys: names.slice(0, limit).map((name) => ({ name, ...(this.data.get(name)!.metadata ? { metadata: this.data.get(name)!.metadata } : {}) })), list_complete: names.length <= limit }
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
  let h: SiteHarness
  let gh: FakeGitHub
  let discord: { method: string; url: string }[]
  let webhookGone: boolean

  beforeEach(() => {
    gh = new FakeGitHub()
    const kv = new MemoryKv()
    discord = []
    webhookGone = false
    h = siteHarness()
    h.remake({
      fetch: gh.fetch,
      cfTokenStore: plainKeyStore(join(h.dir, 'cloudflare', 'token.bin')),
      workerSource,
      cfFetch: fakeCloudflare(),
      inboxFetch: async (url, init = {}) => {
        const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), { INBOX: kv, INBOX_KEY: h.site.setup().inbox!.key })
        return { status: response.status, json: () => response.json() }
      },
      discordFetch: async (url, init) => {
        discord.push({ method: init.method, url })
        if (init.method === 'GET') return webhookGone ? { status: 404, json: async () => ({}) } : { status: 200, json: async () => ({ channel_id: '900000000000000001', guild_id: '800000000000000001' }) }
        return { status: 204, json: async () => ({}) }
      }
    })
    h.campaign()
    h.service.setToken(gh.token)
    h.service.setRepo('me/team-boards')
  })
  afterEach(() => h.done())

  it('reads only, and turns a webhook deleted in Discord red', async () => {
    await h.service.issue(MILLER)
    await h.service.issue(RUIZ)
    await h.service.publish()
    expect(h.service.setCloudflareToken('cf-token-0000000000000000000000000000')).toMatchObject({ ok: true })
    expect(await h.service.setupInbox()).toMatchObject({ ok: true })
    expect(await h.service.setWebhook(HOOK)).toMatchObject({ ok: true })
    const before = discord.length
    let view = await h.service.checkConnections(NOW)
    expect(view?.lines.map((l) => [l.id, l.health])).toEqual([
      ['boards', 'ok'],
      ['codes', 'ok'],
      ['inbox', 'ok'],
      ['discord', 'ok']
    ])
    // The checks only looked: nothing was posted to Discord.
    expect(discord.slice(before).every((c) => c.method === 'GET')).toBe(true)
    webhookGone = true
    view = await h.service.checkConnections(NOW)
    expect(view?.lines.find((l) => l.id === 'discord')).toMatchObject({ health: 'bad', text: expect.stringContaining("the channel's webhook:"), fix: true })
    expect(view?.worst).toBe('bad')
    expect(view?.checkedAt).toBe(NOW.toISOString())
    // The card as it stands reads the same checks back.
    expect((await h.service.connections(NOW))?.lines.find((l) => l.id === 'discord')).toMatchObject({ health: 'bad' })
  })
})
