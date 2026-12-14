import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker, { type InboxKv, type ReceiptPost } from '../worker/index.js'
import workerSource from '../worker/index.js?raw'
import type { CfFetch } from '../src/main/cloudflare'
import { TASK_NAME, TaskScheduler, type Run } from '../src/main/schedule'
import { FakeGitHub } from './fakeGitHub'
import { MILLER, plainKeyStore, siteHarness, type SiteHarness } from './siteHarness'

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

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
const CHANNEL = '900000000000000001'
const SITE = 'https://me.github.io/team-boards/'
// The Worker never posts anywhere in these tests: a receipt would go here.
const noPost: ReceiptPost = async () => {
  throw new Error('no Discord in this test')
}

describe('slash commands, answered by the inbox', () => {
  let keys: CryptoKeyPair
  let publicKey: string
  let kv: MemoryKv
  const env = () => ({ INBOX: kv, INBOX_KEY: 'secret-key' })
  const call = (path: string, body: string, headers: Record<string, string> = {}) => worker.fetch(new Request(`https://rwbm-x.me.workers.dev${path}`, { method: 'POST', body, headers }), env(), undefined, noPost)
  const configure = (config: object) => call('/config', JSON.stringify(config), { Authorization: 'Bearer secret-key' })
  // A request as Discord sends it: Ed25519 over the timestamp and the raw body.
  const discord = async (interaction: object, tamper = false) => {
    const body = JSON.stringify(interaction)
    const timestamp = '1764000000'
    const sig = hex(await crypto.subtle.sign('Ed25519', keys.privateKey, new TextEncoder().encode(timestamp + body)))
    return call('/interactions', tamper ? body.replace('}', ',"x":1}') : body, { 'X-Signature-Ed25519': sig, 'X-Signature-Timestamp': timestamp })
  }
  const command = async (name: string, channel = CHANNEL) => (await (await discord({ type: 2, data: { name }, channel_id: channel })).json()) as { type: number; data: { content: string; flags: number } }

  beforeEach(async () => {
    kv = new MemoryKv()
    keys = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair
    publicKey = hex(await crypto.subtle.exportKey('raw', keys.publicKey))
  })

  it('refuses anything Discord did not sign, and answers its PING', async () => {
    // Before the app gives it the key, nothing is accepted.
    expect((await discord({ type: 1 })).status).toBe(401)
    await configure({ lookups: {}, discordKey: publicKey })
    expect(await (await discord({ type: 1 })).json()).toEqual({ type: 1 })
    expect((await discord({ type: 1 }, true)).status).toBe(401)
    expect((await call('/interactions', JSON.stringify({ type: 1 }))).status).toBe(401)
    // The key can only be given with the inbox key.
    expect((await call('/config', JSON.stringify({ discordKey: '0'.repeat(64) }))).status).toBe(401)
  })

  it('answers privately, with the site and what waits, never what a report says', async () => {
    await configure({ lookups: {}, discordKey: publicKey })
    expect((await command('board')).data).toMatchObject({ content: 'The Game Master has not published the team boards yet.', flags: 64 })
    await configure({
      lookups: { L1: { name: 'PO2 Miller', team: 'Alpha Squad' }, L2: { name: 'PO3 Ruiz', team: 'Bravo Squad' } },
      discordKey: publicKey,
      campaigns: { abc123: 'Game Warden', 'Not A Key': 'dropped' },
      site: SITE,
      publishedAt: '2026-11-24T18:30:00.000Z'
    })
    for (const lookup of ['L1', 'L1', 'L2']) expect((await call('/submit', JSON.stringify({ id: crypto.randomUUID(), sig: 's', kind: 'spot', campaign: 'abc123', lookup, payload: { activity: 'SECRET' } }))).status).toBe(200)
    // A code the app has not told it of is refused and not counted; signing in to write is not a report.
    expect((await call('/submit', JSON.stringify({ id: crypto.randomUUID(), sig: 's', kind: 'spot', lookup: 'L9', payload: { activity: 'SECRET' } }))).status).toBe(403)
    await call('/submit', JSON.stringify({ id: crypto.randomUUID(), sig: 's', kind: 'opened', lookup: 'L2', payload: {} }))
    const status = await command('status')
    expect(status).toEqual({
      type: 4,
      data: {
        content: `3 reports waiting for the Game Master's app to take in. The boards were last published <t:${Date.parse('2026-11-24T18:30:00.000Z') / 1000}:R>. On the site: Game Warden.`,
        flags: 64,
        allowed_mentions: { parse: [] }
      }
    })
    // One channel for the group: any channel gets the same answer.
    expect((await command('status', '900000000000000099')).data.content).toBe(status.data.content)
    expect((await command('board')).data.content).toBe(`Read the [Team Boards](${SITE}): every campaign, open to everyone in the group. Sign in to write with your own code.`)
    expect((await command('spotrep')).data.content).toContain(`[Send a spot report](${SITE})`)
    expect((await command('nonsense')).data.content).toBe('That command is not one of ours.')
    for (const name of ['status', 'board', 'spotrep', 'me']) {
      const answer = JSON.stringify(await command(name))
      expect(answer).not.toContain('SECRET')
      expect(answer).not.toContain('PO2 Miller')
      expect(answer).not.toContain('dropped')
    }
  })

  it('answers /me with the asker’s own line only, privately', async () => {
    const PAIRED = '300000000000000001'
    await configure({ lookups: {}, discordKey: publicKey, site: SITE, me: { [PAIRED]: '**PO2 Miller**, Alpha Squad. 3 missions.', 'not-an-id': 'dropped' } })
    const ask = async (user: object) => ((await (await discord({ type: 2, data: { name: 'me' }, channel_id: CHANNEL, ...user })).json()) as { data: { content: string; flags: number } })
    const own = await ask({ member: { user: { id: PAIRED } } })
    expect(own.data).toMatchObject({ content: `**PO2 Miller**, Alpha Squad. 3 missions. [Team Boards](${SITE})`, flags: 64 })
    // In a DM Discord sends the user on its own.
    expect((await ask({ user: { id: PAIRED } })).data.content).toContain('PO2 Miller')
    // Someone not paired learns nothing of anyone else.
    const stranger = (await ask({ member: { user: { id: '300000000000000002' } } })).data.content
    expect(stranger).toMatch(/^The Game Master has not paired your Discord account/)
    expect(stranger).not.toContain('Miller')
  })
})

const fakeCloudflare = (): CfFetch => async (url, init = {}) => {
  const path = url.replace('https://api.cloudflare.com/client/v4', '')
  const reply = (result: unknown) => ({ status: 200, json: async () => ({ success: true, result, errors: [] }) })
  if (path.startsWith('/accounts?')) return reply([{ id: 'acc1', name: 'My account' }])
  if (path === '/accounts/acc1/workers/subdomain') return reply({ subdomain: 'mysub' })
  if (path.startsWith('/accounts/acc1/storage/kv/namespaces')) return init.method === 'POST' ? reply({ id: 'ns1', title: 'x' }) : reply([])
  return reply({})
}

describe('the app’s side of Discord and the scheduled run', () => {
  const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABCDEF-123'
  const APP = '111111111111111111'
  const KEY = 'ab'.repeat(32)
  const BOT = 'MTEx.' + 'b'.repeat(60)
  let h: SiteHarness
  let gh: FakeGitHub
  let kv: MemoryKv
  let id: string
  let calls: { method: string; url: string; auth?: string; body?: string }[]
  let registerStatus: number

  beforeEach(() => {
    h = siteHarness()
    gh = new FakeGitHub()
    kv = new MemoryKv()
    calls = []
    registerStatus = 200
    h.remake({
      cfTokenStore: plainKeyStore(join(h.dir, 'cloudflare', 'token.bin')),
      discordBotStore: plainKeyStore(join(h.dir, 'discord', 'bot.bin')),
      workerSource,
      fetch: gh.fetch,
      cfFetch: fakeCloudflare(),
      inboxFetch: async (url, init = {}) => {
        const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), { INBOX: kv, INBOX_KEY: h.site.setup().inbox!.key }, undefined, noPost)
        return { status: response.status, json: () => response.json() }
      },
      discordFetch: async (url, init) => {
        calls.push({ method: init.method, url, ...(init.headers.Authorization ? { auth: init.headers.Authorization } : {}), ...(init.body ? { body: String(init.body) } : {}) })
        if (init.method === 'GET') return { status: 200, json: async () => ({ channel_id: CHANNEL, guild_id: '800000000000000001' }) }
        if (init.method === 'PUT') return { status: registerStatus, json: async () => ({}) }
        return { status: 204, json: async () => ({}) }
      },
      openSocket: () => {
        throw new Error('no gateway in this test')
      }
    })
    id = h.campaign()
    h.service.setToken(gh.token)
    h.service.setRepo('me/team-boards')
  })
  afterEach(() => h.done())

  const config = () => JSON.parse(kv.data.get('config:receipts')!.value) as Record<string, unknown>

  it('registers the commands on the channel’s server and gives the inbox the key, the codes and the campaigns', async () => {
    const given = { appId: APP, publicKey: KEY, botToken: BOT }
    expect(await h.service.setupCommands({ ...given, appId: 'abc' })).toMatchObject({ ok: false, message: expect.stringContaining('Application ID') })
    expect(await h.service.setupCommands({ ...given, publicKey: 'xyz' })).toMatchObject({ ok: false, message: expect.stringContaining('Public Key') })
    expect(await h.service.setupCommands(given)).toEqual({ ok: false, message: expect.stringContaining('Set up the inbox first') })
    expect(h.service.setCloudflareToken('cf-token-0000000000000000000000000000')).toMatchObject({ ok: true })
    expect(await h.service.setupInbox()).toMatchObject({ ok: true, message: expect.stringContaining('https://rwbm-') })
    await h.service.issue(MILLER)
    expect(await h.service.setupCommands({ ...given, botToken: '' })).toEqual({ ok: false, message: expect.stringContaining('Paste the bot token') })
    expect(await h.service.setupCommands(given)).toEqual({ ok: false, message: expect.stringContaining('Save the channel’s webhook first') })
    expect(await h.service.setWebhook(HOOK)).toMatchObject({ ok: true })
    registerStatus = 403
    expect(await h.service.setupCommands(given)).toMatchObject({ ok: false, message: expect.stringContaining('install link') })
    registerStatus = 200
    // The bot token was kept from the last try: it need not be pasted again.
    const done = await h.service.setupCommands({ ...given, botToken: '' })
    expect(done).toMatchObject({
      ok: true,
      message: expect.stringContaining('/interactions'),
      view: { discord: { commands: { appId: APP, endpoint: expect.stringMatching(/workers\.dev\/interactions$/), install: expect.stringContaining(`client_id=${APP}`) }, hasBotToken: true } }
    })
    const put = calls.filter((c) => c.method === 'PUT').at(-1)!
    expect(put).toMatchObject({ url: `https://discord.com/api/v10/applications/${APP}/guilds/800000000000000001/commands`, auth: `Bot ${BOT}` })
    expect((JSON.parse(put.body!) as { name: string }[]).map((c) => c.name)).toEqual(['board', 'status', 'spotrep', 'me'])
    // The inbox knows the key, the site, the campaigns shown, who holds a code (name and team, never a signing key) and
    // the channel for receipts.
    const key = h.site.shown().find((c) => c.id === id)!.key
    expect(config()).toMatchObject({ discordKey: KEY, site: SITE, campaigns: { [key]: 'Game Warden' }, hook: HOOK })
    expect(Object.values(config().lookups as object)).toEqual([{ name: 'Miller', team: 'Alpha Squad', as: { [key]: 'PO2 Miller' } }])
    const codes = JSON.parse(h.store.get('site:codes')!) as { keys: { lookup: string; signKey: string } }[]
    expect(Object.keys(config().lookups as object)).toEqual([codes[0]!.keys.lookup])
    expect(JSON.stringify(config())).not.toContain(codes[0]!.keys.signKey)
    // A Publish tells the inbox when, for /status.
    expect(config().publishedAt).toBeUndefined()
    expect(await h.service.publish()).toMatchObject({ ok: true })
    expect(config().publishedAt).toMatch(/^20\d\d-/)
    // Revoking a code tells the inbox at once.
    await h.service.revoke(MILLER)
    expect(config().lookups).toEqual({})
    // The bot token is the app's, never in the campaign file or the app's store.
    const settings = h.campaigns.withDb(id, (db) => (db.prepare('SELECT value FROM setting').all() as { value: string }[]).map((r) => r.value).join(' '))
    expect(settings).not.toContain(BOT)
    expect(h.store.get('site:setup')).not.toContain(BOT)
  })

  it('publishes in one go on a scheduled run, without waiting for changes to settle', async () => {
    await h.service.publish()
    expect(await h.service.scheduledRun(new Date(Date.now() + 10 * 60_000))).toBe(false)
    h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Jones', rank: 'PO3', team: 1, status: 'active' } }, { actor: 'human' })
    // Too soon after the last Publish: left for the next run.
    expect(await h.service.scheduledRun(new Date(Date.now() + 60_000))).toBe(false)
    expect(await h.service.scheduledRun(new Date(Date.now() + 10 * 60_000))).toBe(true)
    expect(h.service.view().lastPublish).toMatchObject({ ok: true, automatic: true, version: 2 })
  })
})

describe('the Windows scheduled task', () => {
  const fake = () => {
    const ran: string[][] = []
    let exists = false
    const run: Run = async (file, args) => {
      ran.push([file, ...args])
      if (args[0] === '/Query') return { code: exists ? 0 : 1, stdout: '', stderr: '' }
      if (args[0] === '/Create') exists = true
      if (args[0] === '/Delete') exists = false
      return { code: 0, stdout: '', stderr: '' }
    }
    return { ran, run }
  }

  it('is made for the signed-in user only, runs the app with --scheduled, and is removed when turned off', async () => {
    const { ran, run } = fake()
    const scheduler = new TaskScheduler({ exe: 'C:\\Program Files\\Electron\\electron.exe', args: ['C:\\My Mods\\RWBM'] }, run, 'win32')
    expect(await scheduler.isOn()).toBe(false)
    expect(await scheduler.set(true)).toMatchObject({ ok: true, on: true })
    expect(ran.find((r) => r[1] === '/Create')).toEqual(['schtasks', '/Create', '/F', '/SC', 'HOURLY', '/TN', TASK_NAME, '/TR', '"C:\\Program Files\\Electron\\electron.exe" "C:\\My Mods\\RWBM" --scheduled'])
    // No other user, and no password.
    expect(ran.flat()).not.toContain('/RU')
    expect(ran.flat()).not.toContain('/RP')
    expect(await scheduler.isOn()).toBe(true)
    expect(await scheduler.set(false)).toMatchObject({ ok: true, on: false })
    expect(await scheduler.isOn()).toBe(false)
  })

  it('refuses a path too long for Task Scheduler, and is Windows only', async () => {
    const { ran, run } = fake()
    expect(await new TaskScheduler({ exe: `C:\\${'x'.repeat(300)}\\app.exe`, args: [] }, run, 'win32').set(true)).toEqual({ ok: false, message: expect.stringContaining('too long') })
    expect(await new TaskScheduler({ exe: 'app', args: [] }, run, 'linux').set(true)).toEqual({ ok: false, message: 'The scheduled run is for Windows only.' })
    expect(ran.filter((r) => r[1] === '/Create')).toEqual([])
  })
})
