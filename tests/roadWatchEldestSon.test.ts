import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MissionService } from '../src/main/missionService'
import { missionIo } from '../src/main/missions'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { WorldStore } from '../src/main/storage/worldStore'
import { afterActionReport, ELDEST_SON, eldestSonFrom, mergeReports, ROAD_WATCH, taskingOutcome, type AfterActionReport } from '../src/shared/afterAction'
import { startingCampaignAssets } from '../src/shared/assets/campaign'
import { missionBuiltTo, type MissionItem } from '../src/shared/briefing'
import { debriefBeliefs, debriefPrefill, questionsFor, ROAD_WATCH_QUESTION, roadWatchSightings } from '../src/shared/debrief'
import { getGuidance, missionTypesFor } from '../src/shared/guidance'
import { checkImport, emptyMission, newInstruction, type Mission, type MissionContext } from '../src/shared/mission'
import { ruleIssues } from '../src/shared/rules'
import { readExport } from '../src/shared/rw2/exportDocument'
import { readImport } from '../src/shared/rw2/importDocument'

// Step 2 of docs/CAMPAIGN_PLAN_PROPOSAL.md: a road watch is complete from the team's debrief, and Eldest Son is a
// mission type judged by RW_2's eldestSon result, whose supply chance the app carries from session to session.

const MAP = 'rtbf_tien_giang'
const assets = startingCampaignAssets('nva_vc')
const ELDEST = (planted: number, chance = 2, more = '') =>
  `["eldestSon",[["status","${planted > 0 ? 'planted' : 'none'}"],["side","east"],["chance",${chance}],["maxChance",5],["itemsPlanted",${planted}],["detonations",3]${more}]]`
const exportOf = (results: string[], cycle = 3) => readExport(`[["header",[["type","export"],["campaignId","C"],["map","${MAP}"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results.join(',')}]]]`).doc!
const item = (over: Partial<MissionItem>): MissionItem => ({ id: 1, kind: 'tasking', cycle: 1, missionType: ROAD_WATCH, target: 'Route 9', summary: 's', status: 'accepted', createdAt: '', updatedAt: '', ...over })

function generic(mission: Mission) {
  return { ...newInstruction('generic', mission, assets, 'nva')!, label: 'Cache', grid: '0452 0873' }
}

describe('the road watch question', () => {
  it('is asked only after a road watch; the SOG profile keeps its own road watch note', () => {
    const ids = (type?: string) => questionsFor('sog', type).map((q) => q.id)
    expect(ids()).not.toContain(ROAD_WATCH_QUESTION)
    expect(ids('wiretap')).not.toContain(ROAD_WATCH_QUESTION)
    expect(ids(ROAD_WATCH)).toContain(ROAD_WATCH_QUESTION)
    expect(ids()).toContain('roadWatch')
    for (const type of [undefined, ROAD_WATCH]) expect(new Set(ids(type)).size).toBe(ids(type).length)
  })

  it('becomes road watch spot reports, and the rows count as sightings', () => {
    const questions = questionsFor('sog', ROAD_WATCH)
    const answers = { [ROAD_WATCH_QUESTION]: { rows: [{ size: '3', activity: 'trucks heading south', location: '', unit: '', time: '0200', equipment: 'loaded', grid: '04520873' }] } }
    expect(roadWatchSightings(answers)).toBe(1)
    expect(roadWatchSightings({})).toBe(0)
    const beliefs = debriefBeliefs(questions, answers, emptyMission(3, MAP), { cycle: 3 })
    expect(beliefs.map((b) => b.belief)).toEqual([expect.stringMatching(/^Road watch: /)])
  })

  it('a mission is built to its own type, its call-out, or the team’s accepted lead or tasking', () => {
    const m = { ...emptyMission(3, MAP), team: 2 }
    expect(missionBuiltTo(m, [item({ team: 2 })])).toBe(ROAD_WATCH)
    expect(missionBuiltTo(m, [item({ team: 1 })])).toBeUndefined()
    expect(missionBuiltTo(m, [item({ status: 'open' })])).toBeUndefined()
    expect(missionBuiltTo({ ...m, missionType: ELDEST_SON }, [item({})])).toBe(ELDEST_SON)
  })
})

describe('judging a road watch and an Eldest Son mission', () => {
  const report = (over: Partial<AfterActionReport> = {}): AfterActionReport => ({ tasks: [], broughtBack: [], told: [], enemyKilled: 0, civiliansKilled: 0, ...over }) as AfterActionReport
  const withTask: Mission = { ...emptyMission(3, MAP), instructions: [generic(emptyMission(3, MAP))] }

  it('a road watch is complete on reported traffic; without it, judged as before', () => {
    const empty = emptyMission(3, MAP)
    expect(taskingOutcome(empty, report(), undefined, { roadWatch: { sightings: 2 } })).toEqual({ complete: true, unfinished: [] })
    expect(taskingOutcome(empty, report(), undefined, { roadWatch: { sightings: 0 } }).unfinished[0]).toMatch(/^Road watch: /)
    // No regression: a task the game confirmed still completes it, and one not done still leaves it unfinished.
    const done = report({ tasks: [{ name: 'Cache', grid: '04520873', outcome: 'done', outcomeText: 'Done', task: 'Generic', details: [] }] as AfterActionReport['tasks'] })
    expect(taskingOutcome(withTask, done, undefined, { roadWatch: { sightings: 0 } }).complete).toBe(true)
    expect(taskingOutcome(withTask, report(), undefined, { roadWatch: { sightings: 0 } }).complete).toBe(false)
    expect(taskingOutcome(withTask, report(), undefined, { roadWatch: { sightings: 1 } }).complete).toBe(true)
  })

  it('Eldest Son is complete on rounds the game counted, whatever the cache shows', () => {
    expect(taskingOutcome(withTask, report({ riggedRounds: 2 }), undefined, { eldestSon: true }).complete).toBe(true)
    expect(taskingOutcome(withTask, report(), undefined, { eldestSon: true }).unfinished).toEqual(['Eldest Son: no rigged rounds were counted in the enemy’s supplies.'])
  })

  it('the after action report tells the rounds planted, never the chance or the detonations', () => {
    const doc = exportOf([ELDEST(2, 4)])
    expect(eldestSonFrom(doc)).toEqual({ status: 'planted', side: 'east', chance: 4, maxChance: 5, itemsPlanted: 2, detonations: 3 })
    expect(eldestSonFrom(exportOf([]))).toBeUndefined()
    const day = afterActionReport(emptyMission(3, MAP), doc)
    expect(day.planted).toEqual(['The team planted 2 rigged rounds in the enemy\'s supplies.'])
    expect(day.riggedRounds).toBe(2)
    expect(Object.keys(day).filter((k) => /chance|detonation/i.test(k))).toEqual([])
    expect(afterActionReport(emptyMission(3, MAP), exportOf([ELDEST(0)])).planted).toBeUndefined()
    expect(mergeReports([day, day]).riggedRounds).toBe(4)
    // Nothing of it reaches the debrief's pre-fill.
    expect(JSON.stringify(debriefPrefill(questionsFor('sog'), emptyMission(3, MAP), doc, day))).not.toMatch(/chance|detonat|rigged/i)
  })

  it('a road watch needs no task of its own; Eldest Son does (its cache is one)', () => {
    const camp = { ...newInstruction('camp', emptyMission(3, MAP), assets, 'vc', 'localForce')!, grid: '0452 0873' }
    const needs = (history: Parameters<typeof ruleIssues>[2]) => ruleIssues([camp], 'sog', history).some((i) => /task of its own/i.test(i.message))
    expect(needs({ playersDetected: false, otherTeams: [] })).toBe(true)
    expect(needs({ playersDetected: false, otherTeams: [], judgedWithoutTask: true })).toBe(false)
  })
})

describe('Eldest Son as a mission type', () => {
  it('is offered to both profiles when the enemy fields the Generic objective', () => {
    for (const profile of ['sog', 'seal'] as const) {
      expect(missionTypesFor(getGuidance(profile), assets).map((t) => t.id)).toContain(ELDEST_SON)
      expect(missionTypesFor(getGuidance(profile), assets.map((f) => ({ unusedSystems: [...f.unusedSystems, 'generic'] }))).map((t) => t.id)).not.toContain(ELDEST_SON)
    }
  })

  it('the app may write the eldestSon section', () => {
    const ctx: MissionContext = { campaign: { id: 'RW_TEST_ABC', maps: [MAP] }, assets, worldSizes: { [MAP]: 10240 } }
    const mission = emptyMission(3, MAP)
    mission.instructions.push(generic(mission))
    mission.sections.eldestSon = { side: 'east', maxChance: 5, chance: 2 }
    expect(checkImport(mission, ctx).filter((i) => i.level === 'error')).toEqual([])
  })
})

describe('Eldest Son through the mission loop', () => {
  let dir: string
  let folder: string
  let campaigns: CampaignStore
  let service: MissionService
  let id: string
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 12, minute))
  const exportText = (cycle: number, results: string[]) =>
    `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",${cycle}],["formatVersion",1]]],["results",[${results.join(',')}]]]`
  const cacheResult = (cycle: number) => `["generic_${cycle}_1",[["type","generic"],["status","active"],["grid","04520873"]]]`
  const imported = () => readImport(readFileSync(join(folder, 'rw_import.txt'), 'utf8')).doc!
  const closeIt = (minute: number) => expect(service.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(minute))).toMatchObject({ ok: true })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-eldest-'))
    folder = join(dir, `Recon.${MAP}`)
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    campaigns = new CampaignStore(join(dir, 'campaigns'))
    const world = new WorldStore(campaigns)
    service = new MissionService(campaigns, world, new MapStore(join(dir, 'maps')), missionIo(join(dir, 'snapshots')))
    id = campaigns.create({ name: 'Eldest', profileId: 'sog', aggressorId: 'nva_vc', maps: [MAP] }).id
    expect(service.setFolder(id, MAP, folder)).toMatchObject({ ok: true })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function draft(missionType?: string): void {
    const mission = service.view(id)!.mission
    mission.instructions.push({ ...newInstruction('generic', mission, campaigns.assets(id)!, 'nva')!, label: 'Cache', grid: '0452 0873' })
    expect(service.saveDraft(id, { ...mission, ...(missionType ? { missionType } : {}) })).toMatchObject({ ok: true })
  }

  it('warns before the module has reported, then carries the chance on in every import', () => {
    draft(ELDEST_SON)
    expect(service.view(id)!.issues.map((i) => i.message)).toEqual(expect.arrayContaining([expect.stringMatching(/Eldest Son module/)]))
    expect(service.issue(id, at(1))).toMatchObject({ ok: true })
    // Nothing is known of the chance yet, so nothing is sent: RW_2 keeps the Eden values.
    expect(imported().settings.has('eldestSon')).toBe(false)

    expect(service.acceptExport(id, exportText(1, [cacheResult(1), ELDEST(2, 3)]), at(2))).toMatchObject({ ok: true })
    closeIt(3)
    expect(service.view(id)!.afterAction?.report.planted).toEqual(['The team planted 2 rigged rounds in the enemy\'s supplies.'])

    // Any mission after goes with the chance the export left, while it is above none.
    draft()
    expect(service.view(id)!.issues.some((i) => /Eldest Son module/.test(i.message))).toBe(false)
    expect(service.issue(id, at(4))).toMatchObject({ ok: true })
    const section = imported().settings.get('eldestSon')
    expect(section && Object.fromEntries(section)).toMatchObject({ side: 'east', maxChance: 5, chance: 3 })

    // The chance fell to none: an ordinary mission sends nothing, an Eldest Son mission still sends it.
    expect(service.acceptExport(id, exportText(2, [cacheResult(2), ELDEST(0, 0)]), at(5))).toMatchObject({ ok: true })
    closeIt(6)
    draft()
    expect(service.issue(id, at(7))).toMatchObject({ ok: true })
    expect(imported().settings.has('eldestSon')).toBe(false)
    expect(service.acceptExport(id, exportText(3, [cacheResult(3)]), at(8))).toMatchObject({ ok: true })
    closeIt(9)
    draft(ELDEST_SON)
    expect(service.issue(id, at(10))).toMatchObject({ ok: true })
    const again = imported().settings.get('eldestSon')
    expect(again && Object.fromEntries(again)).toMatchObject({ chance: 0, maxChance: 5 })
  })

  it('closes a road watch tasking as complete on the traffic in the team’s debrief, and Eldest Son on rounds planted', () => {
    const briefing = new BriefingStore(campaigns)
    const tasking = (missionType: string) => briefing.addMission(id, { kind: 'tasking', cycle: 1, missionType, target: 'Route 9', summary: 's', status: 'accepted', createdAt: '', updatedAt: '' }).missions.find((m) => m.missionType === missionType)!.id
    const statusOf = (itemId: number) => new BriefingStore(campaigns).get(id).missions.find((m) => m.id === itemId)!.status

    const watch = tasking(ROAD_WATCH)
    draft()
    expect(service.issue(id, at(1))).toMatchObject({ ok: true })
    expect(service.acceptExport(id, exportText(1, [cacheResult(1)]), at(2))).toMatchObject({ ok: true })
    expect(service.view(id)!.debrief?.questions.map((q) => q.id)).toContain(ROAD_WATCH_QUESTION)
    const row = { size: '4', activity: 'trucks south', location: '', unit: '', time: '0200', equipment: 'loaded', grid: '04520873' }
    expect(service.close(id, { notes: '', hours: 24, people: [], entities: [], answers: { [ROAD_WATCH_QUESTION]: { rows: [row] } } }, at(3))).toMatchObject({ ok: true })
    expect(statusOf(watch)).toBe('complete')

    const eldest = tasking(ELDEST_SON)
    draft()
    expect(service.issue(id, at(4))).toMatchObject({ ok: true })
    expect(service.acceptExport(id, exportText(2, [cacheResult(2), ELDEST(1)]), at(5))).toMatchObject({ ok: true })
    closeIt(6)
    expect(statusOf(eldest)).toBe('complete')
  })

  it('a night out sends the next day the newest chance, never the one the first day went with', () => {
    draft()
    service.issue(id, at(1))
    service.acceptExport(id, exportText(1, [cacheResult(1), ELDEST(0, 3)]), at(2))
    closeIt(3)
    draft()
    expect(service.issue(id, at(4))).toMatchObject({ ok: true })
    expect(Object.fromEntries(imported().settings.get('eldestSon')!)).toMatchObject({ chance: 3 })
    // The supplies were used up overnight: the chance fell to none, and day 2 says so.
    expect(service.acceptExport(id, exportText(2, [cacheResult(2), ELDEST(0, 0)]), at(5))).toMatchObject({ ok: true })
    expect(service.remainOvernight(id, { people: [], hours: 12 }, at(6))).toMatchObject({ ok: true })
    expect(service.view(id)!.issues.filter((i) => i.level === 'error')).toEqual([])
    expect(service.issue(id, at(7))).toMatchObject({ ok: true })
    expect(Object.fromEntries(imported().settings.get('eldestSon')!)).toMatchObject({ chance: 0, side: 'east' })
  })
})
