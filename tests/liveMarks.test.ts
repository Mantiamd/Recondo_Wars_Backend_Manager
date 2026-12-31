import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker from '../worker/index.js'
import { TocMapStore } from '../src/main/storage/tocMapStore'
import type { LiveMark } from '../src/shared/mapMark'
import { withLive } from '../src/renderer/BoardView'
import { markEntries, seenKeyOf } from '../src/renderer/BoardMapLog'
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

  it('keep the way a symbol points, from the page to the inbox, the campaign and the next board', async () => {
    const { keys } = await rig.ready([MILLER])
    const pin = (title: string, symbol: unknown) => rig.send(keys[MILLER]!, 'map', { op: 'pin', map: MAP, pos: [4000, 4000], paper: 'lilac', title, body: '', symbol })
    await pin('Withdraw', { frame: 'friendly', unit: 'withdraw', colour: 'blue', facing: 225 })
    await pin('Sector', { frame: 'friendly', unit: 'sector', colour: 'blue', facing: 'north' })
    await pin('Enemy cache', { frame: 'enemy', unit: 'cache', colour: 'red', facing: 90 })
    const symbols = [
      { frame: 'friendly', unit: 'withdraw', colour: 'blue', facing: 225 },
      { frame: 'friendly', unit: 'sector', colour: 'blue' },
      { frame: 'enemy', unit: 'cache', colour: 'red' }
    ]
    expect((await live(rig.key(id))).map((m) => (m.mark.op === 'pin' ? m.mark.symbol : undefined))).toEqual(symbols)
    await rig.h.service.collect()
    expect(new TocMapStore(rig.h.campaigns).pins(id).map((p) => p.symbol)).toEqual(symbols)
    await rig.h.service.publish()
    expect(board().map.notes.filter((n) => n.symbol).map((n) => n.symbol)).toEqual(symbols)
  })

  it('go up at once, are drawn on the board, settle when a Publish carries them, and leave at once when refused', async () => {
    const { keys } = await rig.ready([MILLER])
    const key = rig.key(id)
    const v1 = board()
    expect(v1.version).toBe(1)
    const mark = (payload: unknown, more = {}) => rig.send(keys[MILLER]!, 'map', payload, more)
    await mark({ op: 'pin', map: MAP, pos: [4000, 4000], paper: 'pink', title: 'Fresh tracks', body: 'Heading east' })
    await mark({ op: 'pin', map: MAP, pos: [4100, 4100], paper: 'pink', title: 'Enemy armor', body: '', symbol: { frame: 'enemy', unit: 'armor', colour: 'nope', extra: 'x' } })
    await mark({ op: 'lines', map: MAP, sheet: 'standing', strokes: [{ pen: 'blue', points: [[100, 100], [200, 200]] }] })
    await mark({ op: 'string', map: MAP, points: [[0, 0], [1000, 0]] })
    // The Worker cannot tell this overlay is not one the board shows; the app can, and refuses it.
    await mark({ op: 'lines', map: MAP, sheet: 'm99', strokes: [{ pen: 'red', points: [[1, 1], [2, 2]] }] })
    // Not a mark, a spot report, and a mark for a campaign not on the site: none goes up live.
    await mark({ op: 'erase', map: MAP })
    await rig.send(keys[MILLER]!, 'spot', { activity: 'six men' })
    await mark({ op: 'string', map: MAP, points: [[0, 0], [5, 5]] }, { campaign: 'nothere' })

    const up = await live(key)
    expect(up.map((m) => m.mark.op)).toEqual(['pin', 'pin', 'lines', 'string', 'lines'])
    // A symbol goes up with only what it is; a colour not on the list is its frame's.
    expect(up[1]!.mark).toMatchObject({ symbol: { frame: 'enemy', unit: 'armor', colour: 'red' } })
    expect(JSON.stringify(up[1]!.mark)).not.toContain('extra')
    // The name the app signs the sender's marks with in this campaign, the board it came from; never the code's lookup or the signature.
    expect(up.every((m) => m.name === 'PO2 Miller' && m.team === 1 && m.settled === undefined)).toBe(true)
    expect(JSON.stringify(up)).not.toContain(keys[MILLER]!.lookup)
    expect(JSON.stringify(up)).not.toContain('"sig"')
    expect(await live('nothere')).toEqual([])
    expect((await worker.fetch(new Request('https://x.workers.dev/live?campaign=../config'), rig.env())).status).toBe(400)

    // On the page: the note, the line and the string are drawn over the published board; a line for an overlay the
    // board does not show is not.
    const shown = withLive(v1, up)
    expect(shown.map.notes.filter((n) => n.key.startsWith('live:'))).toEqual([
      expect.objectContaining({ title: 'Fresh tracks', who: 'PO2 Miller', grid: '04000400', text: 'Heading east', source: 'pinned' }),
      expect.objectContaining({ title: 'Enemy armor', symbol: { frame: 'enemy', unit: 'armor', colour: 'red' } })
    ])
    expect(shown.map.strokes.length - v1.map.strokes.length).toBe(1)
    expect(shown.map.strokes.at(-1)).toMatchObject({ pen: 'blue', author: 'PO2 Miller' })
    expect(shown.map.strings.length - v1.map.strings.length).toBe(1)

    // The app takes three in; the fourth it refuses, and that one leaves the site at once.
    const collected = await rig.h.service.collect()
    expect(collected).toMatchObject({ ok: true })
    const afterCollect = await live(key)
    expect(afterCollect.filter((m) => m.settled === 1)).toEqual([expect.objectContaining({ mark: expect.objectContaining({ sheet: 'm99' }) })])
    expect(afterCollect.filter((m) => m.settled === undefined)).toHaveLength(4)
    expect(JSON.parse(rig.h.store.get('site:livePending')!)).toHaveLength(4)
    expect(new TocMapStore(rig.h.campaigns).pins(id)).toHaveLength(2)

    // Published: settled in version 2. A page with the new site draws them from the board alone; a page still
    // holding version 1 (GitHub's cache) keeps drawing them live, so nothing blinks out.
    await rig.h.service.publish()
    const v2 = board()
    expect(v2.version).toBe(2)
    const settled = await live(key)
    expect(settled.filter((m) => m.settled === 2)).toHaveLength(4)
    expect(JSON.parse(rig.h.store.get('site:livePending')!)).toEqual([])
    expect(withLive(v2, settled)).toBe(v2)
    expect(withLive(v1, settled).map.notes.filter((n) => n.key.startsWith('live:'))).toHaveLength(2)
    expect(v2.map.notes.some((n) => n.title === 'Fresh tracks')).toBe(true)
    expect(v2.map.notes.find((n) => n.title === 'Enemy armor')?.symbol).toEqual({ frame: 'enemy', unit: 'armor', colour: 'red' })
    // What was seen while live is still seen once published: "seen" goes by what a mark is, not its key.
    const seenLive = markEntries(withLive(v1, settled).map).filter((e) => e.player).map(seenKeyOf).sort()
    const seenPublished = markEntries(v2.map).filter((e) => e.player).map(seenKeyOf).sort()
    expect(seenLive).toEqual(seenPublished)
  })

  it('carry the element and day, and show replies, links and a maker’s detail at once, which the app then takes in', async () => {
    const { keys } = await rig.ready([MILLER])
    const key = rig.key(id)
    const v1 = board()
    const mark = (payload: unknown) => rig.send(keys[MILLER]!, 'map', payload)
    await mark({ op: 'pin', map: MAP, pos: [4000, 4000], paper: 'pink', title: 'Smoke', body: '', element: 'air', gameTime: v1.gameTime })
    await mark({ op: 'string', map: MAP, points: [[0, 0], [1000, 0]], element: 'nope' })
    const up = await live(key)
    expect(up[0]!.mark).toMatchObject({ paper: 'lilac', element: 'air', gameTime: v1.gameTime })
    expect(up[1]!.mark).not.toHaveProperty('element')
    const pinRef = `live:${up[0]!.key}:0`
    const stringRef = `live:${up[1]!.key}:0`
    // Sent while both are still live, naming them by their inbox keys.
    await mark({ op: 'reply', to: pinRef, text: 'Smelled wood smoke.', element: 'ground', gameTime: v1.gameTime })
    await mark({ op: 'link', a: pinRef, b: stringRef })
    await mark({ op: 'detail', to: pinRef, text: 'Two columns.' })
    await mark({ op: 'reply', to: 'not a ref', text: 'x' })
    const all = await live(key)
    expect(all.map((m) => m.mark.op)).toEqual(['pin', 'string', 'reply', 'link', 'detail'])
    const shown = withLive(v1, all)
    expect(shown.map.notes.find((n) => n.key === pinRef)).toMatchObject({ element: 'air', gameTime: v1.gameTime, text: 'Two columns.' })
    expect(shown.map.replies).toEqual([expect.objectContaining({ target: pinRef, body: 'Smelled wood smoke.', author: 'PO2 Miller', element: 'ground' })])
    expect(shown.map.links).toEqual([expect.objectContaining({ a: pinRef, b: stringRef })])
    // A live reply erased goes at once.
    const replyKey = all[2]!.key
    await mark({ op: 'erase', what: 'reply', live: replyKey })
    expect(withLive(v1, await live(key)).map.replies).toEqual([])
    // The app takes them in, in the order sent: the reply and link find the marks they were sent about.
    await rig.h.service.collect()
    const toc = new TocMapStore(rig.h.campaigns)
    const pin = toc.pins(id)[0]!
    expect(pin).toMatchObject({ element: 'air', body: 'Two columns.' })
    expect(toc.replies(id)).toEqual([])
    expect(toc.links(id).map((l) => [l.a, l.b])).toEqual([[`pin:${pin.id}`, `string:${toc.strings(id)[0]!.id}`]])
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

  it('erase a player’s note, line or string, live at once and for good once taken in, but never the TOC’s', async () => {
    const { keys } = await rig.ready([MILLER])
    const key = rig.key(id)
    const toc = new TocMapStore(rig.h.campaigns)
    const stamp = new Date().toISOString()
    const gmPin = toc.addPin(id, { map: MAP, pos: [500, 500], paper: 'white', title: 'From the TOC', body: '', by: 'gm', author: 'The TOC', gameTime: '', createdAt: stamp, updatedAt: stamp })
    const playerPin = toc.addPin(id, { map: MAP, pos: [600, 600], paper: 'pink', title: 'Old tracks', body: '', by: 'player', author: 'Dunn', gameTime: '', createdAt: stamp, updatedAt: stamp })
    const [gmLine] = toc.addStrokes(id, [{ map: MAP, sheet: 'standing', pen: 'black', points: [[0, 0], [9, 9]], author: 'The TOC', by: 'gm' }], stamp)
    const playerString = toc.addString(id, { map: MAP, points: [[0, 0], [50, 0]], author: 'Dunn', by: 'player' }, stamp)
    await rig.h.service.publish()
    const v2 = board()
    expect(v2.map.notes.find((n) => n.pin?.id === gmPin)?.pin?.by).toBe('gm')
    expect(v2.map.strokes.find((s) => s.id === gmLine)?.by).toBe('gm')

    const mark = (payload: unknown) => rig.send(keys[MILLER]!, 'map', payload)
    // Two lines sent together, still live; the second is erased by its inbox key and place before the app sees either.
    await mark({ op: 'lines', map: MAP, sheet: 'standing', strokes: [{ pen: 'red', points: [[100, 100], [200, 200]] }, { pen: 'blue', points: [[300, 300], [400, 400]] }] })
    const linesKey = (await live(key))[0]!.key
    await mark({ op: 'erase', what: 'line', live: linesKey, index: 1 })
    await mark({ op: 'erase', what: 'pin', id: playerPin })
    await mark({ op: 'erase', what: 'string', id: playerString })
    // Someone tries the TOC's note and line.
    await mark({ op: 'erase', what: 'pin', id: gmPin })
    await mark({ op: 'erase', what: 'line', id: gmLine })

    // On the page at once: the player's things are gone, the TOC's stay.
    const shown = withLive(v2, await live(key))
    expect(shown.map.notes.some((n) => n.pin?.id === playerPin)).toBe(false)
    expect(shown.map.notes.some((n) => n.pin?.id === gmPin)).toBe(true)
    expect(shown.map.strings.some((s) => s.id === playerString)).toBe(false)
    expect(shown.map.strokes.some((s) => s.id === gmLine)).toBe(true)
    expect(shown.map.strokes.filter((s) => s.live).map((s) => s.pen)).toEqual(['red'])

    // The app does the same for good, and refuses the TOC's (those leave the site at once).
    const collected = await rig.h.service.collect()
    expect(collected).toMatchObject({ ok: true, taken: 4, dropped: 2 })
    expect(toc.pins(id).map((p) => p.id)).toEqual([gmPin])
    expect(toc.strings(id)).toEqual([])
    expect(toc.strokes(id).map((s) => [s.pen, s.by])).toEqual([['black', 'gm'], ['red', 'player']])
    await rig.h.service.publish()
    const v3 = board()
    expect(withLive(v3, await live(key))).toBe(v3)
    expect(v3.map.notes.some((n) => n.pin?.id === gmPin)).toBe(true)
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
