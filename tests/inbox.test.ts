import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker, { type InboxEnv } from '../worker/index.js'
import workerSource from '../worker/index.js?raw'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import { AiService } from '../src/main/aiService'
import { CloudflareWorkers, type CfFetch } from '../src/main/cloudflare'
import { TocMapStore } from '../src/main/storage/tocMapStore'
import { DEFAULT_AUTONOMY } from '../src/shared/autonomy'
import { deriveKeys, newSalt, signSubmission, verifySubmission, type SignInKeys } from '../src/shared/boardCrypto'
import { cleanSpot, gridIn, spotText } from '../src/shared/spotReport'
import { CF_TOKEN, DUNN, inboxRig, MemoryKv, MILLER, ROUNDS, RUIZ, type InboxRig } from './siteHarness'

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
  it('is checked with the same code’s key, and fails if anything was changed, the campaign and team included', async () => {
    const salt = newSalt()
    const mine = await deriveKeys('AAAA-AAAA-AAA1', salt, ROUNDS)
    const theirs = await deriveKeys('BBBB-BBBB-BBB1', salt, ROUNDS)
    const signed = await signSubmission(mine, { kind: 'spot', campaign: 'abc123', team: 1, boardVersion: 3, sentAt: '2026-11-24T10:00:00Z', payload: SPOT })
    expect(signed).toMatchObject({ lookup: mine.lookup, kind: 'spot', campaign: 'abc123', team: 1, boardVersion: 3 })
    expect(await verifySubmission(mine.signKey, JSON.parse(JSON.stringify(signed)))).toEqual(signed)
    expect(await verifySubmission(theirs.signKey, signed)).toBeUndefined()
    expect(await verifySubmission(mine.signKey, { ...signed, payload: { ...SPOT, size: '600 men' } })).toBeUndefined()
    expect(await verifySubmission(mine.signKey, { ...signed, campaign: 'xyz789' })).toBeUndefined()
    expect(await verifySubmission(mine.signKey, { ...signed, team: 2 })).toBeUndefined()
    expect(await verifySubmission(mine.signKey, { ...signed, kind: 'map' })).toBeUndefined()
    expect(await verifySubmission(mine.signKey, { ...signed, sig: 'AAAA' })).toBeUndefined()
    // A message without its campaign or team is not one.
    const { campaign: _c, ...noCampaign } = signed
    const { team: _t, ...noTeam } = signed
    expect(await verifySubmission(mine.signKey, noCampaign)).toBeUndefined()
    expect(await verifySubmission(mine.signKey, noTeam)).toBeUndefined()
    expect(await verifySubmission(mine.signKey, 'junk')).toBeUndefined()
  })
})

describe('the inbox Worker', () => {
  const env = (): InboxEnv => ({ INBOX: new MemoryKv(), INBOX_KEY: 'secret-key', ALLOW_ORIGIN: 'https://me.github.io' })
  const call = (e: InboxEnv, method: string, path: string, body?: string, key?: string, post?: Parameters<typeof worker.fetch>[3]) =>
    worker.fetch(new Request(`https://rwbm-x.me.workers.dev${path}`, { method, ...(body !== undefined ? { body } : {}), headers: key ? { Authorization: `Bearer ${key}` } : {} }), e, undefined, post)
  const configure = (e: InboxEnv, config: object) => call(e, 'POST', '/config', JSON.stringify({ lookups: {}, campaigns: {}, me: {}, ...config }), 'secret-key')

  it('refuses a report whose code the app has not told it of, before keeping anything, and says whose a code is', async () => {
    const e = env()
    const refused = await call(e, 'POST', '/submit', JSON.stringify({ id: 'm1', sig: 's', lookup: 'L1', payload: {} }))
    expect(refused.status).toBe(403)
    expect(refused.headers.get('Access-Control-Allow-Origin')).toBe('https://me.github.io')
    expect(await refused.json()).toMatchObject({ ok: false, message: expect.stringContaining('not known') })
    expect((e.INBOX as MemoryKv).messages()).toEqual([])
    expect(await (await call(e, 'GET', '/known?lookup=L1')).json()).toEqual({ ok: false })
    // Only the app sets who is known.
    expect((await call(e, 'POST', '/config', JSON.stringify({ lookups: { L1: { name: 'PO2 Miller' } } }))).status).toBe(401)
    expect((await call(e, 'POST', '/config', JSON.stringify({ lookups: { L1: { name: 'PO2 Miller' } } }), 'wrong-key')).status).toBe(401)
    const configured = await configure(e, { lookups: { L1: { name: 'PO2 Miller', team: 'Alpha Squad' }, L2: { name: 'Dunn' } } })
    expect(await configured.json()).toEqual({ ok: true, codes: 2 })
    expect(await (await call(e, 'GET', '/known?lookup=L1')).json()).toEqual({ ok: true, name: 'PO2 Miller', team: 'Alpha Squad' })
    expect(await (await call(e, 'GET', '/known?lookup=L2')).json()).toEqual({ ok: true, name: 'Dunn' })
    expect(await (await call(e, 'GET', '/known?lookup=L3')).json()).toEqual({ ok: false })
    expect(await (await call(e, 'GET', '/known')).json()).toEqual({ ok: false })
    expect((await call(e, 'POST', '/submit', JSON.stringify({ id: 'm1', sig: 's', lookup: 'L1', payload: {} }))).status).toBe(200)
    expect((await call(e, 'POST', '/submit', JSON.stringify({ id: 'm2', sig: 's', lookup: 'L3', payload: {} }))).status).toBe(403)
    expect((e.INBOX as MemoryKv).messages()).toHaveLength(1)
    // A code revoked: the app tells it again without that lookup.
    await configure(e, { lookups: { L2: { name: 'Dunn' } } })
    expect((await call(e, 'POST', '/submit', JSON.stringify({ id: 'm3', sig: 's', lookup: 'L1', payload: {} }))).status).toBe(403)
    expect(await (await call(e, 'GET', '/known?lookup=L1')).json()).toEqual({ ok: false })
  })

  it('never takes a name every object is born with for a code, a campaign or a player', async () => {
    const posts: string[] = []
    const post = async (_url: string, init: { body?: unknown }) => {
      posts.push(String(init.body))
      return new Response('{}')
    }
    const names = [...Object.getOwnPropertyNames(Object.prototype), 'prototype']
    const mark = { op: 'pin', map: 'rtbf_tien_giang', pos: [100, 100], title: 'Forged', body: '' }
    const hook = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz'
    const e = env()
    await configure(e, { hook, campaigns: { abc123: 'Delta' }, lookups: { L1: { name: 'PO2 Miller' } } })
    for (const lookup of names) {
      expect(await (await call(e, 'GET', `/known?lookup=${lookup}`)).json(), lookup).toEqual({ ok: false })
      for (const kind of ['spot', 'map', 'debrief'])
        expect((await call(e, 'POST', '/submit', JSON.stringify({ id: 'x', sig: 's', lookup, kind, campaign: 'abc123', team: 1, payload: mark }), undefined, post as never)).status, lookup).toBe(403)
    }
    expect((e.INBOX as MemoryKv).messages()).toEqual([])
    expect(posts).toEqual([])
    expect(await (await call(e, 'GET', '/live?campaign=abc123')).json()).toEqual({ ok: true, marks: [] })
    // A known code still works, but a campaign by such a name is not one that is shown.
    expect((await call(e, 'POST', '/submit', JSON.stringify({ id: 'y', sig: 's', lookup: 'L1', kind: 'map', campaign: 'constructor', team: 1, payload: mark }), undefined, post as never)).status).toBe(200)
    expect(await (await call(e, 'GET', '/live?campaign=constructor')).json()).toEqual({ ok: true, marks: [] })
    expect((await call(e, 'POST', '/submit', JSON.stringify({ id: 'z', sig: 's', lookup: 'L1', kind: 'map', campaign: 'abc123', team: 1, payload: mark }), undefined, post as never)).status).toBe(200)
    expect(await (await call(e, 'GET', '/live?campaign=abc123')).json()).toMatchObject({ marks: [{ name: 'PO2 Miller' }] })
  })

  it('keeps a report until the app collects it with the key, then deletes it', async () => {
    const e = env()
    await configure(e, { lookups: { L1: { name: 'PO2 Miller' } } })
    const posted = await call(e, 'POST', '/submit', JSON.stringify({ id: 'm1', sig: 's', lookup: 'L1', payload: {} }))
    expect(posted.status).toBe(200)
    expect(posted.headers.get('Access-Control-Allow-Origin')).toBe('https://me.github.io')
    expect((await call(e, 'GET', '/inbox')).status).toBe(401)
    expect((await call(e, 'GET', '/inbox', undefined, 'wrong-key')).status).toBe(401)
    const inbox = (await (await call(e, 'GET', '/inbox', undefined, 'secret-key')).json()) as { messages: { key: string; text: string }[]; more: boolean }
    expect(inbox.messages).toHaveLength(1)
    expect(JSON.parse(inbox.messages[0]!.text)).toMatchObject({ id: 'm1' })
    expect((await call(e, 'POST', '/ack', JSON.stringify({ keys: [inbox.messages[0]!.key] }))).status).toBe(401)
    expect((await call(e, 'POST', '/ack', JSON.stringify({ keys: [inbox.messages[0]!.key] }), 'secret-key')).status).toBe(200)
    expect((e.INBOX as MemoryKv).messages()).toEqual([])
  })

  it('refuses what is not a report, or too long, and answers the browser’s preflight', async () => {
    const e = env()
    await configure(e, { lookups: { L1: { name: 'PO2 Miller' } } })
    expect((await call(e, 'POST', '/submit', 'hello')).status).toBe(400)
    expect((await call(e, 'POST', '/submit', JSON.stringify({ id: 'x', lookup: 'L1' }))).status).toBe(400)
    expect((await call(e, 'POST', '/submit', JSON.stringify({ id: 'x', sig: 'y', lookup: 'L1', pad: 'z'.repeat(17000) }))).status).toBe(413)
    expect((await call(e, 'OPTIONS', '/submit')).status).toBe(204)
    expect((await call(e, 'GET', '/elsewhere')).status).toBe(404)
    expect((e.INBOX as MemoryKv).messages()).toEqual([])
  })

  it('posts a receipt naming the kind, the sender, their team and the campaign, never what was sent', async () => {
    const e = env()
    const hook = 'https://discord.com/api/webhooks/123/abc_DEF'
    await configure(e, { lookups: { R1: { name: 'PO2 Miller', team: 'Alpha Squad' }, R2: { name: 'Dunn' } }, hook, campaigns: { gw1: 'Game Warden' } })
    const posts: { url: string; content: string }[] = []
    const post = async (url: string, init: { body: string }) => {
      posts.push({ url, content: (JSON.parse(init.body) as { content: string }).content })
      return {}
    }
    await call(e, 'POST', '/submit', JSON.stringify({ id: 'm1', sig: 's', lookup: 'R1', kind: 'spot', campaign: 'gw1', payload: { size: 'SECRET SIZE' } }), undefined, post)
    await call(e, 'POST', '/submit', JSON.stringify({ id: 'm2', sig: 's', lookup: 'R2', kind: 'debrief', campaign: 'nowhere', payload: {} }), undefined, post)
    // A map mark shows on the site at once: no receipt.
    await call(e, 'POST', '/submit', JSON.stringify({ id: 'm4', sig: 's', lookup: 'R1', kind: 'map', campaign: 'gw1', payload: { op: 'pin', map: 'm', x: 1, y: 1, text: 'x' } }), undefined, post)
    // Signing in is no report: no receipt.
    await call(e, 'POST', '/submit', JSON.stringify({ id: 'm3', sig: 's', lookup: 'R2', kind: 'opened', campaign: 'gw1', payload: {} }), undefined, post)
    expect(posts.map((p) => p.url)).toEqual([hook, hook])
    expect(posts[0]!.content).toMatch(/^Spot report received from PO2 Miller \(Alpha Squad\), Game Warden\./)
    expect(posts[1]!.content).toMatch(/^Debrief received from Dunn\. /)
    expect(posts.map((p) => p.content).join(' ')).not.toContain('SECRET')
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

describe('spot reports from the team boards', () => {
  let rig: InboxRig
  let ai: AiService
  let id: string

  beforeEach(() => {
    rig = inboxRig({ reports: { take: (cid, change, summary, reason, now) => ai.takePlayerReport(cid, change, summary, reason, now) } })
    const h = rig.h
    ai = new AiService(h.campaigns, h.world, h.missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => ({}) as never, describeError: (e) => (e as Error).message }, h.maps)
    id = h.campaign()
  })
  afterEach(() => rig.h.done())

  const blufor = (campaignId = id) => rig.h.world.state(campaignId)!.knowledge.filter((k) => k.values.side === 'blufor')
  const send = (keys: SignInKeys, payload: unknown = SPOT, more: Parameters<InboxRig['send']>[3] = {}) => rig.send(keys, 'spot', payload, more)

  it('the site carries the inbox, and a signed report becomes a spot report held by S-2, written as the player’s', async () => {
    const { keys } = await rig.ready([MILLER])
    expect(rig.boards(id).map((b) => b.inbox)).toEqual([expect.stringMatching(/^https:\/\/rwbm-[a-z0-9]+\.mysub\.workers\.dev$/), expect.stringMatching(/workers\.dev$/)])
    // The inbox knows Miller's code, and whose it is, but no signing key.
    const known = (await (await worker.fetch(new Request(`https://x.workers.dev/known?lookup=${encodeURIComponent(keys[MILLER]!.lookup)}`), rig.env())).json()) as object
    // And the name the app signs Miller's marks with in this campaign, so the page knows which are Miller's.
    expect(known).toEqual({ ok: true, name: 'Miller', team: 'Alpha Squad', as: { [rig.key(id)]: 'PO2 Miller' } })
    expect(rig.kv.data.get('config:receipts')).not.toContain(keys[MILLER]!.signKey)
    expect((await send(keys[MILLER]!)).status).toBe(200)
    expect(await rig.h.service.collect()).toEqual({ ok: true, message: '1 report taken in. From PO2 Miller (1 report).', taken: 1, held: 0, dropped: 0 })
    expect(blufor()[0]!.values).toMatchObject({ belief: spotText({ ...SPOT, grid: '04520873', map: 'rtbf_tien_giang' }), status: 'reported', source: 'PO2 Miller (Alpha Squad), from the team board', grid: '04520873' })
    expect(rig.h.world.events(id).at(-1)).toMatchObject({ actor: 'player', reason: expect.stringContaining('Spot report from PO2 Miller') })
    expect(rig.kv.messages()).toEqual([])
    // The next site shows it.
    await rig.h.service.publish()
    expect(rig.h.service.status()).toMatchObject({ upToDate: true })
    expect(rig.boards(id).every((b) => b.spotReports.length === 1)).toBe(true)
    expect(await rig.h.service.collect()).toMatchObject({ ok: true, message: 'Nothing new in the inbox.' })
  })

  it('goes to the campaign whose key it was signed for, from whoever holds the code', async () => {
    const other = rig.h.campaign('Second Op')
    const { keys } = await rig.ready([MILLER, DUNN])
    await send(keys[MILLER]!, SPOT, { campaign: rig.key(other) })
    // Dunn is in no campaign: the roster's name, with no team.
    await send(keys[DUNN]!, { ...SPOT, size: '2 men' }, { campaign: rig.key(id) })
    expect(await rig.h.service.collect()).toMatchObject({ ok: true, taken: 2, dropped: 0 })
    expect(blufor(other).map((k) => k.values.source)).toEqual(['PO2 Miller (Alpha Squad), from the team board'])
    expect(blufor(id).map((k) => k.values.source)).toEqual(['Dunn, from the team board'])
  })

  it('drops what is unsigned, signed by a revoked code, sent twice, not a report, or for a campaign not shown', async () => {
    const hidden = rig.h.campaign('Hidden Op', false)
    const { keys } = await rig.ready([MILLER, RUIZ])
    const first = await send(keys[MILLER]!, SPOT, { id: 'same-id' })
    await rig.h.service.collect()
    expect(blufor()).toHaveLength(1)
    await send(keys[MILLER]!, SPOT, { id: first.signed.id })
    await send(keys[MILLER]!, { location: 'nothing seen' })
    // Signed with the lookup of a known code, but not by it.
    expect((await rig.submit({ ...first.signed, id: 'forged', sig: 'AAAA' })).status).toBe(200)
    // A campaign key that is no campaign's, and the key of a campaign not shown.
    await send(keys[MILLER]!, SPOT, { campaign: 'notacampaign' })
    rig.h.site.setShown(hidden, true)
    const hiddenKey = rig.key(hidden)
    rig.h.site.setShown(hidden, false)
    await send(keys[MILLER]!, SPOT, { campaign: hiddenKey })
    expect(await rig.h.service.collect()).toMatchObject({ ok: true, taken: 0, dropped: 5, message: expect.stringContaining('5 dropped (unsigned, repeated, for a campaign not shown, or not readable)') })
    // A campaign taken off the site after the report was sent.
    await send(keys[MILLER]!, { ...SPOT, size: '3 men' })
    rig.h.site.setShown(id, false)
    expect(await rig.h.service.collect()).toMatchObject({ taken: 0, dropped: 1 })
    rig.h.site.setShown(id, true)
    // Sent before the code was revoked: the app drops it; sent after, the Worker refuses it.
    await send(keys[RUIZ]!)
    await rig.h.service.revoke(RUIZ)
    expect((await send(keys[RUIZ]!)).status).toBe(403)
    expect(await rig.h.service.collect()).toMatchObject({ ok: true, taken: 0, dropped: 1 })
    expect(blufor()).toHaveLength(1)
    expect(blufor(hidden)).toHaveLength(0)
    expect(rig.kv.messages()).toEqual([])
  })

  it('waits under Approvals when the Game Master holds Player reports', async () => {
    const { keys } = await rig.ready([MILLER])
    expect(ai.setAutonomy(id, { ...DEFAULT_AUTONOMY, playerReports: 'hold' })).toMatchObject({ ok: true })
    await send(keys[MILLER]!)
    expect(await rig.h.service.collect()).toMatchObject({ ok: true, taken: 0, held: 1, message: expect.stringContaining('waiting under Approvals') })
    expect(rig.h.world.state(id)!.knowledge).toHaveLength(0)
    const pending = ai.view(id)!.proposals.find((p) => p.status === 'pending')!
    expect(pending).toMatchObject({ job: 'playerReport', runId: 0, summary: expect.stringContaining('Spot report from PO2 Miller') })
    expect(ai.decide(id, pending.id, true, '')).toMatchObject({ ok: true })
    expect(rig.h.world.events(id).at(-1)).toMatchObject({ actor: 'player' })
  })

  it('is set up and collected only after publishing is set up, and keeps the Cloudflare token out of every campaign', async () => {
    expect(await rig.h.service.setupInbox()).toEqual({ ok: false, message: expect.stringContaining('Set up publishing to GitHub first') })
    expect(await rig.h.service.collect()).toEqual({ ok: false, message: 'Set up the inbox first.' })
    expect(rig.h.service.setCloudflareToken('short')).toEqual({ ok: false, message: 'That does not look like a Cloudflare API token.' })
    rig.h.service.setCloudflareToken(CF_TOKEN)
    await rig.ready([MILLER])
    const settings = rig.h.campaigns.withDb(id, (db) => (db.prepare('SELECT value FROM setting').all() as { value: string }[]).map((r) => r.value).join(' '))
    expect(settings).not.toContain(CF_TOKEN)
    expect(rig.h.store.get('site:setup') ?? '').not.toContain(CF_TOKEN)
  })

  it('takes notes, grease pencil lines and strings onto the Operations Map, signed with the player’s name', async () => {
    const { keys } = await rig.ready([MILLER])
    const map = 'rtbf_tien_giang'
    const board = rig.boards(id).find((b) => b.team.id === 1)!
    expect(board.map.sheets.filter((s) => !s.old).map((s) => s.id)).toEqual(['standing'])
    const mark = (payload: unknown, team = 1) => rig.send(keys[MILLER]!, 'map', payload, { team })
    await mark({ op: 'pin', map, pos: [4520, 8730], paper: 'pink', title: 'Fresh tracks', body: 'Heading east', author: 'Someone else' })
    await mark({ op: 'pin', map, pos: [5000, 5000], paper: 'pink', title: '', body: '', symbol: { frame: 'enemy', unit: 'mortar', colour: 'purple' } })
    // Each line in its own colour, and the form a page from before sends: one pen for all its lines.
    await mark({ op: 'lines', map, sheet: 'standing', strokes: [{ pen: 'red', points: [[100, 100], [200, 200]] }, { pen: 'blue', points: [[300, 300], [400, 300], [500, 350]] }] })
    await mark({ op: 'lines', map, sheet: 'standing', pen: 'green', lines: [[[600, 600], [700, 700]]] })
    await mark({ op: 'string', map, points: [[0, 0], [1000, 0]], author: 'Someone else' })
    // An overlay the board does not show, a note with no title, a point off the map, an unknown kind, a board that
    // is no team's.
    await mark({ op: 'lines', map, sheet: 'm99', pen: 'red', lines: [[[1, 1], [2, 2]]] })
    await mark({ op: 'pin', map, pos: [1, 1], paper: 'pink', title: '  ', body: '' })
    await mark({ op: 'string', map, points: [[0, 0], [999999, 0]] })
    await mark({ op: 'erase', map })
    await mark({ op: 'pin', map, pos: [2, 2], paper: 'pink', title: 'Nobody’s', body: '' }, 99)
    expect(await rig.h.service.collect()).toEqual({
      ok: true,
      message: '5 marks put on the Operations Map, 5 dropped (unsigned, repeated, for a campaign not shown, or not readable). From PO2 Miller (5 marks).',
      taken: 5,
      held: 0,
      dropped: 5
    })
    const toc = new TocMapStore(rig.h.campaigns)
    expect(toc.pins(id)).toEqual([
      expect.objectContaining({ map, pos: [4520, 8730], paper: 'lilac', title: 'Fresh tracks', body: 'Heading east', author: 'PO2 Miller', by: 'player' }),
      // A symbol, kept as sent, with its own words for a label.
      expect.objectContaining({ pos: [5000, 5000], title: 'Enemy mortars', symbol: { frame: 'enemy', unit: 'mortar', colour: 'purple' } })
    ])
    expect(toc.pins(id)[0]).not.toHaveProperty('symbol')
    expect(toc.strokes(id).map((s) => [s.sheet, s.pen, s.points.length, s.author])).toEqual([['standing', 'red', 2, 'PO2 Miller'], ['standing', 'blue', 3, 'PO2 Miller'], ['standing', 'green', 2, 'PO2 Miller']])
    // The name is the sender's, never one the page put in.
    expect(toc.strings(id).map((s) => [s.points, s.author])).toEqual([[[[0, 0], [1000, 0]], 'PO2 Miller']])
    // They are on the next boards.
    await rig.h.service.publish()
    const next = rig.boards(id).find((b) => b.team.id === 1)!
    expect(next.map.notes.some((n) => n.title === 'Fresh tracks')).toBe(true)
    expect(next.map.notes.find((n) => n.title === 'Enemy mortars')?.symbol).toEqual({ frame: 'enemy', unit: 'mortar', colour: 'purple' })
    expect(next.map.strokes).toHaveLength(3)
    expect(next.map.strings).toHaveLength(1)
    // Who made each goes on the board, for the tooltip.
    expect(next.map.strokes.map((s) => s.author)).toEqual(['PO2 Miller', 'PO2 Miller', 'PO2 Miller'])
    expect(next.map.strings[0]!.author).toBe('PO2 Miller')
  })

  it('takes each mark’s element and day, the detail its maker writes, replies and links, and erases them', async () => {
    const { keys } = await rig.ready([MILLER])
    const map = 'rtbf_tien_giang'
    const board = rig.boards(id).find((b) => b.team.id === 1)!
    const mark = (payload: unknown) => rig.send(keys[MILLER]!, 'map', payload, { team: 1 })
    const clock = rig.h.campaigns.get(id)!.gameTime
    // A game time past the campaign's clock is not believed: the board's own is taken.
    await mark({ op: 'pin', map, pos: [4520, 8730], paper: 'green', title: 'Smoke', body: '', element: 'air', gameTime: '2999-01-01T00:00' })
    await mark({ op: 'lines', map, sheet: 'standing', strokes: [{ pen: 'red', points: [[100, 100], [200, 200]] }], element: 'boat', gameTime: clock })
    await mark({ op: 'string', map, points: [[0, 0], [1000, 0]], element: 'tank' })
    await rig.h.service.collect()
    const toc = new TocMapStore(rig.h.campaigns)
    const [pin] = toc.pins(id)
    const [line] = toc.strokes(id)
    const [string] = toc.strings(id)
    expect(pin).toMatchObject({ element: 'air', gameTime: board.gameTime, paper: 'green' })
    expect(line).toMatchObject({ element: 'boat', gameTime: clock })
    expect(string).not.toHaveProperty('element')
    // The detail of a mark of their own; a reply under one of the app's own notes too; a link; one to nothing.
    const report = board.map.notes.find((n) => n.source !== 'pinned')
    await mark({ op: 'detail', to: `line:${line!.id}`, text: 'Route in, wading the canal.' })
    await mark({ op: 'detail', to: `pin:${pin!.id}`, text: 'Two columns, cooking fires.' })
    await mark({ op: 'reply', to: `pin:${pin!.id}`, text: 'Smelled wood smoke at 1500.', element: 'ground' })
    if (report) await mark({ op: 'reply', to: report.key, text: 'Seen from the river too.', element: 'boat' })
    await mark({ op: 'link', a: `pin:${pin!.id}`, b: `string:${string!.id}` })
    await mark({ op: 'reply', to: 'pin:9999', text: 'Nothing there.' })
    await mark({ op: 'link', a: `pin:${pin!.id}`, b: `pin:${pin!.id}` })
    await rig.h.service.collect()
    expect(toc.strokes(id)[0]!.detail).toBe('Route in, wading the canal.')
    expect(toc.pins(id)[0]!.body).toBe('Two columns, cooking fires.')
    const replies = toc.replies(id)
    expect(replies.map((r) => [r.target, r.body, r.author, r.element])).toEqual([[`pin:${pin!.id}`, 'Smelled wood smoke at 1500.', 'PO2 Miller', 'ground'], ...(report ? [[report.key, 'Seen from the river too.', 'PO2 Miller', 'boat']] : [])])
    expect(toc.links(id).map((l) => [l.a, l.b])).toEqual([[`pin:${pin!.id}`, `string:${string!.id}`]])
    // They go on the board.
    await rig.h.service.publish()
    const next = rig.boards(id).find((b) => b.team.id === 1)!
    expect(next.map.replies).toHaveLength(replies.length)
    expect(next.map.links).toHaveLength(1)
    expect(next.map.dayOne).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(next.map.notes.find((n) => n.key === `pin:${pin!.id}`)).toMatchObject({ element: 'air', gameTime: board.gameTime })
    // A reply erased; the note taken down takes its replies and links with it.
    await mark({ op: 'erase', what: 'reply', id: replies[0]!.id })
    await rig.h.service.collect()
    expect(toc.replies(id).some((r) => r.id === replies[0]!.id)).toBe(false)
    await mark({ op: 'reply', to: `pin:${pin!.id}`, text: 'Again.' })
    await rig.h.service.collect()
    await mark({ op: 'erase', what: 'pin', id: pin!.id })
    await rig.h.service.collect()
    expect(toc.replies(id).filter((r) => r.target === `pin:${pin!.id}`)).toEqual([])
    expect(toc.links(id)).toEqual([])
  })
})
