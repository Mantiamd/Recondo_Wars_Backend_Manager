import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker from '../worker/index.js'
import { AiService } from '../src/main/aiService'
import { TocMapStore } from '../src/main/storage/tocMapStore'
import { DEFAULT_AI_SETTINGS } from '../src/shared/ai'
import type { SignInKeys } from '../src/shared/boardCrypto'
import { inboxRig, MILLER, type InboxRig } from './siteHarness'

// What a player sends is taken into the campaign once, whatever goes wrong on the way: two checks at once, a message
// the app cannot take in, an inbox that will not be emptied, a mark sent while a Publish is on its way.

const MAP = 'rtbf_tien_giang'
const SPOT = { size: '6', activity: 'moving east', location: '0452 0873' }

describe('collecting the inbox', () => {
  let rig: InboxRig
  let ai: AiService
  let id: string
  let keys: SignInKeys
  // What the test makes go wrong.
  let failOn: string | undefined
  let refuse: string | undefined
  let whileUploading: (() => Promise<void>) | undefined
  const at = (path: string, headers: Record<string, string> = {}) => worker.fetch(new Request(`https://x.workers.dev${path}`, { headers }), rig.env())

  beforeEach(async () => {
    failOn = refuse = whileUploading = undefined
    rig = inboxRig({
      reports: {
        take: (cid, change, summary, reason, now) => {
          const taken = ai.takePlayerReport(cid, change, summary, reason, now)
          // After it is written, so only the whole step undone leaves nothing behind.
          if (failOn && summary.includes(failOn)) throw new Error('database is locked')
          return taken
        }
      },
      inboxFetch: async (url, init = {}) => {
        if (refuse && url.endsWith(refuse)) return { status: 500, json: async () => ({}) }
        const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), rig.env())
        return { status: response.status, json: () => response.json() }
      }
    })
    const h = rig.h
    ai = new AiService(h.campaigns, h.world, h.missions, { settings: () => ({ ...DEFAULT_AI_SETTINGS, enabled: true }), key: () => 'sk-ant-test-0000000000000000', provider: () => ({}) as never, describeError: (e) => (e as Error).message }, h.maps)
    id = h.campaign()
    keys = (await rig.ready([MILLER])).keys[MILLER]!
  })
  afterEach(() => rig.h.done())

  const reports = () => rig.h.world.state(id)!.knowledge.filter((k) => k.values.side === 'blufor')
  const pins = () => new TocMapStore(rig.h.campaigns).pins(id)
  const pin = (title: string) => rig.send(keys, 'map', { op: 'pin', map: MAP, pos: [4000, 4000], paper: 'white', title, body: '' })
  const collect = () => rig.h.service.collect()

  it('takes each message in once when two checks run at the same time', async () => {
    await rig.send(keys, 'spot', SPOT)
    await pin('Tracks')
    const [a, b] = await Promise.all([collect(), collect()])
    expect(a).toEqual(b)
    expect(a).toMatchObject({ ok: true, taken: 2 })
    expect(reports()).toHaveLength(1)
    expect(pins()).toHaveLength(1)
    // And the next one looks again.
    await rig.send(keys, 'spot', { ...SPOT, activity: 'digging in' })
    expect(await collect()).toMatchObject({ ok: true, taken: 1 })
  })

  it('takes in the rest when one message fails, says so, and tries that one again', async () => {
    await rig.send(keys, 'spot', SPOT)
    await rig.send(keys, 'spot', { ...SPOT, activity: 'laying a mine' })
    await pin('Tracks')
    failOn = 'laying a mine'
    const first = await collect()
    expect(first).toMatchObject({ ok: false, message: expect.stringMatching(/^1 report taken in, 1 mark put on .* 1 message could not be taken in and will be tried again at the next check: database is locked$/) })
    expect(rig.h.service.view().lastCollect).toMatchObject({ ok: false, taken: 2 })
    // Nothing of the failed one was kept, and it still waits.
    expect(reports()).toHaveLength(1)
    expect(rig.kv.messages()).toHaveLength(1)
    await collect()
    expect(reports()).toHaveLength(1)
    expect(pins()).toHaveLength(1)
    failOn = undefined
    expect(await collect()).toMatchObject({ ok: true, taken: 1 })
    expect(reports()).toHaveLength(2)
    expect(rig.kv.messages()).toEqual([])
    expect(rig.h.store.get('site:failing')).toBe('[]')
  })

  it('drops a message it has failed on for an hour, so it cannot fill the inbox', async () => {
    await rig.send(keys, 'spot', SPOT)
    failOn = 'moving east'
    for (let i = 0; i < 11; i++) expect(await collect()).toMatchObject({ ok: false })
    expect(await collect()).toMatchObject({ ok: true, taken: 0, dropped: 1 })
    expect(rig.kv.messages()).toEqual([])
    expect(reports()).toEqual([])
  })

  it('keeps the campaign on the site, and what is sent for it, while its file cannot be read', async () => {
    const other = rig.h.campaign('Other campaign')
    await rig.h.service.publish()
    const key = rig.key(id)
    await rig.send(keys, 'spot', SPOT, { campaign: key })
    const version = rig.h.campaigns.withDb(id, (db) => (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)
    // As if saved by a newer version of the app: the file is there, and cannot be read.
    rig.h.campaigns.withDb(id, (db) => db.exec(`PRAGMA user_version = ${version + 1}`))
    await Promise.resolve()
    expect(rig.h.site.shown().map((c) => c.id)).toEqual([other])
    for (let i = 0; i < 14; i++) expect(await collect()).toMatchObject({ ok: false, message: expect.stringContaining('save file that cannot be read') })
    expect(rig.kv.messages()).toHaveLength(1)
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000)
    expect([await rig.h.service.autoTick(later(20)), await rig.h.service.autoTick(later(21)), await rig.h.service.autoTick(later(22))]).toEqual([false, false, false])
    expect(rig.gh.files()[`campaigns/${key}.json`]).toBeDefined()
    expect(rig.h.service.status()).toMatchObject({ stuck: expect.stringContaining('cannot be read') })
    // Readable again.
    const file = new DatabaseSync(rig.h.campaigns.fileFor(id)!)
    file.exec(`PRAGMA user_version = ${version}`)
    file.close()
    expect(await collect()).toMatchObject({ ok: true, taken: 1 })
    expect(reports()).toHaveLength(1)
  })

  it('says why nothing is being published when a campaign’s boards cannot be made, and goes on once they can', async () => {
    const line = async () => (await rig.h.service.connections())!.lines.find((l) => l.id === 'boards')
    expect(await line()).toMatchObject({ health: 'ok' })
    const before = rig.gh.files()
    const world = rig.h.world.state.bind(rig.h.world)
    const service = rig.h.service as unknown as { sources(id: string): unknown; world: { state: unknown } }
    const sources = service.sources
    service.sources = () => {
      throw new Error('unexpected end of JSON input')
    }
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000)
    expect(await rig.h.service.autoTick(later(20))).toBe(false)
    expect(await line()).toMatchObject({ health: 'bad', fix: true, text: expect.stringMatching(/nothing is being published: the boards of Game Warden could not be made \(unexpected end/) })
    expect(await rig.h.service.publish()).toMatchObject({ ok: false, message: expect.stringContaining('Game Warden') })
    expect(rig.gh.files()).toEqual(before)
    service.sources = sources
    expect(await rig.h.service.autoTick(later(21))).toBe(false)
    expect(rig.h.service.status().stuck).toBeUndefined()
    expect(world(id)).toBeDefined()
  })

  it('keeps what broke off an automatic round until one runs through', async () => {
    const service = rig.h.service as unknown as { send: unknown; lastSeen?: string }
    const send = service.send
    service.send = async () => {
      throw new Error('socket hang up')
    }
    rig.h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Hale', team: 1, status: 'active' } }, { actor: 'human' })
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000)
    await rig.h.service.autoTick(later(20))
    await rig.h.service.autoTick(later(21))
    expect(rig.h.service.status()).toMatchObject({ stuck: 'socket hang up.' })
    service.send = send
    expect(await rig.h.service.autoTick(later(22))).toBe(true)
    expect(rig.h.service.status().stuck).toBeUndefined()
  })

  it('says it is in trouble, and loses nothing, when Cloudflare can no longer keep or read messages', async () => {
    await pin('Tracks')
    const live = `/live?campaign=${rig.key(id)}`
    const marks = async () => ((await (await at(live)).json()) as { marks: unknown[] }).marks
    expect(await marks()).toHaveLength(1)
    expect((await rig.h.service.checkConnections())!.lines.find((l) => l.id === 'inbox')).toMatchObject({ health: 'ok' })

    const { get, put } = rig.kv
    // The day's writes used up.
    rig.kv.put = async () => { throw new Error('KV put() limit exceeded for the day.') }
    const refused = await rig.submit((await rig.send(keys, 'spot', SPOT)).signed)
    expect(refused.status).toBe(503)
    // The page may read the answer, and the plain check the page or anyone makes uses nothing up.
    expect(refused.headers.get('Access-Control-Allow-Origin')).toBe('https://me.github.io')
    expect((await at('/')).status).toBe(200)
    expect((await at('/', { Authorization: 'Bearer wrong' })).status).toBe(401)
    expect((await rig.h.service.checkConnections())!.lines.find((l) => l.id === 'inbox')).toMatchObject({ health: 'bad', text: expect.stringContaining('cannot keep messages') })
    rig.kv.put = put

    // And its reads: a code is not called unknown, and the live marks are not written over.
    rig.kv.get = async () => { throw new Error('KV get() limit exceeded for the day.') }
    expect((await at(`/known?lookup=${encodeURIComponent(keys.lookup)}`)).status).toBe(503)
    expect((await at(live)).status).toBe(503)
    rig.kv.get = async (key) => { if (key.startsWith('live')) throw new Error('KV get() failed'); return get.call(rig.kv, key) }
    await pin('Second')
    rig.kv.get = get
    expect(await marks()).toHaveLength(1)
    expect(await collect()).toMatchObject({ ok: true, taken: 2 })
  }, 15_000)

  it('refuses a mark that names what every object is born with, and goes on', async () => {
    await rig.send(keys, 'map', { op: 'reply', to: 'live:__proto__:0', text: 'x' })
    await rig.send(keys, 'map', { op: 'erase', what: 'pin', live: 'constructor', index: 0 })
    await pin('Tracks')
    expect(await collect()).toMatchObject({ ok: true, taken: 1, dropped: 2 })
    expect(pins()).toHaveLength(1)
  })

  it('takes nothing twice, and leaves a mark live, when the inbox cannot be emptied', async () => {
    await rig.send(keys, 'spot', SPOT)
    await pin('Tracks')
    refuse = '/ack'
    expect(await collect()).toMatchObject({ ok: false, message: expect.stringContaining('could not be emptied') })
    await collect()
    expect(reports()).toHaveLength(1)
    expect(pins()).toHaveLength(1)
    // Not on the published board yet, so still live and not settled.
    const live = async () => ((await (await worker.fetch(new Request(`https://x.workers.dev/live?campaign=${rig.key(id)}`), rig.env())).json()) as { marks: { settled?: number }[] }).marks
    expect((await live()).map((m) => m.settled)).toEqual([undefined])
    refuse = undefined
    await rig.h.service.publish()
    expect((await live()).map((m) => m.settled)).toEqual([2])
  })

  it('keeps a mark taken in while a Publish is on its way live until the next one', async () => {
    const upload = rig.gh.fetch
    let done = false
    rig.h.remake({
      fetch: async (url, init) => {
        if (!done) {
          done = true
          await whileUploading?.()
        }
        return upload(url, init)
      },
      tokenStore: { load: () => rig.gh.token, has: () => true } as never,
      inboxFetch: async (url, init = {}) => {
        const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), rig.env())
        return { status: response.status, json: () => response.json() }
      }
    })
    whileUploading = async () => {
      await pin('Late tracks')
      expect(await collect()).toMatchObject({ ok: true, taken: 1 })
    }
    expect(await rig.h.service.publish()).toMatchObject({ ok: true })
    expect(JSON.parse(rig.h.store.get('site:livePending')!)).toHaveLength(1)
    expect(rig.boards(id)[0]!.map.notes.some((n) => n.title === 'Late tracks')).toBe(false)
    expect(await rig.h.service.publish()).toMatchObject({ ok: true })
    expect(JSON.parse(rig.h.store.get('site:livePending')!)).toEqual([])
    expect(rig.boards(id)[0]!.map.notes.some((n) => n.title === 'Late tracks')).toBe(true)
  })
})
