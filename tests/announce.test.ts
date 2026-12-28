import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker, { type InboxKv } from '../worker/index.js'
import workerSource from '../worker/index.js?raw'
import type { CfFetch } from '../src/main/cloudflare'
import { cleanWebhook, postWebhook, type DiscordFetch } from '../src/main/discord'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { announcement, boardMarks, campaignMarks, campaignPost, headlines, squareOf } from '../src/shared/announce'
import type { TeamBoard } from '../src/shared/board'
import { prepareReport } from '../src/shared/briefing'
import { signSubmission } from '../src/shared/boardCrypto'
import { getProfile } from '../src/shared/profiles'
import { FakeGitHub } from './fakeGitHub'
import { MILLER, plainKeyStore, siteHarness, type SiteHarness } from './siteHarness'

const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABCDEF-123'
const URL = 'https://me.github.io/team-boards/#k3y/1'

// A board whose headline fields say what they are, and every other piece of text HIDDEN: those never reach a headline.
function board(): TeamBoard {
  return {
    team: { id: 1, name: 'Alpha Squad' },
    items: [
      { id: 1, kind: 'tasking', type: 'HIDDEN-TYPE', target: 'Tax post on the bend', grid: '04520873', summary: 'HIDDEN-SUMMARY', status: 'Issued', active: true, issuedCycle: 1, response: 'HIDDEN-RESPONSE', intel: ['HIDDEN-INTEL'] },
      { id: 2, kind: 'leads', type: 'HIDDEN', target: 'HIDDEN-CLOSED', summary: 'HIDDEN', status: 'Closed', active: false, issuedCycle: 1 },
      { id: 3, kind: 'leads', type: 'Prisoner snatch', target: '', summary: 'HIDDEN-SUMMARY', status: 'Open', active: true, issuedCycle: 1 },
      { id: 4, kind: 'tasking', type: 'HIDDEN', target: 'Downed pilot', grid: '0610 0720', summary: 'HIDDEN-SUMMARY', status: 'Issued', active: true, issuedCycle: 1, callOut: true }
    ],
    reports: [
      { id: 7, source: 'HIDDEN-SOURCE', grade: 'B3', subject: 'Sampans at night', body: 'HIDDEN-BODY', cycle: 1, grid: '0510 0610' },
      { id: 8, source: 'HIDDEN-SOURCE', grade: 'B3', subject: 'Tax collectors', body: 'HIDDEN-BODY', cycle: 1 }
    ],
    spotReports: [
      { id: 3, belief: 'Bunkers along the canal', status: 'Probable', old: false, source: 'HIDDEN-SOURCE', grid: '0452 0873' },
      { id: 4, belief: 'HIDDEN-OWN', status: 'Probable', old: false, source: 'PO2 HIDDEN-NAME (Alpha Squad), from the team board' },
      { id: 5, belief: 'HIDDEN-OLD', status: 'Probable', old: true }
    ],
    order: {
      mission: 4,
      title: 'Operation Eyes on the Bend',
      sections: [{ heading: 'HIDDEN-HEADING', body: 'HIDDEN-ORDER' }],
      writtenAt: '2026-11-24T10:00:00Z',
      fragos: [{ day: 2, title: 'Tap the line', sections: [{ heading: 'HIDDEN-HEADING', body: 'HIDDEN-FRAGO' }] }]
    },
    afterAction: { mission: 4, title: 'Eyes on the Bend', days: 1, party: [{ name: 'HIDDEN-NAME', status: 'active' }], support: [], report: {} as never },
    journal: { entries: [{ cycle: 1, title: 'First week in the delta', text: 'HIDDEN-ENTRY', gameTime: 'x' }] }
  } as unknown as TeamBoard
}

describe('headlines for Discord', () => {
  it('say in words what is new, from the board’s headline fields only', () => {
    const b = board()
    const lines = headlines(b, [])
    // A closed tasking, a spot report a player sent from the board, and an old one are not announced.
    expect(lines).toEqual([
      'New tasking: Tax post on the bend (grid square 0408)',
      'New lead: Prisoner snatch',
      'Call-out: Downed pilot (grid square 0607)',
      'Intel report: Sampans at night (grid square 0506)',
      'Intel report: Tax collectors',
      'Spot report: Bunkers along the canal (grid square 0408)',
      'Order out: Operation Eyes on the Bend',
      'FRAGO for day 2: Tap the line',
      'After action report: Eyes on the Bend',
      'Unit journal: First week in the delta'
    ])
    expect(lines.join('\n')).not.toMatch(/HIDDEN/)
    expect(squareOf('0452 0873')).toBe('0408')
    expect(squareOf('near the bend')).toBeUndefined()
  })

  it('cut each one short at 90 characters, on one line', () => {
    const b = board()
    const long = `${'Sampans unloading at the ferry landing\n  after dark '.repeat(5)}end`
    b.reports = [{ id: 9, source: 's', grade: 'B3', subject: long, body: 'b', cycle: 2 }]
    const line = headlines(b, boardMarks(board()).map((m) => m.key))[0]!
    expect(line.startsWith('Intel report: Sampans unloading at the ferry landing after dark Sampans')).toBe(true)
    expect(line).not.toContain('\n')
    expect(line).not.toContain('  ')
    expect(line.endsWith('…')).toBe(true)
    expect(line.length).toBeLessThanOrEqual('Intel report: '.length + 90)
    // Short enough: kept whole.
    b.reports = [{ id: 10, source: 's', grade: 'B3', subject: 'x'.repeat(90), body: 'b', cycle: 2 }]
    expect(headlines(b, [])).toContain(`Intel report: ${'x'.repeat(90)}`)
  })

  it('list only what is new, once each, and leave out the kinds switched off', () => {
    const b = board()
    const before = boardMarks(b).map((m) => m.key)
    expect(headlines(b, before)).toEqual([])
    // Two reports with the same subject make one line.
    b.reports.push({ id: 9, source: 's', grade: 'B3', subject: 'Sampans again', body: 's', cycle: 2 }, { id: 10, source: 's', grade: 'B3', subject: 'Sampans again', body: 's', cycle: 2 })
    b.journal.entries.push({ cycle: 2, title: 'Second week', text: 't', gameTime: 'x' })
    expect(headlines(b, before)).toEqual(['Intel report: Sampans again', 'Unit journal: Second week'])
    expect(headlines(b, before, ['journal'])).toEqual(['Intel report: Sampans again'])
    // The final chapter is not news of its own: the campaign's end is announced once, below.
    const over = { ...b, journal: { entries: [...b.journal.entries, { cycle: 2, title: 'End of tour', text: 'HIDDEN', gameTime: 'x', ending: true as const }] } }
    expect(headlines(over, boardMarks(b).map((m) => m.key))).toEqual([])
    // A new order for the same mission (written again) is news; a closed tasking is not.
    b.order = { ...b.order!, writtenAt: '2026-11-25T10:00:00Z' }
    b.items.push({ id: 11, kind: 'tasking', type: 't', target: 'HIDDEN-CLOSED', summary: 's', status: 'Closed', active: false, issuedCycle: 2 })
    expect(headlines(b, before, ['journal', 'report'])).toEqual(['Order out: Operation Eyes on the Bend'])
  })

  it('go out as one message naming where, with links that show as their words only', () => {
    const message = announcement('Game Warden (Alpha Squad)', ['Intel report: Sampans at night', 'Order out: Eyes on the Bend'], URL)
    expect(message.split('\n')).toEqual([
      '**New in Game Warden (Alpha Squad)**',
      '• Intel report: Sampans at night',
      '• Order out: Eyes on the Bend',
      `[Read the Order](${URL}/order)`,
      `[Team Boards](${URL})`
    ])
    // With no new order there is no link to it; with no address, no link at all.
    expect(announcement('Game Warden', ['Intel report: x'], URL)).not.toContain('Read the Order')
    expect(announcement('Game Warden', ['Order out: x'], undefined)).not.toContain('](')
  })
})

describe('a Discord webhook', () => {
  it('is kept only as a discord.com webhook address', () => {
    expect(cleanWebhook(HOOK)).toBe(HOOK)
    expect(cleanWebhook(HOOK.replace('discord.com', 'discordapp.com') + '/')).toBe(HOOK)
    expect(cleanWebhook(HOOK.replace('discord.com', 'evil.com'))).toBeUndefined()
    expect(cleanWebhook('http://discord.com/api/webhooks/123456789/abcdefghijklmnopqrstuvwxyz')).toBeUndefined()
    expect(cleanWebhook(42)).toBeUndefined()
  })

  it('is posted to with mentions off, and waits once when Discord asks', async () => {
    const calls: { url: string; body: unknown }[] = []
    let first = true
    const fetch: DiscordFetch = async (url, init) => {
      calls.push({ url, body: JSON.parse(String(init.body ?? '{}')) })
      if (first) {
        first = false
        return { status: 429, json: async () => ({ retry_after: 0.01 }) }
      }
      return { status: 200, json: async () => ({}) }
    }
    expect(await postWebhook(HOOK, '@everyone hello', fetch)).toEqual({ ok: true })
    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual({ url: `${HOOK}?wait=true`, body: { content: '@everyone hello', allowed_mentions: { parse: [] } } })
    expect(await postWebhook(HOOK, 'x', async () => ({ status: 404, json: async () => ({}) }))).toEqual({ ok: false, message: expect.stringContaining('no longer knows') })
  })
})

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

describe('receipts from the inbox', () => {
  const posts: { url: string; content: string }[] = []
  const post = async (url: string, init: { body: string }) => posts.push({ url, content: (JSON.parse(init.body) as { content: string }).content })
  const env = () => ({ INBOX: new MemoryKv(), INBOX_KEY: 'secret-key' })
  const call = (e: ReturnType<typeof env>, path: string, body: string, key?: string) =>
    worker.fetch(new Request(`https://rwbm-x.me.workers.dev${path}`, { method: 'POST', body, headers: key ? { Authorization: `Bearer ${key}` } : {} }), e, undefined, post)

  it('go only to the channel the app gave, name the sender and the campaign, and never what the report says', async () => {
    const e = env()
    posts.length = 0
    expect((await call(e, '/config', JSON.stringify({ lookups: { L1: { name: 'PO2 Miller', team: 'Alpha Squad' } }, hook: HOOK }))).status).toBe(401)
    const configured = await call(e, '/config', JSON.stringify({ lookups: { L1: { name: 'PO2 Miller', team: 'Alpha Squad' }, L2: { name: 'PO3 Ruiz' } }, hook: HOOK, campaigns: { k3y: 'Game Warden' } }), 'secret-key')
    expect(await configured.json()).toEqual({ ok: true, codes: 2 })
    await call(e, '/submit', JSON.stringify({ id: 'a', sig: 's', kind: 'spot', lookup: 'L1', campaign: 'k3y', team: 1, payload: { activity: 'SECRET-ACTIVITY' } }))
    // Signing in to write is not a report: no receipt.
    await call(e, '/submit', JSON.stringify({ id: 'b', sig: 's', kind: 'opened', lookup: 'L2', campaign: 'k3y', team: 2, payload: {} }))
    // A code the app never told it of is refused and nothing is kept.
    expect((await call(e, '/submit', JSON.stringify({ id: 'c', sig: 's', kind: 'spot', lookup: 'unknown', payload: {} }))).status).toBe(403)
    expect(posts).toEqual([{ url: HOOK, content: "Spot report received from PO2 Miller (Alpha Squad), Game Warden. The Game Master's app takes it in when it next checks." }])
    // A second one straight after from the same sign-in is kept, but not announced again.
    await call(e, '/submit', JSON.stringify({ id: 'd', sig: 's', kind: 'spot', lookup: 'L1', campaign: 'k3y', team: 1, payload: {} }))
    expect(posts).toHaveLength(1)
    expect([...e.INBOX.data.keys()].filter((k) => k.startsWith('msg:'))).toHaveLength(3)
    // A webhook that is not Discord's is never kept, so no receipt goes anywhere else.
    const other = env()
    await call(other, '/config', JSON.stringify({ lookups: { L9: { name: 'X' } }, hook: 'https://evil.com/x' }), 'secret-key')
    expect(JSON.parse(other.INBOX.data.get('config:receipts')!)).not.toHaveProperty('hook')
  })
})

// Cloudflare's API, just enough to deploy the inbox once.
const fakeCloudflare = (): CfFetch => async (url, init = {}) => {
  const path = url.replace('https://api.cloudflare.com/client/v4', '')
  const reply = (result: unknown) => ({ status: 200, json: async () => ({ success: true, result, errors: [] }) })
  if (path.startsWith('/accounts?')) return reply([{ id: 'acc1', name: 'My account' }])
  if (path === '/accounts/acc1/workers/subdomain') return reply({ subdomain: 'mysub' })
  if (path.startsWith('/accounts/acc1/storage/kv/namespaces')) return init.method === 'POST' ? reply({ id: 'ns1', title: 'x' }) : reply([])
  return reply({})
}

describe('announcing on Publish', () => {
  let h: SiteHarness
  let gh: FakeGitHub
  let kv: MemoryKv
  let id: string
  let discord: { url: string; content: string }[]
  let discordDown: boolean

  const addReport = (campaign: string, subject: string) => {
    const report = prepareReport({ source: 'agent-net', reliability: 'B', credibility: 3, map: 'rtbf_tien_giang', grid: '0500 0600', subject, body: `HIDDEN-BODY of ${subject}` }, h.campaigns.get(campaign)!)
    if ('problem' in report) throw new Error(report.problem)
    new BriefingStore(h.campaigns).addReport(campaign, report.value)
  }
  const key = (campaign: string) => h.site.shown().find((c) => c.id === campaign)!.key

  beforeEach(() => {
    gh = new FakeGitHub()
    kv = new MemoryKv()
    discord = []
    discordDown = false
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
        if (init.method === 'GET') return { status: 200, json: async () => ({ channel_id: '900000000000000001', guild_id: '800000000000000001' }) }
        if (discordDown) return { status: 500, json: async () => ({}) }
        // A post with files is multipart: kept whole, as text.
        discord.push({ url, content: typeof init.body === 'string' ? (JSON.parse(init.body) as { content: string }).content : Buffer.from((init.body ?? new Uint8Array()) as Uint8Array).toString('utf8') })
        return { status: 204, json: async () => ({}) }
      }
    })
    id = h.campaign()
    h.service.setToken(gh.token)
    h.service.setRepo('me/team-boards')
  })
  afterEach(() => h.done())

  it('posts what is new to the group’s one channel, naming the campaign and team, starting from what the boards held when the webhook was saved', async () => {
    addReport(id, 'Old sampans')
    expect(await h.service.setWebhook('not a webhook')).toEqual({ ok: false, message: expect.stringContaining('not a Discord webhook') })
    const saved = await h.service.setWebhook(HOOK)
    expect(saved).toMatchObject({ ok: true, view: { discord: { webhook: '…5678', off: [], receipts: true } } })
    // The address itself never goes back to the window.
    expect(JSON.stringify(saved)).not.toContain('abcdefghijklmnop')
    await h.service.publish()
    expect(discord).toEqual([])

    addReport(id, 'New sampans')
    const published = await h.service.publish()
    expect(published).toMatchObject({ ok: true, message: expect.stringContaining('Posted to Discord for Game Warden (Alpha Squad), Game Warden (Bravo Squad).') })
    // Every report is on every board: one message per board, both to the one webhook.
    expect(discord.map((d) => d.url)).toEqual([`${HOOK}?wait=true`, `${HOOK}?wait=true`])
    const url = `https://me.github.io/team-boards/#${key(id)}`
    expect(discord[0]!.content).toBe(`**New in Game Warden (Alpha Squad)**\n• Intel report: New sampans (grid square 0506)\n[Team Boards](${url}/1)`)
    expect(discord[1]!.content).toContain('**New in Game Warden (Bravo Squad)**')
    expect(discord[1]!.content).toContain(`[Team Boards](${url}/2)`)
    expect(discord.map((d) => d.content).join('\n')).not.toMatch(/Old sampans|HIDDEN/)
    // Nothing new: nothing posted.
    await h.service.publish()
    expect(discord).toHaveLength(2)
  })

  it('takes a campaign newly shown as already told, then posts its news under its own name', async () => {
    await h.service.setWebhook(HOOK)
    await h.service.publish()
    const second = h.campaign('Second Op')
    addReport(second, 'Already there')
    await h.service.publish()
    expect(discord).toEqual([])
    addReport(second, 'Fresh one')
    await h.service.publish()
    expect(discord.map((d) => d.content.split('\n')[0])).toEqual(['**New in Second Op (Alpha Squad)**', '**New in Second Op (Bravo Squad)**'])
    expect(discord[0]!.content).toContain('Intel report: Fresh one')
  })

  it('never lets anything of the enemy reach a headline', async () => {
    await h.service.setWebhook(HOOK)
    await h.service.publish()
    const human = { actor: 'human' as const }
    h.world.apply(id, { op: 'create', table: 'entity', values: { name: 'ENEMY CAMP', kind: 'camp', side: 'opfor', theater: 1, map: 'rtbf_tien_giang', grid: '0300 0400', status: 'active', description: 'ENEMY CAMP notes' } }, human)
    h.world.apply(id, { op: 'create', table: 'entity', values: { name: 'Push', kind: 'goal', side: 'opfor', theater: 1, status: 'active', description: 'ENEMY GOAL', measure: 'loads', number: 3, target: 10 } }, human)
    h.world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'opfor', belief: 'ENEMY BELIEF', status: 'reported', map: 'rtbf_tien_giang', grid: '0310 0410' } }, human)
    h.world.apply(id, { op: 'create', table: 'knowledge', values: { side: 'blufor', belief: 'Bunkers along the canal', status: 'reported', map: 'rtbf_tien_giang', grid: '0305 0405' } }, human)
    expect(h.missions.setWorkingTeam(id, 1)).toMatchObject({ ok: true })
    expect(h.missions.saveDraft(id, { ...h.missions.view(id)!.mission, title: 'Eyes on the Bend', concept: 'ENEMY CONCEPT', guidance: 'ENEMY GUIDANCE' })).toMatchObject({ ok: true })
    h.missions.setBrief(id, { title: 'Operation Eyes on the Bend', sections: [{ heading: '1. SITUATION', body: 'The tax post on the bend.' }], directorNotes: 'ENEMY NOTES', writtenAt: '2026-12-11T10:00:00Z' })
    addReport(id, 'Sampans at night')
    await h.service.publish()
    const all = discord.map((d) => d.content).join('\n')
    expect(all).toContain('Spot report: Bunkers along the canal (grid square 0304)')
    expect(all).toContain('Order out: Operation Eyes on the Bend')
    expect(all).toContain(`[Read the Order](https://me.github.io/team-boards/#${key(id)}/1/order)`)
    expect(all).not.toMatch(/ENEMY|HIDDEN/)
  })

  it('tries again at the next Publish when Discord could not be reached, and keeps quiet for kinds switched off', async () => {
    await h.service.setWebhook(HOOK)
    await h.service.publish()
    addReport(id, 'A')
    discordDown = true
    expect(await h.service.publish()).toMatchObject({ ok: true, message: expect.stringContaining('Could not post to Discord for Game Warden (Alpha Squad)') })
    expect(h.service.view().discord.lastAnnounce).toMatchObject({ ok: false })
    discordDown = false
    await h.service.publish()
    expect(discord).toHaveLength(2)
    expect(h.service.view().discord.lastAnnounce).toMatchObject({ ok: true })
    expect((await h.service.setAnnounce({ off: ['report', 'nonsense'] })).ok).toBe(true)
    expect(h.service.view().discord.off).toEqual(['report'])
    addReport(id, 'B')
    await h.service.publish()
    expect(discord).toHaveLength(2)
  })

  it('posts nothing with no webhook, and takes the boards as told', async () => {
    await h.service.publish()
    addReport(id, 'Unheard')
    await h.service.publish()
    expect(discord).toEqual([])
    await h.service.setWebhook(HOOK)
    await h.service.publish()
    expect(discord).toEqual([])
  })

  it('posts a link to a team’s order on the site, never the order itself, only when someone presses it, in either mode', async () => {
    expect(await h.service.postOrder(id, 1)).toMatchObject({ ok: false, message: 'Save the channel’s webhook on Player Access first.' })
    await h.service.setWebhook(HOOK)
    expect(await h.service.postOrder(id, 1)).toMatchObject({ ok: false, message: 'Alpha Squad has no order on its board to post.' })
    expect(h.missions.setWorkingTeam(id, 1)).toMatchObject({ ok: true })
    expect(h.missions.saveDraft(id, { ...h.missions.view(id)!.mission, title: 'Eyes on the Bend', concept: 'SECRET-CONCEPT', guidance: 'SECRET-GUIDANCE' })).toMatchObject({ ok: true })
    h.missions.setBrief(id, { title: "PATROL LEADER'S ORDER. OPERATION EYES ON THE BEND.\nSQUAD ALPHA.", sections: [{ heading: '1. SITUATION', body: 'The tax post on the bend.' }], directorNotes: 'SECRET-NOTES', writtenAt: '2026-12-11T10:00:00Z' })
    // Either mode: the team posts it from the S-3 Shop.
    h.gm.on = false
    const before = discord.length
    // The site is behind the new order: it is published first, so the link opens it.
    const posted = await h.service.postOrder(id, 1)
    expect(posted).toMatchObject({ ok: true, message: expect.stringContaining("Posted a link to Alpha Squad's order to the channel. The site was published first") })
    expect(h.service.status()).toMatchObject({ upToDate: true })
    const sent = discord.slice(before).map((d) => d.content)
    const post = sent[sent.length - 1]!
    const key = h.site.shown().find((c) => c.id === id)!.key
    expect(post).toContain("PATROL LEADER'S ORDER. OPERATION EYES ON THE BEND.")
    expect(post).toContain(`[Read the Order](https://me.github.io/team-boards/#${key}/1/order)`)
    expect(post).not.toContain('The tax post on the bend.')
    expect(post).not.toContain('filename=')
    expect(sent.join(' ')).not.toMatch(/SECRET/)
    // Once it is up to date, nothing is published again.
    const version = h.service.view().version
    expect(await h.service.postOrder(id, 1)).toMatchObject({ ok: true, message: "Posted a link to Alpha Squad's order to the channel." })
    expect(h.service.view().version).toBe(version)
    // A campaign not shown has no link to give.
    h.gm.on = true
    h.site.setShown(id, false)
    expect(await h.service.postOrder(id, 1)).toMatchObject({ ok: false, message: expect.stringContaining('Show on the site') })
    h.site.setShown(id, true)
    expect(await h.service.postOrder(id, 2)).toMatchObject({ ok: false, message: 'Bravo Squad has no order on its board to post.' })
    expect(await h.service.postOrder(id, 9)).toMatchObject({ ok: false, message: 'That team is not active.' })
  })

  it('tells the inbox where receipts go and who holds a code', async () => {
    h.service.setCloudflareToken('cf-token-0000000000000000000000000000')
    expect(await h.service.setupInbox()).toMatchObject({ ok: true })
    const issued = await h.service.issue(MILLER)
    if (!issued.ok || !issued.code) throw new Error('no code')
    await h.service.setWebhook(HOOK)
    const config = JSON.parse(kv.data.get('config:receipts')!) as { lookups: Record<string, { name: string; team?: string }>; hook?: string; campaigns: Record<string, string> }
    expect(Object.values(config.lookups)).toEqual([{ name: 'Miller', team: 'Alpha Squad', as: { [key(id)]: 'PO2 Miller' } }])
    expect(config.hook).toBe(HOOK)
    expect(config.campaigns).toEqual({ [key(id)]: 'Game Warden' })
    expect(h.service.view().discord.lastReceipts).toMatchObject({ ok: true, message: 'The inbox knows 1 code and posts receipts to the channel.' })
    // Switched off, the inbox is told of no channel.
    await h.service.setAnnounce({ receipts: false })
    expect(JSON.parse(kv.data.get('config:receipts')!)).not.toHaveProperty('hook')
    // The lookup the Worker holds is the player's own: a report signed with that code gets a receipt.
    await h.service.setAnnounce({ receipts: true })
    const lookup = Object.keys((JSON.parse(kv.data.get('config:receipts')!) as { lookups: object }).lookups)[0]!
    const posts: string[] = []
    const signed = await signSubmission({ lookup, signKey: 'AAAA' }, { kind: 'spot', campaign: key(id), team: 1, boardVersion: 1, sentAt: 'x', payload: {} })
    await worker.fetch(new Request('https://x.workers.dev/submit', { method: 'POST', body: JSON.stringify(signed) }), { INBOX: kv, INBOX_KEY: 'k' }, undefined, async (url: string) => posts.push(url))
    expect(posts).toEqual([HOOK])
  })
})

describe('a campaign that has ended', () => {
  it('links to its two summaries by the names its unit gives them', () => {
    const posts = (id: 'seal' | 'sog') => campaignMarks({ name: 'Test', ended: 'x', otherSide: true, summaries: getProfile(id).summaries }).map((mark) => campaignPost(mark, 'https://site/#k').split('\n')[1])
    expect(posts('seal')).toEqual(['[SEAL Campaign Summary](https://site/#k/ending)', '[VC Side Summary](https://site/#k/other-side)'])
    expect(posts('sog')).toEqual(['[MACV SOG Campaign Summary](https://site/#k/ending)', '[NVA Side Summary](https://site/#k/other-side)'])
  })
})
