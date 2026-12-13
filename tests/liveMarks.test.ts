import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker from '../worker/index.js'
import { TocMapStore } from '../src/main/storage/tocMapStore'
import type { LiveMark } from '../src/shared/mapMark'
import { withLive } from '../src/renderer/BoardView'
import { inboxRig, MILLER, type InboxRig } from './siteHarness'

// Live marks: a map mark a player sends is on the site for everyone at once, read from the inbox, until a Publish
// carries it (or the app refuses it). The app stays the one that keeps it.

const MAP = 'rtbf_tien_giang'

describe('live marks', () => {
  let rig: InboxRig
  let id: string

  beforeEach(() => {
    rig = inboxRig({ reports: { take: () => undefined as never } })
    id = rig.h.campaign()
  })
  afterEach(() => rig.h.done())

  const live = async (campaign: string): Promise<LiveMark[]> => {
    const response = await worker.fetch(new Request(`https://rwbm-x.mysub.workers.dev/live?campaign=${campaign}`), rig.env())
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    return ((await response.json()) as { marks: LiveMark[] }).marks
  }
  const board = () => rig.boards(id).find((b) => b.team.id === 1)!

  it('go up at once, are drawn on the board, settle when a Publish carries them, and leave at once when refused', async () => {
    const { keys } = await rig.ready([MILLER])
    const key = rig.key(id)
    const v1 = board()
    expect(v1.version).toBe(1)
    const mark = (payload: unknown, more = {}) => rig.send(keys[MILLER]!, 'map', payload, more)
    await mark({ op: 'pin', map: MAP, pos: [4000, 4000], paper: 'pink', title: 'Fresh tracks', body: 'Heading east' })
    await mark({ op: 'lines', map: MAP, sheet: 'standing', strokes: [{ pen: 'blue', points: [[100, 100], [200, 200]] }] })
    await mark({ op: 'string', map: MAP, points: [[0, 0], [1000, 0]] })
    // The Worker cannot tell this overlay is not one the board shows; the app can, and refuses it.
    await mark({ op: 'lines', map: MAP, sheet: 'm99', strokes: [{ pen: 'red', points: [[1, 1], [2, 2]] }] })
    // Not a mark, a spot report, and a mark for a campaign not on the site: none goes up live.
    await mark({ op: 'erase', map: MAP })
    await rig.send(keys[MILLER]!, 'spot', { activity: 'six men' })
    await mark({ op: 'string', map: MAP, points: [[0, 0], [5, 5]] }, { campaign: 'nothere' })

    const up = await live(key)
    expect(up.map((m) => m.mark.op)).toEqual(['pin', 'lines', 'string', 'lines'])
    // The sender's name as the inbox knows it, the board it came from; never the code's lookup or the signature.
    expect(up.every((m) => m.name === 'Miller' && m.team === 1 && m.settled === undefined)).toBe(true)
    expect(JSON.stringify(up)).not.toContain(keys[MILLER]!.lookup)
    expect(JSON.stringify(up)).not.toContain('"sig"')
    expect(await live('nothere')).toEqual([])
    expect((await worker.fetch(new Request('https://x.workers.dev/live?campaign=../config'), rig.env())).status).toBe(400)

    // On the page: the note, the line and the string are drawn over the published board; a line for an overlay the
    // board does not show is not.
    const shown = withLive(v1, up)
    expect(shown.map.notes.filter((n) => n.key.startsWith('live:'))).toEqual([expect.objectContaining({ title: 'Fresh tracks', who: 'Miller', grid: '04000400', text: 'Heading east', source: 'pinned' })])
    expect(shown.map.strokes.length - v1.map.strokes.length).toBe(1)
    expect(shown.map.strokes.at(-1)).toMatchObject({ pen: 'blue', author: 'Miller' })
    expect(shown.map.strings.length - v1.map.strings.length).toBe(1)

    // The app takes three in; the fourth it refuses, and that one leaves the site at once.
    const collected = await rig.h.service.collect()
    expect(collected).toMatchObject({ ok: true })
    const afterCollect = await live(key)
    expect(afterCollect.filter((m) => m.settled === 1)).toEqual([expect.objectContaining({ mark: expect.objectContaining({ sheet: 'm99' }) })])
    expect(afterCollect.filter((m) => m.settled === undefined)).toHaveLength(3)
    expect(JSON.parse(rig.h.store.get('site:livePending')!)).toHaveLength(3)
    expect(new TocMapStore(rig.h.campaigns).pins(id)).toHaveLength(1)

    // Published: settled in version 2. A page with the new site draws them from the board alone; a page still
    // holding version 1 (GitHub's cache) keeps drawing them live, so nothing blinks out.
    await rig.h.service.publish()
    const v2 = board()
    expect(v2.version).toBe(2)
    const settled = await live(key)
    expect(settled.filter((m) => m.settled === 2)).toHaveLength(3)
    expect(JSON.parse(rig.h.store.get('site:livePending')!)).toEqual([])
    expect(withLive(v2, settled)).toBe(v2)
    expect(withLive(v1, settled).map.notes.filter((n) => n.key.startsWith('live:'))).toHaveLength(1)
    expect(v2.map.notes.some((n) => n.title === 'Fresh tracks')).toBe(true)
  })

  it('are settled again at the next collect when the inbox could not be reached, and stop showing an hour after', async () => {
    rig.h.done()
    let down = false
    let current: InboxRig | undefined
    rig = inboxRig({
      reports: { take: () => undefined as never },
      inboxFetch: async (url, init = {}) => {
        if (down && url.endsWith('/live/settle')) throw new Error('offline')
        const response = await worker.fetch(new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, ...(init.body ? { body: init.body } : {}) }), current!.env())
        return { status: response.status, json: () => response.json() }
      }
    })
    current = rig
    id = rig.h.campaign()
    const { keys } = await rig.ready([MILLER])
    const key = rig.key(id)
    await rig.send(keys[MILLER]!, 'map', { op: 'lines', map: MAP, sheet: 'm99', strokes: [{ pen: 'red', points: [[1, 1], [2, 2]] }] })
    down = true
    await rig.h.service.collect()
    // Refused, but the inbox could not be told: still showing, and kept to tell it.
    expect((await live(key))[0]!.settled).toBeUndefined()
    expect(JSON.parse(rig.h.store.get('site:liveSettle')!)).toHaveLength(1)
    down = false
    await rig.h.service.collect()
    expect((await live(key))[0]!.settled).toBe(1)
    expect(JSON.parse(rig.h.store.get('site:liveSettle')!)).toEqual([])
    // An hour after it was settled, the inbox stops handing it out.
    const settled = JSON.parse(rig.kv.data.get('live-settled')!) as Record<string, { v: number; at: number }>
    for (const s of Object.values(settled)) s.at -= 61 * 60 * 1000
    rig.kv.data.set('live-settled', JSON.stringify(settled))
    expect(await live(key)).toEqual([])
  })

  it('are settled only with the inbox key', async () => {
    await rig.ready([MILLER])
    const settle = (key?: string) =>
      worker.fetch(new Request('https://x.workers.dev/live/settle', { method: 'POST', body: JSON.stringify({ keys: ['msg:1'], version: 3 }), headers: key ? { Authorization: `Bearer ${key}` } : {} }), rig.env())
    expect((await settle()).status).toBe(401)
    expect((await settle('wrong')).status).toBe(401)
    expect((await settle(rig.env().INBOX_KEY)).status).toBe(200)
  })
})
