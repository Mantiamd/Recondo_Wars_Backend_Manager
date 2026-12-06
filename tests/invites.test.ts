import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KeyStore } from '../src/main/ai/keyStore'
import { identifyOnce, sendDirect, serverMembers, type DiscordFetch, type GatewaySocket } from '../src/main/discord'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { PlayerAccessService } from '../src/main/playerAccess'
import { RosterService } from '../src/main/roster'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { RosterStore } from '../src/main/storage/rosterStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { openSite } from '../src/shared/boardCrypto'
import { inviteText } from '../src/shared/playerAccess'
import { suggestDiscordMatches, type RosterMember } from '../src/shared/roster'
import { FakeGitHub } from './fakeGitHub'

const BOT = 'MTEx.' + 'b'.repeat(60)
const member = (id: string, name: string, discordId = ''): RosterMember => ({ id, name, team: null, notes: '', inGroup: true, discordName: '', discordId, picture: '', roles: [], pageNotes: '' })

describe('pairing players with Discord accounts', () => {
  it('pairs a name with the one account that goes by it, and leaves the rest to choose', () => {
    const discord = [
      { id: '100000000000000001', username: 'miller68', names: ['Miller', 'Doc Miller', 'miller68'] },
      { id: '100000000000000002', username: 'jones', names: ['jones'] },
      { id: '100000000000000003', username: 'jones_too', names: ['Jones'] },
      { id: '100000000000000004', username: 'ortiz', names: ['ortiz'] }
    ]
    const roster = [member('1111111111111111', 'Miller'), member('2222222222222222', 'Jones'), member('3333333333333333', 'Ortiz', '100000000000000009'), member('4444444444444444', 'Nobody')]
    // Two accounts go by Jones: not guessed. Ortiz is paired already.
    expect(suggestDiscordMatches(roster, discord)).toEqual({ '1111111111111111': '100000000000000001' })
  })

  it('writes the invite, with the link as words in Discord', () => {
    const plain = inviteText({ campaign: 'Operation Cherry', team: 'JSAR', name: 'PO2 Miller', url: 'https://me.github.io/team-boards/', code: 'AAAA-BBBB-CCCC' })
    expect(plain).toContain('Open https://me.github.io/team-boards/ and sign in with your code: `AAAA-BBBB-CCCC`')
    expect(plain).toContain('PO2 Miller, you are in JSAR.')
    expect(inviteText({ campaign: 'C', name: 'M', url: 'https://me.github.io/team-boards/', code: 'X', discord: true })).toContain('Open [Team Boards](https://me.github.io/team-boards/)')
  })
})

describe('Discord for invites', () => {
  it('says what to switch on when Discord will not list a server’s members', async () => {
    const fetch: DiscordFetch = async () => ({ status: 403, json: async () => ({ message: 'Missing Access' }) })
    expect(await serverMembers(BOT, '800000000000000001', fetch)).toEqual({ ok: false, message: expect.stringContaining('Server Members Intent') })
    const listed: DiscordFetch = async () => ({
      status: 200,
      json: async () => [
        { nick: 'Doc', user: { id: '100000000000000001', username: 'miller68', global_name: 'Miller' } },
        { user: { id: '100000000000000099', username: 'somebot', bot: true } }
      ]
    })
    expect(await serverMembers(BOT, '800000000000000001', listed)).toEqual({ ok: true, value: [{ id: '100000000000000001', username: 'miller68', names: ['Doc', 'Miller', 'miller68'] }] })
  })

  it('says in plain words why a direct message could not be sent', async () => {
    const refusing: DiscordFetch = async (url) =>
      url.endsWith('/users/@me/channels') ? { status: 200, json: async () => ({ id: '555555555555555555' }) } : { status: 403, json: async () => ({ code: 50007, message: 'Cannot send messages to this user' }) }
    expect(await sendDirect(BOT, '100000000000000001', 'hello', refusing)).toEqual({ ok: false, message: expect.stringContaining('direct messages from server members') })
  })

  it('connects to the gateway once: hello, identify with the token, ready, gone', async () => {
    const sent: string[] = []
    let closed = false
    const socket: GatewaySocket = {
      send: (data) => {
        sent.push(data)
        setTimeout(() => socket.onmessage?.({ data: JSON.stringify({ op: 0, t: 'READY', d: {} }) }), 0)
      },
      close: () => {
        closed = true
      },
      onmessage: null,
      onerror: null,
      onclose: null
    }
    const done = identifyOnce(BOT, () => {
      setTimeout(() => socket.onmessage?.({ data: JSON.stringify({ op: 10, d: { heartbeat_interval: 41250 } }) }), 0)
      return socket
    })
    expect(await done).toEqual({ ok: true })
    expect(JSON.parse(sent[0]!)).toMatchObject({ op: 2, d: { token: BOT, intents: 0 } })
    expect(closed).toBe(true)
  })
})

describe('Send invites', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let roster: RosterService
  let service: PlayerAccessService
  let gh: FakeGitHub
  let id: string
  let dms: { to: string; content: string }[]
  let identified: boolean

  const store = (file: string) => new KeyStore(join(dir, file), { isAvailable: () => true, encrypt: (plain) => Buffer.from(plain), decrypt: (b) => b.toString() })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-invites-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    const missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    gh = new FakeGitHub()
    dms = []
    identified = false
    let channel = ''
    const discordFetch: DiscordFetch = async (url, init) => {
      if (url.endsWith('/users/@me/channels')) {
        channel = (JSON.parse(String(init.body)) as { recipient_id: string }).recipient_id
        return { status: 200, json: async () => ({ id: `dm-${channel}` }) }
      }
      if (url.includes('/channels/dm-')) {
        // Discord asks for one gateway connection before the bot's first message.
        if (!identified) return { status: 400, json: async () => ({ code: 40001, message: 'Bot must connect to gateway first' }) }
        dms.push({ to: channel, content: (JSON.parse(String(init.body)) as { content: string }).content })
        return { status: 200, json: async () => ({ id: 'm' }) }
      }
      return { status: 404, json: async () => ({}) }
    }
    const botStore = store('bot.bin')
    botStore.save(BOT)
    roster = new RosterService(campaigns, new RosterStore(join(dir, 'roster.sqlite')), { botStore, fetch: discordFetch })
    const webDir = join(dir, 'web')
    mkdirSync(webDir)
    writeFileSync(join(webDir, 'index.html'), '<title>Team Board</title>')
    let gatewayDone = false
    service = new PlayerAccessService(campaigns, maps, missions, () => true, {
      webDir,
      tokenStore: store('gh.bin'),
      fetch: gh.fetch,
      discordBotStore: botStore,
      discordFetch,
      roster: () => roster.roster(),
      gatewayMark: { done: () => gatewayDone, mark: () => (gatewayDone = true) },
      openSocket: () => {
        identified = true
        const socket: GatewaySocket = { send: () => setTimeout(() => socket.onmessage?.({ data: JSON.stringify({ op: 0, t: 'READY' }) }), 0), close: () => undefined, onmessage: null, onerror: null, onclose: null }
        setTimeout(() => socket.onmessage?.({ data: JSON.stringify({ op: 10 }) }), 0)
        return socket
      },
      iterations: 1000
    })
    id = campaigns.create({ name: 'Operation Cherry', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    const human = { actor: 'human' as const }
    world.apply(id, { op: 'create', table: 'team', values: { name: 'JSAR', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', team: 1, status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Jones', team: 1, status: 'wounded' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Gone', team: 1, status: 'KIA' } }, human)
    roster.link(id, {})
    const miller = roster.roster().members.find((m) => m.name === 'Miller')!
    roster.matchDiscord({ [miller.id]: { id: '100000000000000001', username: 'miller68' } })
    service.setToken(id, gh.token)
    service.setRepo(id, 'me/team-boards')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('DMs the paired, lists the rest once, publishes, and keeps no code', async () => {
    const result = await service.sendInvites(id)
    if (!result.ok) throw new Error(result.message)
    // Miller by Discord (after the bot's one gateway connection); Jones has no Discord account; the dead get none.
    expect(result.sent).toEqual(['PO2 Miller'])
    expect(result.handOver.map((h) => [h.name, h.reason])).toEqual([['Jones', 'no Discord account matched on the roster']])
    expect(result.message).toContain('Published')
    expect(dms).toHaveLength(1)
    expect(dms[0]).toMatchObject({ to: '100000000000000001', content: expect.stringContaining('[Team Boards](https://me.github.io/team-boards/)') })

    // The code in the DM opens Miller's board on the site just published.
    const code = dms[0]!.content.match(/`([0-9A-Z-]{14})`/)![1]!
    const files = gh.files()
    const opened = await openSite(code, async (p) => files[p])
    expect(opened).toMatchObject({ ok: true, board: { team: { name: 'JSAR' } } })
    const handed = result.handOver[0]!.code
    expect(await openSite(handed, async (p) => files[p])).toMatchObject({ ok: true })

    // No code is kept anywhere in the campaign file, and no Discord account either.
    for (const file of readdirSync(join(dir, 'campaigns'))) {
      const bytes = readFileSync(join(dir, 'campaigns', file)).toString('latin1')
      expect(bytes).not.toContain(code)
      expect(bytes).not.toContain(handed)
      expect(bytes).not.toContain('100000000000000001')
    }
    // Everyone has a code now: only Send new invites to everyone makes more.
    expect(await service.sendInvites(id)).toEqual({ ok: false, message: expect.stringContaining('Everyone already has a code') })
    const again = await service.sendInvites(id, true)
    expect(again).toMatchObject({ ok: true, sent: ['PO2 Miller'] })
    expect(dms).toHaveLength(2)
  })

  it('sends one player a new invite, and leaves everyone else’s code alone', async () => {
    await service.sendInvites(id)
    const before = service.view(id)!.people.map((p) => [p.name, p.issuedAt])
    const jonesBefore = before.find(([n]) => n === 'Jones')![1]
    const one = await service.sendInvites(id, true, new Date(Date.now() + 60_000), 1)
    if (!one.ok) throw new Error(one.message)
    expect(one.sent).toEqual(['PO2 Miller'])
    expect(one.handOver).toEqual([])
    const after = service.view(id)!.people
    expect(after.find((p) => p.name === 'Jones')!.issuedAt).toBe(jonesBefore)
    expect(after.find((p) => p.name === 'PO2 Miller')!.issuedAt).not.toBe(before.find(([n]) => n === 'PO2 Miller')![1])
    // The dead get no invite.
    expect(await service.sendInvites(id, true, new Date(), 3)).toEqual({ ok: false, message: expect.stringContaining('cannot play (KIA)') })
  })

  it('never pairs one Discord account with two players', () => {
    const jones = roster.roster().members.find((m) => m.name === 'Jones')!
    expect(roster.matchDiscord({ [jones.id]: { id: '100000000000000001', username: 'miller68' } })).toEqual({ ok: false, message: 'miller68 is already Miller on the roster.' })
  })
})
