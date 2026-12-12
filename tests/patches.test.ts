import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sendDirect, setWebhookAvatar, type DiscordFetch } from '../src/main/discord'
import { RosterService } from '../src/main/roster'
import { RosterStore } from '../src/main/storage/rosterStore'
import { campaignFile, INDEX_FILE, type CampaignFile, type SiteIndex } from '../src/shared/boardCrypto'
import { isPatch, PATCH_LIMIT } from '../src/shared/roster'
import { FakeGitHub } from './fakeGitHub'
import { siteHarness, type SiteHarness } from './siteHarness'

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

  it('sets a webhook’s picture, or takes it off, posting nothing', async () => {
    const sent: { url: string; method: string; avatar: unknown }[] = []
    const fake: DiscordFetch = async (url, init) => {
      sent.push({ url, method: init.method, avatar: (JSON.parse(String(init.body)) as { avatar: unknown }).avatar })
      return { status: 200, json: async () => ({}) }
    }
    expect(await setWebhookAvatar(HOOK, PATCH, fake)).toEqual({ ok: true })
    expect(await setWebhookAvatar(HOOK, null, fake)).toEqual({ ok: true })
    expect(await setWebhookAvatar('https://example.com/hook', PATCH, fake)).toMatchObject({ ok: false })
    expect(sent).toEqual([
      { url: HOOK, method: 'PATCH', avatar: PATCH },
      { url: HOOK, method: 'PATCH', avatar: null }
    ])
  })
})

describe('a team’s patch in the app and on the site', () => {
  let h: SiteHarness
  let roster: RosterService
  let gh: FakeGitHub
  let id: string
  let other: string

  beforeEach(() => {
    h = siteHarness()
    gh = new FakeGitHub()
    roster = new RosterService(h.campaigns, new RosterStore(join(h.dir, 'roster.sqlite')))
    h.remake({
      fetch: gh.fetch,
      patches: (campaignId) => roster.patchesFor(campaignId),
      discordFetch: async () => {
        throw new Error('no Discord in this test')
      }
    })
    id = h.campaigns.create({ name: 'Operation Cherry', profileId: 'seal', aggressorId: 'vc', maps: ['rtbf_tien_giang'] }).id
    const human = { actor: 'human' as const }
    h.world.apply(id, { op: 'create', table: 'team', values: { name: 'JSAR', status: 'active' } }, human)
    h.world.apply(id, { op: 'create', table: 'team', values: { name: 'Bravo', status: 'active' } }, human)
    h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', team: 1, status: 'active' } }, human)
    h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Ortiz', team: 2, status: 'active' } }, human)
    roster.link(id, {})
    h.site.setShown(id, true)
    // Another campaign on the site, whose teams are not the roster's JSAR.
    other = h.campaign('Game Warden')
    h.service.setToken(gh.token)
    h.service.setRepo('me/team-boards')
  })
  afterEach(() => h.done())

  const jsar = () => roster.roster().teams.find((t) => t.name === 'JSAR')!
  const keyOf = (campaign: string) => h.site.shown().find((c) => c.id === campaign)!.key

  it('keeps a patch on the roster, through a rename, and gives it to the campaign’s team', () => {
    expect(roster.setPatch(jsar().id, 'not a picture')).toMatchObject({ ok: false })
    expect(roster.setPatch(jsar().id, PATCH)).toMatchObject({ ok: true })
    roster.saveTeam({ ...jsar(), name: 'JSAR One' })
    const renamed = roster.roster().teams.find((t) => t.name === 'JSAR One')!
    expect(renamed.patch).toBe(PATCH)
    expect(roster.patchesFor(id)).toEqual({ 1: PATCH })
    expect(roster.patchesFor(other)).toEqual({})
    roster.setPatch(renamed.id, null)
    expect(roster.patchesFor(id)).toEqual({})
  })

  it('puts the patch on its own team’s board and tab only, never on another campaign’s, never in a campaign file', async () => {
    roster.setPatch(jsar().id, PATCH)
    expect(await h.service.publish()).toMatchObject({ ok: true })
    const files = gh.files()
    const boards = (campaign: string) => (JSON.parse(files[campaignFile(keyOf(campaign))]!) as CampaignFile).boards
    expect(boards(id).map((b) => [b.team.name, b.team.patch])).toEqual([
      ['JSAR', PATCH],
      ['Bravo', undefined]
    ])
    // The site's list of campaigns carries it beside the team's name, for the tabs.
    const index = JSON.parse(files[INDEX_FILE]!) as SiteIndex
    expect(index.campaigns.find((c) => c.key === keyOf(id))!.teams.map((t) => [t.name, t.patch])).toEqual([
      ['JSAR', PATCH],
      ['Bravo', undefined]
    ])
    // Nothing of it on the other campaign shown.
    expect(files[campaignFile(keyOf(other))]).not.toContain(PATCH.slice(30, 60))
    expect(JSON.stringify(index.campaigns.find((c) => c.key === keyOf(other)))).not.toContain(PATCH.slice(30, 60))
    // The roster's, never a campaign's.
    for (const file of readdirSync(join(h.dir, 'campaigns'))) expect(readFileSync(join(h.dir, 'campaigns', file)).toString('latin1')).not.toContain(PATCH.slice(30, 60))
  })

  it('changes on the site when the patch changes', async () => {
    roster.setPatch(jsar().id, PATCH)
    await h.service.publish()
    expect(h.service.status()).toMatchObject({ upToDate: true })
    roster.setPatch(jsar().id, OTHER)
    expect(h.service.status()).toMatchObject({ upToDate: false })
    await h.service.publish()
    expect((JSON.parse(gh.files()[campaignFile(keyOf(id))]!) as CampaignFile).boards[0]!.team.patch).toBe(OTHER)
    roster.setPatch(jsar().id, null)
    await h.service.publish()
    expect((JSON.parse(gh.files()[campaignFile(keyOf(id))]!) as CampaignFile).boards[0]!.team.patch).toBeUndefined()
  })
})
