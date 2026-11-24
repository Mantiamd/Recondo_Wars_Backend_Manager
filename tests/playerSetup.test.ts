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
import type { BoardsStatus, PlayerAccessView } from '../src/shared/playerAccess'
import { setupSteps, stepsFor, type SetupInput } from '../src/shared/playerSetup'
import { FakeGitHub } from './fakeGitHub'

const BOARDS: BoardsStatus = { configured: true, auto: true, upToDate: true, version: 2, lastPublish: { at: '2026-11-24T10:00:00Z', ok: true, message: 'ok', repo: 'me/team-boards', version: 2 } }
const VIEW: PlayerAccessView = {
  version: 2,
  people: [{ id: 1, name: 'PO2 Miller', team: 1, teamName: 'Alpha', status: 'active', issuedAt: '2026-11-24T09:00:00Z' }],
  discord: { teams: [{ id: 1, name: 'Alpha' }], off: [], receipts: true, hasBotToken: false }
}
const input = (over: Partial<SetupInput> = {}): SetupInput => ({ level: 'basic', boards: BOARDS, view: VIEW, schedule: { available: true, on: false }, ...over })
const states = (over: Partial<SetupInput> = {}) => setupSteps(input(over)).steps.map((s) => [s.id, s.state])

describe('the setup wizard’s steps', () => {
  it('shows only the level’s steps, the hourly run always and never required', () => {
    expect(stepsFor('basic').map((s) => s.id)).toEqual(['site', 'codes', 'seen', 'schedule'])
    expect(stepsFor('standard').map((s) => s.id)).toEqual(['site', 'codes', 'seen', 'inbox', 'report', 'schedule'])
    expect(stepsFor('full').map((s) => s.id)).toEqual(['site', 'codes', 'seen', 'inbox', 'report', 'channels', 'commands', 'schedule'])
  })

  it('ticks a step only when the app sees it works, and points at the first one left', () => {
    expect(states({ boards: { ...BOARDS, configured: false, version: 0 }, view: { ...VIEW, people: [{ ...VIEW.people[0]!, issuedAt: undefined }] } })).toEqual([
      ['site', 'next'],
      ['codes', 'later'],
      ['seen', 'later'],
      ['schedule', 'optional']
    ])
    expect(states()).toEqual([
      ['site', 'done'],
      ['codes', 'done'],
      ['seen', 'next'],
      ['schedule', 'optional']
    ])
    const seen = setupSteps(input({ seenAt: '2026-11-24T11:00:00Z' }))
    expect(seen.complete).toBe(true)
    // A broken Publish needs attention, and says why.
    expect(setupSteps(input({ boards: { ...BOARDS, lastPublish: { ...BOARDS.lastPublish!, ok: false, message: 'GitHub refused the token.' } } })).steps[0]).toMatchObject({ state: 'attention', problem: expect.stringContaining('GitHub refused') })
  })

  it('holds Standard and Full to the inbox, a report, each team’s channel and the commands checked', () => {
    const view = { ...VIEW, inbox: 'https://rwbm-x.me.workers.dev' }
    expect(states({ level: 'standard', view, seenAt: 'x' })).toEqual([
      ['site', 'done'],
      ['codes', 'done'],
      ['seen', 'done'],
      ['inbox', 'done'],
      ['report', 'next'],
      ['schedule', 'optional']
    ])
    const brought = { ...view, lastBrought: { at: 'x', ok: true, message: 'm', taken: 1, held: 0, dropped: 0 } }
    const full = { ...brought, discord: { teams: [{ id: 1, name: 'Alpha', webhook: '…1234' }], off: [], receipts: true, hasBotToken: true, commands: { appId: '1', install: 'x', endpoint: 'y' } } }
    expect(states({ level: 'full', view: full, seenAt: 'x' }).slice(5)).toEqual([
      ['channels', 'done'],
      ['commands', 'next'],
      ['schedule', 'optional']
    ])
    expect(setupSteps(input({ level: 'full', view: full, seenAt: 'x', checks: { at: 'x', commands: { ok: true, message: 'on the team’s server' } } })).complete).toBe(true)
    expect(states({ level: 'full', view: full, seenAt: 'x', checks: { at: 'x', webhooks: { '1': { ok: false, message: 'webhook deleted in Discord' } } } })[5]).toEqual(['channels', 'attention'])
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
  return reply({})
}

describe('the board opened', () => {
  let dir: string
  let campaigns: CampaignStore
  let service: PlayerAccessService
  let gh: FakeGitHub
  let kv: MemoryKv
  let id: string

  const store = (file: string) => new KeyStore(join(dir, file), { isAvailable: () => true, encrypt: (plain) => Buffer.from(plain), decrypt: (b) => b.toString() })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-setup-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    const world = new WorldStore(campaigns)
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
      inboxFetch: async (url, init = {}) => {
        const key = (JSON.parse(campaigns.withDb(id, (db) => (db.prepare("SELECT value FROM setting WHERE key = 'players:inbox'").get() as { value: string }).value)) as { key: string }).key
        const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), { INBOX: kv, INBOX_KEY: key })
        return { status: response.status, json: () => response.json() }
      },
      iterations: 1000
    })
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Alpha', status: 'active' } }, { actor: 'human' })
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', team: 1, status: 'active' } }, { actor: 'human' })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('asks for a level first, then ticks "see it work" when the page says a board was opened, with no receipt and no report', async () => {
    expect(await service.setup(id)).toEqual({ steps: [], complete: false })
    expect(await service.setSetupLevel(id, 'enormous')).toMatchObject({ ok: false })
    expect(await service.setSetupLevel(id, 'standard')).toMatchObject({ level: 'standard', steps: [{ id: 'site', state: 'next' }, ...Array(5).fill(expect.anything())] })

    service.setToken(id, gh.token)
    service.setRepo(id, 'me/team-boards')
    service.setCloudflareToken(id, 'cf-token-0000000000000000000000000000')
    await service.setupInbox(id)
    const issued = await service.issue(id, 1)
    if (!issued.ok || !issued.code) throw new Error('no code')
    await service.publish(id)
    const files = gh.files()
    const opened = await openSite(issued.code, async (p) => files[p])
    if (!opened.ok) throw new Error(opened.message)

    const posts: string[] = []
    const signed = await signSubmission(opened.keys, { kind: 'opened', boardVersion: 1, sentAt: new Date().toISOString(), payload: {} })
    await worker.fetch(new Request('https://x.workers.dev/submit', { method: 'POST', body: JSON.stringify(signed) }), { INBOX: kv, INBOX_KEY: 'k' }, undefined, async (url) => posts.push(url))
    // Not a report: no receipt, and not counted as waiting.
    expect(posts).toEqual([])
    expect(await service.collect(id)).toMatchObject({ ok: true, message: 'Nothing new in the inbox.' })
    const steps = (await service.setup(id))!.steps
    expect(steps.find((s) => s.id === 'seen')).toMatchObject({ state: 'done' })
    expect(steps.find((s) => s.id === 'report')).toMatchObject({ state: 'next' })
  })
})
