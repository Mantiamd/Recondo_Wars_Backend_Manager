import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker, { type InboxKv } from '../worker/index.js'
import workerSource from '../worker/index.js?raw'
import { KeyStore } from '../src/main/ai/keyStore'
import type { CfFetch } from '../src/main/cloudflare'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { PlayerAccessService } from '../src/main/playerAccess'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { openSite, signSubmission, type SignInKeys } from '../src/shared/boardCrypto'
import { questionsFor, type DebriefQuestion } from '../src/shared/debrief'
import { mergeDebriefs } from '../src/shared/debriefMerge'
import { newInstruction } from '../src/shared/mission'
import { FakeGitHub } from './fakeGitHub'

const Q = (id: string, kind: DebriefQuestion['kind']): DebriefQuestion => ({ id, section: 's', question: `Q ${id}`, kind })

describe('debrief answers from several players', () => {
  const questions = [Q('notes', 'text'), Q('contact', 'choice'), Q('killed', 'counts'), Q('seen', 'sightings'), Q('alone', 'places')]
  const player = (person: number, name: string, answers: object) => ({ person, name, at: '2026-11-24T10:00:00Z', answers: answers as never })

  it('takes what one player answered, or all agree on, and leaves the rest to choose', () => {
    const merge = mergeDebriefs(questions, [
      player(1, 'Miller', { notes: { text: 'Quiet night' }, contact: { choice: 'yes' }, killed: { counts: { enemy: 2 } }, seen: { rows: [{ size: '6', grid: '04520873' }] }, alone: { rows: [{ what: 'well' }] } }),
      player(2, 'Jones', { notes: { text: 'quiet night ' }, contact: { choice: 'yes' }, killed: { counts: { enemy: 3 } }, seen: { rows: [{ grid: '04520873', size: '6' }] } }),
      player(3, 'Ortiz', { notes: { text: 'Heard boats' }, contact: { choice: 'no' } })
    ])
    // Free text is kept, each with its name, unless all said the same.
    expect(merge.agreed.notes).toEqual({ text: 'Miller: Quiet night\nJones: quiet night \nOrtiz: Heard boats' })
    // The same sighting from two players is one sighting, not two.
    expect(merge.agreed.seen).toEqual({ rows: [{ size: '6', grid: '04520873' }] })
    expect(merge.agreed.alone).toEqual({ rows: [{ what: 'well' }] })
    // Counts that differ are never added up; a choice that differs is not taken.
    expect(merge.agreed.killed).toBeUndefined()
    expect(merge.agreed.contact).toBeUndefined()
    expect(merge.differ.map((d) => [d.question, d.answers.map((a) => a.name)])).toEqual([
      ['contact', ['Miller', 'Jones', 'Ortiz']],
      ['killed', ['Miller', 'Jones']]
    ])
    expect(mergeDebriefs(questions, [player(1, 'A', { notes: { text: 'Same' } }), player(2, 'B', { notes: { text: 'same' } })]).agreed.notes).toEqual({ text: 'Same' })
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

const fakeCloudflare = (): CfFetch => async (url, init = {}) => {
  const path = url.replace('https://api.cloudflare.com/client/v4', '')
  const reply = (result: unknown) => ({ status: 200, json: async () => ({ success: true, result, errors: [] }) })
  if (path.startsWith('/accounts?')) return reply([{ id: 'acc1', name: 'My account' }])
  if (path === '/accounts/acc1/workers/subdomain') return reply({ subdomain: 'mysub' })
  if (path.startsWith('/accounts/acc1/storage/kv/namespaces')) return init.method === 'POST' ? reply({ id: 'ns1', title: 'x' }) : reply([])
  return reply({})
}

describe('a debrief sent from the team board', () => {
  const MAP = 'rtbf_tien_giang'
  let dir: string
  let campaigns: CampaignStore
  let world: WorldStore
  let missions: MissionService
  let service: PlayerAccessService
  let gh: FakeGitHub
  let kv: MemoryKv
  let id: string

  const store = (file: string) => new KeyStore(join(dir, file), { isAvailable: () => true, encrypt: (plain) => Buffer.from(plain), decrypt: (b) => b.toString() })
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 20, 12, minute))

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-debrief-'))
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    world = new WorldStore(campaigns)
    const maps = new MapStore(join(dir, 'maps'))
    missions = new MissionService(campaigns, world, maps, missionIo(join(dir, 'snapshots')))
    gh = new FakeGitHub()
    kv = new MemoryKv()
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
      iterations: 1000
    })
    id = campaigns.create({ name: 'Game Warden', profileId: 'seal', aggressorId: 'vc', maps: [MAP] }).id
    const human = { actor: 'human' as const }
    world.apply(id, { op: 'create', table: 'team', values: { name: 'Alpha Squad', status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Miller', rank: 'PO2', team: 1, status: 'active' } }, human)
    world.apply(id, { op: 'create', table: 'person', values: { name: 'Jones', rank: 'PO3', team: 1, status: 'active' } }, human)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  // Alpha's mission goes out, and both players sign in to the board.
  async function ready(): Promise<{ cycle: number; keys: SignInKeys[]; questions: DebriefQuestion[] }> {
    service.setToken(id, gh.token)
    service.setRepo(id, 'me/team-boards')
    service.setCloudflareToken(id, 'cf-token-0000000000000000000000000000')
    expect(await service.setupInbox(id)).toMatchObject({ ok: true })
    expect(missions.setParty(id, 1, [1, 2], at(0))).toMatchObject({ ok: true })
    const folder = join(dir, `alpha.${MAP}`)
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    missions.setFolder(id, MAP, folder)
    const mission = missions.view(id)!.mission
    mission.instructions.push({ ...newInstruction('destroy', mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Cache', grid: '0460 0880' })
    expect(missions.saveDraft(id, mission, at(1))).toMatchObject({ ok: true })
    expect(missions.issue(id, at(2))).toMatchObject({ ok: true })
    const codes: string[] = []
    for (const person of [1, 2]) {
      const issued = await service.issue(id, person)
      if (!issued.ok || !issued.code) throw new Error('no code')
      codes.push(issued.code)
    }
    await service.publish(id)
    const files = gh.files()
    const keys: SignInKeys[] = []
    let questions: DebriefQuestion[] = []
    for (const code of codes) {
      const opened = await openSite(code, async (p) => files[p])
      if (!opened.ok) throw new Error(opened.message)
      expect(opened.board.debrief).toMatchObject({ mission: mission.cycle, things: expect.arrayContaining([expect.objectContaining({ id: expect.any(String) })]), hows: expect.any(Array) })
      questions = opened.board.debrief!.questions
      keys.push(opened.keys)
    }
    return { cycle: mission.cycle, keys, questions }
  }
  let sent = 0
  const send = async (keys: SignInKeys, payload: unknown) => {
    const signed = await signSubmission(keys, { kind: 'debrief', boardVersion: 1, sentAt: new Date(Date.UTC(2026, 10, 24, 10, sent++)).toISOString(), payload })
    await worker.fetch(new Request('https://x.workers.dev/submit', { method: 'POST', body: JSON.stringify(signed) }), { INBOX: kv, INBOX_KEY: 'unused' })
  }

  it('waits on After Action for the mission the board has open, one set of answers per player', async () => {
    const { cycle, keys, questions } = await ready()
    const text = questions.find((q) => q.kind === 'text')!
    const choice = questions.find((q) => q.kind === 'choice' && q.choices && q.choices.length > 1)!
    // The game master's own questions are not on the board, so they cannot be answered from it.
    const gmOnly = questionsFor('seal').find((q) => q.gameMasterOnly)
    if (gmOnly) expect(questions.some((q) => q.id === gmOnly.id)).toBe(false)

    await send(keys[0]!, { mission: cycle, answers: { [text.id]: { text: 'First go' }, [choice.id]: { choice: choice.choices![0] }, ...(gmOnly ? { [gmOnly.id]: { text: 'not mine to say' } } : {}) } })
    await send(keys[0]!, { mission: cycle, answers: { [text.id]: { text: 'Second go' }, [choice.id]: { choice: choice.choices![0] } } })
    await send(keys[1]!, { mission: cycle, answers: { [choice.id]: { choice: choice.choices![1] } } })
    // Another mission, and nothing answered.
    await send(keys[1]!, { mission: cycle + 50, answers: { [text.id]: { text: 'x' } } })
    await send(keys[1]!, { mission: cycle, answers: { nonsense: { text: 'x' } } })
    expect(await service.collect(id)).toMatchObject({ ok: true, taken: 3, dropped: 2, message: '3 debriefs for After Action, 2 dropped (unsigned, repeated or not readable). From PO2 Miller (2 debriefs), PO3 Jones (1 debrief).' })

    const view = service.playerDebriefs(id, cycle)!
    expect(view.players.map((p) => [p.name, Object.keys(p.answers).sort()]).sort(([a], [b]) => String(a).localeCompare(String(b)))).toEqual([
      ['PO2 Miller', [choice.id, text.id].sort()],
      ['PO3 Jones', [choice.id]]
    ])
    const miller = view.players.find((p) => p.name === 'PO2 Miller')!
    expect(miller.answers[text.id]).toEqual({ text: 'Second go' })
    if (gmOnly) expect(miller.answers[gmOnly.id]).toBeUndefined()
    expect(view.merge.agreed[text.id]).toEqual({ text: 'Second go' })
    expect(view.merge.differ.map((d) => d.question)).toEqual([choice.id])
    expect(service.playerDebriefs(id, cycle + 1)).toMatchObject({ players: [] })
  })
})
