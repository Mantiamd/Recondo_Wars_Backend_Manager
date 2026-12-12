import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker, { type InboxKv } from '../worker/index.js'
import workerSource from '../worker/index.js?raw'
import { KeyStore } from '../src/main/ai/keyStore'
import type { CfFetch } from '../src/main/cloudflare'
import { cleanWebhook, postWebhook, type DiscordFetch } from '../src/main/discord'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { PlayerAccessService } from '../src/main/playerAccess'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { announcement, boardMarks, headlines, squareOf } from '../src/shared/announce'
import type { TeamBoard } from '../src/shared/board'
import { prepareReport } from '../src/shared/briefing'
import { signSubmission } from '../src/shared/boardCrypto'
import { FakeGitHub } from './fakeGitHub'

const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABCDEF-123'

// A board with a secret in every piece of text it holds: none may reach a headline.
function secretBoard(): TeamBoard {
  return {
    team: { id: 1, name: 'Alpha Squad' },
    items: [
      { id: 1, kind: 'tasking', type: 'SECRET-TYPE', target: 'SECRET-TARGET', grid: '04520873', summary: 'SECRET-SUMMARY', status: 'Issued', active: true, issuedCycle: 1, response: 'SECRET-RESPONSE' },
      { id: 2, kind: 'leads', type: 'x', target: 'x', summary: 'x', status: 'Closed', active: false, issuedCycle: 1 }
    ],
    reports: [
      { id: 7, source: 'SECRET-SOURCE', grade: 'B3', subject: 'SECRET-SUBJECT', body: 'SECRET-BODY', cycle: 1, grid: '0510 0610' },
      { id: 8, source: 's', grade: 'B3', subject: 's', body: 's', cycle: 1 }
    ],
    spotReports: [
      { id: 3, belief: 'SECRET-BELIEF', status: 'Probable', old: false, source: 'SECRET-SOURCE', grid: '0452 0873' },
      { id: 4, belief: 'SECRET-OWN', status: 'Probable', old: false, source: 'PO2 SECRET-NAME (Alpha Squad), from the team board' },
      { id: 5, belief: 'SECRET-OLD', status: 'Probable', old: true }
    ],
    order: { mission: 4, title: 'SECRET-TITLE', sections: [{ heading: 'SECRET-HEADING', body: 'SECRET-ORDER' }], writtenAt: '2026-11-24T10:00:00Z' },
    afterAction: { mission: 4, title: 'SECRET-AAR', days: 1, party: [{ name: 'SECRET-NAME', status: 'active' }], report: {} as never },
    journal: { entries: [{ cycle: 1, title: 'SECRET-JOURNAL', text: 'SECRET-ENTRY', gameTime: 'x' }] }
  } as unknown as TeamBoard
}

describe('headlines for Discord', () => {
  it('name the kind and the grid square, and nothing the board says', () => {
    const board = secretBoard()
    const lines = headlines(board, [])
    // A spot report a player sent from the board, or an old one, is not announced.
    expect(lines).toEqual(['New tasking (grid square 0408).', 'New intel report (grid square 0506).', 'New intel report.', 'New spot report (grid square 0408).', 'The order is ready.', 'The after action report is ready.', 'A new entry in the unit journal.'])
    const message = announcement(board.team.name, lines, 'https://me.github.io/team-boards/')
    expect(message).toContain('Alpha Squad')
    // The link shows as its words only.
    expect(message.split('\n').at(-1)).toBe('[Team Boards](https://me.github.io/team-boards/)')
    expect(message).not.toMatch(/SECRET/)
    // A new order brings a link that opens the board at it; with no new order there is none.
    expect(message.split('\n').at(-2)).toBe('[Read the Order](https://me.github.io/team-boards/#order)')
    expect(announcement('Alpha Squad', ['New intel report.'], 'https://me.github.io/team-boards/')).not.toContain('Read the Order')
    expect(announcement('Alpha Squad', ['The order is ready.'], undefined)).not.toContain('](')
  })

  it('list only what is new, leave out the kinds switched off, and count repeats', () => {
    const board = secretBoard()
    const before = boardMarks(board).map((m) => m.key)
    expect(headlines(board, before)).toEqual([])
    board.reports.push({ id: 9, source: 's', grade: 'B3', subject: 's', body: 's', cycle: 2 }, { id: 10, source: 's', grade: 'B3', subject: 's', body: 's', cycle: 2 })
    board.journal.entries.push({ cycle: 2, title: 't', text: 't', gameTime: 'x' })
    expect(headlines(board, before)).toEqual(['New intel report. (×2)', 'A new entry in the unit journal.'])
    expect(headlines(board, before, ['journal'])).toEqual(['New intel report. (×2)'])
    // A new order for the same mission (written again) is news; a closed tasking is not.
    board.order = { ...board.order!, writtenAt: '2026-11-25T10:00:00Z' }
    expect(headlines(board, before, ['journal', 'report'])).toEqual(['The order is ready.'])
    expect(squareOf('0452 0873')).toBe('0408')
    expect(squareOf('near the bend')).toBeUndefined()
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

  it('go only where the app said, name the team and the kind, and never what the report says', async () => {
    const e = env()
    posts.length = 0
    expect((await call(e, '/config', JSON.stringify({ receipts: { L1: { team: 'Alpha Squad', hook: HOOK } } }))).status).toBe(401)
    const configured = await call(e, '/config', JSON.stringify({ receipts: { L1: { team: 'Alpha Squad', hook: HOOK, name: 'PO2 Miller' }, L2: { team: 'Bravo', hook: 'https://evil.com/x' } } }), 'secret-key')
    expect(await configured.json()).toEqual({ ok: true, receipts: 1 })
    await call(e, '/submit', JSON.stringify({ id: 'a', sig: 's', kind: 'spot', lookup: 'L1', payload: { activity: 'SECRET-ACTIVITY' } }))
    await call(e, '/submit', JSON.stringify({ id: 'b', sig: 's', kind: 'spot', lookup: 'L2', payload: {} }))
    await call(e, '/submit', JSON.stringify({ id: 'c', sig: 's', kind: 'spot', lookup: 'unknown', payload: {} }))
    expect(posts).toEqual([{ url: HOOK, content: "Spot report received from PO2 Miller (Alpha Squad). The Game Master's app takes it in when it next checks." }])
    // A second one straight after from the same sign-in is kept, but not announced again.
    await call(e, '/submit', JSON.stringify({ id: 'd', sig: 's', kind: 'spot', lookup: 'L1', payload: {} }))
    expect(posts).toHaveLength(1)
    expect([...e.INBOX.data.keys()].filter((k) => k.startsWith('msg:'))).toHaveLength(4)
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
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let briefing: BriefingStore
  let service: PlayerAccessService
  let gh: FakeGitHub
  let kv: MemoryKv
  let id: string
  let discord: { url: string; content: string }[]
  let discordDown: boolean
  let missions: MissionService

  const store = (file: string) => new KeyStore(join(dir, file), { isAvailable: () => true, encrypt: (plain) => Buffer.from(plain), decrypt: (b) => b.toString() })
  const addReport = (subject: string) => {
    const report = prepareReport({ source: 'agent-net', reliability: 'B', credibility: 3, map: 'rtbf_tien_giang', grid: '0500 0600', subject, body: `${subject} body` }, campaigns.get(id)!)
    if ('problem' in report) throw new Error(report.problem)
    briefing.addReport(id, report.value)
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-announce-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    briefing = new BriefingStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    gh = new FakeGitHub()
    kv = new MemoryKv()
    discord = []
    discordDown = false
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
      discordFetch: async (url, init) => {
        if (init.method === 'GET') return { status: 200, json: async () => ({ channel_id: '900000000000000001', guild_id: '800000000000000001' }) }
        if (discordDown) return { status: 500, json: async () => ({}) }
        // A post with files is multipart: kept whole, as text.
        discord.push({ url, content: typeof init.body === 'string' ? (JSON.parse(init.body) as { content: string }).content : Buffer.from((init.body ?? new Uint8Array()) as Uint8Array).toString('utf8') })
        return { status: 204, json: async () => ({}) }
      },
      iterations: 1000
    })
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Alpha Squad', status: 'active' } }, { actor: 'human' })
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Bravo Squad', status: 'active' } }, { actor: 'human' })
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', team: 1, status: 'active' } }, { actor: 'human' })
    service.setToken(id, gh.token)
    service.setRepo(id, 'me/team-boards')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('posts what is new to the team’s channel only, starting from what the board held when the webhook was saved', async () => {
    addReport('OLD-SUBJECT')
    expect(await service.setWebhook(id, 1, 'not a webhook')).toEqual({ ok: false, message: expect.stringContaining('not a Discord webhook') })
    const saved = await service.setWebhook(id, 1, HOOK)
    expect(saved).toMatchObject({ ok: true, view: { discord: { teams: [{ id: 1, name: 'Alpha Squad', webhook: '…5678' }, { id: 2, name: 'Bravo Squad' }], off: [], receipts: true } } })
    // The address itself never goes back to the window.
    expect(JSON.stringify(saved)).not.toContain('abcdefghijklmnop')
    await service.publish(id)
    expect(discord).toEqual([])

    addReport('NEW-SUBJECT')
    const published = await service.publish(id)
    expect(published).toMatchObject({ ok: true, message: expect.stringContaining('Posted to Discord for Alpha Squad.') })
    expect(discord).toHaveLength(1)
    expect(discord[0]!.url).toBe(`${HOOK}?wait=true`)
    expect(discord[0]!.content).toContain('New intel report (grid square 0506).')
    expect(discord[0]!.content).not.toMatch(/SUBJECT/)
    // Nothing new: nothing posted.
    await service.publish(id)
    expect(discord).toHaveLength(1)
  })

  it('posts a team’s order to its channel only when asked, as its board shows it', async () => {
    expect(await service.postOrder(id, 1)).toMatchObject({ ok: false, message: 'Alpha Squad has no webhook. Save one for its channel first.' })
    await service.setWebhook(id, 1, HOOK)
    expect(await service.postOrder(id, 1)).toMatchObject({ ok: false, message: 'Alpha Squad has no order on its board to post.' })
    expect(missions.setWorkingTeam(id, 1)).toMatchObject({ ok: true })
    expect(missions.saveDraft(id, { ...missions.view(id)!.mission, title: 'Eyes on the Bend', concept: 'SECRET-CONCEPT', guidance: 'SECRET-GUIDANCE' })).toMatchObject({ ok: true })
    missions.setBrief(id, { title: "PATROL LEADER'S ORDER. OPERATION EYES ON THE BEND.\nSQUAD ALPHA.", sections: [{ heading: '1. SITUATION', body: 'The tax post on the bend.' }], directorNotes: 'SECRET-NOTES', writtenAt: '2026-12-11T10:00:00Z' })
    const posted = await service.postOrder(id, 1)
    expect(posted).toMatchObject({ ok: true, message: "Posted Alpha Squad's order to its channel." })
    expect(discord).toHaveLength(1)
    const sent = discord[0]!.content
    expect(sent).toContain(`filename="PATROL-LEADERS-ORDER-OPERATION-EYES-ON-THE-BEND-Patrol-Leaders-Order.txt"`)
    expect(sent).toContain('The tax post on the bend.')
    expect(sent).toContain('Alpha Squad')
    expect(sent).not.toMatch(/SECRET/)
    // Never another team's, and never without a webhook of its own.
    expect(await service.postOrder(id, 2)).toMatchObject({ ok: false, message: 'Bravo Squad has no webhook. Save one for its channel first.' })
    expect(await service.postOrder(id, 9)).toMatchObject({ ok: false, message: 'That team is not active.' })
  })

  it('tries again at the next Publish when Discord could not be reached, and keeps quiet for kinds switched off', async () => {
    await service.setWebhook(id, 1, HOOK)
    addReport('A')
    discordDown = true
    expect(await service.publish(id)).toMatchObject({ ok: true, message: expect.stringContaining('Could not post to Discord for Alpha Squad') })
    expect(service.view(id)!.discord.lastAnnounce).toMatchObject({ ok: false })
    discordDown = false
    await service.publish(id)
    expect(discord).toHaveLength(1)
    expect((await service.setAnnounce(id, { off: ['report', 'nonsense'] })).ok).toBe(true)
    expect(service.view(id)!.discord.off).toEqual(['report'])
    addReport('B')
    await service.publish(id)
    expect(discord).toHaveLength(1)
  })

  it('tells the inbox where receipts go, for the codes of teams that have a webhook', async () => {
    service.setCloudflareToken(id, 'cf-token-0000000000000000000000000000')
    expect(await service.setupInbox(id)).toMatchObject({ ok: true })
    const issued = await service.issue(id, 1)
    if (!issued.ok || !issued.code) throw new Error('no code')
    await service.setWebhook(id, 1, HOOK)
    const config = JSON.parse(kv.data.get('config:receipts')!) as { receipts: Record<string, { team: string; hook: string }> }
    expect(Object.values(config.receipts)).toEqual([{ team: 'Alpha Squad', hook: HOOK, name: 'PO2 Miller' }])
    expect(service.view(id)!.discord.lastReceipts).toMatchObject({ ok: true, message: 'The inbox posts receipts for 1 team.' })
    // Switched off, the inbox is told to post none.
    await service.setAnnounce(id, { receipts: false })
    expect(JSON.parse(kv.data.get('config:receipts')!)).toMatchObject({ receipts: {} })
    // The lookup the Worker holds is the player's own: a report signed with that code gets a receipt.
    await service.setAnnounce(id, { receipts: true })
    const lookup = Object.keys((JSON.parse(kv.data.get('config:receipts')!) as { receipts: object }).receipts)[0]!
    const posts: string[] = []
    const signed = await signSubmission({ lookup, signKey: 'AAAA' }, { kind: 'spot', boardVersion: 1, sentAt: 'x', payload: {} })
    await worker.fetch(new Request('https://x.workers.dev/submit', { method: 'POST', body: JSON.stringify(signed) }), { INBOX: kv, INBOX_KEY: 'k' }, undefined, async (url) => posts.push(url))
    expect(posts).toEqual([HOOK])
  })
})
