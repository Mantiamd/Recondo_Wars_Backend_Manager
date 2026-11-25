import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KeyStore } from '../src/main/ai/keyStore'
import { sendDirect, type DiscordFetch } from '../src/main/discord'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { PlayerAccessService } from '../src/main/playerAccess'
import { RosterService } from '../src/main/roster'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { RosterStore } from '../src/main/storage/rosterStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { openSite } from '../src/shared/boardCrypto'
import { isPatch, PATCH_LIMIT } from '../src/shared/roster'
import { FakeGitHub } from './fakeGitHub'

// A 1×1 PNG.
const PATCH = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const OTHER = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABCDEF-123'

describe('team patches', () => {
  it('takes only a PNG data URL of a sensible size', () => {
    expect(isPatch(PATCH)).toBe(true)
    expect(isPatch('data:image/jpeg;base64,AAAA')).toBe(false)
    expect(isPatch('https://example.com/patch.png')).toBe(false)
    expect(isPatch(`data:image/png;base64,${'A'.repeat(PATCH_LIMIT)}`)).toBe(false)
  })

  it('sends the patch with a Discord invite, as a picture beside the team’s name', async () => {
    const sent: { url: string; type: string; body: Buffer }[] = []
    const fake: DiscordFetch = async (url, init) => {
      if (url.endsWith('/users/@me/channels')) return { status: 200, json: async () => ({ id: 'dm-1' }) }
      sent.push({ url, type: init.headers['Content-Type']!, body: Buffer.from(init.body as Uint8Array) })
      return { status: 200, json: async () => ({ id: 'm' }) }
    }
    expect(await sendDirect('bot', '100000000000000001', 'Your code', fake, { team: 'JSAR', png: PATCH })).toEqual({ ok: true })
    expect(sent[0]!.type).toMatch(/^multipart\/form-data; boundary=/)
    const body = sent[0]!.body
    const text = body.toString('latin1')
    expect(text).toContain('"thumbnail":{"url":"attachment://patch.png"}')
    expect(text).toContain('"title":"JSAR"')
    expect(text).toContain('"content":"Your code"')
    // The picture itself, as bytes.
    expect(body.includes(Buffer.from(PATCH.split(',')[1]!, 'base64'))).toBe(true)
  })
})

describe('a team’s patch in the app, on its board and on Discord', () => {
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let roster: RosterService
  let service: PlayerAccessService
  let gh: FakeGitHub
  let id: string
  let patched: { url: string; avatar: unknown }[]

  const store = (file: string) => new KeyStore(join(dir, file), { isAvailable: () => true, encrypt: (plain) => Buffer.from(plain), decrypt: (b) => b.toString() })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-patches-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    const missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    roster = new RosterService(campaigns, new RosterStore(join(dir, 'roster.sqlite')))
    gh = new FakeGitHub()
    patched = []
    const discordFetch: DiscordFetch = async (url, init) => {
      if (init.method === 'PATCH') patched.push({ url, avatar: (JSON.parse(String(init.body)) as { avatar: unknown }).avatar })
      if (init.method === 'GET') return { status: 200, json: async () => ({ channel_id: '900000000000000001', guild_id: '800000000000000001' }) }
      return { status: 200, json: async () => ({}) }
    }
    const webDir = join(dir, 'web')
    mkdirSync(webDir)
    writeFileSync(join(webDir, 'index.html'), '<title>Team Board</title>')
    service = new PlayerAccessService(campaigns, maps, missions, () => true, {
      webDir,
      tokenStore: store('gh.bin'),
      fetch: gh.fetch,
      discordFetch,
      patches: (campaignId) => roster.patchesFor(campaignId),
      iterations: 1000
    })
    id = campaigns.create({ name: 'Operation Cherry', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    const human = { actor: 'human' as const }
    world.apply(id, { op: 'create', table: 'team', values: { name: 'JSAR', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Bravo', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', team: 1, status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Ortiz', team: 2, status: 'active' } }, human)
    roster.link(id, {})
    service.setToken(id, gh.token)
    service.setRepo(id, 'me/team-boards')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const jsar = () => roster.roster().teams.find((t) => t.name === 'JSAR')!

  it('keeps a patch on the roster, through a rename, and gives it to the campaign’s team', () => {
    expect(roster.setPatch(jsar().id, 'not a picture')).toMatchObject({ ok: false })
    expect(roster.setPatch(jsar().id, PATCH)).toMatchObject({ ok: true })
    roster.saveTeam({ ...jsar(), name: 'JSAR One' })
    const renamed = roster.roster().teams.find((t) => t.name === 'JSAR One')!
    expect(renamed.patch).toBe(PATCH)
    expect(roster.patchesFor(id)).toEqual({ 1: PATCH })
    roster.setPatch(renamed.id, null)
    expect(roster.patchesFor(id)).toEqual({})
  })

  it('puts the patch inside the team’s own board only, never in the campaign file', async () => {
    roster.setPatch(jsar().id, PATCH)
    const miller = await service.issue(id, 1)
    const ortiz = await service.issue(id, 2)
    if (!miller.ok || !miller.code || !ortiz.ok || !ortiz.code) throw new Error('no code')
    await service.publish(id)
    const files = gh.files()
    expect(await openSite(miller.code, async (p) => files[p])).toMatchObject({ ok: true, board: { team: { name: 'JSAR', patch: PATCH } } })
    const bravo = await openSite(ortiz.code, async (p) => files[p])
    // Bravo has no patch: its board carries none, and nothing of JSAR's.
    if (!bravo.ok) throw new Error(bravo.message)
    expect(bravo.board.team.patch).toBeUndefined()
    // Encrypted on the site: the picture is nowhere in the clear.
    expect(Object.values(files).join('')).not.toContain(PATCH.slice(30, 60))
    for (const file of readdirSync(join(dir, 'campaigns'))) expect(readFileSync(join(dir, 'campaigns', file)).toString('latin1')).not.toContain(PATCH.slice(30, 60))
  })

  it('sets the team channel’s avatar to the patch, once, and again when the patch changes', async () => {
    roster.setPatch(jsar().id, PATCH)
    await service.setWebhook(id, 1, HOOK)
    expect(patched).toEqual([{ url: HOOK, avatar: PATCH }])
    await service.syncAvatars(id)
    expect(patched).toHaveLength(1)
    roster.setPatch(jsar().id, OTHER)
    await service.syncAvatars(id)
    expect(patched.at(-1)).toEqual({ url: HOOK, avatar: OTHER })
    roster.setPatch(jsar().id, null)
    await service.syncAvatars(id)
    expect(patched.at(-1)).toEqual({ url: HOOK, avatar: null })
  })
})
