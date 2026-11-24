import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker, { type InboxEnv, type InboxKv } from '../worker/index.js'
import workerSource from '../worker/index.js?raw'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import { KeyStore } from '../src/main/ai/keyStore'
import { AiService } from '../src/main/aiService'
import { CloudflareWorkers, type CfFetch } from '../src/main/cloudflare'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { PlayerAccessService } from '../src/main/playerAccess'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { TocMapStore } from '../src/main/storage/tocMapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { DEFAULT_AUTONOMY } from '../src/shared/autonomy'
import { deriveKeys, newSalt, openSite, signSubmission, verifySubmission } from '../src/shared/boardCrypto'
import { cleanSpot, gridIn, spotText } from '../src/shared/spotReport'
import { FakeGitHub } from './fakeGitHub'

const ROUNDS = 1000

// Workers KV in memory.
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

const SPOT = { size: '6 men', activity: 'carrying loads east', location: 'grid 0452 0873', unit: 'black pyjamas', time: '0600', equipment: 'AKs, one RPD' }

describe('a spot report', () => {
  it('needs something seen, takes the grid from the location, and reads in SALUTE order', () => {
    expect(cleanSpot({ location: '0452 0873' }, ['m'])).toEqual({ problem: expect.stringContaining('at least what you saw') })
    expect(cleanSpot({ activity: 'x'.repeat(301) }, ['m'])).toEqual({ problem: expect.stringContaining('too long') })
    const clean = cleanSpot(SPOT, ['rtbf_tien_giang'])
    expect(clean).toEqual({ value: { ...SPOT, grid: '04520873', map: 'rtbf_tien_giang' } })
    if ('problem' in clean) throw new Error()
    expect(spotText(clean.value)).toBe('S: 6 men. A: carrying loads east. L: grid 0452 0873. U: black pyjamas. T: 0600. E: AKs, one RPD.')
    expect(gridIn('near the bend, GR 1250-0450')).toBe('12500450')
    expect(gridIn('near the bend')).toBe('')
    // With several maps, the map must be one of them.
    expect(cleanSpot({ ...SPOT, map: 'altis' }, ['a', 'b'])).toMatchObject({ value: { map: '' } })
  })
})

describe('signing what a player sends', () => {
  it('is checked with the same code’s key, and fails if anything was changed', async () => {
    const salt = newSalt()
    const mine = await deriveKeys('AAAA-AAAA-AAA1', salt, ROUNDS)
    const theirs = await deriveKeys('BBBB-BBBB-BBB1', salt, ROUNDS)
    const signed = await signSubmission(mine, { kind: 'spot', boardVersion: 3, sentAt: '2026-11-24T10:00:00Z', payload: SPOT })
    expect(signed).toMatchObject({ lookup: mine.lookup, kind: 'spot', boardVersion: 3 })
    expect(await verifySubmission(mine.signKey, JSON.parse(JSON.stringify(signed)))).toEqual(signed)
    expect(await verifySubmission(theirs.signKey, signed)).toBeUndefined()
    expect(await verifySubmission(mine.signKey, { ...signed, payload: { ...SPOT, size: '600 men' } })).toBeUndefined()
    expect(await verifySubmission(mine.signKey, { ...signed, sig: 'AAAA' })).toBeUndefined()
    expect(await verifySubmission(mine.signKey, 'junk')).toBeUndefined()
  })
})

describe('the inbox Worker', () => {
  const env = (): InboxEnv => ({ INBOX: new MemoryKv(), INBOX_KEY: 'secret-key', ALLOW_ORIGIN: 'https://me.github.io' })
  const call = (e: InboxEnv, method: string, path: string, body?: string, key?: string) =>
    worker.fetch(new Request(`https://rwbm-x.me.workers.dev${path}`, { method, ...(body !== undefined ? { body } : {}), headers: key ? { Authorization: `Bearer ${key}` } : {} }), e)

  it('keeps a report until the app collects it with the key, then deletes it', async () => {
    const e = env()
    const posted = await call(e, 'POST', '/submit', JSON.stringify({ id: 'm1', sig: 's', payload: {} }))
    expect(posted.status).toBe(200)
    expect(posted.headers.get('Access-Control-Allow-Origin')).toBe('https://me.github.io')
    expect((await call(e, 'GET', '/inbox')).status).toBe(401)
    expect((await call(e, 'GET', '/inbox', undefined, 'wrong-key')).status).toBe(401)
    const inbox = (await (await call(e, 'GET', '/inbox', undefined, 'secret-key')).json()) as { messages: { key: string; text: string }[]; more: boolean }
    expect(inbox.messages).toHaveLength(1)
    expect(JSON.parse(inbox.messages[0]!.text)).toMatchObject({ id: 'm1' })
    expect((await call(e, 'POST', '/ack', JSON.stringify({ keys: [inbox.messages[0]!.key] }))).status).toBe(401)
    expect((await call(e, 'POST', '/ack', JSON.stringify({ keys: [inbox.messages[0]!.key] }), 'secret-key')).status).toBe(200)
    expect((e.INBOX as MemoryKv).data.size).toBe(0)
  })

  it('refuses what is not a report, or too long, and answers the browser’s preflight', async () => {
    const e = env()
    expect((await call(e, 'POST', '/submit', 'hello')).status).toBe(400)
    expect((await call(e, 'POST', '/submit', JSON.stringify({ id: 'x' }))).status).toBe(400)
    expect((await call(e, 'POST', '/submit', JSON.stringify({ id: 'x', sig: 'y', pad: 'z'.repeat(17000) }))).status).toBe(413)
    expect((await call(e, 'OPTIONS', '/submit')).status).toBe(204)
    expect((await call(e, 'GET', '/elsewhere')).status).toBe(404)
    expect((e.INBOX as MemoryKv).data.size).toBe(0)
  })
})

// Cloudflare's API in memory, enough to deploy the inbox.
class FakeCloudflare {
  readonly requests: { method: string; path: string; body?: string | FormData }[] = []
  subdomain: string | undefined = 'mysub'
  readonly namespaces: { id: string; title: string }[] = []
  readonly scripts = new Map<string, { metadata: Record<string, unknown>; source: string }>()
  enabled = new Set<string>()
  constructor(readonly token = 'cf-token-0123456789abcdefghijklmnopqrstuv') {}

  readonly fetch: CfFetch = async (url, init = {}) => {
    const method = init.method ?? 'GET'
    const path = url.replace('https://api.cloudflare.com/client/v4', '')
    this.requests.push({ method, path, ...(init.body !== undefined ? { body: init.body } : {}) })
    const reply = (status: number, result: unknown, errors: { message: string }[] = []) => ({ status, json: async () => ({ success: status < 300, result, errors }) })
    if (init.headers?.Authorization !== `Bearer ${this.token}`) return reply(403, null, [{ message: 'Authentication error' }])
    if (path === '/accounts?per_page=50') return reply(200, [{ id: 'acc1', name: 'My account' }])
    if (path === '/accounts/acc1/workers/subdomain') return this.subdomain ? reply(200, { subdomain: this.subdomain }) : reply(404, null, [{ message: 'No subdomain' }])
    if (path.startsWith('/accounts/acc1/storage/kv/namespaces') && method === 'GET') return reply(200, this.namespaces)
    if (path === '/accounts/acc1/storage/kv/namespaces' && method === 'POST') {
      const ns = { id: `ns${this.namespaces.length + 1}`, title: JSON.parse(String(init.body)).title as string }
      this.namespaces.push(ns)
      return reply(200, ns)
    }
    const script = path.match(/^\/accounts\/acc1\/workers\/scripts\/([a-z0-9-]+)(\/subdomain)?$/)
    if (script && method === 'PUT' && init.body instanceof FormData) {
      const metadata = JSON.parse(await (init.body.get('metadata') as Blob).text()) as Record<string, unknown>
      const source = await (init.body.get('index.js') as Blob).text()
      this.scripts.set(script[1]!, { metadata, source })
      return reply(200, { id: script[1] })
    }
    if (script?.[2] && method === 'POST') {
      this.enabled.add(script[1]!)
      return reply(200, { enabled: true })
    }
    return reply(404, null, [{ message: `No fake for ${method} ${path}` }])
  }
}

describe('putting the inbox up on Cloudflare', () => {
  it('uploads the Worker with its store, key and the boards’ site, and switches on its address', async () => {
    const cf = new FakeCloudflare()
    const result = await new CloudflareWorkers(cf.token, cf.fetch).deploy({ script: 'rwbm-abc', source: workerSource, origin: 'https://me.github.io', key: 'k1' })
    expect(result).toEqual({ ok: true, accountName: 'My account', inbox: { url: 'https://rwbm-abc.mysub.workers.dev', key: 'k1', account: 'acc1', script: 'rwbm-abc', namespace: 'ns1' } })
    const uploaded = cf.scripts.get('rwbm-abc')!
    expect(uploaded.source).toBe(workerSource)
    expect(uploaded.metadata).toMatchObject({
      main_module: 'index.js',
      bindings: [
        { type: 'kv_namespace', name: 'INBOX', namespace_id: 'ns1' },
        { type: 'secret_text', name: 'INBOX_KEY', text: 'k1' },
        { type: 'plain_text', name: 'ALLOW_ORIGIN', text: 'https://me.github.io' }
      ]
    })
    expect(cf.enabled.has('rwbm-abc')).toBe(true)
    // Again: the same store is kept, so nothing waiting is lost.
    const again = await new CloudflareWorkers(cf.token, cf.fetch).deploy({ script: 'rwbm-abc', source: workerSource, origin: 'https://me.github.io', key: 'k1', ...(result.ok ? { existing: result.inbox } : {}) })
    expect(again).toMatchObject({ ok: true, inbox: { namespace: 'ns1' } })
    expect(cf.namespaces).toHaveLength(1)
  })

  it('says what to do when the account has no workers.dev name or the token is wrong', async () => {
    const cf = new FakeCloudflare()
    cf.subdomain = undefined
    expect(await new CloudflareWorkers(cf.token, cf.fetch).deploy({ script: 's', source: '', origin: 'o', key: 'k' })).toEqual({ ok: false, message: expect.stringContaining('no workers.dev name') })
    const wrong = await new CloudflareWorkers('cf-wrong-token-000000000000000000000000', cf.fetch).deploy({ script: 's', source: '', origin: 'o', key: 'k' })
    expect(wrong).toEqual({ ok: false, message: expect.stringContaining('Edit Cloudflare Workers') })
    expect(JSON.stringify(wrong)).not.toContain('cf-wrong-token')
  })
})

describe('spot reports from the team board', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let ai: AiService
  let service: PlayerAccessService
  let gh: FakeGitHub
  let cf: FakeCloudflare
  let kv: MemoryKv
  let id: string

  const store = (file: string) => new KeyStore(join(dir, file), { isAvailable: () => true, encrypt: (plain) => Buffer.from(plain), decrypt: (b) => b.toString() })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-inbox-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    const missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    ai = new AiService(campaigns, world, missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => ({}) as never, describeError: (e) => (e as Error).message }, maps)
    gh = new FakeGitHub()
    cf = new FakeCloudflare()
    kv = new MemoryKv()
    const webDir = join(dir, 'web')
    mkdirSync(webDir)
    writeFileSync(join(webDir, 'index.html'), '<title>Team Board</title>')
    let inboxKey = ''
    service = new PlayerAccessService(campaigns, maps, missions, () => true, {
      webDir,
      tokenStore: store('gh.bin'),
      cfTokenStore: store('cf.bin'),
      workerSource,
      fetch: gh.fetch,
      cfFetch: cf.fetch,
      // The inbox's address leads to the Worker itself, run here over memory.
      inboxFetch: async (url, init = {}) => {
        if (!inboxKey) inboxKey = (JSON.parse(campaigns.withDb(id, (db) => (db.prepare("SELECT value FROM setting WHERE key = 'players:inbox'").get() as { value: string }).value)) as { key: string }).key
        const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), { INBOX: kv, INBOX_KEY: inboxKey, ALLOW_ORIGIN: 'https://me.github.io' })
        return { status: response.status, json: () => response.json() }
      },
      reports: { take: (cid, change, summary, reason, now) => ai.takePlayerReport(cid, change, summary, reason, now) },
      iterations: ROUNDS
    })
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Alpha Squad', status: 'active' } }, { actor: 'human' })
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', team: 1, status: 'active' } }, { actor: 'human' })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  // Set up as the Game Master would, publish, and sign in on the site as the player.
  async function ready() {
    service.setToken(id, gh.token)
    service.setRepo(id, 'me/team-boards')
    expect(service.setCloudflareToken(id, cf.token)).toMatchObject({ ok: true, cloudflare: { hasToken: true } })
    expect(await service.setupInbox(id)).toMatchObject({ ok: true, view: { inbox: expect.stringMatching(/^https:\/\/rwbm-[a-z0-9]+\.mysub\.workers\.dev$/) } })
    const issued = await service.issue(id, 1)
    if (!issued.ok || !issued.code) throw new Error('no code')
    await service.publish(id)
    const files = gh.files()
    const opened = await openSite(issued.code, async (p) => files[p])
    if (!opened.ok) throw new Error(opened.message)
    return { code: issued.code, board: opened.board, keys: opened.keys }
  }
  const send = async (keys: { lookup: string; signKey: string }, payload: unknown = SPOT, id?: string, kind: 'spot' | 'map' = 'spot') => {
    const signed = await signSubmission(keys, { kind, boardVersion: 1, sentAt: '2026-11-24T10:00:00Z', payload, ...(id ? { id } : {}) })
    await worker.fetch(new Request('https://x.workers.dev/submit', { method: 'POST', body: JSON.stringify(signed) }), { INBOX: kv, INBOX_KEY: 'unused', ALLOW_ORIGIN: '' })
    return signed
  }

  it('the board carries the inbox, and a signed report becomes a spot report held by S-2, written as the player’s', async () => {
    const { board, keys } = await ready()
    expect(board.inbox).toMatch(/workers\.dev$/)
    await send(keys)
    expect(await service.collect(id)).toEqual({ ok: true, message: '1 report taken in. From PO2 Miller (1 report).', taken: 1, held: 0, dropped: 0 })
    const belief = world.state(id)!.knowledge.find((k) => k.values.side === 'blufor')!
    expect(belief.values).toMatchObject({ belief: spotText({ ...SPOT, grid: '04520873', map: 'rtbf_tien_giang' }), status: 'reported', source: 'PO2 Miller (Alpha Squad), from the team board', grid: '04520873' })
    expect(world.events(id).at(-1)).toMatchObject({ actor: 'player', reason: expect.stringContaining('Spot report from PO2 Miller') })
    expect([...kv.data.keys()].filter((k) => k.startsWith('msg:'))).toEqual([])
    // The next board shows it.
    await service.publish(id)
    expect(service.status(id)).toMatchObject({ upToDate: true })
    expect(await service.collect(id)).toMatchObject({ ok: true, message: 'Nothing new in the inbox.' })
  })

  it('drops what is unsigned, signed by a revoked code, sent twice or not a report', async () => {
    const { keys } = await ready()
    const first = await send(keys, SPOT, 'same-id')
    await service.collect(id)
    await send(keys, SPOT, first.id)
    await send(keys, { location: 'nothing seen' })
    await worker.fetch(new Request('https://x.workers.dev/submit', { method: 'POST', body: JSON.stringify({ id: 'forged', sig: 'AAAA', lookup: keys.lookup, kind: 'spot', boardVersion: 1, sentAt: 'x', payload: SPOT }) }), { INBOX: kv, INBOX_KEY: 'unused' })
    expect(await service.collect(id)).toMatchObject({ ok: true, taken: 0, dropped: 3 })
    service.revoke(id, 1)
    await send(keys)
    expect(await service.collect(id)).toMatchObject({ ok: true, taken: 0, dropped: 1 })
    expect(world.state(id)!.knowledge.filter((k) => k.values.side === 'blufor')).toHaveLength(1)
  })

  it('waits under Approvals when the Game Master holds Player reports', async () => {
    const { keys } = await ready()
    expect(ai.setAutonomy(id, { ...DEFAULT_AUTONOMY, playerReports: 'hold' })).toMatchObject({ ok: true })
    await send(keys)
    expect(await service.collect(id)).toMatchObject({ ok: true, taken: 0, held: 1, message: expect.stringContaining('waiting under Approvals') })
    expect(world.state(id)!.knowledge).toHaveLength(0)
    const pending = ai.view(id)!.proposals.find((p) => p.status === 'pending')!
    expect(pending).toMatchObject({ job: 'playerReport', runId: 0, summary: expect.stringContaining('Spot report from PO2 Miller') })
    expect(ai.decide(id, pending.id, true, '')).toMatchObject({ ok: true })
    expect(world.events(id).at(-1)).toMatchObject({ actor: 'player' })
  })

  it('is set up and collected only by the Game Master, after publishing is set up', async () => {
    expect(await service.setupInbox(id)).toEqual({ ok: false, message: expect.stringContaining('Set up publishing to GitHub first') })
    expect(await service.collect(id)).toEqual({ ok: false, message: 'Set up the inbox first.' })
    expect(service.setCloudflareToken(id, 'short')).toEqual({ ok: false, message: 'That does not look like a Cloudflare API token.' })
    // The token is the app's: it is in no campaign file.
    service.setCloudflareToken(id, cf.token)
    const settings = campaigns.withDb(id, (db) => (db.prepare('SELECT value FROM setting').all() as { value: string }[]).map((r) => r.value).join(' '))
    expect(settings).not.toContain(cf.token)
  })

  it('takes notes, grease pencil lines and strings onto the Operations Map, signed with the player’s name', async () => {
    const { code, board, keys } = await ready()
    const map = 'rtbf_tien_giang'
    expect(board.map.sheets.filter((s) => !s.old).map((s) => s.id)).toEqual(['standing'])
    await send(keys, { op: 'pin', map, pos: [4520, 8730], paper: 'pink', title: 'Fresh tracks', body: 'Heading east', author: 'Someone else' }, undefined, 'map')
    // Each line in its own colour, and the form a page from before sends: one pen for all its lines.
    await send(keys, { op: 'lines', map, sheet: 'standing', strokes: [{ pen: 'red', points: [[100, 100], [200, 200]] }, { pen: 'blue', points: [[300, 300], [400, 300], [500, 350]] }] }, undefined, 'map')
    await send(keys, { op: 'lines', map, sheet: 'standing', pen: 'green', lines: [[[600, 600], [700, 700]]] }, undefined, 'map')
    await send(keys, { op: 'string', map, points: [[0, 0], [1000, 0]] }, undefined, 'map')
    // An overlay the player's board does not show, a note with no title, a point off the map, an unknown kind.
    await send(keys, { op: 'lines', map, sheet: 'm99', pen: 'red', lines: [[[1, 1], [2, 2]]] }, undefined, 'map')
    await send(keys, { op: 'pin', map, pos: [1, 1], paper: 'pink', title: '  ', body: '' }, undefined, 'map')
    await send(keys, { op: 'string', map, points: [[0, 0], [999999, 0]] }, undefined, 'map')
    await send(keys, { op: 'erase', map }, undefined, 'map')
    expect(await service.collect(id)).toEqual({ ok: true, message: '4 marks put on the Operations Map, 4 dropped (unsigned, repeated or not readable). From PO2 Miller (4 marks).', taken: 4, held: 0, dropped: 4 })
    const toc = new TocMapStore(campaigns)
    expect(toc.pins(id)).toEqual([expect.objectContaining({ map, pos: [4520, 8730], paper: 'pink', title: 'Fresh tracks', body: 'Heading east', author: 'PO2 Miller', by: 'player' })])
    expect(toc.strokes(id).map((s) => [s.sheet, s.pen, s.points.length])).toEqual([['standing', 'red', 2], ['standing', 'blue', 3], ['standing', 'green', 2]])
    expect(toc.strings(id).map((s) => s.points)).toEqual([[[0, 0], [1000, 0]]])
    // They are on the next board.
    await service.publish(id)
    const files = gh.files()
    const opened = await openSite(code, async (p) => files[p])
    if (!opened.ok) throw new Error(opened.message)
    expect(opened.board.map.notes.some((n) => n.title === 'Fresh tracks')).toBe(true)
    expect(opened.board.map.strokes).toHaveLength(3)
    expect(opened.board.map.strings).toHaveLength(1)
  })
})
