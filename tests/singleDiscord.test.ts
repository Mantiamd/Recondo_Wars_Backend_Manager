import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { postWebhookFiles, type DiscordFetch } from '../src/main/discord'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { briefText } from '../src/shared/aiBrief'
import type { MissionBrief } from '../src/shared/mission'
import { orderFileName, orderFileText, orderPostText, photoFileName } from '../src/shared/singleDiscord'

const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789'
const BRIEF: MissionBrief = {
  title: 'OPERATION ORDER: BRIGHT LIGHT',
  sections: [
    { heading: '1. SITUATION', body: 'a. Enemy Forces.\n(1) Nothing is known.' },
    { heading: '2. MISSION', body: 'Find the pilot.' }
  ],
  directorNotes: 'SECRET DIRECTOR NOTE',
  writtenAt: '2026-12-10T00:00:00.000Z'
}

describe('the order as a file', () => {
  it('is the order as plain text, then each FRAGO under its own line', () => {
    const frago: MissionBrief = { title: 'FRAGO 1', sections: [{ heading: '1. CHANGES', body: 'Move north.' }], directorNotes: '', writtenAt: '' }
    const text = orderFileText(BRIEF, [{ day: 2, brief: frago }])
    expect(text.startsWith(briefText(BRIEF))).toBe(true)
    expect(text).toContain('FRAGO, DAY 2')
    expect(text).toContain('Move north.')
    expect(text).not.toContain('SECRET')
    expect(orderFileText(BRIEF)).toBe(`${briefText(BRIEF)}\n`)
  })

  it('is named from the title, safe for any system', () => {
    expect(orderFileName('Bright Light: Sandy Down in the Western Hills', 'Operation Order')).toBe('Bright-Light-Sandy-Down-in-the-Western-Hills-Operation-Order.txt')
    expect(orderFileName('  ', 'Order')).toBe('Mission-Order.txt')
    expect(orderFileName('a/b\\c"d', 'Patrol Leader’s Order')).toBe('abcd-Patrol-Leaders-Order.txt')
    expect(photoFileName('Patrick Joseph Keane', 0, 'jpg')).toBe('Patrick-Joseph-Keane.jpg')
    expect(photoFileName('', 1, 'png')).toBe('photo-2.png')
  })

  it('is posted with one line saying what it is, where and when', () => {
    const line = orderPostText({ document: 'Operation Order', title: 'Bright Light', map: 'Oscar Eight', when: '24 Mar 1968, 0600', team: 'RT DAGGER', fragos: 0, photos: 1 })
    expect(line).toBe('**Operation Order: Bright Light**\nOscar Eight · 24 Mar 1968, 0600 · RT DAGGER\nThe full order is attached, with a file photo.')
    expect(orderPostText({ document: 'Order', title: 'T', map: 'M', when: 'W', fragos: 2, photos: 0 })).toContain('with 2 FRAGOs.')
  })
})

describe('posting files to a webhook', () => {
  it('sends the line and the files as multipart, mentions off', async () => {
    let sent: { url: string; headers: Record<string, string>; body: string } | undefined
    const fetch: DiscordFetch = async (url, init) => {
      sent = { url, headers: init.headers, body: Buffer.from(init.body as Uint8Array).toString('utf8') }
      return { status: 200, json: async () => ({}) }
    }
    const result = await postWebhookFiles(HOOK, '@everyone look', [{ name: 'order.txt', type: 'text/plain; charset=utf-8', data: Buffer.from('THE ORDER') }], fetch)
    expect(result).toEqual({ ok: true })
    expect(sent!.url).toBe(`${HOOK}?wait=true`)
    expect(sent!.headers['Content-Type']).toMatch(/^multipart\/form-data; boundary=rwbm/)
    expect(sent!.body).toContain('"allowed_mentions":{"parse":[]}')
    expect(sent!.body).toContain('name="files[0]"; filename="order.txt"')
    expect(sent!.body).toContain('THE ORDER')
  })

  it('refuses no files, too many, and a webhook that is not one', async () => {
    const never: DiscordFetch = async () => {
      throw new Error('called')
    }
    const file = { name: 'a.txt', type: 'text/plain', data: Buffer.from('a') }
    expect(await postWebhookFiles(HOOK, 'x', [], never)).toMatchObject({ ok: false })
    expect(await postWebhookFiles(HOOK, 'x', Array(11).fill(file), never)).toMatchObject({ ok: false })
    expect(await postWebhookFiles('https://example.com/hook', 'x', [file], never)).toMatchObject({ ok: false, message: expect.stringContaining('not a Discord webhook') })
  })
})

describe('a single mission’s Discord post', () => {
  let dir: string
  let campaigns: CampaignStore
  let missions: MissionService

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-single-discord-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    missions = new MissionService(campaigns, new WorldStore(campaigns), new MapStore(join(dir, 'maps')), missionIo(join(dir, 'snapshots')))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const single = () => campaigns.create({ name: 'Bright Light', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'], kind: 'single', gameTime: '1968-03-24T06:00' }).id

  it('keeps the webhook in the mission’s file and shows the window only its end', () => {
    const id = single()
    expect(missions.singleDiscord(id)).toEqual({})
    expect(missions.setSingleDiscord(id, 'not a webhook')).toMatchObject({ ok: false })
    expect(missions.setSingleDiscord(id, HOOK)).toEqual({ ok: true, hint: '…5678' })
    expect(JSON.stringify(missions.singleDiscord(id))).not.toContain('abcdefghij')
    expect(missions.setSingleDiscord(id, '')).toEqual({ ok: true })
    expect(missions.singleDiscord(id)).toEqual({})
  })

  it('is for single missions only', () => {
    const id = campaigns.create({ name: 'Campaign', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] }).id
    expect(missions.setSingleDiscord(id, HOOK)).toMatchObject({ ok: false, message: expect.stringContaining('Player Access') })
    expect(missions.singleDiscordPost(id)).toMatchObject({ ok: false })
  })

  it('posts the order only: never the concept, the guidance or the director’s notes', () => {
    const id = single()
    expect(missions.singleDiscordPost(id)).toMatchObject({ ok: false, message: expect.stringContaining('webhook') })
    missions.setSingleDiscord(id, HOOK)
    expect(missions.singleDiscordPost(id)).toMatchObject({ ok: false, message: expect.stringContaining('no order') })
    const mission = missions.view(id)!.mission
    expect(missions.saveDraft(id, { ...mission, title: 'Sandy Down', concept: 'SECRET CONCEPT', guidance: 'SECRET GUIDANCE' })).toMatchObject({ ok: true })
    expect(missions.setBrief(id, BRIEF)).toMatchObject({ ok: true })
    const post = missions.singleDiscordPost(id)
    if (!post.ok) throw new Error(post.message)
    expect(post.webhook).toBe(HOOK)
    expect(post.files).toHaveLength(1)
    expect(post.files[0]!.name).toBe('Sandy-Down-Operation-Order.txt')
    const text = Buffer.from(post.files[0]!.data).toString('utf8')
    expect(text).toContain('Find the pilot.')
    expect(post.content).toContain('Sandy Down')
    expect(post.content).toContain('Oscar Eight')
    for (const secret of ['SECRET CONCEPT', 'SECRET GUIDANCE', 'SECRET DIRECTOR NOTE']) {
      expect(text).not.toContain(secret)
      expect(post.content).not.toContain(secret)
    }
  })
})
