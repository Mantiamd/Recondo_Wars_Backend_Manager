import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker, { type InboxKv } from '../worker/index.js'
import workerSource from '../worker/index.js?raw'
import type { CfFetch } from '../src/main/cloudflare'
import { deriveKeys, signSubmission } from '../src/shared/boardCrypto'
import type { BoardsStatus, PlayerAccessView } from '../src/shared/playerAccess'
import { setupSteps, stepsFor, type SetupInput } from '../src/shared/playerSetup'
import { FakeGitHub } from './fakeGitHub'
import { MILLER, plainKeyStore, ROUNDS, RUIZ, siteHarness, type SiteHarness } from './siteHarness'

const BOARDS: BoardsStatus = { configured: true, auto: true, upToDate: true, version: 2, lastPublish: { at: '2026-11-24T10:00:00Z', ok: true, message: 'ok', repo: 'me/team-boards', version: 2 } }
const VIEW: PlayerAccessView = {
  version: 2,
  people: [
    { id: '1000000000000001', name: 'Miller', team: 'a1', teamName: 'Alpha', plays: true, issuedAt: '2026-11-24T09:00:00Z', discord: false },
    // Not in an active roster team: needs no code for the step to be done.
    { id: '3000000000000003', name: 'Dunn', plays: false, discord: false }
  ],
  campaigns: [],
  sources: [],
  discord: { off: [], receipts: true, hasBotToken: false }
}
const input = (over: Partial<SetupInput> = {}): SetupInput => ({ level: 'basic', boards: BOARDS, view: VIEW, schedule: { available: true, on: false }, ...over })
const states = (over: Partial<SetupInput> = {}) => setupSteps(input(over)).steps.map((s) => [s.id, s.state])

describe('the setup wizard’s steps', () => {
  it('shows only the level’s steps, the hourly run always and never required', () => {
    expect(stepsFor('basic').map((s) => s.id)).toEqual(['site', 'codes', 'seen', 'schedule'])
    expect(stepsFor('standard').map((s) => s.id)).toEqual(['site', 'codes', 'seen', 'inbox', 'report', 'schedule'])
    expect(stepsFor('full').map((s) => s.id)).toEqual(['site', 'codes', 'seen', 'inbox', 'report', 'channels', 'commands', 'schedule'])
    expect(stepsFor('full').find((s) => s.id === 'channels')?.title).toBe('The Discord channel')
  })

  it('ticks a step only when the app sees it works, and points at the first one left', () => {
    expect(states({ boards: { ...BOARDS, configured: false, version: 0 }, view: { ...VIEW, people: [{ ...VIEW.people[0]!, issuedAt: undefined }, VIEW.people[1]!] } })).toEqual([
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
    // No one who plays yet: the codes are not done.
    expect(states({ view: { ...VIEW, people: [VIEW.people[1]!] } })[1]).toEqual(['codes', 'next'])
    const seen = setupSteps(input({ seenAt: '2026-11-24T11:00:00Z' }))
    expect(seen.complete).toBe(true)
    // A broken Publish needs attention, and says why.
    expect(setupSteps(input({ boards: { ...BOARDS, lastPublish: { ...BOARDS.lastPublish!, ok: false, message: 'GitHub refused the token.' } } })).steps[0]).toMatchObject({ state: 'attention', problem: expect.stringContaining('GitHub refused') })
  })

  it('holds Standard and Full to the inbox, a report, the channel and the commands checked', () => {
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
    expect(states({ level: 'full', view: brought, seenAt: 'x' }).slice(5)).toEqual([
      ['channels', 'next'],
      ['commands', 'later'],
      ['schedule', 'optional']
    ])
    const full: PlayerAccessView = { ...brought, discord: { webhook: '…1234', off: [], receipts: true, hasBotToken: true, commands: { appId: '1', install: 'x', endpoint: 'y' } } }
    expect(states({ level: 'full', view: full, seenAt: 'x' }).slice(5)).toEqual([
      ['channels', 'done'],
      ['commands', 'next'],
      ['schedule', 'optional']
    ])
    expect(setupSteps(input({ level: 'full', view: full, seenAt: 'x', checks: { at: 'x', commands: { ok: true, message: 'on the group’s server' } } })).complete).toBe(true)
    const broken = setupSteps(input({ level: 'full', view: full, seenAt: 'x', checks: { at: 'x', webhook: { ok: false, message: 'webhook deleted in Discord' } } })).steps[5]
    expect(broken).toMatchObject({ id: 'channels', state: 'attention', problem: "the channel's webhook: webhook deleted in Discord" })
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

describe('the setup, the app’s', () => {
  let h: SiteHarness
  let gh: FakeGitHub
  let kv: MemoryKv

  beforeEach(() => {
    gh = new FakeGitHub()
    kv = new MemoryKv()
    h = siteHarness()
    h.remake({
      fetch: gh.fetch,
      cfTokenStore: plainKeyStore(join(h.dir, 'cloudflare', 'token.bin')),
      workerSource,
      cfFetch: fakeCloudflare(),
      inboxFetch: async (url, init = {}) => {
        const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), { INBOX: kv, INBOX_KEY: h.site.setup().inbox!.key })
        return { status: response.status, json: () => response.json() }
      }
    })
  })
  afterEach(() => h.done())

  it('asks for a level first, then ticks "see it work" when someone signs in to write, with no receipt and no report', async () => {
    const id = h.campaign()
    expect(await h.service.setup()).toEqual({ steps: [], complete: false })
    expect(await h.service.setSetupLevel('enormous')).toMatchObject({ ok: false })
    expect(await h.service.setSetupLevel('standard')).toMatchObject({ level: 'standard', steps: [{ id: 'site', state: 'next' }, ...Array(5).fill(expect.anything())] })

    h.service.setToken(gh.token)
    h.service.setRepo('me/team-boards')
    h.service.setCloudflareToken('cf-token-0000000000000000000000000000')
    expect(await h.service.setupInbox()).toMatchObject({ ok: true })
    const issued = await h.service.issue(MILLER)
    if (!issued.ok || !issued.code) throw new Error('no code')
    await h.service.issue(RUIZ)
    expect(await h.service.publish()).toMatchObject({ ok: true })
    // The codes step goes by the roster: everyone who plays has one.
    expect((await h.service.setup()).steps.find((s) => s.id === 'codes')).toMatchObject({ state: 'done' })

    const keys = await deriveKeys(issued.code, h.store.get('site:salt')!, ROUNDS)
    const key = h.site.shown().find((c) => c.id === id)!.key
    const posts: string[] = []
    const signed = await signSubmission(keys, { kind: 'opened', campaign: key, team: 1, boardVersion: 1, sentAt: new Date().toISOString(), payload: {} })
    const sent = await worker.fetch(new Request('https://x.workers.dev/submit', { method: 'POST', body: JSON.stringify(signed) }), { INBOX: kv, INBOX_KEY: 'k' }, undefined, async (url: string) => posts.push(url))
    expect(sent.status).toBe(200)
    // Not a report: no receipt, and not counted as waiting.
    expect(posts).toEqual([])
    expect(await h.service.collect()).toMatchObject({ ok: true, message: 'Nothing new in the inbox.' })
    const steps = (await h.service.setup()).steps
    expect(steps.find((s) => s.id === 'seen')).toMatchObject({ state: 'done' })
    expect(steps.find((s) => s.id === 'report')).toMatchObject({ state: 'next' })
  })

  it('lets the Game Master tick "see it work" where there is no inbox', async () => {
    await h.service.setSetupLevel('basic')
    expect((await h.service.setup()).steps.find((s) => s.id === 'seen')).toMatchObject({ state: 'later' })
    const after = await h.service.confirmSeen(new Date('2026-12-11T12:00:00Z'))
    expect('steps' in after && after.steps.find((s) => s.id === 'seen')).toMatchObject({ state: 'done' })
  })
})
