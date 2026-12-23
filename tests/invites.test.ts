import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { identifyOnce, sendDirect, serverMembers, type DiscordFetch, type GatewaySocket } from '../src/main/discord'
import { RosterService } from '../src/main/roster'
import { RosterStore } from '../src/main/storage/rosterStore'
import { deriveKeys } from '../src/shared/boardCrypto'
import { inviteText } from '../src/shared/playerAccess'
import { suggestDiscordMatches, type RosterMember } from '../src/shared/roster'
import { DUNN, MILLER, plainKeyStore, rosterMember, rosterTeam, RUIZ, siteHarness, type SiteHarness } from './siteHarness'

const BOT = 'MTEx.' + 'b'.repeat(60)
const MILLER_DISCORD = '100000000000000001'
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

  it('never pairs one Discord account with two players', async () => {
    const h = siteHarness()
    try {
      const roster = new RosterService(h.campaigns, new RosterStore(join(h.dir, 'roster.sqlite')))
      const id = h.campaigns.create({ name: 'Operation Cherry', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
      const human = { actor: 'human' as const }
      h.world.apply(id, { op: 'create', table: 'team', values: { name: 'JSAR', status: 'active' } }, human)
      h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', team: 1, status: 'active' } }, human)
      h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Jones', team: 1, status: 'active' } }, human)
      roster.link(id, {})
      const miller = roster.roster().members.find((m) => m.name === 'Miller')!
      const jones = roster.roster().members.find((m) => m.name === 'Jones')!
      expect(roster.matchDiscord({ [miller.id]: { id: MILLER_DISCORD, username: 'miller68' } })).toMatchObject({ ok: true })
      expect(roster.matchDiscord({ [jones.id]: { id: MILLER_DISCORD, username: 'miller68' } })).toEqual({ ok: false, message: 'miller68 is already Miller on the roster.' })
    } finally {
      // The stores let go of their files once the work they were opened for has ended.
      await Promise.resolve()
      h.done()
    }
  })

  it('writes the invite: one code for every campaign, the boards open to read, the link as words in Discord', () => {
    const plain = inviteText({ team: 'JSAR', name: 'Miller', url: 'https://me.github.io/team-boards/', code: 'AAAA-BBBB-CCCC' })
    expect(plain).toContain('Miller, JSAR.')
    expect(plain).toContain('Anyone in the group can read the boards at https://me.github.io/team-boards/, no code needed.')
    expect(plain).toContain('press Sign in to write and enter your code: `AAAA-BBBB-CCCC`')
    expect(plain).toContain('It is yours for every campaign.')
    expect(inviteText({ name: 'M', url: 'https://me.github.io/team-boards/', code: 'X', discord: true })).toContain('[Team Boards](https://me.github.io/team-boards/)')
    // With no site yet, no address.
    expect(inviteText({ name: 'M', code: 'X' })).toContain('The Game Master will send the boards’ address.')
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
  let h: SiteHarness
  let dms: { to: string; content: string }[]
  let sockets: number

  beforeEach(() => {
    h = siteHarness()
    dms = []
    sockets = 0
    let identified = false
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
    const botStore = plainKeyStore(join(h.dir, 'discord', 'bot.bin'))
    botStore.save(BOT)
    let gatewayDone = false
    h.remake({
      discordBotStore: botStore,
      discordFetch,
      // Nothing here may reach GitHub, Cloudflare or the inbox.
      fetch: async () => {
        throw new Error('no GitHub in this test')
      },
      cfFetch: async () => {
        throw new Error('no Cloudflare in this test')
      },
      inboxFetch: async () => {
        throw new Error('no inbox in this test')
      },
      gatewayMark: { done: () => gatewayDone, mark: () => (gatewayDone = true) },
      openSocket: () => {
        sockets++
        identified = true
        const socket: GatewaySocket = { send: () => setTimeout(() => socket.onmessage?.({ data: JSON.stringify({ op: 0, t: 'READY' }) }), 0), close: () => undefined, onmessage: null, onerror: null, onclose: null }
        setTimeout(() => socket.onmessage?.({ data: JSON.stringify({ op: 10 }) }), 0)
        return socket
      }
    })
    // Miller is paired with a Discord account; Ruiz is not; Dunn is in no team.
    h.roster.members.find((m) => m.id === MILLER)!.discordId = MILLER_DISCORD
    h.campaign()
    expect(h.service.setRepo('me/team-boards')).toMatchObject({ ok: true })
  })
  afterEach(() => h.done())

  // The keys a code gives with the app's salt, against those kept for the member.
  const opens = async (code: string, who: string) => {
    const kept = (JSON.parse(h.store.get('site:codes')!) as { member: string; keys: { lookup: string } }[]).find((c) => c.member === who)
    return kept !== undefined && (await deriveKeys(code, h.store.get('site:salt')!, Number(h.store.get('site:iterations')))).lookup === kept.keys.lookup
  }

  it('DMs the paired, lists the rest once, and keeps no code', async () => {
    const result = await h.service.sendInvites()
    if (!result.ok) throw new Error(result.message)
    // Miller by Discord (after the bot's one gateway connection); Ruiz has no Discord account; Dunn plays in no team.
    expect(result.sent).toEqual(['Miller'])
    expect(result.handOver.map((x) => [x.name, x.reason])).toEqual([['Ruiz', 'no Discord account matched on the roster']])
    expect(dms).toHaveLength(1)
    expect(dms[0]).toMatchObject({ to: MILLER_DISCORD, content: expect.stringContaining('[Team Boards](https://me.github.io/team-boards/)') })
    expect(h.service.view().people.find((p) => p.id === DUNN)!.issuedAt).toBeUndefined()

    // The code in the DM, and the one handed over, are the ones the app now knows each by.
    const code = dms[0]!.content.match(/`([0-9A-Z-]{14})`/)![1]!
    const handed = result.handOver[0]!.code
    expect(handed).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/)
    expect(result.handOver[0]!.text).toContain(handed)
    expect(await opens(code, MILLER)).toBe(true)
    expect(await opens(handed, RUIZ)).toBe(true)
    expect(await opens(handed, MILLER)).toBe(false)

    // No code is kept anywhere: not in a campaign file, not in the app's store. Nor is a Discord account in a campaign.
    const files = [...readdirSync(join(h.dir, 'campaigns')).map((f) => join(h.dir, 'campaigns', f)), join(h.dir, 'players.sqlite')].filter((f) => existsSync(f))
    expect(files.length).toBeGreaterThan(1)
    for (const file of files) {
      const bytes = readFileSync(file).toString('latin1')
      for (const c of [code, handed]) {
        expect(bytes).not.toContain(c)
        expect(bytes).not.toContain(c.replace(/-/g, ''))
      }
      if (file.includes('campaigns')) expect(bytes).not.toContain(MILLER_DISCORD)
    }

    // Everyone has a code now: only Send new invites to everyone makes more. The bot connected to the gateway once.
    expect(await h.service.sendInvites()).toEqual({ ok: false, message: expect.stringContaining('Everyone already has a code') })
    const again = await h.service.sendInvites(true)
    expect(again).toMatchObject({ ok: true, sent: ['Miller'] })
    expect(dms).toHaveLength(2)
    expect(sockets).toBe(1)
    // The new code replaced the old one.
    expect(await opens(code, MILLER)).toBe(false)
  })

  it('sends one player a new invite, and leaves everyone else’s code alone', async () => {
    await h.service.sendInvites()
    const before = h.service.view().people
    const one = await h.service.sendInvites(true, new Date(Date.now() + 60_000), MILLER)
    if (!one.ok) throw new Error(one.message)
    expect(one.sent).toEqual(['Miller'])
    expect(one.handOver).toEqual([])
    const after = h.service.view().people
    expect(after.find((p) => p.id === RUIZ)!.issuedAt).toBe(before.find((p) => p.id === RUIZ)!.issuedAt)
    expect(after.find((p) => p.id === MILLER)!.issuedAt).not.toBe(before.find((p) => p.id === MILLER)!.issuedAt)
  })

  it('invites only those who play: in the group and in an active roster team', async () => {
    expect(await h.service.sendInvites(true, new Date(), DUNN)).toEqual({ ok: false, message: 'Dunn is not in an active roster team.' })
    expect(await h.service.sendInvites(true, new Date(), '0000000000000000')).toEqual({ ok: false, message: 'That player is not on the roster.' })
    // Bravo stood down: Ruiz no longer plays. Miller leaves the group.
    h.roster.teams.splice(1, 1, rosterTeam(h.roster.teams[1]!.id, 'Bravo Squad', false))
    expect(await h.service.sendInvites(true, new Date(), RUIZ)).toEqual({ ok: false, message: 'Ruiz is not in an active roster team.' })
    h.roster.members.push(rosterMember('4000000000000004', 'Gone', h.roster.teams[0]!.id, { inGroup: false }))
    expect(await h.service.sendInvites(true, new Date(), '4000000000000004')).toEqual({ ok: false, message: 'That player is not on the roster.' })
    const result = await h.service.sendInvites()
    expect(result).toMatchObject({ ok: true, sent: ['Miller'], handOver: [] })
    h.roster.members.find((m) => m.id === MILLER)!.team = null
    expect(await h.service.sendInvites(true)).toEqual({ ok: false, message: 'No one on the roster is in an active team yet.' })
  })

  it('hands every invite over when the app has no bot token', async () => {
    h.remake({ discordBotStore: plainKeyStore(join(h.dir, 'discord', 'none.bin')), discordFetch: async () => ({ status: 500, json: async () => ({}) }) })
    const result = await h.service.sendInvites()
    expect(result).toMatchObject({ ok: true, sent: [] })
    if (!result.ok) return
    expect(result.handOver.map((x) => [x.name, x.reason])).toEqual([
      ['Miller', 'the app has no Discord bot token'],
      ['Ruiz', 'no Discord account matched on the roster']
    ])
    expect(dms).toEqual([])
  })
})
