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
import { TASK_NAME, TaskScheduler, type Run } from '../src/main/schedule'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { FakeGitHub } from './fakeGitHub'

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
const ALPHA = '900000000000000001'
const BRAVO = '900000000000000002'

describe('slash commands, answered by the inbox', () => {
  let keys: CryptoKeyPair
  let publicKey: string
  let kv: MemoryKv
  const env = () => ({ INBOX: kv, INBOX_KEY: 'secret-key' })
  const call = (path: string, body: string, headers: Record<string, string> = {}) => worker.fetch(new Request(`https://rwbm-x.me.workers.dev${path}`, { method: 'POST', body, headers }), env())
  // A request as Discord sends it: Ed25519 over the timestamp and the raw body.
  const discord = async (interaction: object, tamper = false) => {
    const body = JSON.stringify(interaction)
    const timestamp = '1764000000'
    const sig = hex(await crypto.subtle.sign('Ed25519', keys.privateKey, new TextEncoder().encode(timestamp + body)))
    return call('/interactions', tamper ? body.replace('}', ',"x":1}') : body, { 'X-Signature-Ed25519': sig, 'X-Signature-Timestamp': timestamp })
  }
  const command = async (name: string, channel: string) => ((await (await discord({ type: 2, data: { name }, channel_id: channel })).json()) as { type: number; data: { content: string; flags: number } })

  beforeEach(async () => {
    kv = new MemoryKv()
    keys = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair
    publicKey = hex(await crypto.subtle.exportKey('raw', keys.publicKey))
  })

  it('refuses anything Discord did not sign, and answers its PING', async () => {
    // Before the app gives it the key, nothing is accepted.
    expect((await discord({ type: 1 })).status).toBe(401)
    await call('/config', JSON.stringify({ receipts: {}, discordKey: publicKey }), { Authorization: 'Bearer secret-key' })
    expect(await (await discord({ type: 1 })).json()).toEqual({ type: 1 })
    expect((await discord({ type: 1 }, true)).status).toBe(401)
    expect((await call('/interactions', JSON.stringify({ type: 1 }))).status).toBe(401)
    // The key can only be given with the inbox key.
    expect((await call('/config', JSON.stringify({ discordKey: '0'.repeat(64) }))).status).toBe(401)
  })

  it('tells each team its own business only, privately', async () => {
    await call(
      '/config',
      JSON.stringify({ receipts: {}, discordKey: publicKey, lookups: { L1: 'Alpha Squad', L2: 'Bravo Squad' }, channels: { [ALPHA]: 'Alpha Squad', [BRAVO]: 'Bravo Squad' }, site: 'https://me.github.io/team-boards/', publishedAt: '2026-11-24T18:30:00.000Z' }),
      { Authorization: 'Bearer secret-key' }
    )
    for (const lookup of ['L1', 'L1', 'L2']) await call('/submit', JSON.stringify({ id: crypto.randomUUID(), sig: 's', kind: 'spot', lookup, payload: { activity: 'SECRET' } }))
    const alpha = await command('status', ALPHA)
    expect(alpha).toEqual({ type: 4, data: { content: `Alpha Squad: 2 reports waiting for the Game Master's app to take in. The boards were last published <t:${Date.parse('2026-11-24T18:30:00.000Z') / 1000}:R>.`, flags: 64, allowed_mentions: { parse: [] } } })
    expect((await command('status', BRAVO)).data.content).toMatch(/^Bravo Squad: 1 report waiting/)
    // A channel that is no team's learns no team's numbers.
    expect((await command('status', '900000000000000099')).data.content).toBe("Ask in your team's channel. [Team Boards](https://me.github.io/team-boards/)")
    expect((await command('board', ALPHA)).data.content).toBe("Open [Alpha Squad's board](https://me.github.io/team-boards/) and sign in with your own code.")
    expect((await command('spotrep', BRAVO)).data.content).toContain('[Send a spot report](https://me.github.io/team-boards/#spot)')
    for (const name of ['status', 'board', 'spotrep']) expect(JSON.stringify(await command(name, ALPHA))).not.toContain('SECRET')
  })

  it('answers /me with the asker’s own line only, privately', async () => {
    const MILLER = '300000000000000001'
    await call('/config', JSON.stringify({ receipts: {}, discordKey: publicKey, site: 'https://me.github.io/team-boards/', me: { [MILLER]: '**PO2 Miller**, Alpha Squad. 3 missions.', 'not-an-id': 'dropped' } }), { Authorization: 'Bearer secret-key' })
    const ask = async (user: object) => ((await (await discord({ type: 2, data: { name: 'me' }, channel_id: ALPHA, ...user })).json()) as { data: { content: string; flags: number } })
    const own = await ask({ member: { user: { id: MILLER } } })
    expect(own.data).toMatchObject({ content: '**PO2 Miller**, Alpha Squad. 3 missions. [Your page](https://me.github.io/team-boards/#people)', flags: 64 })
    // In a DM Discord sends the user on its own.
    expect((await ask({ user: { id: MILLER } })).data.content).toContain('PO2 Miller')
    // Someone not paired learns nothing of anyone else.
    expect((await ask({ member: { user: { id: '300000000000000002' } } })).data.content).toMatch(/^The Game Master has not paired your Discord account/)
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
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let service: PlayerAccessService
  let gh: FakeGitHub
  let kv: MemoryKv
  let id: string
  let calls: { method: string; url: string; auth?: string; body?: string }[]
  let registerStatus: number

  const store = (file: string) => new KeyStore(join(dir, file), { isAvailable: () => true, encrypt: (plain) => Buffer.from(plain), decrypt: (b) => b.toString() })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-commands-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    const missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    gh = new FakeGitHub()
    kv = new MemoryKv()
    calls = []
    registerStatus = 200
    const webDir = join(dir, 'web')
    mkdirSync(webDir)
    writeFileSync(join(webDir, 'index.html'), '<title>Team Board</title>')
    service = new PlayerAccessService(campaigns, maps, missions, () => true, {
      webDir,
      tokenStore: store('gh.bin'),
      cfTokenStore: store('cf.bin'),
      discordBotStore: store('bot.bin'),
      workerSource,
      fetch: gh.fetch,
      cfFetch: fakeCloudflare(),
      inboxFetch: async (url, init = {}) => {
        const key = (JSON.parse(campaigns.withDb(id, (db) => (db.prepare("SELECT value FROM setting WHERE key = 'players:inbox'").get() as { value: string }).value)) as { key: string }).key
        const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), { INBOX: kv, INBOX_KEY: key })
        return { status: response.status, json: () => response.json() }
      },
      discordFetch: async (url, init) => {
        calls.push({ method: init.method, url, ...(init.headers.Authorization ? { auth: init.headers.Authorization } : {}), ...(init.body ? { body: String(init.body) } : {}) })
        if (init.method === 'GET') return { status: 200, json: async () => ({ channel_id: ALPHA, guild_id: '800000000000000001' }) }
        if (init.method === 'PUT') return { status: registerStatus, json: async () => ({}) }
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

  it('registers the commands on the team’s server and gives the inbox the key and the channels', async () => {
    expect(await service.setupCommands(id, { appId: APP, publicKey: KEY, botToken: BOT })).toEqual({ ok: false, message: expect.stringContaining('Set up the inbox first') })
    service.setCloudflareToken(id, 'cf-token-0000000000000000000000000000')
    await service.setupInbox(id)
    await service.issue(id, 1)
    expect(await service.setupCommands(id, { appId: APP, publicKey: KEY, botToken: BOT })).toEqual({ ok: false, message: expect.stringContaining('Save a team’s webhook first') })
    await service.setWebhook(id, 1, HOOK)
    expect(await service.setupCommands(id, { appId: 'abc', publicKey: KEY, botToken: BOT })).toMatchObject({ ok: false, message: expect.stringContaining('Application ID') })
    expect(await service.setupCommands(id, { appId: APP, publicKey: 'xyz', botToken: BOT })).toMatchObject({ ok: false, message: expect.stringContaining('Public Key') })
    registerStatus = 403
    expect(await service.setupCommands(id, { appId: APP, publicKey: KEY, botToken: BOT })).toMatchObject({ ok: false, message: expect.stringContaining('install link') })
    registerStatus = 200
    // The bot token was kept from the last try: it need not be pasted again.
    const done = await service.setupCommands(id, { appId: APP, publicKey: KEY, botToken: '' })
    expect(done).toMatchObject({ ok: true, message: expect.stringContaining('/interactions'), view: { discord: { commands: { appId: APP, endpoint: expect.stringMatching(/workers\.dev\/interactions$/), install: expect.stringContaining(`client_id=${APP}`) }, hasBotToken: true } } })
    const put = calls.filter((c) => c.method === 'PUT').at(-1)!
    expect(put).toMatchObject({ url: `https://discord.com/api/v10/applications/${APP}/guilds/800000000000000001/commands`, auth: `Bot ${BOT}` })
    expect((JSON.parse(put.body!) as { name: string }[]).map((c) => c.name)).toEqual(['board', 'status', 'spotrep', 'me'])
    const config = JSON.parse(kv.data.get('config:receipts')!.value) as Record<string, unknown>
    expect(config).toMatchObject({ discordKey: KEY, channels: { [ALPHA]: 'Alpha Squad' }, site: 'https://me.github.io/team-boards/' })
    expect(Object.values(config.lookups as object)).toEqual(['Alpha Squad'])
    // A Publish tells the inbox when, for /status.
    await service.publish(id)
    expect((JSON.parse(kv.data.get('config:receipts')!.value) as { publishedAt?: string }).publishedAt).toMatch(/^20\d\d-/)
    // The bot token is the app's, never in the campaign file.
    const settings = campaigns.withDb(id, (db) => (db.prepare('SELECT value FROM setting').all() as { value: string }[]).map((r) => r.value).join(' '))
    expect(settings).not.toContain(BOT)
  })

  it('publishes in one go on a scheduled run, without waiting for changes to settle', async () => {
    await service.publish(id)
    expect(await service.scheduledRun(new Date(Date.now() + 10 * 60_000))).toEqual([])
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Jones', rank: 'PO3', team: 1, status: 'active' } }, { actor: 'human' })
    // Too soon after the last Publish: left for the next run.
    expect(await service.scheduledRun(new Date(Date.now() + 60_000))).toEqual([])
    expect(await service.scheduledRun(new Date(Date.now() + 10 * 60_000))).toEqual([id])
    expect(service.view(id)!.lastPublish).toMatchObject({ ok: true, automatic: true, version: 2 })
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
