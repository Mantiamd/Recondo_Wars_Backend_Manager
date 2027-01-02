import { find, isPatrolTeam, isSupportTeam, nameOf, type WorldRecord, type WorldState } from '../shared/world'
import { rosterTeamOf } from '../shared/roster'
import { claimOfReport, CONFIRMED_BY_PHOTO, photosConfirm, reconLines, reconPhotosFrom, reconView, type PhotoRoll, type ReconView } from '../shared/reconPhotos'
import { blurGrids, itemGrid, squaredReport } from '../shared/squares'
import { assessmentOf, sameStrike, STRIKE_QUESTION, strikeReportAt, strikesFrom, strikesOf, withinStrike, type CalledStrike } from '../shared/strikes'
import { targetKind } from '../shared/recipes'
import { judgedWithoutTaskOf, playsWithNothingPlaced, recipeOutcome, withJudged, type JudgeFacts, type RecipeOutcome } from '../shared/judges'
import { normalizeGrid } from '../shared/rw2/contract'
import { ENDED_KEY, ENDED_TEXT, endSigns, ENEMY_SIDE_READ_KEY, PLAYED_ON_KEY, readPlayedOn, type CampaignEnded, type EndingView, type EndSign, type ReopenChoice } from '../shared/ending'
import { cleanVerdict, enemyOutcome, playersOutcome, suggestedVerdict, VERDICT_KEY, type OutcomeView } from '../shared/outcome'
import { baseChangesFromResults, baseNews, baseZones, homeBasesIn, type HomeBase } from '../shared/homeBases'
import { operationsOf } from '../shared/tocMap'
import { playersDetectedIn, type RuleHistory, ruleContext } from '../shared/rules'
import { landingsFrom, teamHabits, type Landing, type TeamHabits } from '../shared/habits'
import { enemyPositions, feintLines, judgeLandings, landingRows } from '../shared/landings'
import { entitySites, recentMissions, type PastMission } from '../shared/variety'
import { castOf, FATE_TEXT, type CastEntry } from '../shared/cast'
import { ENEMY_FIRST_KEY, otherSideOpen, type OtherSideFacts } from '../shared/otherSide'
import { lockOtherSide, readRelease } from './storage/otherSideStore'
import { CHARACTER_FACES, faceForCharacter, leadCharacter, leadPerson, readCharacterFaces, withCharacterFaces, type LeadPerson } from '../shared/leadMan'
import { orderPhotos, photoViews } from '../shared/photos'
import { portraitOf } from './portraits'
import { cleanWebhook, webhookHint, type WebhookFile } from './discord'
import { MAX_FILES, orderFileName, orderFileText, orderPostText, photoFileName } from '../shared/singleDiscord'
import { mapLabel } from '../shared/maps'
import { afterActionReport, documentsTurnedIn, ELDEST_SON, eldestSonFrom, mergeReports, prisonersTaken, ROAD_WATCH, SNATCH, taskingOutcome, type AfterActionReport } from '../shared/afterAction'
import { getProfile } from '../shared/profiles'
import { acceptedFor, callOutOf, followOnFor, followOnsOf, forTeam, isLiveItem, isOrdinary, missionBuiltTo, missionTypesBuiltTo, onMap, openCallOut, prepareFollowOn, prepareMission, prepareReport, type MissionItem } from '../shared/briefing'
import { choiceLabel, getGuidance, isPatrol, missionTypesFor, RECOVERY } from '../shared/guidance'
import { isObjective, taskType } from '../shared/rules'
import { isPlayerTask } from '../shared/tasks'
import { BriefingStore } from './storage/briefingStore'
import { inLeadBox, itemBuiltTo, markHolds, markTargets, missingTargets, missingText, OWN_TARGET, placedFor, recipeTarget, wantedTargets, type WantedTarget } from '../shared/leadTarget'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { MissionResult, MissionView, ObjectiveResult, ObjectiveView, PlanResult, PlanView, SingleDiscordResult, SingleDiscordView } from '../shared/api'
import { chainProgress, goneFromLead, teamOnAnswer, handClosed, handResultsAt, HAND_KEY, isOutsideChain, readHandSteps, type ClosedStep, type HandResult, type HandStep, type Stage, detectedNear, movedBefore, runningObjective, chainNow, documentClasses, fixesObjective, offerableWays, passedLeads, waysText, yieldOf, yieldReport, type ChainNow, type ChainStep, type ObjectiveMoves } from '../shared/chain'
import { cleanObjectiveSetting, finishesFor, finishId, finishLabel, fitsFinish, objectiveCandidates, objectiveProblem, objectiveTarget, OBJECTIVE_KEY, playerObjective, readObjectiveSetting, resolveObjective, type CampaignObjective, type ObjectiveSetting } from '../shared/objective'
import type { PlanDraft } from '../shared/aiPlan'
import { cleanPlan, EMPTY_PLAN, isEmptyPlan, PLAN_LIMITS, planProgress, planRules, readPlan, ronStepDue, type CampaignPlan, type PlanContext, type PlanProgress, type PlanStep } from '../shared/campaignPlan'
import { cleanEndDate, tourIsOver, type CampaignSummary } from '../shared/campaign'
import {
  advanceGameTime,
  buildImport,
  campaignIdProblem,
  checkImport,
  cleanBrief,
  cleanDebrief,
  type Debrief,
  cleanMission,
  cleanParty,
  cleanRon,
  type RonReport,
  laterOf,
  withWeather,
  startClock,
  dayOf,
  emptyMission,
  firstCycleOf,
  nextDay,
  formatGameTime,
  missionFileCampaignId,
  resultRows,
  type JudgedLine,
  type Mission,
  type MissionContext,
  type MissionSpawns,
  type ResultRow
} from '../shared/mission'
import { checkExport, readExport, type ExportDocument } from '../shared/rw2/exportDocument'
import { readImport, writeImport } from '../shared/rw2/importDocument'
import { hasErrors, type Issue } from '../shared/rw2/issues'
import { isWreckScenery, wreckScenery, wreckSitesFrom } from '../shared/wreckSites'
import { LEFT_REASON, bringHome, broughtHomeGuess, fallenBelief, fallenOut, fallenSaid, remainsTruth, type FallenSaid, type RemainsTruth, recoveredIn, remainsInField, leftStatus, mergeRemains, readRemainsStore, REMAINS_SETTING, remainsFrom, remainsRowsFor, takesRemains, withFallen, type LeftInField, type RemainsStore } from '../shared/remains'
import { mergeSensors, readSensorStore, SENSOR_SETTING, sensorEntityChanges, sensorRowsFor, sensorsFrom, takesSensors, type SensorStore } from '../shared/sensors'
import { writeSqf } from '../shared/sqf/codec'
import { answeredQuestions, cleanAnswers, debriefBeliefs, debriefPrefill, debriefWrecks, DESTROYED_THINGS, HOW_WORDS, questionsFor, roadWatchSightings, type DebriefAnswers } from '../shared/debrief'
import { systemFor } from '../shared/rw2/registry'
import { mapToolsFor, type MapTools } from './mapTools'
import type { CampaignStore } from './storage/campaignStore'
import { inTransaction } from './storage/connections'
import type { MapStore } from './storage/mapStore'
import type { WorldStore } from './storage/worldStore'

// The manual loop, one cycle at a time: build a mission, write rw_import.txt, take the pasted export, debrief,
// close the cycle and move the clock. The rules are in shared/mission.ts; this class keeps the mission in the
// campaign file and is the only code that writes rw_import.txt. Changes to the world (casualties, what happened to
// the enemy) go through the change service like every other change.

// The outside world this service touches, so tests can stand in for the disk.
export interface MissionIo {
  // Why this folder cannot take an rw_import.txt, or undefined when it can.
  folderProblem(folder: string): string | undefined
  // The text of the folder's mission.sqm, or undefined when it cannot be read. Only ever read.
  readMissionFile(folder: string): string | undefined
  // Writes rw_import.txt into the folder. Throws when it cannot.
  writeImport(folder: string, text: string): void
  // Why the import cannot be saved as this file (chosen by the user anywhere), or undefined when it can.
  fileProblem(file: string): string | undefined
  // Writes the import text to that file. Throws when it cannot.
  writeImportFile(file: string, text: string): void
  // Copies the campaign file aside before a step that changes a lot, so a bad cycle can be rolled back by hand.
  snapshot(campaignFile: string, label: string): void
}

// Each team plays from its own copy of the Arma mission, so the folder is kept per team and map. A campaign with
// one team, or none chosen, uses the plain key.
const folderKey = (map: string, team?: number) => `missionFolder:${map.toLowerCase()}${team === undefined ? '' : `:team${team}`}`
// The campaign's end date ("YYYY-MM-DD"), set by the game master. Absent: the campaign has no end.
const END_KEY = 'campaign.endDate'
// The campaign plan (shared/campaignPlan.ts), JSON. Absent: the campaign has none and runs as it always has.
const PLAN_KEY = 'campaign.plan'
// A plan the AI drafted from the user's words, kept until it is saved or thrown away. Never read as the plan.
const PLAN_DRAFT_KEY = 'campaign.planDraft'
// RW_2's Eldest Son state as the newest export left it (side, supply chance, its ceiling), JSON: sent back in the
// eldestSon section so the chance carries on. Absent until an export carries the result.
const ELDEST_SON_KEY = 'eldestSon:state'
const ELDEST_SON_SECTION = 'eldestSon'
const WORKING_TEAM = 'workingTeam'
const CALLSIGN_LIMIT = 40
// A mission in hand nothing has been planned for yet, and one the team is out on (or ready for another day of).
const isUnplanned = (m: Mission): boolean => m.status === 'draft' && dayOf(m) === 1 && m.instructions.length === 0 && m.brief === undefined
const inTheField = (m: Mission): boolean => m.status === 'issued' || m.status === 'results' || (m.status === 'draft' && dayOf(m) > 1)
// A single mission's Discord webhook (its order is posted there as a file). Kept in the mission's own file like the
// campaigns' team webhooks; the window sees only its last digits.
const SINGLE_DISCORD = 'single.discord'
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const fail = (message: string): MissionResult => ({ ok: false, message })

interface Row {
  cycle: number
  status: Mission['status']
  data: string
}

// The setting that says the staff were asked for leads for one team's mission, and its value for a mission: the team,
// the mission's first cycle and its map, so a new mission, another team or a change of map asks again.
const LEADS_ASKED = 'leads:asked'
const CALL_OUT_ASKED = 'callOut:asked'
const leadsAskedFor = (mission: Mission, team: number | undefined): string => `${team ?? ''}:${firstCycleOf(mission)}:${mission.map}`

// The mission types a tasking is judged by without a task the game confirms (afterAction.ts taskingOutcome): a follow-on of
// one of these is played even with nothing placed for it.
const JUDGED_WITHOUT_TASKS = [SNATCH, ROAD_WATCH, ELDEST_SON, RECOVERY]

// A planned mission with who goes and the order as they stand on the stored one, which may have changed while it was planned.
function withPeopleOf(planned: Mission, stored: Mission): Mission {
  const { team: _t, party: _p, support: _s, brief: _b, ...rest } = planned
  return {
    ...rest,
    ...(stored.team !== undefined ? { team: stored.team } : {}),
    ...(stored.party ? { party: stored.party } : {}),
    ...(stored.support ? { support: stored.support } : {}),
    ...(stored.brief ? { brief: stored.brief } : {})
  }
}

export class MissionService {
  constructor(
    private readonly campaigns: CampaignStore,
    private readonly world: WorldStore,
    private readonly maps: MapStore,
    private readonly io: MissionIo
  ) {}

  // What the AI is doing in a campaign now (AiService sets this): planning the mission in hand, or some other job. A job
  // works on the mission in hand for minutes, so what would pull it from under the job is refused until it ends.
  aiWorking: (campaignId: string) => 'planning' | 'working' | undefined = () => undefined

  // Why the mission in hand cannot be changed right now, or undefined when it can.
  private beingPlanned(campaignId: string): string | undefined {
    return this.aiWorking(campaignId) === 'planning' ? 'The AI is planning this mission. Wait for it to finish.' : undefined
  }

  private get tools(): MapTools {
    return mapToolsFor(this.maps)
  }

  // What a day destroyed, kept as wreck sites (docs/AFTERMATH_AND_DEBRIEF.md) by the app through the change service.
  // A wreck site that cannot be written is left out; it never stops the day from ending. Returns how many were kept.
  private keepWrecks(campaignId: string, mission: Mission, time: string, now: Date): number {
    const state = this.world.state(campaignId, now)
    const doc = this.campaigns.withDb(campaignId, (db) => this.exportOf(db, mission.cycle))
    if (!state || !doc) return 0
    let kept = 0
    for (const site of wreckSitesFrom(mission, doc, { state, time })) {
      const applied = this.world.apply(campaignId, { op: 'create', table: 'entity', values: site.values }, { actor: 'app', reason: `What the results for cycle ${mission.cycle} show was destroyed.` }, now)
      if (applied.ok) kept++
    }
    return kept
  }

  // The scenery of the mission's own wreck sites at the time the day starts: laid out again each day, so the
  // wreckage ages from smouldering to cold.
  private withWreckScenery(campaignId: string, mission: Mission, time: string): Mission {
    const state = this.world.state(campaignId)
    if (!state) return mission
    const ids = new Set(mission.instructions.filter((i) => !i.scenery).map((i) => i.id))
    const wrecks = state.entity.filter((e) => e.values.kind === 'wreck' && ids.has(String(e.values.instructionId)))
    const kept = { ...mission, instructions: mission.instructions.filter((i) => !isWreckScenery(i, state)) }
    const scenery = wreckScenery(wrecks, kept, time, (losses, how, stage, seed) => this.tools.roadside(mission.map, losses, how, stage, seed))
    return { ...kept, instructions: [...kept.instructions, ...scenery] }
  }

  // The players' sensors (sensors.ts): the store in the campaign file, with the rows RW_2 takes back.
  private sensorStore(db: DatabaseSync): SensorStore {
    return readSensorStore(this.setting(db, SENSOR_SETTING))
  }

  // The players' fallen left in the field (remains.ts): the game's rows and the team's word, in the campaign file.
  private remainsStore(db: DatabaseSync): RemainsStore {
    return readRemainsStore(this.setting(db, REMAINS_SETTING))
  }

  private keepRemains(db: DatabaseSync, store: RemainsStore): void {
    db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(REMAINS_SETTING, JSON.stringify(store))
  }

  // The team's word on who it left in the field (remains.ts), at a RON or at close: each such person's status becomes
  // MIA (KIA stays KIA), a spot report is filed at the grid the team gave, and the entry is kept beside the game's rows.
  // Returns the people with their statuses as they are to be applied.
  private leftInField<P extends { id: number; status: string; left?: LeftInField }>(campaignId: string, mission: Mission, people: P[], source: string, now: Date): P[] {
    const left = people.filter((p) => p.left)
    if (left.length === 0) return people
    const state = this.world.state(campaignId, now)
    const record = (id: number) => state?.person.find((p) => p.id === id)
    const out = people.map((p) => (p.left && record(p.id) ? { ...p, status: leftStatus(String(record(p.id)!.values.status ?? '')) } : p))
    const entries: { person: number; grid: string; belief?: number }[] = []
    const already = this.campaigns.withDb(campaignId, (db) => this.remainsStore(db).fallen.filter((f) => !f.recovered))
    for (const p of left) {
      const person = record(p.id)
      if (!person) continue
      // Said already: a spot report only when the team now gives a grid where it gave none.
      const said = already.find((f) => f.person === p.id)
      if (said && (said.grid !== '' || p.left!.grid === '')) continue
      if (said?.belief !== undefined) this.world.apply(campaignId, { op: 'update', table: 'knowledge', id: said.belief, values: { status: 'superseded' } }, { actor: 'human', reason: `${source}: the grid given now.` }, now)
      const name = [person.values.rank, nameOf('person', person.values)].filter((v) => v !== undefined && v !== '').join(' ')
      const applied = this.world.apply(campaignId, { op: 'create', table: 'knowledge', values: fallenBelief(name, p.left!.grid, mission.map, source) }, { actor: 'human', reason: source }, now)
      entries.push({ person: p.id, grid: p.left!.grid, ...(applied.ok ? { belief: applied.event.recordId } : {}) })
    }
    this.campaigns.withDb(campaignId, (db) => this.keepRemains(db, withFallen(this.remainsStore(db), mission.map, firstCycleOf(mission), entries, now.toISOString())))
    return out
  }

  // The people the team brought home at close (remains.ts): each out on the mission's map goes from MIA to KIA, his
  // spot report is superseded, and his entry is marked recovered.
  private broughtHome(campaignId: string, mission: Mission, people: readonly number[], reason: string, now: Date): number {
    if (people.length === 0) return 0
    const { home } = this.campaigns.withDb(campaignId, (db) => {
      const done = bringHome(this.remainsStore(db), mission.map, people, firstCycleOf(mission), now.toISOString())
      this.keepRemains(db, done.store)
      return done
    })
    const state = this.world.state(campaignId, now)
    for (const f of home) {
      if (state?.person.find((p) => p.id === f.person)?.values.status === 'MIA') this.world.apply(campaignId, { op: 'update', table: 'person', id: f.person, values: { status: 'KIA' } }, { actor: 'human', reason: `${reason} The remains were brought home.` }, now)
      if (f.belief !== undefined && state?.knowledge.some((k) => k.id === f.belief)) this.world.apply(campaignId, { op: 'update', table: 'knowledge', id: f.belief, values: { status: 'superseded' } }, { actor: 'human', reason: `${reason} The remains were brought home.` }, now)
    }
    return home.length
  }

  // The sensor entities on a map brought into line with the store, through the change service. A change that cannot
  // be written is left out; it never stops the results being taken.
  private keepSensors(campaignId: string, map: string, cycle: number, now: Date): void {
    const state = this.world.state(campaignId, now)
    if (!state) return
    const store = this.campaigns.withDb(campaignId, (db) => this.sensorStore(db))
    for (const change of sensorEntityChanges(state, store, map)) {
      this.world.apply(campaignId, change, { actor: 'app', reason: `The sensors the results for cycle ${cycle} report.` }, now)
    }
  }

  // The players' bases on a map brought into line with the results of a mission played there, through the change
  // service. As with the sensors, a change that cannot be written never stops the results being taken.
  private keepBases(campaignId: string, map: string, bases: HomeBase[], cycle: number, now: Date): string {
    const state = this.world.state(campaignId, now)
    if (!state) return ''
    // Several callsigns that play from one mission folder have one mission file between them.
    const teams = state.team.filter(isPatrolTeam)
    const folders = this.campaigns.withDb(campaignId, (db) => new Set(teams.map((t) => this.folderOf(db, map, t.id))))
    const changes = baseChangesFromResults(state, () => this.world.events(campaignId, now), map, bases, teams.length > 1 && (folders.size > 1 || folders.has(undefined)))
    return baseNews(changes.filter((change) => this.world.apply(campaignId, change, { actor: 'app', reason: `The Home Bases the results for cycle ${cycle} report.` }, now).ok))
  }

  private setting(db: DatabaseSync, key: string): string | undefined {
    return (db.prepare('SELECT value FROM setting WHERE key = ?').get(key) as { value: string } | undefined)?.value
  }

  // Every mission kept, oldest first.
  private all(db: DatabaseSync): Mission[] {
    return (db.prepare('SELECT cycle, status, data FROM mission ORDER BY cycle').all() as unknown as Row[]).map((row) => ({ ...(JSON.parse(row.data) as Mission), cycle: row.cycle, status: row.status }))
  }

  // The team the user is working as (decision B22): the one chosen, or the only active team when there is just
  // one. With several teams and none chosen there is none, and the app works as it did with a single mission.
  private workingTeam(db: DatabaseSync, campaignId: string): number | undefined {
    const active = (this.world.state(campaignId)?.team ?? []).filter(isPatrolTeam)
    const chosen = Number(this.setting(db, WORKING_TEAM))
    if (active.some((t) => t.id === chosen)) return chosen
    if (active.length === 1) return active[0]!.id
    // With several teams and none chosen yet, the team whose mission is already under way, so the screens show
    // that team's mission by name and the user can switch to the other, rather than a mission that is no one's.
    const under = this.all(db).filter((m) => m.status !== 'closed' && m.status !== 'void' && m.team !== undefined && active.some((t) => t.id === m.team))
    return under.at(-1)?.team
  }

  // Leads and taskings made before teams were told apart belong to no team, and so would count for every team.
  // Once a team's mission is under way they are that team's: the mission was built to them. A lead of the campaign
  // chain's (one with a stage) is the whole campaign's and stays so until a team selects it (chain.ts).
  private adoptItems(db: DatabaseSync, team: number): void {
    db.prepare("UPDATE mission_item SET team = ? WHERE team IS NULL AND stage IS NULL AND status IN ('open', 'accepted', 'declined')").run(team)
  }

  // The mission in hand for the team the user is working as: its newest one that is not finished, or a fresh
  // draft. A mission begun before any team was chosen goes to the first team that takes it up. Each team's mission
  // has its own cycle number, the next one free, since two can be drafted side by side.
  private load(db: DatabaseSync, campaign: CampaignSummary): Mission {
    const team = this.workingTeam(db, campaign.id)
    const open = this.all(db).filter((m) => m.status !== 'closed' && m.status !== 'void')
    const mine = team === undefined ? open.at(-1) : (open.filter((m) => m.team === team).at(-1) ?? open.filter((m) => m.team === undefined).at(-1))
    if (mine) return team !== undefined && mine.team === undefined ? { ...mine, team } : mine
    const next = Math.max(campaign.cycle, Number((db.prepare('SELECT MAX(cycle) AS n FROM mission').get() as { n: number | null }).n ?? 0)) + 1
    return { ...emptyMission(next, campaign.maps[0] ?? ''), ...(team !== undefined ? { team } : {}) }
  }

  // The mission's own time: where its clock stands, or the campaign's clock before it has gone out.
  private timeOf(campaign: CampaignSummary, mission: Mission): string {
    return mission.time ?? campaign.gameTime
  }

  // The folder a team's copy of the mission is in. A folder chosen before teams were told apart is taken over by
  // the first team that asks.
  private folderOf(db: DatabaseSync, map: string, team: number | undefined): string | undefined {
    return this.setting(db, folderKey(map, team)) ?? this.setting(db, folderKey(map))
  }

  // The campaign's end date, if one is set, and whether no new mission is got: the campaign's clock is past that date,
  // or the campaign plan's sessions have all been played.
  private endOf(db: DatabaseSync, campaign: CampaignSummary): Pick<MissionView, 'endDate' | 'tourOver' | 'tourOverText'> {
    const endDate = this.setting(db, END_KEY)
    if (campaign.ended) return { ...(endDate ? { endDate } : {}), tourOver: true, tourOverText: ENDED_TEXT }
    const plan = this.planOf(db, campaign)
    if (endDate && tourIsOver(campaign.gameTime, endDate)) return { endDate, tourOver: true, tourOverText: `The campaign ended on ${endDate}. No new missions are given.` }
    if (plan?.sessions && this.progressOf(db, campaign, plan).over) return { ...(endDate ? { endDate } : {}), tourOver: true, tourOverText: 'The campaign’s planned sessions have all been played. No new missions are given.' }
    return endDate ? { endDate, tourOver: false } : {}
  }

  // What says the campaign could end now (ending.ts): its objective finished, its end date past, its sessions played.
  // The objective is read whether or not its target still stands: finishing it is often what destroyed it.
  private signsOf(db: DatabaseSync, campaign: CampaignSummary): EndSign[] {
    const endDate = this.setting(db, END_KEY)
    const plan = this.planOf(db, campaign)
    const objective = this.objectiveOf(db, campaign)
    return endSigns({
      ...(this.objectiveMet(db, objective) ? { objectiveDone: objective?.objective?.since ?? '' } : {}),
      ...(endDate && tourIsOver(campaign.gameTime, endDate) ? { datePast: endDate } : {}),
      ...(plan?.sessions && this.progressOf(db, campaign, plan).over ? { sessionsPlayed: plan.sessions.max } : {})
    })
  }

  // Whether the campaign's objective is finished, by results or counted by hand. Never for one with none, or switched off.
  private objectiveMet(db: DatabaseSync, setting: ObjectiveSetting | undefined): boolean {
    return setting?.on === true && setting.objective !== undefined && chainProgress(this.chainSteps(db), setting.objective).stage === 'done'
  }

  // How an ended campaign came out (outcome.ts), both halves: EndingService hands the enemy's out in Dev mode only.
  // Undefined while it runs.
  outcome(campaignId: string, now = new Date()): Required<Pick<OutcomeView, 'players' | 'gm'>> | undefined {
    const campaign = this.campaigns.get(campaignId)
    const state = this.world.state(campaignId, now)
    if (!campaign?.ended || !state) return undefined
    const events = this.world.events(campaignId, now)
    return this.campaigns.withDb(campaignId, (db) => {
      const missions = this.all(db)
      const setting = this.objectiveOf(db, campaign)
      const words = playerObjective(setting)
      const objective = words ? { words, met: this.objectiveMet(db, setting) } : undefined
      const reports = new Map(operationsOf(missions).flatMap((m) => {
        const report = this.operationReport(db, m)
        return report ? [[firstCycleOf(m), report] as const] : []
      }))
      const enemy = enemyOutcome(state)
      const suggested = suggestedVerdict(objective?.met, enemy.goals)
      return {
        players: playersOutcome({ ...(objective ? { objective } : {}), missions, reports, state, events, remains: this.remainsStore(db) }),
        gm: { enemy, verdict: this.setting(db, VERDICT_KEY) ?? '', ...(suggested ? { suggested } : {}) }
      }
    })
  }

  // The game master's line on an ended campaign. Reopening drops it: the next end is judged afresh.
  setVerdict(campaignId: string, text: unknown): { ok: true } | { ok: false; message: string } {
    const verdict = cleanVerdict(text)
    if (verdict === undefined) return { ok: false, message: 'The verdict could not be read.' }
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return { ok: false, message: 'That campaign was not found.' }
    if (!campaign.ended) return { ok: false, message: 'The verdict is written once the campaign has ended.' }
    this.campaigns.withDb(campaignId, (db) => {
      if (verdict === '') db.prepare('DELETE FROM setting WHERE key = ?').run(VERDICT_KEY)
      else this.put(db, VERDICT_KEY, verdict)
    })
    return { ok: true }
  }

  // The teams whose mission is not over: out, waiting for the debrief, or overnight in the field. By name.
  private teamsOut(db: DatabaseSync, campaign: CampaignSummary): string[] {
    const state = this.world.state(campaign.id)
    return this.all(db)
      .filter((m) => m.status === 'issued' || m.status === 'results' || (m.status === 'draft' && dayOf(m) > 1))
      .map((m) => {
        const team = state?.team.find((t) => t.id === m.team)
        return team ? nameOf('team', team.values) : 'The team'
      })
  }

  private endingOf(db: DatabaseSync, campaign: CampaignSummary): Pick<MissionView, 'ending'> {
    if (campaign.kind === 'single') return {}
    const signs = this.signsOf(db, campaign)
    if (campaign.ended) {
      const played = signs.find((s) => s.why === 'sessions') ? this.progressOf(db, campaign, this.planOf(db, campaign)!).sessionsGoneOut : undefined
      const reopen = { ...(signs.some((s) => s.why === 'date') ? { after: campaign.gameTime.slice(0, 10) } : {}), ...(played !== undefined ? { played } : {}) }
      return {
        ending: {
          ended: campaign.ended,
          signs: [],
          ...(Object.keys(reopen).length > 0 ? { reopen } : {}),
          ...(otherSideOpen(campaign.ended, readRelease(db)) ? { released: true as const } : {}),
          ...(this.setting(db, ENEMY_SIDE_READ_KEY) !== undefined ? { enemySideRead: true as const } : {})
        }
      }
    }
    const out = this.teamsOut(db, campaign)
    if (out.length > 0) return { ending: { signs: [], blocked: `${out.join(' and ')} ${out.length === 1 ? 'has' : 'have'} a mission that is not over. Close or abandon it first.` } }
    const past = readPlayedOn(this.setting(db, PLAYED_ON_KEY))
    return { ending: { signs: signs.filter((s) => !past.includes(s.mark)) } }
  }

  // Where the campaign stands toward its end. Undefined for a single mission, which has none.
  ending(campaignId: string): EndingView | undefined {
    const campaign = this.campaigns.get(campaignId)
    return campaign && this.campaigns.withDb(campaignId, (db) => this.endingOf(db, campaign)).ending
  }

  private put(db: DatabaseSync, key: string, value: string): void {
    db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  // Ends the campaign: from here nothing in it changes until it is reopened. A mission still being readied is left as it
  // is, for a reopened campaign to take up. What comes before it (the inbox, the snapshot) is EndingService's.
  endCampaign(campaignId: string, now = new Date()): MissionResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    if (campaign.kind === 'single') return fail('A single mission has no ending: its debrief is one.')
    return this.whole(campaignId, () => {
      const ended = this.step(campaignId, (db) => {
        const blocked = this.endingOf(db, campaign).ending?.blocked
        if (blocked) return blocked
        this.put(db, ENDED_KEY, JSON.stringify({ at: now.toISOString(), why: this.signsOf(db, campaign)[0]?.why ?? 'choice' } satisfies CampaignEnded))
      })
      if (ended.ok) this.world.note(campaignId, `The game master ended the campaign on ${formatGameTime(campaign.gameTime)}.`, { actor: 'human' }, now)
      return ended
    })
  }

  // The game master plays on past every sign there is now: they are not shown again, and a later one is.
  playOn(campaignId: string): MissionResult {
    return this.step(campaignId, (db, campaign) => {
      this.put(db, PLAYED_ON_KEY, JSON.stringify([...new Set([...readPlayedOn(this.setting(db, PLAYED_ON_KEY)), ...this.signsOf(db, campaign).map((s) => s.mark)])]))
    })
  }

  // Reopens an ended campaign, as often as the game master likes. The world, the clock and the teams go on from where they
  // stood. Where the end date is past or the plan's sessions are played it would be over again at once, so it asks for a
  // new end date or length (or none). An objective already finished is played on past. The enemy's side is locked again if it
  // was released; as the players may have read it, the game master then says whether the enemy moves first
  // (AiService.advanceWorld does it, at the next world turn of each theater).
  reopenCampaign(campaignId: string, choice: unknown, now = new Date()): MissionResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    if (!campaign.ended) return fail('The campaign has not ended.')
    const given = (typeof choice === 'object' && choice !== null ? choice : {}) as ReopenChoice
    const read = this.ending(campaignId)?.enemySideRead === true
    if (read && typeof given.enemyFirst !== 'boolean') return fail('Your players may have read the enemy’s side. Choose whether the campaign goes on as it is or the enemy moves first.')
    return this.whole(campaignId, () => {
      const opened = this.step(
        campaignId,
        (db) => {
          const needs = this.endingOf(db, campaign).ending?.reopen
          if (needs?.after !== undefined) {
            const date = given.endDate === undefined ? undefined : cleanEndDate(given.endDate)
            if (date === undefined || (date !== '' && tourIsOver(campaign.gameTime, date))) return `The end date is past. Give a new one, on or after ${needs.after}, or none.`
            if (date === '') db.prepare('DELETE FROM setting WHERE key = ?').run(END_KEY)
            else this.put(db, END_KEY, date)
          }
          if (needs?.played !== undefined) {
            const most = given.sessions
            if (most !== null && !(typeof most === 'number' && Number.isInteger(most) && most > needs.played && most <= PLAN_LIMITS.sessions)) return `The plan’s ${needs.played} sessions have been played. Give a new length of more than ${needs.played} (at most ${PLAN_LIMITS.sessions}), or none.`
            const { sessions, ...plan } = this.planOf(db, campaign)!
            const next: CampaignPlan = most === null ? plan : { ...plan, sessions: { min: Math.min(sessions?.min ?? most, most), max: most } }
            if (isEmptyPlan(next)) db.prepare('DELETE FROM setting WHERE key = ?').run(PLAN_KEY)
            else this.put(db, PLAN_KEY, JSON.stringify(next))
          }
          db.prepare('DELETE FROM setting WHERE key IN (?, ?, ?)').run(ENDED_KEY, VERDICT_KEY, ENEMY_SIDE_READ_KEY)
          lockOtherSide(db)
          if (read && given.enemyFirst) this.put(db, ENEMY_FIRST_KEY, '[]')
          this.put(db, PLAYED_ON_KEY, JSON.stringify([...new Set([...readPlayedOn(this.setting(db, PLAYED_ON_KEY)), ...this.signsOf(db, campaign).map((s) => s.mark)])]))
        },
        true
      )
      if (opened.ok) this.world.note(campaignId, `The game master reopened the campaign, which had ended on ${formatGameTime(campaign.gameTime)}.${read ? ` The enemy’s side, which players may have read, is locked again; ${given.enemyFirst ? 'the enemy moves first' : 'it goes on as it is'}.` : ''}`, { actor: 'human' }, now)
      return opened
    })
  }

  private planContext(campaign: CampaignSummary): PlanContext {
    return { profileId: campaign.profileId, maps: campaign.maps, assets: this.campaigns.assets(campaign.id), ...(campaign.kind ? { kind: campaign.kind } : {}) }
  }

  private planOf(db: DatabaseSync, campaign: CampaignSummary): CampaignPlan | undefined {
    return campaign.kind === 'single' ? undefined : readPlan(this.setting(db, PLAN_KEY), this.planContext(campaign))
  }

  // Where the plan stands, worked out from the leads and taskings and the missions; nothing of it is stored. A session
  // is one mission day that went out, whichever team played it.
  private progressOf(db: DatabaseSync, campaign: CampaignSummary, plan: CampaignPlan): PlanProgress {
    const missions = this.all(db)
    const gone = missions.filter((m) => m.status === 'issued' || m.status === 'results' || m.status === 'closed').length
    const tried = missions.flatMap((m) => m.planSteps ?? [])
    const items = new BriefingStore(this.campaigns).get(campaign.id).missions
    const offered = missionTypesFor(getGuidance(campaign.profileId), this.campaigns.assets(campaign.id)).map((t) => t.id)
    return planProgress(plan, items, tried, gone, firstCycleOf(this.load(db, campaign)), offered)
  }

  // The campaign plan and where it stands, for the Game Master's screen and the AI jobs. Undefined for no campaign.
  plan(campaignId: string): PlanView | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    return this.campaigns.withDb(campaignId, (db) => {
      const plan = this.planOf(db, campaign)
      const draft = this.planDraftOf(db, campaign)
      return { plan: plan ?? EMPTY_PLAN, ...(plan ? { progress: this.progressOf(db, campaign, plan) } : {}), single: campaign.kind === 'single', ...(draft ? { draft } : {}) }
    })
  }

  // The context a plan is checked in, as setPlan checks it: a new step never takes an id a lead or tasking points at.
  planCheckContext(campaignId: string): PlanContext | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    const usedStepIds = Math.max(0, ...new BriefingStore(this.campaigns).get(campaignId).missions.map((m) => m.planStep ?? 0))
    return { ...this.planContext(campaign), usedStepIds }
  }

  // The AI's draft, read back checked as a stored plan is; one that no longer reads is no draft.
  private planDraftOf(db: DatabaseSync, campaign: CampaignSummary): PlanDraft | undefined {
    const text = this.setting(db, PLAN_DRAFT_KEY)
    if (!text || campaign.kind === 'single') return undefined
    try {
      const v = JSON.parse(text) as PlanDraft
      const left: string[] = []
      const plan = cleanPlan(v.plan, this.planContext(campaign), true, left)
      if (!('value' in plan) || !Array.isArray(v.notPossible)) return undefined
      return { plan: plan.value, notPossible: [...v.notPossible, ...left], summary: String(v.summary ?? ''), words: String(v.words ?? ''), at: String(v.at ?? '') }
    } catch {
      return undefined
    }
  }

  // Keeps the AI's draft for the Campaign Plan screen, in place of any earlier one.
  keepPlanDraft(campaignId: string, draft: PlanDraft): void {
    this.campaigns.withDb(campaignId, (db) => db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(PLAN_DRAFT_KEY, JSON.stringify(draft)))
  }

  // Throws the AI's draft away. Saving a plan does the same.
  discardPlanDraft(campaignId: string): PlanResult {
    if (!this.campaigns.get(campaignId)) return { ok: false, message: 'That campaign was not found.' }
    this.campaigns.withDb(campaignId, (db) => db.prepare('DELETE FROM setting WHERE key = ?').run(PLAN_DRAFT_KEY))
    return { ok: true, ...this.plan(campaignId)! }
  }

  // Sets the campaign plan, or takes it away when it holds nothing. The game master's choice; none by default.
  setPlan(campaignId: string, value: unknown): PlanResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return { ok: false, message: 'That campaign was not found.' }
    if (campaign.ended) return { ok: false, message: ENDED_TEXT }
    // A new step never takes an id a lead or tasking still points at.
    const cleaned = cleanPlan(value, this.planCheckContext(campaignId)!)
    if ('problem' in cleaned) return { ok: false, message: cleaned.problem }
    this.campaigns.withDb(campaignId, (db) => {
      if (isEmptyPlan(cleaned.value)) db.prepare('DELETE FROM setting WHERE key = ?').run(PLAN_KEY)
      else db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(PLAN_KEY, JSON.stringify(cleaned.value))
      // Whatever was drafted has been looked over now: the saved plan is the answer to it.
      db.prepare('DELETE FROM setting WHERE key = ?').run(PLAN_DRAFT_KEY)
    })
    return { ok: true, ...this.plan(campaignId)! }
  }

  // The campaign objective as stored, with a target the game master AI named before it was in the world tied to it
  // once it is (kept so, so the tie holds if the entity is renamed later). Undefined: the campaign has no chain, as
  // before; a single mission never has one.
  private objectiveOf(db: DatabaseSync, campaign: CampaignSummary): ObjectiveSetting | undefined {
    if (campaign.kind === 'single') return undefined
    const setting = readObjectiveSetting(this.setting(db, OBJECTIVE_KEY))
    if (!setting?.objective || setting.objective.entity !== null) return setting
    const state = this.world.state(campaign.id)
    const objective = state ? resolveObjective(setting.objective, state) : setting.objective
    if (objective.entity === null) return setting
    const tied = { ...setting, objective }
    this.writeObjective(db, tied)
    return tied
  }

  private writeObjective(db: DatabaseSync, setting: ObjectiveSetting): void {
    db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(OBJECTIVE_KEY, JSON.stringify(setting))
  }

  // The campaign chain as it stands (chain.ts), while it runs. Undefined otherwise, and always for a single mission.
  private chainOf(db: DatabaseSync, campaign: CampaignSummary): ChainNow | undefined {
    if (campaign.kind === 'single') return undefined
    const state = this.world.state(campaign.id)
    return state ? chainNow(getGuidance(campaign.profileId), this.objectiveOf(db, campaign), state, this.chainSteps(db)) : undefined
  }

  // The closed missions' chain steps (chain.ts), whatever team played them.
  private closedSteps(db: DatabaseSync): Mission[] {
    return this.all(db).filter((m) => m.status === 'closed' && m.chainStep !== undefined)
  }

  // Every step the chain is worked out from: the closed missions' and those the game master counted by hand.
  private chainSteps(db: DatabaseSync): ClosedStep[] {
    return [...this.closedSteps(db), ...handClosed(readHandSteps(this.setting(db, HAND_KEY)))]
  }

  // The steps counted by the game master's word, for the Campaign Plan screen.
  handSteps(campaignId: string): HandStep[] {
    return this.campaigns.get(campaignId) ? this.campaigns.withDb(campaignId, (db) => readHandSteps(this.setting(db, HAND_KEY))) : []
  }

  // Counts a step by the game master's word at the stage the chain is at now (chain.ts handResultsAt): a yield at find,
  // the fix or "he has moved" at fix, the finish or "he has moved" at finish. `report` is a report it rests on, shown
  // to the staff past find. Nothing while no chain runs.
  countByHand(campaignId: string, value: { result?: unknown; note?: unknown; report?: unknown }, now = new Date()): { ok: true } | { ok: false; message: string } {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return { ok: false, message: 'That campaign was not found.' }
    if (campaign.ended) return { ok: false, message: ENDED_TEXT }
    const chain = this.chain(campaignId)
    if (!chain) return { ok: false, message: 'The chain is not running, so there is nothing to count.' }
    const result = String(value.result ?? '') as HandResult
    if (!handResultsAt(chain.stage).includes(result)) return { ok: false, message: `At the ${chain.stage} stage you can count only: ${handResultsAt(chain.stage).join(', ')}.` }
    const note = String(value.note ?? '').trim().slice(0, 500)
    if (!note) return { ok: false, message: 'Say why it counts: the note is kept with it.' }
    const report = typeof value.report === 'number' && Number.isInteger(value.report) && value.report > 0 ? value.report : undefined
    if (report !== undefined && !new BriefingStore(this.campaigns).get(campaignId).reports.some((r) => r.id === report)) return { ok: false, message: `There is no report R${report}.` }
    this.campaigns.withDb(campaignId, (db) => {
      const steps = readHandSteps(this.setting(db, HAND_KEY))
      const step: HandStep = { id: Math.max(0, ...steps.map((s) => s.id)) + 1, stage: chain.stage, result, at: now.toISOString(), note, ...(chain.objective.since ? { since: chain.objective.since } : {}), ...(report !== undefined ? { report } : {}) }
      db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(HAND_KEY, JSON.stringify([...steps, step]))
    })
    this.world.note(campaignId, `The game master counted a step of the campaign chain by hand (${chain.stage}: ${result}).`, { actor: 'human', reason: note }, now)
    this.withdrawPassed(campaignId, now)
    return { ok: true }
  }

  // Takes back a step counted by hand. Leads it caused to be withdrawn stay withdrawn.
  uncountByHand(campaignId: string, id: unknown, now = new Date()): { ok: true } | { ok: false; message: string } {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return { ok: false, message: 'That campaign was not found.' }
    if (campaign.ended) return { ok: false, message: ENDED_TEXT }
    const found = this.campaigns.withDb(campaignId, (db) => {
      const steps = readHandSteps(this.setting(db, HAND_KEY))
      if (!steps.some((s) => s.id === id)) return false
      db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(HAND_KEY, JSON.stringify(steps.filter((s) => s.id !== id)))
      return true
    })
    if (!found) return { ok: false, message: 'That step was not found.' }
    this.world.note(campaignId, 'The game master took back a step of the campaign chain counted by hand.', { actor: 'human' }, now)
    return { ok: true }
  }

  // The open leads and taskings from before the chain (no stage), which the game master may withdraw when switching a
  // campaign over (docs/CAMPAIGN_CHAIN_PROPOSAL.md section 10). Call-outs and follow-ons are never among them.
  private unstagedOpen(campaignId: string): MissionItem[] {
    return new BriefingStore(this.campaigns).get(campaignId).missions.filter((m) => isOrdinary(m) && m.status === 'open' && m.stage === undefined)
  }

  // Withdraws every open lead or tasking from before the chain save those kept, while the chain runs.
  withdrawUnstaged(campaignId: string, keep: unknown, now = new Date()): { ok: true; withdrawn: number } | { ok: false; message: string } {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return { ok: false, message: 'That campaign was not found.' }
    if (campaign.ended) return { ok: false, message: ENDED_TEXT }
    if (!this.chain(campaignId)) return { ok: false, message: 'The chain is not running.' }
    const kept = new Set(Array.isArray(keep) ? keep.filter((k): k is number => typeof k === 'number') : [])
    const briefing = new BriefingStore(this.campaigns)
    const gone = this.unstagedOpen(campaignId).filter((m) => !kept.has(m.id))
    for (const m of gone) briefing.updateMission(campaignId, m.id, { status: 'cancelled', response: 'Withdrawn: the detachment is now working one objective.', updatedAt: now.toISOString() })
    if (gone.length > 0) this.world.note(campaignId, `The game master withdrew ${gone.length} open leads or taskings from before the campaign chain.`, { actor: 'human' }, now)
    return { ok: true, withdrawn: gone.length }
  }

  // The stage a lead or tasking made by hand belongs to while the chain runs: the stage now when it is one of its ways
  // (at finish, the objective's own finish). None for a type outside the chain or another stage's: a finish made by
  // hand before the chain reaches it would be withdrawn as soon as a step is counted, so it gets none.
  stageFor(campaignId: string, item: { missionType?: unknown; targetKind?: unknown; planStep?: unknown }): Stage | undefined {
    const campaign = this.campaigns.get(campaignId)
    const chain = campaign ? this.chain(campaignId) : undefined
    if (!campaign || !chain || typeof item.missionType !== 'string') return undefined
    const guidance = getGuidance(campaign.profileId)
    if (isOutsideChain(guidance, item.missionType)) return undefined
    const kind = typeof item.targetKind === 'string' ? item.targetKind : undefined
    if (chain.ways.some((w) => w.missionType === item.missionType && (kind === undefined || w.targetKinds.includes(kind)))) return chain.stage
    // A lead of the plan's step that is the objective's own finish is the finish wherever the chain stands, as from the staff.
    const finish = chain.objective.finish
    return typeof item.planStep === 'number' && finish.missionType === item.missionType && (kind === undefined || kind === finish.targetKind) ? 'finish' : undefined
  }

  chain(campaignId: string): ChainNow | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    return this.campaigns.withDb(campaignId, (db) => this.chainOf(db, campaign))
  }

  // What a closing mission did for the chain (chain.ts ChainStep): only one built to a single lead or tasking of the
  // chain's stage now, given for this target. Find: one yield (documents of the profile's recipes turned in on any of
  // its days, else a prisoner, else the mission judged complete). Fix: a report of the team's confirmed by a recon photo
  // within FIX_METRES of the objective's place. Finish: the mission judged complete.
  private chainStepOf(campaign: CampaignSummary, mission: Mission, accepted: readonly MissionItem[], complete: boolean, prisoners: number, onStrikeAlone = false): ChainStep | undefined {
    const chain = this.chain(campaign.id)
    const item = accepted.length === 1 ? accepted[0]! : undefined
    // A lead of the stage now, or the objective's finish (a plan's last step) at any stage.
    if (!chain || !item || (item.stage !== chain.stage && item.stage !== 'finish') || (chain.objective.since !== undefined && item.createdAt < chain.objective.since)) return undefined
    const stage = item.stage
    const base = { item: item.id, stage, ...(chain.objective.since ? { since: chain.objective.since } : {}) }
    const guidance = getGuidance(campaign.profileId)
    return this.campaigns.withDb(campaign.id, (db) => {
      if (stage === 'find') {
        const classes = documentClasses(guidance)
        const documents = this.daysOf(db, mission).reduce((n, day) => n + documentsTurnedIn(this.exportOf(db, day.cycle), classes), 0)
        const yielded = yieldOf({ documents, prisoners, complete })
        return { ...base, ...(yielded ? { yielded } : {}) }
      }
      // Whether the enemy moved the objective away from the lead's place: then the mission found the place without
      // him, and it never finishes him, whatever it was judged.
      const state = this.world.state(campaign.id)
      const target = state ? objectiveTarget(chain.objective, state) : undefined
      const moved = target !== undefined && goneFromLead(item, target)
      if (stage === 'fix') {
        const fixed = target !== undefined && this.teamReportsOf(campaign.id, db, mission, true).some((k) => String(k.values.source ?? '').includes(CONFIRMED_BY_PHOTO) && fixesObjective(k.values, target))
        return { ...base, ...(fixed ? { fixed } : moved ? { moved } : {}) }
      }
      // A target struck but not confirmed destroyed is the team's work done, never the objective's end.
      return { ...base, ...(moved ? { moved } : complete && !onStrikeAlone ? { finished: true } : {}) }
    })
  }

  // Files the reports of the yields still without one (chain.ts yieldReport), in the order their missions closed, and
  // keeps each report's id on its mission. The yield that completed the find points to the objective's square, an
  // earlier one to the block around it. A yield that came home while the objective had no place yet is filed here
  // once it has one: this runs at close, when a change is made to the world, and before the staff are asked.
  // Never throws: a failure here leaves the yield to be filed next time.
  fileYieldReports(campaignId: string, now = new Date()): number {
    try {
      const campaign = this.campaigns.get(campaignId)
      const state = this.world.state(campaignId)
      if (!campaign || campaign.kind === 'single' || !state) return 0
      const objective = runningObjective(this.campaigns.withDb(campaignId, (db) => this.objectiveOf(db, campaign)), state)
      const target = objective ? objectiveTarget(objective, state) : undefined
      if (!objective || !target) return 0
      const guidance = getGuidance(campaign.profileId)
      const briefing = new BriefingStore(this.campaigns)
      const { counted } = chainProgress(this.campaigns.withDb(campaignId, (db) => this.chainSteps(db)), objective)
      let filed = 0
      for (const { step: found, last } of counted) {
        const closed = found as Mission
        const step = closed.chainStep!
        // A step counted by hand rests on the game master's word: no report is made up for it.
        if (!step.yielded || step.report !== undefined || step.byHand) continue
        const item = briefing.get(campaignId).missions.find((m) => m.id === step.item)
        const report = yieldReport(guidance, step.yielded, item?.missionType ?? '', target, last)
        if (!report) continue
        const checked = prepareReport(report, campaign, now, this.timeOf(campaign, closed))
        if ('problem' in checked) continue
        const id = Math.max(0, ...briefing.addReport(campaignId, checked.value).reports.map((r) => r.id))
        this.campaigns.withDb(campaignId, (db) => this.store(db, { ...closed, chainStep: { ...step, report: id } }, now))
        this.world.note(campaignId, `The mission of cycle ${closed.cycle} brought home a yield toward the campaign objective (${step.yielded}); its report is filed.`, { actor: 'app' }, now)
        filed++
      }
      return filed
    } catch {
      return 0
    }
  }

  // The fix and finish leads and taskings whose place the objective has left (chain.ts goneFromLead): the planner
  // places no target for them, and their missions are never judged to have finished it.
  objectiveGoneFrom(campaignId: string, items: readonly MissionItem[]): number[] {
    const campaign = this.campaigns.get(campaignId)
    const state = this.world.state(campaignId)
    const chain = campaign && state ? this.chain(campaignId) : undefined
    const target = chain && state ? objectiveTarget(chain.objective, state) : undefined
    if (!target) return []
    return items.filter((m) => (m.stage === 'fix' || m.stage === 'finish') && goneFromLead(m, target)).map((m) => m.id)
  }

  // What the world turn needs to hold the enemy's one move of the objective (chain.ts holdsObjectiveMove): whether the
  // AI has moved it already in this chain, and whether a day of any team's mission issued since the chain began, on
  // the objective's map, saw the team detected within 1 km of where it stands. Undefined while no chain runs.
  objectiveMoves(campaignId: string): ObjectiveMoves | undefined {
    const campaign = this.campaigns.get(campaignId)
    const state = this.world.state(campaignId)
    if (!campaign || campaign.kind === 'single' || !state) return undefined
    const objective = runningObjective(this.campaigns.withDb(campaignId, (db) => this.objectiveOf(db, campaign)), state)
    const target = objective ? objectiveTarget(objective, state) : undefined
    if (!objective || !target) return undefined
    const place = String(target.values.grid ?? '')
    const map = String(target.values.map ?? '').toLowerCase()
    const detected = this.campaigns.withDb(campaignId, (db) =>
      this.all(db).some((day) => {
        if (day.status === 'void' || !day.issuedAt || (objective.since !== undefined && day.issuedAt < objective.since)) return false
        if (map && String(day.map ?? '').toLowerCase() !== map) return false
        const doc = this.exportOf(db, day.cycle)
        return doc !== undefined && detectedNear(doc, new Map(day.instructions.map((i) => [i.id, i.grid])), place)
      })
    )
    // A mission out (a day issued, its results in, or the next day of one waiting): no move while it lasts.
    const underWay = this.campaigns.withDb(campaignId, (db) => this.all(db).some((m) => m.status === 'issued' || m.status === 'results' || (m.status === 'draft' && dayOf(m) > 1)))
    return { movedBefore: movedBefore(this.world.events(campaignId), target.id, objective.since), detectedNear: detected, underWay }
  }

  // Withdraws the open leads and taskings no longer the next step toward the objective (chain.ts passedLeads): of a
  // stage the chain has passed, or given before its target was set. A selected one is left to be played.
  withdrawPassed(campaignId: string, now = new Date()): number {
    const campaign = this.campaigns.get(campaignId)
    const state = this.world.state(campaignId)
    if (!campaign || campaign.kind === 'single' || !state) return 0
    const briefing = new BriefingStore(this.campaigns)
    const [setting, steps] = this.campaigns.withDb(campaignId, (db) => [this.objectiveOf(db, campaign), this.chainSteps(db)] as const)
    const passed = passedLeads(setting, state, briefing.get(campaignId).missions, steps)
    // Back at find because the objective moved: the team found its place empty, so the words can say so.
    const back = setting?.objective ? chainProgress(steps, setting.objective) : undefined
    const response = back?.stage === 'find' && back.moved ? 'Withdrawn: the objective is no longer where the unit last had it. The unit goes back to finding where it went.' : 'Withdrawn: the unit has moved on to the next step toward the objective.'
    for (const item of passed) briefing.updateMission(campaignId, item.id, { status: 'cancelled', response, updatedAt: now.toISOString() })
    return passed.length
  }

  // The objective setting for the game master's AI jobs (aiService). Undefined for none.
  objectiveSetting(campaignId: string): ObjectiveSetting | undefined {
    const campaign = this.campaigns.get(campaignId)
    return campaign ? this.campaigns.withDb(campaignId, (db) => this.objectiveOf(db, campaign)) : undefined
  }

  // The objective in the players' words, for the order, the S-3 Shop and the board. Undefined while there is none.
  playerObjective(campaignId: string): string | undefined {
    return playerObjective(this.objectiveSetting(campaignId))
  }

  // The campaign objective for the Game Master's Campaign Plan screen.
  objective(campaignId: string): ObjectiveView | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    const guidance = getGuidance(campaign.profileId)
    const finishes = finishesFor(guidance)
    const state = this.world.state(campaignId)
    const setting = this.campaigns.withDb(campaignId, (db) => this.objectiveOf(db, campaign)) ?? { on: false }
    const candidates = state ? objectiveCandidates(state, finishes) : []
    const chain = this.chain(campaignId)
    // A stage the enemy can be given no mission of holds nothing back, so the staff go on as before: said here.
    const stuck = chain && offerableWays(guidance, chain.ways, this.campaigns.assets(campaignId)).length === 0 ? `The chain is at the ${chain.stage} stage, but the enemy fields nothing its missions need (${waysText(guidance, chain.ways)}). Switch those systems on under Enemy Assets.` : undefined
    const problem = (state ? objectiveProblem(setting, state) : undefined) ?? stuck
    return {
      setting,
      finishes: finishes.map((f) => ({ id: finishId(f), label: finishLabel(f, guidance), ...f })),
      candidates: candidates.map((e) => ({ id: e.id, name: String(e.values.name ?? ''), kind: String(e.values.kind ?? ''), map: String(e.values.map ?? ''), grid: String(e.values.grid ?? ''), fits: finishes.filter((f) => fitsFinish(e, f)).map(finishId) })),
      ...(problem ? { problem } : {}),
      ...(chain ? { stage: chain.stage, yields: chain.yields, needed: chain.needed, ...(chain.moved ? { moved: true } : {}), mayCount: handResultsAt(chain.stage) } : {}),
      byHand: this.handSteps(campaignId),
      ...(chain ? { fromBefore: this.unstagedOpen(campaignId).map((m) => ({ id: m.id, type: choiceLabel(guidance.missionTypes, m.missionType), target: m.target })) } : {}),
      single: campaign.kind === 'single'
    }
  }

  // Sets the campaign objective: the switch, and the target, words, finish and yields. The game master's choice.
  setObjective(campaignId: string, value: unknown, now = new Date()): ObjectiveResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return { ok: false, message: 'That campaign was not found.' }
    if (campaign.kind === 'single') return { ok: false, message: 'A single mission has no campaign objective.' }
    if (campaign.ended) return { ok: false, message: ENDED_TEXT }
    const state = this.world.state(campaignId)
    if (!state) return { ok: false, message: 'That campaign was not found.' }
    const cleaned = cleanObjectiveSetting(value, { guidance: getGuidance(campaign.profileId), state })
    if ('problem' in cleaned) return { ok: false, message: cleaned.problem }
    this.campaigns.withDb(campaignId, (db) => {
      // Switching off without an objective given keeps the one there was, so switching on again brings it back.
      const before = this.objectiveOf(db, campaign)?.objective
      const given = cleaned.value.objective
      // A new target (or a new way to finish it) starts a new chain; new words or yields keep the chain where it is.
      const sameTarget = given && before && before.entity === given.entity && before.finish.missionType === given.finish.missionType && before.finish.targetKind === given.finish.targetKind
      const kept = given ? { ...given, since: sameTarget ? before.since : now.toISOString() } : before
      this.writeObjective(db, { on: cleaned.value.on, ...(kept ? { objective: kept } : {}) })
    })
    this.withdrawPassed(campaignId, now)
    return { ok: true, ...this.objective(campaignId)! }
  }

  // Keeps the objective the game master AI proposed with the background, only while the chain is on and has none.
  // Returns whether it was kept.
  keepAiObjective(campaignId: string, objective: CampaignObjective, now = new Date()): boolean {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign || campaign.kind === 'single') return false
    return this.campaigns.withDb(campaignId, (db) => {
      const setting = this.objectiveOf(db, campaign)
      if (!setting?.on || setting.objective) return false
      const state = this.world.state(campaignId)
      const stamped = { ...objective, since: now.toISOString() }
      this.writeObjective(db, { on: true, objective: state ? resolveObjective(stamped, state) : stamped })
      return true
    })
  }

  // Sets the campaign's end date, or clears it with "". The game master's choice; none by default.
  setEndDate(campaignId: string, date: unknown): MissionResult {
    const cleaned = cleanEndDate(date)
    if (cleaned === undefined) return fail('Give the end as a date, or leave it empty for no end.')
    return this.step(campaignId, (db) => {
      if (cleaned === '') db.prepare('DELETE FROM setting WHERE key = ?').run(END_KEY)
      else db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(END_KEY, cleaned)
    })
  }

  // The single mission's Discord webhook, as the window may see it: its last digits only.
  singleDiscord(campaignId: string): SingleDiscordView {
    const url = this.campaigns.withDb(campaignId, (db) => this.setting(db, SINGLE_DISCORD))
    return url ? { hint: webhookHint(url) } : {}
  }

  // Keeps the webhook the single mission's order is posted to, or forgets it with "". Single missions only: a
  // campaign posts through Player Access, and never an order's words.
  setSingleDiscord(campaignId: string, url: unknown): SingleDiscordResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return { ok: false, message: 'That mission was not found.' }
    if (campaign.kind !== 'single') return { ok: false, message: 'Only a single mission posts its order to Discord. A campaign posts through Player Access.' }
    const empty = typeof url === 'string' && url.trim() === ''
    const clean = empty ? '' : cleanWebhook(url)
    if (clean === undefined) return { ok: false, message: 'That is not a Discord webhook address. In Discord: the channel’s settings, Integrations, Webhooks, Copy Webhook URL.' }
    this.campaigns.withDb(campaignId, (db) => {
      if (clean === '') db.prepare('DELETE FROM setting WHERE key = ?').run(SINGLE_DISCORD)
      else db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(SINGLE_DISCORD, clean)
    })
    return { ok: true, ...this.singleDiscord(campaignId) }
  }

  // What to post for a single mission: its webhook, the line and the files (the order with its FRAGOs, and the file
  // photos the order shows). Built from the players' view of the mission only.
  singleDiscordPost(campaignId: string): { ok: true; webhook: string; content: string; files: WebhookFile[] } | { ok: false; message: string } {
    const view = this.view(campaignId)
    if (!view) return { ok: false, message: 'That mission was not found.' }
    if (view.campaign.kind !== 'single') return { ok: false, message: 'Only a single mission posts its order to Discord.' }
    const webhook = this.campaigns.withDb(campaignId, (db) => this.setting(db, SINGLE_DISCORD))
    if (!webhook) return { ok: false, message: 'Paste the channel’s webhook first.' }
    const { mission } = view
    if (!mission.brief) return { ok: false, message: 'There is no order to post yet.' }
    const document = getGuidance(view.campaign.profileId).order.document
    const fragos = (mission.fragos ?? []).map((f) => ({ day: f.day, brief: f.brief }))
    const photos: WebhookFile[] = (view.photos ?? []).flatMap((p, i) => {
      const m = /^data:image\/(jpeg|png);base64,(.+)$/.exec(p.image)
      return m ? [{ name: photoFileName(p.name, i, m[1] === 'png' ? 'png' : 'jpg'), type: `image/${m[1]}`, data: Buffer.from(m[2]!, 'base64') }] : []
    })
    const files: WebhookFile[] = [{ name: orderFileName(mission.title || mission.brief.title.split('\n')[0]!, document), type: 'text/plain; charset=utf-8', data: Buffer.from(orderFileText(mission.brief, fragos), 'utf8') }, ...photos].slice(0, MAX_FILES)
    const team = mission.team !== undefined ? view.teams.find((t) => t.id === mission.team)?.name : undefined
    const content = orderPostText({ document, title: mission.title || mission.brief.title.split('\n')[0]!, map: mapLabel(mission.map), when: formatGameTime(view.time), ...(team ? { team } : {}), fragos: fragos.length, photos: files.length - 1 })
    return { ok: true, webhook, content, files }
  }

  // Chooses the team the user is working as. A mission begun before any team was chosen stays with the team that
  // was working on it.
  setWorkingTeam(campaignId: string, team: unknown, now = new Date()): MissionResult {
    const state = this.world.state(campaignId, now)
    if (!state) return fail('That campaign was not found.')
    if (!state.team.some((t) => t.id === team && isPatrolTeam(t))) return fail('Choose one of your active teams.')
    // Every AI job works on the working team's mission, so the team never changes under one.
    if (this.aiWorking(campaignId) && team !== this.workingTeamOf(campaignId)) return fail('The AI is working on this team’s mission. Wait for it to finish, then switch teams.')
    return this.step(campaignId, (db, campaign) => {
      // In an ended campaign only whose screens are shown changes; nothing is handed from one team to another.
      if (campaign.ended) return this.put(db, WORKING_TEAM, String(team))
      // A mission already under way from before keeps its team, and takes the old team-less taskings with it.
      const under = this.all(db).find((m) => (m.status === 'issued' || m.status === 'results') && m.team !== undefined)
      if (under) this.adoptItems(db, under.team!)
      const before = this.workingTeam(db, campaign.id)
      const current = this.load(db, campaign)
      const kept = db.prepare('SELECT 1 FROM mission WHERE cycle = ?').get(current.cycle) !== undefined
      if (before !== undefined && kept && (JSON.parse((db.prepare('SELECT data FROM mission WHERE cycle = ?').get(current.cycle) as { data: string }).data) as Mission).team === undefined) this.store(db, current, now)
      const legacy = this.setting(db, folderKey(current.map))
      if (before !== undefined && legacy !== undefined && this.setting(db, folderKey(current.map, before)) === undefined) {
        db.prepare('INSERT INTO setting (key, value) VALUES (?, ?)').run(folderKey(current.map, before), legacy)
        db.prepare('DELETE FROM setting WHERE key = ?').run(folderKey(current.map))
      }
      db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(WORKING_TEAM, String(team))
    }, true)
  }

  // The cycle leads and taskings are judged at for the team the user is working as: the first cycle of its mission in
  // hand. It stays the same from planning to close, whatever issuing or other teams do to the campaign's cycle (see
  // isStale in briefing.ts).
  leadCycle(campaignId: string): number {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return 0
    return this.campaigns.withDb(campaignId, (db) => firstCycleOf(this.load(db, campaign)))
  }

  // The team the user is working as, for the other services.
  workingTeamOf(campaignId: string): number | undefined {
    return this.campaigns.withDb(campaignId, (db) => this.workingTeam(db, campaignId))
  }

  // Where every other team's mission is, for keeping teams apart: the objectives of each mission not yet closed.
  otherTeams(campaignId: string): { team: number; grids: string[] }[] {
    return this.campaigns.withDb(campaignId, (db) => {
      const mine = this.workingTeam(db, campaignId)
      return this.all(db)
        .filter((m) => m.status !== 'closed' && m.status !== 'void' && m.team !== undefined && m.team !== mine)
        .map((m) => ({ team: m.team!, grids: m.instructions.filter((i) => isObjective(taskType(i)) && i.grid).map((i) => i.grid) }))
        .filter((m) => m.grids.length > 0)
    })
  }

  private store(db: DatabaseSync, mission: Mission, now: Date): void {
    const stamp = now.toISOString()
    db.prepare(
      `INSERT INTO mission (cycle, status, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (cycle) DO UPDATE SET status = excluded.status, data = excluded.data, updated_at = excluded.updated_at`
    ).run(mission.cycle, mission.status, JSON.stringify(mission), stamp, stamp)
  }

  // What earlier missions showed: whether any of their results reported a player team spotted.
  // The mission type a mission is built to (missionBuiltTo): its own, its call-out's, or the team's accepted lead's.
  private builtTo(campaignId: string, mission: Mission): string | undefined {
    return missionBuiltTo(mission, new BriefingStore(this.campaigns).get(campaignId).missions)
  }

  // The recipe of the one target the mission is built to (leadTarget.ts recipeTarget): its call-out, its one accepted
  // lead or tasking, or its own type and kind (a single mission). Undefined when it has none or several.
  private builtToRecipe(campaignId: string, mission: Mission, profileId: CampaignSummary['profileId']) {
    if (isPatrol(mission)) return undefined
    const items = new BriefingStore(this.campaigns).get(campaignId).missions
    // Found as the planner's mark finds it (leadTarget.ts), so a tasking planned before it was accepted counts too.
    const item = mission.callOut !== undefined ? callOutOf(items, mission) : mission.missionType ? undefined : itemBuiltTo(mission, items)
    // One with no kind (a lead from before the recipes) reads as its type's first kind only where the close judges it
    // without a task as well (taskingOutcome: a snatch, road watch, Eldest Son, recovery); any other is judged on its
    // player tasks, so it still needs one (proposal section 7).
    const firstKind = (type: string) => (JUDGED_WITHOUT_TASKS.includes(type) ? getGuidance(profileId).missionTypes.find((t) => t.id === type)?.targets?.[0]?.kind : undefined)
    const recipe = (type: string, kind: string | undefined) => recipeTarget(profileId, type, kind ?? firstKind(type))
    if (item) return recipe(item.missionType, item.targetKind)
    return mission.callOut === undefined && mission.missionType ? recipe(mission.missionType, mission.targetKind) : undefined
  }

  // Every type it is built to, its follow-ons' too (missionTypesBuiltTo): what the debrief asks about.
  private typesBuiltTo(campaignId: string, mission: Mission): string[] {
    return missionTypesBuiltTo(mission, new BriefingStore(this.campaigns).get(campaignId).missions)
  }

  // RW_2's Eldest Son state as the newest export left it, when one has carried the result.
  private eldestSonState(db: DatabaseSync): { side: string; chance: number; maxChance: number } | undefined {
    const text = this.setting(db, ELDEST_SON_KEY)
    return text ? (JSON.parse(text) as { side: string; chance: number; maxChance: number }) : undefined
  }

  private history(db: DatabaseSync, cycle: number, map: string, mission?: Mission): RuleHistory {
    const exports = db.prepare("SELECT text FROM exchange_log WHERE direction = 'export' AND cycle < ?").all(cycle) as { text: string }[]
    const campaignId = this.campaignOf(db)
    const mine = this.workingTeam(db, campaignId)
    const state = this.world.state(campaignId)
    const bases = state ? baseZones(state, map, this.campaigns.get(campaignId)?.maps.length ?? 1) : []
    const others = this.all(db)
      .filter((m) => m.status !== 'closed' && m.status !== 'void' && m.team !== undefined && m.team !== mine)
      .flatMap((m) => m.instructions.filter((i) => isObjective(taskType(i)) && i.grid).map((i) => i.grid))
    const campaign = this.campaigns.get(campaignId)
    const campaignRules = campaign ? planRules(this.planOf(db, campaign)) : []
    return { playersDetected: exports.some((e) => { const doc = readExport(e.text).doc; return doc !== undefined && playersDetectedIn(doc) }), otherTeams: others, bases, ...(mission && isPatrol(mission) ? { patrol: true } : {}), ...(mission && campaign && judgedWithoutTaskOf(this.builtToRecipe(campaignId, mission, campaign.profileId)) ? { judgedWithoutTask: true } : {}), ...(campaign?.kind === 'single' ? { single: true } : {}), ...(mission && this.builtTo(campaignId, mission) ? { builtTo: this.builtTo(campaignId, mission) } : {}), when: ruleContext(mission?.time ?? campaign?.gameTime, [map]), ...(campaignRules.length > 0 ? { campaignRules } : {}) }
  }

  // The history for the mission in hand, for the AI's draft.
  historyFor(campaignId: string): RuleHistory | undefined {
    const campaign = this.campaigns.get(campaignId)
    return campaign && this.campaigns.withDb(campaignId, (db) => {
      const mission = this.load(db, campaign)
      return this.history(db, mission.cycle, mission.map, mission)
    })
  }

  // The unit's habits over its last finished missions on these maps (habits.ts), for the game master only.
  habitsFor(campaignId: string, maps?: readonly string[]): TeamHabits {
    return this.campaigns.withDb(campaignId, (db) => teamHabits(this.all(db), maps))
  }

  // The unit's last finished missions, for the AI's variety memory. Not the mission in hand, nor any still under way.
  recentFor(campaignId: string): PastMission[] {
    const campaign = this.campaigns.get(campaignId)
    return campaign ? this.campaigns.withDb(campaignId, (db) => recentMissions(this.all(db), this.load(db, campaign))) : []
  }

  // The composition each world entity was last given in a mission, so a site keeps its look.
  sitesFor(campaignId: string): Record<number, string> {
    return this.campaigns.get(campaignId) ? this.campaigns.withDb(campaignId, (db) => entitySites(this.all(db))) : {}
  }

  // Who each character face has been in the campaign's missions, and what became of him (cast.ts). The mission in
  // hand is left out: its people are in its own draft.
  // The faces the app gave characters before any mission had them (leadMan.ts) are in it too.
  castFor(campaignId: string): Map<string, CastEntry> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return new Map()
    const state = this.world.state(campaignId)
    const characterOf = (id: number) => {
      const e = state ? find(state, 'entity', id) : undefined
      return e && e.values.kind === 'character' ? { id, name: String(e.values.name ?? '') } : undefined
    }
    return this.campaigns.withDb(campaignId, (db) =>
      withCharacterFaces(castOf(this.all(db), this.load(db, campaign), (cycle) => this.exportOf(db, cycle)), readCharacterFaces(this.setting(db, CHARACTER_FACES)), characterOf)
    )
  }

  // The man each lead about a campaign character is about, by item id: his name, role and file photo. The first
  // time he is shown he is given a free HVT face, kept in the campaign file so every mission gives him the same one.
  leadPeople(campaignId: string, items: MissionItem[]): Record<number, LeadPerson> {
    const campaign = this.campaigns.get(campaignId)
    const state = campaign && campaign.kind !== 'single' ? this.world.state(campaignId) : undefined
    if (!state) return {}
    const objective = runningObjective(this.objectiveSetting(campaignId), state)
    const about = items.flatMap((i) => {
      const character = leadCharacter(i, objective, state)
      return character ? [{ id: i.id, character }] : []
    })
    if (about.length === 0) return {}
    const character = about[0]!.character
    const chosen = faceForCharacter(character, this.castFor(campaignId))
    if (!chosen) return {}
    if (!chosen.known) {
      this.campaigns.withDb(campaignId, (db) => {
        const faces = { ...readCharacterFaces(this.setting(db, CHARACTER_FACES)), [character.id]: chosen.face }
        db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(CHARACTER_FACES, JSON.stringify(faces))
      })
    }
    const person = leadPerson(character, chosen.face, portraitOf)
    return Object.fromEntries(about.map((a) => [a.id, person]))
  }

  private context(campaign: CampaignSummary, history?: RuleHistory): MissionContext {
    const worldSizes: Record<string, number> = {}
    for (const map of campaign.maps) {
      const size = this.maps.get(map)?.worldSize
      if (size !== undefined) worldSizes[map] = size
    }
    return { campaign, assets: this.campaigns.assets(campaign.id)!, worldSizes, profileId: campaign.profileId, history }
  }

  // The call-out the team's mission answers, or one waiting for the team while its mission in hand is still at base.
  private callOutView(mission: Mission, items: MissionItem[], team: number | undefined): Pick<MissionView, 'callOut'> {
    const answered = callOutOf(items, mission)
    const c = answered ?? (mission.status === 'draft' && dayOf(mission) === 1 ? openCallOut(items, team) : undefined)
    return c ? { callOut: { id: c.id, missionType: c.missionType, target: c.target, ...(c.map ? { map: c.map } : {}), ...(c.grid ? { grid: c.grid } : {}), summary: c.summary, answered: answered !== undefined } } : {}
  }

  // The team answers the call-out: it replaces the mission in hand. Whatever was planned for it is put aside (the
  // instructions and the order, never the party), the mission goes to the call-out's map and type, and a lead the team
  // had selected goes back on offer. The call-out is the team's accepted tasking, judged at the close like any other.
  takeCallOut(campaignId: string, now = new Date()): MissionResult {
    const items = new BriefingStore(this.campaigns).get(campaignId).missions
    return this.step(campaignId, (db, _campaign, current) => {
      const planning = this.beingPlanned(campaignId)
      if (planning) return planning
      if (current.status !== 'draft' || dayOf(current) > 1) return 'The team is already out. A call-out can only be answered from base.'
      const team = this.workingTeam(db, campaignId)
      const callOut = openCallOut(items, team)
      if (!callOut) return 'There is no call-out waiting.'
      // Written on this connection, inside the step's transaction.
      const setStatus = db.prepare('UPDATE mission_item SET status = ?, response = ?, updated_at = ? WHERE id = ?')
      const stamp = now.toISOString()
      for (const item of items.filter((m) => isOrdinary(m) && m.status === 'accepted' && forTeam(m, team))) {
        setStatus.run('open', 'Put back on offer: the team answered a call-out.', stamp, item.id)
        // A chain lead goes back to the whole campaign.
        if (item.stage !== undefined) db.prepare('UPDATE mission_item SET team = NULL WHERE id = ?').run(item.id)
      }
      setStatus.run('accepted', 'Answered by the team.', stamp, callOut.id)
      const { concept: _c, brief: _b, ...rest } = current
      this.store(db, { ...rest, instructions: [], map: callOut.map || current.map, missionType: callOut.missionType, callOut: callOut.id, ...(team !== undefined ? { team } : {}) }, now)
    })
  }

  // The team says not tonight: another unit answers the call-out off screen, and the game master leaves its mark on
  // the world at the next turn (`handledElsewhere`). The mission in hand is left as it was.
  notTonight(campaignId: string, now = new Date()): MissionResult {
    const items = new BriefingStore(this.campaigns).get(campaignId).missions
    return this.step(campaignId, (db) => {
      const planning = this.beingPlanned(campaignId)
      if (planning) return planning
      const callOut = openCallOut(items, this.workingTeam(db, campaignId))
      if (!callOut) return 'There is no call-out waiting.'
      db.prepare('UPDATE mission_item SET status = ?, response = ?, call_out = ?, updated_at = ? WHERE id = ?').run('cancelled', 'Not tonight: another unit answered it.', JSON.stringify({ handledElsewhere: 'pending' }), now.toISOString(), callOut.id)
    })
  }

  // Whether the game master should be asked for a call-out now, and for which finished mission: the working team's
  // newest closed one, asked about once. None for a single mission, past the campaign's end, or while the team has one
  // waiting or a mission under way.
  callOutDue(campaignId: string): { mission: Mission; key: string; since: number } | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign || campaign.kind === 'single') return undefined
    return this.campaigns.withDb(campaignId, (db) => {
      if (this.endOf(db, campaign).tourOver) return undefined
      const team = this.workingTeam(db, campaignId)
      const items = new BriefingStore(this.campaigns).get(campaignId).missions
      if (items.some((m) => m.callOut && m.status === 'open' && forTeam(m, team))) return undefined
      const current = this.load(db, campaign)
      if (current.status !== 'draft' || dayOf(current) > 1 || current.callOut !== undefined || current.instructions.length > 0) return undefined
      const last = this.lastClosed(db)
      if (!last || last.ron) return undefined
      const key = `${firstCycleOf(last)}:${team ?? ''}`
      if (this.setting(db, CALL_OUT_ASKED) === key) return undefined
      // How many of the unit's missions have finished since its last call-out, or since the campaign began.
      const lastCallOut = items.filter((m) => m.callOut).map((m) => m.createdAt).sort().at(-1) ?? ''
      const since = new Set(this.all(db).filter((m) => m.status === 'closed' && (m.closedAt ?? '') > lastCallOut).map((m) => firstCycleOf(m))).size
      return { mission: last, key, since }
    })
  }

  // Follow-ons (the user's choice of 8 December 2026). Whether the staff are to be asked tonight whether to give the team
  // in the field a follow-on for its next day: the next day is a draft not yet planned to one and they have not been
  // asked for it. A call-out mission is left to its call-out. `step` is the campaign plan's step due during this night
  // out, which must be given; `nights` and `given` count the unit's nights out and follow-ons so far, for the rate.
  followOnDue(campaignId: string): { mission: Mission; step?: PlanStep; nights: number; given: number; soFar?: AfterActionReport } | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign || campaign.kind === 'single') return undefined
    return this.campaigns.withDb(campaignId, (db) => {
      const mission = this.load(db, campaign)
      if (mission.status !== 'draft' || dayOf(mission) < 2 || mission.followOnAsked === dayOf(mission) || mission.callOut !== undefined) return undefined
      const items = new BriefingStore(this.campaigns).get(campaignId).missions
      if (followOnFor(items, mission)) return undefined
      const plan = this.planOf(db, campaign)
      // The steps the team is out on: its accepted tasking (or, not yet accepted, the live ones on its map the mission
      // was planned to) and the follow-ons it was given on earlier nights.
      const accepted = acceptedFor(items, mission)
      const own = accepted.length > 0 ? accepted : items.filter((m) => isLiveItem(m, firstCycleOf(mission)) && forTeam(m, mission.team) && onMap(m, mission.map))
      const inTheField = [...own, ...followOnsOf(items, mission).filter((m) => m.status !== 'cancelled')].flatMap((m) => (m.planStep !== undefined ? [m.planStep] : []))
      const step = plan ? ronStepDue(this.progressOf(db, campaign, plan), inTheField, mission.map) : undefined
      const nights = this.all(db).filter((m) => m.ron).length
      // What the team has done so far on this mission (its own after action fields, over the days already played):
      // the staff hear it by radio, though the after action report itself is shown only once the team is home.
      const soFar = this.operationReport(db, mission)
      return { mission, ...(step ? { step } : {}), nights, given: items.filter((m) => m.followOn).length, ...(soFar ? { soFar } : {}) }
    })
  }

  // The staff were asked tonight (see followOnDue): not asked again for this day.
  markFollowOnAsked(campaignId: string, now = new Date()): MissionResult {
    return this.step(campaignId, (db, _campaign, mission) => {
      if (mission.status !== 'draft' || dayOf(mission) < 2) return 'There is no night out to give a follow-on in.'
      this.store(db, { ...mission, followOnAsked: dayOf(mission) }, now)
    })
  }

  // The mission types a follow-on may be: those the enemy can be given (missionTypesFor).
  // and the recovery of the fallen only on a map where the unit's fallen lie (remains.ts).
  followOnTypes(campaign: CampaignSummary, map?: string): string[] {
    const fallenOn = map === undefined ? [] : this.fallenOn(campaign.id).filter((m) => m.toLowerCase() === map.toLowerCase())
    return missionTypesFor(getGuidance(campaign.profileId), this.campaigns.assets(campaign.id), fallenOn).map((t) => t.id)
  }

  // The maps on which the unit's fallen lie in the field, by the team's word (remains.ts). None until RW_2 can put the
  // remains back in the game (takesRemains): a team would be sent for a body that is not there.
  fallenOn(campaignId: string): string[] {
    if (!takesRemains()) return []
    return this.campaigns.withDb(campaignId, (db) => [...new Set(fallenOut(this.remainsStore(db)).map((f) => f.map))])
  }

  // The unit's fallen in the field, for the AI jobs (remains.ts): the team's word (`said`, the players' own picture, for
  // the staff and the order) and the truth (`truth`, for the game master only), on these maps or all.
  // Nothing until RW_2 can put the remains back (see fallenOn).
  fallenFor(campaignId: string, maps?: readonly string[], now = new Date()): { said: FallenSaid[]; truth: RemainsTruth[] } {
    if (!takesRemains()) return { said: [], truth: [] }
    const state = this.world.state(campaignId, now)
    return this.campaigns.withDb(campaignId, (db) => {
      const store = this.remainsStore(db)
      const issued = this.all(db).flatMap((m) => (m.issuedAt ? [m.issuedAt] : []))
      return { said: fallenSaid(store, state?.person ?? [], maps), truth: remainsTruth(store, issued, maps) }
    })
  }

  // Gives the team in the field a follow-on for its next day: the one path for the plan's step, the game master's own
  // and one the staff proposed (prepareFollowOn checks it). `check` only says whether it could be given.
  giveFollowOn(campaignId: string, input: unknown, now = new Date(), check = false): MissionResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    if (campaign.kind === 'single') return fail('A single mission has no follow-ons.')
    const briefing = new BriefingStore(this.campaigns)
    const mission = this.campaigns.withDb(campaignId, (db) => this.load(db, campaign))
    const checked = prepareFollowOn(input, campaign, briefing.get(campaignId).missions, mission, this.followOnTypes(campaign, mission.map), now)
    if ('problem' in checked) return fail(checked.problem)
    if (check) return { ok: true, ...this.view(campaignId)! }
    briefing.addMission(campaignId, checked.value)
    this.world.note(campaignId, `Follow-on for day ${dayOf(mission)} given to the team in the field: ${checked.value.target}.`, { actor: 'app' }, now)
    return { ok: true, ...this.view(campaignId)! }
  }

  // Keeps the FRAGO written for a follow-on on the mission, beside the order.
  keepFrago(campaignId: string, item: number, brief: Mission['brief'], now = new Date()): MissionResult {
    return this.step(campaignId, (db, _campaign, mission) => {
      if (!brief || mission.status !== 'draft') return 'The FRAGO could not be kept.'
      const fragos = (mission.fragos ?? []).filter((f) => f.item !== item)
      this.store(db, { ...mission, fragos: [...fragos, { item, day: dayOf(mission), brief }] }, now)
    })
  }

  // The game master was asked about a call-out after this mission (see callOutDue): not asked again for it.
  markCallOutAsked(campaignId: string, key: string): void {
    this.campaigns.withDb(campaignId, (db) => db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(CALL_OUT_ASKED, key))
  }

  // Compares the Campaign ID on the mission's RW Core module with this campaign's.
  // Leads only: what the team has to choose from on the mission's map (MissionView.choice). Judged at the mission's
  // first cycle, as the planner judges them.
  // The staff are asked for more once per mission (markLeadsAsked): when they came back short, the team chooses from
  // what there is rather than paying to ask again on every press.
  private choiceOf(db: DatabaseSync, campaign: CampaignSummary, mission: Mission, items: MissionItem[], team: number | undefined): { choice?: MissionView['choice'] } {
    if (getProfile(campaign.profileId).briefer.flow !== 'leads' || campaign.kind === 'single') return {}
    // A mission that answers a call-out is planned to it alone: nothing to choose, no lead wanted.
    if (mission.callOut !== undefined) return { choice: { live: 0, selected: true, wanted: 0 } }
    const here = items.filter((m) => isLiveItem(m, firstCycleOf(mission)) && (team === undefined || m.team === undefined || m.team === team) && onMap(m, mission.map))
    const live = here.filter((m) => m.status === 'open').length
    // A patrol has no lead behind it: there is nothing to choose and no lead is wanted for it.
    if (isPatrol(mission)) return { choice: { live, selected: false, wanted: 0 } }
    const selected = here.some((m) => m.status === 'accepted')
    const asked = live > 0 && this.setting(db, LEADS_ASKED) === leadsAskedFor(mission, team)
    const wanted = selected || asked ? 0 : Math.max(0, (getGuidance(campaign.profileId).rules.minOnOffer ?? 1) - live)
    // No more are wanted than the limit leaves room for, over every map: the staff could offer none, so asking would
    // only be billed. With none live here the staff are still asked, and findOpportunities stops without asking the
    // model and says the leads lie on another map, so nothing is planned to no lead.
    const chain = this.chainOf(db, campaign)
    // The chain's limit is the whole campaign's, every team's leads together (the user, 18 December 2026); without the
    // chain the guidance's is the team's.
    const limit = chain ? chain.limit : getGuidance(campaign.profileId).rules.maxActive
    const mine = items.filter((m) => isLiveItem(m, firstCycleOf(mission)) && (chain !== undefined || team === undefined || m.team === undefined || m.team === team)).length
    return { choice: { live, selected, wanted: live > 0 ? Math.min(wanted, Math.max(0, limit - mine)) : wanted } }
  }

  // The briefing officer has been asked for leads for the working team's mission in hand (see choiceOf).
  markLeadsAsked(campaignId: string): void {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return
    this.campaigns.withDb(campaignId, (db) => {
      const mission = this.load(db, campaign)
      db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(LEADS_ASKED, leadsAskedFor(mission, this.workingTeam(db, campaignId)))
    })
  }

  private campaignIdProblem(folder: string | undefined, campaignId: string): string | undefined {
    if (folder === undefined || this.io.folderProblem(folder)) return undefined
    const text = this.io.readMissionFile(folder)
    return text === undefined ? undefined : campaignIdProblem(missionFileCampaignId(text), campaignId)
  }

  private results(db: DatabaseSync, campaign: CampaignSummary, mission: Mission): { rows: ResultRow[]; pastedAt?: string; pastes: number } {
    const exports = db.prepare("SELECT at, text FROM exchange_log WHERE cycle = ? AND direction = 'export' ORDER BY id").all(mission.cycle) as { at: string; text: string }[]
    const latest = exports[exports.length - 1]
    const doc = latest && readExport(latest.text).doc
    if (!doc) return { rows: [], pastes: exports.length }
    const rows = resultRows(mission, doc, this.world.state(campaign.id))
    return { rows, pastedAt: latest.at, pastes: exports.length }
  }

  // " RT Python goes: SFC Shriver, SGT Hale." for the Duty Log, or nothing when no team was chosen.
  private partyText(campaignId: string, mission: Mission): string {
    const state = this.world.state(campaignId)
    const team = state && mission.team !== undefined ? state.team.find((t) => t.id === mission.team) : undefined
    if (!state || !team) return ''
    const named = (ids: number[] | undefined) => state.person.filter((p) => ids?.includes(p.id)).map((p) => [p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' '))
    const names = named(mission.party)
    const support = named(mission.support)
    return ` ${nameOf('team', team.values)} goes${names.length > 0 ? `: ${names.join(', ')}` : ''}.${support.length > 0 ? ` In support: ${support.join(', ')}.` : ''}`
  }

  private campaignOf(db: DatabaseSync): string {
    return (db.prepare('SELECT id FROM campaign').get() as { id: string }).id
  }

  // The newest pasted export of one cycle, read.
  private exportOf(db: DatabaseSync, cycle: number): ExportDocument | undefined {
    const row = db.prepare("SELECT text FROM exchange_log WHERE cycle = ? AND direction = 'export' ORDER BY id DESC LIMIT 1").get(cycle) as { text: string } | undefined
    return row ? readExport(row.text).doc : undefined
  }

  // One report over every day of a mission, up to and including the day given: each day's own results, merged.
  // The days of a mission up to this one, in order. Another team's days may lie between them, so they are picked out
  // by the mission they belong to.
  private daysOf(db: DatabaseSync, last: Mission): Mission[] {
    return this.all(db).filter((m) => m.status !== 'void' && firstCycleOf(m) === firstCycleOf(last) && m.cycle <= last.cycle)
  }

  // The Eldest Son section a mission goes out with: the supply chance the newest export left, its side and ceiling,
  // when the chance is above none or the mission is an Eldest Son mission. RW_2 replaces all its settings with the
  // section, so the rest fall to its defaults unless set on the draft. Nothing before an export has carried it.
  private withEldestSon(db: DatabaseSync, campaign: CampaignSummary, mission: Mission): Mission {
    const state = this.eldestSonState(db)
    if (!state || !systemFor('section', ELDEST_SON_SECTION)) return mission
    const own = mission.sections[ELDEST_SON_SECTION]
    // A section already on the mission (an earlier day's) always goes with the newest chance, never its old one.
    if (!own && state.chance <= 0 && !this.typesBuiltTo(campaign.id, mission).includes(ELDEST_SON)) return mission
    // Only what the registry allows goes out: a side it does not know falls back to RW_2's default, the chance within
    // its ceiling as RW_2 itself clamps it.
    const sides = systemFor('section', ELDEST_SON_SECTION)?.settings.find((x) => x.key === 'side')?.allowed as string[] | undefined
    const side = sides && !sides.includes(state.side) ? 'east' : state.side || 'east'
    const maxChance = state.maxChance > 0 ? state.maxChance : 5
    return { ...mission, sections: { ...mission.sections, [ELDEST_SON_SECTION]: { ...(own ?? {}), side, maxChance, chance: Math.min(Math.max(state.chance, 0), maxChance) } } }
  }

  // An Eldest Son mission before any export has come from RW_2's Eldest Son module: it is placed in the Arma mission in
  // Eden, and without it the team's rounds are never counted.
  private eldestSonIssues(db: DatabaseSync, campaign: CampaignSummary, mission: Mission): Issue[] {
    if (!this.typesBuiltTo(campaign.id, mission).includes(ELDEST_SON) || this.eldestSonState(db)) return []
    return [{ level: 'warning', message: 'An Eldest Son mission: no results so far have come from RW_2’s Eldest Son module. Place it in the Arma mission in Eden, or the rigged rounds the team plants will not be counted.' }]
  }

  private operationReport(db: DatabaseSync, last: Mission): AfterActionReport | undefined {
    const own = this.daysOf(db, last)
    const days = own.flatMap((m) => {
      const doc = this.exportOf(db, m.cycle)
      return doc ? [afterActionReport(m.cycle === last.cycle ? last : m, doc)] : []
    })
    if (days.length === 0) return undefined
    const merged = mergeReports(days)
    // What the recon photos show, over every day: a man photographed on two days is one man.
    const recon = reconLines(this.photosOf(db, last))
    if (recon.length > 0) merged.recon = recon
    else delete merged.recon
    const feints = feintLines(last.landings)
    if (feints.length > 0) merged.feints = feints
    // How the targets the mission was built to were judged at its close (judges.ts).
    return withJudged(merged, last.judged)
  }

  // The recon photos turned in over a mission's days up to this one (reconPhotos.ts).
  private photosOf(db: DatabaseSync, last: Mission): PhotoRoll {
    return reconPhotosFrom(this.daysOf(db, last).map((m) => this.exportOf(db, m.cycle)))
  }

  // The game master's view of the mission's recon photos (evaluateResults, writeDigest): which of the team's reports
  // they bore out (marked so when the mission closed, confirmReports), and what they showed that no report covered.
  // Never in a player view. None when no photo came back.
  reconFor(campaignId: string, mission: Mission): ReconView | undefined {
    return this.campaigns.withDb(campaignId, (db) => {
      const roll = this.photosOf(db, mission)
      if (roll.photos === 0) return undefined
      // Marked at close; before that (a night out, or an evaluation run by hand before the debrief) the team's spot
      // reports are matched as they stand, and the view says the debrief is still to come.
      const reports = this.teamReportsOf(campaignId, db, mission, true)
      const marked = reports.filter((k) => String(k.values.source ?? '').includes(CONFIRMED_BY_PHOTO))
      const back = mission.status === 'closed' && !mission.ron
      const live = back ? [] : reports.filter((k) => !marked.includes(k) && !String(k.values.source ?? '').startsWith('Team debrief'))
      const view = reconView(roll, [...marked.map((k) => ({ k, confirmed: true })), ...live.map((k) => ({ k, confirmed: false }))].map(({ k, confirmed }) => ({ text: String(k.values.belief), claim: claimOfReport(String(k.values.belief), String(k.values.grid)), confirmed })))
      return view && !back ? { ...view, theTeamsDebriefIsStillToCome: true } : view
    })
  }

  // The team's own reports (BLUFOR beliefs with a grid on the mission's map) filed since the mission first went out:
  // spot reports, and with debrief true the debrief's too.
  private teamReportsOf(campaignId: string, db: DatabaseSync, mission: Mission, debrief: boolean): WorldRecord[] {
    const since = (this.daysOf(db, mission)[0] ?? mission).issuedAt
    const state = this.world.state(campaignId)
    if (!state || !since) return []
    const maps = this.campaigns.get(campaignId)?.maps ?? []
    // Only what the team itself wrote: made by a player (the team boards) or the user (the S-2 Shop, the debrief),
    // never a belief the AI or the agent proposed, and never the report of its own fallen.
    const byTeam = new Set(this.world.events(campaignId).filter((e) => e.kind === 'create' && e.table === 'knowledge' && (e.actor === 'player' || e.actor === 'human')).map((e) => e.recordId))
    return state.knowledge.filter((k) =>
      byTeam.has(k.id) && k.values.side === 'blufor' && typeof k.values.grid === 'string' && k.values.grid !== '' && k.values.status !== 'superseded' &&
      !String(k.values.belief ?? '').startsWith('Remains left in the field') &&
      (k.values.map === mission.map || (!k.values.map && maps.length <= 1)) &&
      k.createdAt >= since && (debrief || !String(k.values.source ?? '').startsWith('Team debrief')))
  }

  // At close: a spot report the team sent during the mission that a recon photo bears out is confirmed. The app
  // does it (actor app); the report keeps its words and grid. The debrief's own reports are made confirmed as they are
  // kept (keepDebrief).
  private confirmReports(campaignId: string, mission: Mission, photos: PhotoRoll, now: Date): void {
    if (photos.subjects.length === 0) return
    const spots = this.campaigns.withDb(campaignId, (db) => this.teamReportsOf(campaignId, db, mission, false))
    for (const k of spots) {
      if (k.values.status === 'confirmed' || !photosConfirm({ grid: String(k.values.grid), claim: 'seen' }, photos)) continue
      const source = [String(k.values.source ?? '').trim(), CONFIRMED_BY_PHOTO].filter(Boolean).join('; ')
      this.world.apply(campaignId, { op: 'update', table: 'knowledge', id: k.id, values: { status: 'confirmed', source } }, { actor: 'app', reason: `Recon photos turned in, cycle ${mission.cycle}.` }, now)
    }
  }

  // The after action report of the last mission that ended with the team back at base. While the team is still
  // in the field (the last day closed as a RON) there is none: that is read when they come home.
  // The last mission closed by the team the user is working as, by when it was closed.
  private lastClosed(db: DatabaseSync): Mission | undefined {
    const team = this.workingTeam(db, this.campaignOf(db))
    return this.all(db)
      .filter((m) => m.status === 'closed' && (team === undefined || m.team === team || m.team === undefined))
      .sort((a, b) => (a.closedAt ?? '').localeCompare(b.closedAt ?? ''))
      .at(-1)
  }

  private afterAction(db: DatabaseSync): MissionView['afterAction'] {
    const mission = this.lastClosed(db)
    if (!mission) return undefined
    const row = { cycle: mission.cycle }
    if (mission.ron) return undefined
    const report = this.operationReport(db, mission)
    if (!report) return undefined
    const state = this.world.state(this.campaignOf(db))
    const team = state && mission.team !== undefined ? state.team.find((t) => t.id === mission.team) : undefined
    const listed = (ids: number[] | undefined) =>
      state ? state.person.filter((p) => ids?.includes(p.id)).map((p) => ({ name: [p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' '), status: String(p.values.status), role: String(p.values.role ?? '') })) : []
    const party = listed(mission.party).map(({ name, status }) => ({ name, status }))
    // The players' copy: a task not done is given by its 1 km square (squares.ts).
    return { cycle: row.cycle, days: dayOf(mission), report: squaredReport(report), ...(team ? { team: nameOf('team', team.values), teamId: team.id } : {}), party, support: listed(mission.support) }
  }

  private viewOf(db: DatabaseSync, campaign: CampaignSummary, mission: Mission): MissionView {
    const issues = mission.status === 'draft' ? [...checkImport(mission, this.context(campaign, this.history(db, mission.cycle, mission.map, mission))), ...this.eldestSonIssues(db, campaign, mission)] : []
    const missing = this.missingOf(db, campaign, mission)
    issues.push(...missing.map((w): Issue => ({ level: 'warning', message: missingText(w) })))
    const folder = this.folderOf(db, mission.map, mission.team)
    const { rows, pastedAt, pastes } = this.results(db, campaign, mission)
    const state = this.world.state(campaign.id)
    const open = this.all(db).filter((m) => m.status !== 'closed' && m.status !== 'void')
    const workingTeam = this.workingTeam(db, campaign.id)
    const lastClosed = this.lastClosed(db)
    const briefing = new BriefingStore(this.campaigns).get(campaign.id)
    const photos = photoViews(orderPhotos(mission, (i) => markHolds(campaign.profileId, mission, i, briefing.missions) !== undefined), portraitOf)
    // The FRAGO of a follow-on since withdrawn is not shown (an edit to the draft keeps the stored ones, saveDraft).
    const withdrawn = new Set(briefing.missions.filter((m) => m.followOn && m.status === 'cancelled').map((m) => m.id))
    const shown = mission.fragos?.some((f) => withdrawn.has(f.item)) && mission.status !== 'closed' ? { ...mission, fragos: mission.fragos.filter((f) => !withdrawn.has(f.item)) } : mission
    return {
      campaign,
      mission: shown,
      ...(photos.length > 0 ? { photos } : {}),
      time: this.timeOf(campaign, mission),
      workingTeam,
      teams: (state?.team ?? [])
        .filter(isPatrolTeam)
        .map((t) => {
          const theirs = open.filter((m) => m.team === t.id).at(-1)
          const where = !theirs ? 'at base' : theirs.status === 'draft' ? (dayOf(theirs) > 1 ? `in the field, day ${dayOf(theirs)} ready` : 'at base, mission being readied') : `out, day ${dayOf(theirs)}`
          return { id: t.id, name: nameOf('team', t.values), where }
        }),
      ...(state ? { callsigns: this.callsignsOf(state, this.all(db)) } : {}),
      activeItems: briefing.missions.filter((m) => isLiveItem(m, firstCycleOf(mission)) && (workingTeam === undefined || m.team === undefined || m.team === workingTeam) && onMap(m, mission.map)).length,
      ...this.choiceOf(db, campaign, mission, briefing.missions, workingTeam),
      ...this.callOutView(mission, briefing.missions, workingTeam),
      ...this.endOf(db, campaign),
      ...this.endingOf(db, campaign),
      ...this.objectiveWords(db, campaign),
      issues,
      ...(missing.length > 0 ? { targetsMissing: missing.length } : {}),
      folder,
      folderProblem: folder === undefined ? undefined : this.io.folderProblem(folder),
      campaignIdProblem: this.campaignIdProblem(folder, campaign.id),
      results: rows,
      resultsPastedAt: pastedAt,
      pastes,
      afterAction: this.afterAction(db),
      ...(lastClosed ? { lastClosed: firstCycleOf(lastClosed) } : {}),
      ...(mission.status === 'issued' || mission.status === 'results' ? { debrief: this.debriefForm(db, campaign, mission) } : {}),
      ...(mission.status === 'issued' || mission.status === 'results' ? this.fallenView(db, campaign, mission) : {})
    }
  }

  private objectiveWords(db: DatabaseSync, campaign: CampaignSummary): Pick<MissionView, 'objective'> {
    const words = playerObjective(this.objectiveOf(db, campaign))
    return words ? { objective: words } : {}
  }

  // The team's fallen for Home's Debrief (MissionView.fallen): nothing when none are out and the game reports none.
  private fallenView(db: DatabaseSync, campaign: CampaignSummary, mission: Mission): Pick<MissionView, 'fallen'> {
    if (campaign.kind === 'single') return {}
    const store = this.remainsStore(db)
    const cycles = this.all(db).filter((d) => d.status !== 'void' && firstCycleOf(d) === firstCycleOf(mission)).map((d) => d.cycle)
    const left = remainsInField(store, mission.map).filter((r) => cycles.includes(r.firstCycle))
    const recovered = recoveredIn(store, cycles).length
    const out = fallenOut(store, mission.map)
    if (out.length === 0 && left.length === 0 && recovered === 0) return {}
    return {
      fallen: {
        out: out.map((f) => ({ person: f.person, grid: f.grid, mission: f.mission })),
        leftBodies: left.filter((r) => r.kind === 'body').length,
        leftBags: left.filter((r) => r.kind === 'bag').length,
        recovered,
        guess: broughtHomeGuess(out, recovered)
      }
    }
  }

  // The debrief's questions for this campaign's profile, and what the form starts from: only the team's own tasks
  // and the after action report's counts, so it is safe in Player mode.
  private debriefForm(db: DatabaseSync, campaign: CampaignSummary, mission: Mission): NonNullable<MissionView['debrief']> {
    // A single mission has no day after to assess a strike on, so its strikes are not asked for.
    const questions = questionsFor(campaign.profileId, this.typesBuiltTo(campaign.id, mission)).filter((q) => q.id !== STRIKE_QUESTION || campaign.kind !== 'single')
    return {
      questions,
      // The landings given on the nights before are there already, so the last debrief only adds to them.
      prefill: { ...debriefPrefill(questions, mission, this.exportOf(db, mission.cycle), this.operationReport(db, mission)), ...landingRows(this.earlierLandings(db, mission)) },
      things: DESTROYED_THINGS,
      hows: Object.entries(HOW_WORDS).map(([id, label]) => ({ id, label }))
    }
  }

  // Every landing the mission's days before this one gave: each night's report holds all so far, so the newest has them.
  private earlierLandings(db: DatabaseSync, mission: Mission): Landing[] {
    return this.daysOf(db, mission).filter((m) => m.cycle < mission.cycle && m.landings !== undefined).at(-1)?.landings ?? []
  }

  // The landings a debrief or a night's report gave, each with its day and which enemy positions noticed it.
  private judgedLandings(campaign: CampaignSummary, mission: Mission, answers: DebriefAnswers): Landing[] {
    const given = landingsFrom(answers)
    const state = this.world.state(campaign.id)
    if (given.length === 0 || !state) return given
    const { doc, earlier } = this.campaigns.withDb(campaign.id, (db) => ({ doc: this.exportOf(db, mission.cycle), earlier: this.earlierLandings(db, mission) }))
    return judgeLandings(given, earlier, dayOf(mission), enemyPositions(state, mission, doc, campaign.maps.length))
  }

  // --- The air strikes the team calls in (strikes.ts; the user, 27 December 2026) -----------------------------------

  // Every strike the unit has called in, with the map and the cycle of the day it was.
  private calledStrikes(db: DatabaseSync): (CalledStrike & { map: string; cycle: number })[] {
    return this.all(db)
      .filter((m) => m.status !== 'void')
      .flatMap((m) => (m.strikes ?? []).map((s) => ({ ...s, map: m.map, cycle: m.cycle })))
  }

  // Where the unit has called strikes in, hit or not: what the staff may offer an assessment of (AiService).
  strikesCalled(campaignId: string): { map: string; grid: string }[] {
    return this.campaigns.withDb(campaignId, (db) => this.calledStrikes(db).map(({ map, grid }) => ({ map, grid })))
  }

  // Why a night's report or a debrief cannot be taken for its strikes: one with no place could never be assessed.
  private strikeProblem(campaign: CampaignSummary, answers: DebriefAnswers): string | undefined {
    if (campaign.kind === 'single' || !strikesOf(campaign.profileId)) return undefined
    const { unread } = strikesFrom(answers)
    if (unread === 0) return undefined
    return `${unread === 1 ? 'An air strike the team called in has' : `${unread} air strikes the team called in have`} no 8-digit grid that can be read (for example 0452 1873). Give the grid, or take the row out.`
  }

  // The day's strikes from the team's answers, each with the report filed for it. One given already on an earlier day of
  // the mission, or twice, is left out.
  private reportStrikes(campaignId: string, campaign: CampaignSummary, mission: Mission, answers: DebriefAnswers, now: Date): CalledStrike[] {
    if (campaign.kind === 'single' || !strikesOf(campaign.profileId)) return []
    const earlier = this.campaigns.withDb(campaignId, (db) => this.daysOf(db, mission).filter((m) => m.cycle < mission.cycle).flatMap((m) => m.strikes ?? []))
    const given = strikesFrom(answers).strikes
    const fresh = given.filter((s, i) => !earlier.some((e) => sameStrike(e, s)) && given.findIndex((o) => sameStrike(o, s)) === i)
    const briefing = new BriefingStore(this.campaigns)
    return fresh.map((s) => {
      const checked = prepareReport(strikeReportAt(campaign.profileId, mission.map, s.grid), campaign, now, this.timeOf(campaign, mission))
      if ('problem' in checked) return s
      return { ...s, report: Math.max(...briefing.addReport(campaignId, checked.value).reports.map((r) => r.id)) }
    })
  }

  // The strikes a bomb damage assessment is of: those whose reports it rests on, else any called in near its grid, else
  // its grid by itself (one the staff gave on a report since deleted).
  private strikesBehind(db: DatabaseSync, map: string, item: MissionItem): { grid: string; cycle: number }[] {
    const called = this.calledStrikes(db).filter((s) => s.map.toLowerCase() === map.toLowerCase())
    const behind = called.filter((s) => s.report !== undefined && item.basis?.includes(s.report))
    const near = behind.length > 0 || !item.grid ? behind : called.filter((s) => withinStrike(s.grid, item.grid!))
    if (near.length > 0) return near
    const grid = item.grid ? normalizeGrid(item.grid) : undefined
    return grid ? [{ grid, cycle: 0 }] : []
  }

  // How many of those places the team photographed after the strike: a recon photo of the place turned in, or a
  // photograph task done there. Only film turned in on a day after the strike's counts.
  private strikesPhotographed(db: DatabaseSync, mission: Mission, item: MissionItem, done: (i: Mission['instructions'][number]) => boolean): JudgeFacts['strikes'] {
    const places = this.strikesBehind(db, mission.map, item)
    const photographed = places.filter((s) => {
      const roll = reconPhotosFrom(this.daysOf(db, mission).filter((d) => d.cycle > s.cycle).map((d) => this.exportOf(db, d.cycle)))
      if (photosConfirm({ grid: s.grid, claim: 'place' }, roll)) return true
      return mission.instructions.some((i) => i.type === 'photograph' && (i.followOn !== undefined || firstCycleOf(mission) > s.cycle) && withinStrike(i.grid, s.grid) && done(i))
    })
    return { called: places.length, photographed: photographed.length }
  }

  // The night after a strike: the team in the field is given the assessment as its next day's follow-on, before the
  // plan's or the staff's. On a call-out mission it waits until the team is home, as every follow-on does.
  private assessTomorrow(campaignId: string, campaign: CampaignSummary, mission: Mission, strikes: CalledStrike[], now: Date): void {
    const assessment = mission.callOut === undefined ? assessmentOf(campaign.profileId, mission.map, strikes) : undefined
    if (!assessment) return
    const given = this.giveFollowOn(campaignId, assessment, now)
    if (!given.ok) this.world.note(campaignId, `The team was not sent to assess the air strikes it called in on day ${dayOf(mission)}: ${given.message}`, { actor: 'app' }, now)
  }

  // The team is home with strikes nobody has photographed since: called in on its last day, or an assessment it could not
  // finish. The assessment is its next tasking. Given once: if that one is not finished either, the staff decide.
  private assessNext(campaignId: string, mission: Mission, now: Date): boolean {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign || campaign.kind === 'single') return false
    const briefing = new BriefingStore(this.campaigns)
    const items = briefing.get(campaignId).missions
    const type = strikesOf(campaign.profileId)?.assess.missionType
    // Assessed already: a finished assessment that rests on the strike's report, or one given by hand for a later day of
    // this mission at the same place.
    const assessed = (s: CalledStrike, day: number) =>
      items.some((m) => m.missionType === type && m.status === 'complete' && ((s.report !== undefined && m.basis?.includes(s.report)) || (m.grid !== undefined && m.followOn?.mission === firstCycleOf(mission) && m.followOn.day > day && withinStrike(m.grid, s.grid))))
    const { strikes, over } = this.campaigns.withDb(campaignId, (db) => ({
      strikes: this.daysOf(db, mission).flatMap((m) => (m.strikes ?? []).filter((s) => !assessed(s, dayOf(m)))),
      over: this.endOf(db, campaign).tourOver === true
    }))
    const assessment = assessmentOf(campaign.profileId, mission.map, strikes)
    if (!assessment || over) return false
    const checked = prepareMission({ ...assessment, ...(mission.team !== undefined ? { team: mission.team } : {}) }, campaign, items, this.leadCycle(campaignId), now)
    if ('problem' in checked) {
      this.world.note(campaignId, `The team was not tasked to assess the air strikes it called in on its last mission: ${checked.problem}`, { actor: 'app' }, now)
      return false
    }
    briefing.addMission(campaignId, checked.value)
    this.world.note(campaignId, `The team is tasked to assess the air strikes it called in on its last mission: ${checked.value.target}.`, { actor: 'app' }, now)
    return true
  }

  // What the team reported in its debrief, into the world: a spot report for everything it saw or destroyed, and
  // wreck sites for what it destroyed. The user records it, so the actor is the human. A change that cannot be made
  // is left out; it never stops the mission closing.
  private keepDebrief(campaignId: string, mission: Mission, answers: DebriefAnswers, profileId: CampaignSummary['profileId'], time: string, now: Date): void {
    const questions = questionsFor(profileId, this.typesBuiltTo(campaignId, mission))
    const reason = `The team's debrief, cycle ${mission.cycle}.`
    const photos = this.campaigns.withDb(campaignId, (db) => this.photosOf(db, mission))
    for (const values of debriefBeliefs(questions, answers, mission, { cycle: mission.cycle, photos })) this.world.apply(campaignId, { op: 'create', table: 'knowledge', values }, { actor: 'human', reason }, now)
    const state = this.world.state(campaignId, now)
    if (!state) return
    const wrecks = debriefWrecks(answers, questions, mission, { state, time, cycle: mission.cycle })
    for (const { id, values } of wrecks.update) this.world.apply(campaignId, { op: 'update', table: 'entity', id, values }, { actor: 'human', reason }, now)
    for (const values of wrecks.create) this.world.apply(campaignId, { op: 'create', table: 'entity', values }, { actor: 'human', reason }, now)
  }

  // The last mission the working team finished (back at base), every day of it in order, with what the game
  // confirmed over all of them. For the campaign's story. None while the team is still in the field.
  lastOperation(campaignId: string): { days: Mission[]; report?: AfterActionReport } | undefined {
    return this.campaigns.withDb(campaignId, (db) => {
      const last = this.lastClosed(db)
      if (!last || last.ron) return undefined
      const days = this.all(db).filter((d) => d.status !== 'void' && firstCycleOf(d) === firstCycleOf(last) && d.cycle <= last.cycle)
      const report = this.operationReport(db, last)
      return report ? { days, report } : { days }
    })
  }

  // Every mission of an ended campaign, the oldest first, as lastOperation gives the last one, whichever team flew it: for
  // the final chapter. One whose last day was called off while the team was out counts by the days before it.
  finishedOperations(campaignId: string): { days: Mission[]; report?: AfterActionReport }[] {
    return this.campaigns.withDb(campaignId, (db) => {
      const all = this.all(db).filter((m) => m.status === 'closed')
      return operationsOf(all).map((last) => {
        const days = all.filter((d) => firstCycleOf(d) === firstCycleOf(last))
        const report = this.operationReport(db, last)
        return report ? { days, report } : { days }
      })
    })
  }

  // What The Other Side is built from (shared/otherSide.ts, which alone says what of it gets on the page). Undefined while
  // the campaign runs. `story` is the story store's.
  otherSideFacts(campaignId: string, story: OtherSideFacts['story'], now = new Date()): OtherSideFacts | undefined {
    const campaign = this.campaigns.get(campaignId)
    const state = this.world.state(campaignId, now)
    const outcome = this.outcome(campaignId, now)
    if (!campaign?.ended || !state || !outcome) return undefined
    const operations = this.finishedOperations(campaignId)
    const events = this.world.events(campaignId, now)
    return this.campaigns.withDb(campaignId, (db) => {
      const days = operations.flatMap((o) => o.days)
      const results = new Map(days.flatMap((d) => {
        const doc = this.exportOf(db, d.cycle)
        return doc ? [[d.cycle, doc] as const] : []
      }))
      const cast = [...castOf(days, undefined, (cycle) => results.get(cycle)).values()]
      return {
        endedOn: campaign.gameTime,
        operations,
        results,
        state,
        events,
        mapSizes: new Map(campaign.maps.flatMap((m) => {
          const size = this.maps.get(m)?.worldSize
          return size ? [[m.toLowerCase(), size] as const] : []
        })),
        mapCount: campaign.maps.length,
        outcome: { enemy: outcome.gm.enemy, verdict: outcome.gm.verdict },
        story,
        cast: cast.map((c) => ({ name: c.name, role: c.role, now: FATE_TEXT[c.fate], ...(c.entity !== undefined ? { entity: c.entity } : {}) }))
      }
    })
  }

  // Every day of every mission kept, oldest first: for the players' service records (shared/personnel.ts).
  allMissions(campaignId: string): Mission[] {
    return this.campaigns.withDb(campaignId, (db) => this.all(db))
  }

  // Every mission as its newest day, for the operations map: with the after action report once the team is back
  // at base, and without it while the team is still out.
  operations(campaignId: string): { mission: Mission; report?: AfterActionReport }[] {
    return this.campaigns.withDb(campaignId, (db) =>
      operationsOf(this.all(db)).map((mission) => {
        const report = mission.status === 'closed' && !mission.ron ? this.operationReport(db, mission) : undefined
        return report ? { mission, report } : { mission }
      })
    )
  }

  // What the last closed mission left unfinished, for the briefing officer's follow-up. Empty when it finished.
  lastUnfinished(campaignId: string): { cycle: number; unfinished: string[] } | undefined {
    return this.campaigns.withDb(campaignId, (db) => {
      const last = this.lastClosed(db)
      return last?.unfinished && last.unfinished.length > 0 ? { cycle: last.cycle, unfinished: last.unfinished } : undefined
    })
  }

  // The newest mission that has a pasted export, with its results, whether or not its cycle is closed.
  latestResults(campaignId: string): { mission: Mission; rows: ResultRow[] } | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    return this.campaigns.withDb(campaignId, (db) => {
      // The working team's own newest results, by when they were pasted: another team's may be newer.
      const team = this.workingTeam(db, campaignId)
      const mission = this.all(db)
        .filter((m) => m.resultsAt !== undefined && m.status !== 'void' && (team === undefined || m.team === team || m.team === undefined))
        .sort((a, b) => (a.resultsAt ?? '').localeCompare(b.resultsAt ?? ''))
        .at(-1)
      return mission && { mission, rows: this.results(db, campaign, mission).rows }
    })
  }

  view(campaignId: string): MissionView | undefined {
    const campaign = this.campaigns.get(campaignId)
    return campaign && this.campaigns.withDb(campaignId, (db) => this.viewOf(db, campaign, this.load(db, campaign)))
  }

  // Runs one step on the mission in hand and returns the new view, or the reason it was refused.
  // Refused in a campaign that has ended, save a step that says it may run there (`whenEnded`).
  private step(campaignId: string, fn: (db: DatabaseSync, campaign: CampaignSummary, mission: Mission) => string | void, whenEnded = false): MissionResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    if (campaign.ended && !whenEnded) return fail(ENDED_TEXT)
    try {
      const refused = this.campaigns.withDb(campaignId, (db) => inTransaction(db, () => fn(db, campaign, this.load(db, campaign)), (problem) => !problem))
      if (refused) return fail(refused)
      return { ok: true, ...this.view(campaignId)! }
    } catch (e) {
      return fail((e as Error).message)
    }
  }

  // A step that goes through several stores (people, enemy forces, reports, leads, the mission itself): all of it is
  // kept, or none when any part is refused or breaks off, so it can be put right and pressed again.
  private whole(campaignId: string, fn: () => MissionResult): MissionResult {
    try {
      return this.campaigns.atomic(campaignId, fn, (result) => result.ok)
    } catch (e) {
      return fail(`Nothing was changed: ${(e as Error).message}`)
    }
  }

  // `job` is given by the AI's own save: the cycle of the mission it planned. It is refused when that is no longer the
  // mission in hand, and what a person may change while the AI plans (who goes, the order) is kept as it stands now.
  saveDraft(campaignId: string, input: unknown, now = new Date(), job?: { cycle: number }): MissionResult {
    return this.step(campaignId, (db, _campaign, current) => {
      const planning = job ? undefined : this.beingPlanned(campaignId)
      if (planning) return planning
      if (job && job.cycle !== current.cycle) return 'Another mission is in hand now, so the plan was not kept.'
      if (current.status !== 'draft') return 'This mission has been issued. Take it back to a draft before changing it.'
      const read = cleanMission(input, current.cycle)
      if (!read) return 'The mission could not be read.'
      const cleaned = job ? withPeopleOf(read, current) : read
      const mission = this.withLeadTargets(db, _campaign, this.withFollowOnTasks(db, cleaned))
      // The munitions left in place and the RON saves come only from the last day's export; an edit to the draft never
      // changes them. Nor the FRAGOs sent to the team in the field, or whether the staff were asked for one tonight.
      this.store(db, { ...mission, ...(current.emplaced ? { emplaced: current.emplaced } : {}), ...(current.ronSaves ? { ronSaves: current.ronSaves } : {}), ...(current.fragos ? { fragos: current.fragos } : {}), ...(current.followOnAsked ? { followOnAsked: current.followOnAsked } : {}) }, now)
    })
  }

  // A follow-on played with nothing placed for it: an older one of a type judged without a task (a road watch), or one
  // whose kind has nothing to place and is judged without a task (an area to reconnoitre).
  // Asked by AiService too: such a follow-on's FRAGO goes out with nothing placed for it.
  playedWithNothing(profileId: CampaignSummary['profileId'], item: MissionItem): boolean {
    const recipe = recipeTarget(profileId, item.missionType, item.targetKind)
    return recipe ? playsWithNothingPlaced(recipe) : JUDGED_WITHOUT_TASKS.includes(item.missionType)
  }

  // How a target the mission was built to is judged (judges.ts): the item (or OWN_TARGET for a single mission's own
  // type and kind), from its mark on each of the mission's days, the after action report and the team's reports.
  // Undefined when the item has no kind, so it is judged as before. Adds its after action line to `judged`.
  private judgeTarget(db: DatabaseSync, campaign: CampaignSummary, mission: Mission, items: MissionItem[], which: MissionItem | typeof OWN_TARGET | undefined, report: AfterActionReport | undefined, counts: Pick<JudgeFacts, 'prisoners' | 'roundsPlanted' | 'remainsHome'>, judged: JudgedLine[]): RecipeOutcome | undefined {
    if (which === undefined) return undefined
    const item = which === OWN_TARGET ? undefined : which
    const type = item ? item.missionType : mission.callOut === undefined ? mission.missionType : undefined
    const recipe = type ? recipeTarget(campaign.profileId, type, item ? item.targetKind : mission.targetKind) : undefined
    if (!recipe) return undefined
    const id = item ? item.id : OWN_TARGET
    // The mark on each day that had it, and its row in that day's export.
    let target: Mission['instructions'][number] | undefined
    const rows: NonNullable<ReturnType<ExportDocument['results']['get']>>[] = []
    for (const day of this.daysOf(db, mission)) {
      const own = (day.cycle === mission.cycle ? mission : day).instructions.find((i) => i.leadTarget === id)
      if (!own || !markHolds(campaign.profileId, day.cycle === mission.cycle ? mission : day, own, items)) continue
      target = own
      const row = this.exportOf(db, day.cycle)?.results.get(own.id)
      if (row) rows.push(row)
    }
    const gridOf = (grid: string) => normalizeGrid(grid) ?? grid
    const done = (i: Mission['instructions'][number]) => report?.tasks.some((t) => t.name === i.label && t.grid === (i.hunted ? '' : gridOf(i.grid)) && t.outcome === 'done') ?? false
    const mine = mission.instructions.filter((i) => (item?.followOn ? i.followOn === item.id || i.leadTarget === item.id : i.followOn === undefined))
    const taskDone = target && isPlayerTask(target) ? done(target) : !target && mine.some(isPlayerTask) && mine.filter(isPlayerTask).every(done)
    const sideTaskDone = (recipe.sideTasks ?? []).length > 0 && mine.some((i) => recipe.sideTasks!.includes(i.type) && done(i))
    const confirmedNear = this.teamReportsOf(campaign.id, db, mission, true).filter((k) => String(k.values.source ?? '').includes(CONFIRMED_BY_PHOTO) && (!item?.grid || inLeadBox(String(k.values.grid), item.grid))).length
    // A strike the team called in on the target itself, on any day: measured from where it stood, so a strike is only
    // counted when the team had found it.
    const targetStruck = target !== undefined && this.daysOf(db, mission).some((day) => ((day.cycle === mission.cycle ? mission : day).strikes ?? []).some((s) => withinStrike(s.grid, target!.grid)))
    const strikes = item && recipe.judges.includes('strikePhotographed') ? this.strikesPhotographed(db, mission, item, done) : { called: 0, photographed: 0 }
    const outcome = recipeOutcome(recipe, { target, rows, taskDone, sideTaskDone, confirmedNear, targetStruck, strikes, ...counts }, item ? itemGrid(item, getGuidance(campaign.profileId)) : '')
    // The after action line: a target that is a player task gets its judged outcome where the judge is more than the
    // task itself; any other a line of its own, by the lead's words at the lead's square, never the planner's name.
    const words = { outcome: outcome.complete ? ('done' as const) : ('notDone' as const), outcomeText: outcome.onStrikeAlone ? 'Found and struck, damage not assessed' : outcome.complete ? 'Done' : 'Not done' }
    const leadWords = item ? blurGrids(item.target) : (targetKind(recipe.kind)?.forPlayers ?? recipe.kind)
    if (target && isPlayerTask(target)) {
      // Always a line, so the task is named by the lead's words: the planner's name for it may say what the team was
      // never told (an air strike site named for what was struck).
      const grid = target.hunted ? '' : gridOf(target.grid)
      judged.push({ task: recipe.task, name: leadWords, grid, ...words, keepOutcome: !outcome.onStrikeAlone && recipe.judges.every((j) => j === 'task' || j === 'destroyedOrStruck'), replaces: { name: target.label, grid } })
    } else if (recipe.task) {
      judged.push({ task: recipe.task, name: leadWords, grid: item ? itemGrid(item, getGuidance(campaign.profileId)) : '', ...words })
    }
    return outcome
  }

  // The targets the mission is built to (leadTarget.ts): what it should hold, and the instructions new today.
  private targetsOf(db: DatabaseSync, campaign: CampaignSummary, mission: Mission): { wanted: WantedTarget[]; newToday: Set<string> } {
    const earlier = this.all(db).filter((m) => m.status !== 'void' && m.cycle !== mission.cycle && firstCycleOf(m) === firstCycleOf(mission) && dayOf(m) < dayOf(mission))
    const markedBefore = new Set(earlier.flatMap((m) => m.instructions.flatMap((i) => (i.leadTarget === undefined ? [] : [i.leadTarget]))))
    const yesterday = earlier.find((m) => dayOf(m) === dayOf(mission) - 1)
    const carried = new Set((yesterday?.instructions ?? []).map((i) => i.id))
    const newToday = new Set(dayOf(mission) > 1 ? mission.instructions.filter((i) => !carried.has(i.id)).map((i) => i.id) : [])
    const items = new BriefingStore(this.campaigns).get(campaign.id).missions
    // A lead whose objective has moved away holds no target to place: the team finds the place without him.
    const gone = new Set(this.objectiveGoneFrom(campaign.id, items))
    return { wanted: wantedTargets(campaign.profileId, mission, items, markedBefore).filter((w) => !gone.has(w.item)), newToday }
  }

  // Every target the mission is built to found and marked, with its recipe laid over it, on every save: the planner's
  // draft and the game master's hand alike. One marked before is left as it is.
  private withLeadTargets(db: DatabaseSync, campaign: CampaignSummary, mission: Mission): Mission {
    const { wanted, newToday } = this.targetsOf(db, campaign, mission)
    return wanted.length === 0 ? mission : markTargets(mission, wanted, newToday)
  }

  // The targets the working team's draft is built to and does not hold (the mission check, the player's flow, the
  // planner asked again).
  missingTargets(campaignId: string): WantedTarget[] {
    const campaign = this.campaigns.get(campaignId)
    return campaign ? this.campaigns.withDb(campaignId, (db) => this.missingOf(db, campaign, this.load(db, campaign))) : []
  }

  private missingOf(db: DatabaseSync, campaign: CampaignSummary, mission: Mission): WantedTarget[] {
    return mission.status === 'draft' ? missingTargets(mission, this.targetsOf(db, campaign, mission).wanted) : []
  }

  // On a day the team was given a follow-on in the field, every player task new that day (not carried from the day
  // before) is the follow-on's, whoever placed it: the planner or the game master by hand. Its id marks it, so it is
  // judged with the follow-on and the FRAGO names it.
  private withFollowOnTasks(db: DatabaseSync, mission: Mission): Mission {
    if (dayOf(mission) < 2) return mission
    const followOn = followOnFor(new BriefingStore(this.campaigns).get(this.campaignOf(db)).missions, mission)
    if (!followOn) return mission
    const yesterday = this.all(db).find((m) => firstCycleOf(m) === firstCycleOf(mission) && dayOf(m) === dayOf(mission) - 1)
    const carried = new Set((yesterday?.instructions ?? []).map((i) => i.id))
    return { ...mission, instructions: mission.instructions.map((i) => (i.followOn === undefined && !carried.has(i.id) && isPlayerTask(i) ? { ...i, followOn: followOn.id } : i)) }
  }

  setFolder(campaignId: string, map: string, folder: string): MissionResult {
    return this.step(campaignId, (db, campaign) => {
      if (!campaign.maps.some((m) => m.toLowerCase() === map.toLowerCase())) return 'That map is not part of this campaign.'
      const problem = this.io.folderProblem(folder)
      if (problem) return problem
      db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(folderKey(map, this.workingTeam(db, campaign.id)), folder)
    })
  }

  // Checks the draft, writes rw_import.txt and puts the mission in play. It goes into the mission folder, or, when
  // `target` is given, to that file instead (anywhere the user chose: to keep, or to send to whoever hosts the
  // mission). Nothing is recorded unless the file was written.
  issue(campaignId: string, now = new Date(), target?: string): MissionResult {
    if (!this.campaigns.get(campaignId)) return fail('That campaign was not found.')
    return this.whole(campaignId, () => this.issueNow(campaignId, now, target))
  }

  private issueNow(campaignId: string, now: Date, target?: string): MissionResult {
    const file = this.campaigns.fileFor(campaignId)
    let issued: Mission | undefined
    const result = this.step(campaignId, (db, campaign, mission) => {
      if (mission.status !== 'draft') return 'This mission has already been issued.'
      const planning = this.beingPlanned(campaignId)
      if (planning) return planning
      const issues: Issue[] = checkImport(mission, this.context(campaign, this.history(db, mission.cycle, mission.map, mission)))
      if (hasErrors(issues)) return `The mission has problems to fix first: ${issues.find((i) => i.level === 'error')!.message}`
      const folder = target === undefined ? this.folderOf(db, mission.map, mission.team) : undefined
      if (target === undefined) {
        if (!folder) return 'Choose the mission folder for this map, or save rw_import.txt somewhere else.'
        const folderProblem = this.io.folderProblem(folder)
        if (folderProblem) return folderProblem
      } else {
        const fileProblem = this.io.fileProblem(target)
        if (fileProblem) return fileProblem
      }

      // The mission's clock starts when it first goes out: at the campaign's clock, which is how a team that came
      // home behind the others catches up. The game is started at that date and time.
      // Day 1 starts at the hour the mission was planned for (Mission.startTime), at its next occurrence; issued
      // again after going back to a draft, the same hour gives the same clock.
      const base = mission.time ?? campaign.gameTime
      const time = dayOf(mission) === 1 ? startClock(base, mission.startTime) : base
      mission = withWeather({ ...mission, time }, time)
      // The sensors in the ground on this map go back into the game, as RW_2 last reported each.
      const { sensors: _old, ...unstamped } = mission
      const rows = takesSensors() ? sensorRowsFor(this.sensorStore(db), mission.map) : []
      mission = rows.length > 0 ? { ...unstamped, sensors: writeSqf(rows) } : unstamped
      // So do the players' fallen still in the field on this map (a single mission keeps none).
      const { remains: _oldRemains, ...noRemains } = mission
      const fallen = takesRemains() && campaign.kind !== 'single' ? remainsRowsFor(this.remainsStore(db), mission.map) : []
      mission = fallen.length > 0 ? { ...noRemains, remains: writeSqf(fallen) } : noRemains
      mission = this.withEldestSon(db, campaign, mission)
      const text = writeImport(buildImport(campaign.id, mission))
      // The text must read back as what was meant, or it is not written.
      const back = readImport(text)
      if (!back.doc || hasErrors(back.issues) || back.doc.instructions.length !== mission.instructions.length) return 'The file did not read back correctly, so it was not written.'

      if (file) this.io.snapshot(file, `cycle-${mission.cycle}-before-issue`)
      if (target === undefined) this.io.writeImport(folder!, text)
      else this.io.writeImportFile(target, text)
      issued = { ...mission, status: 'issued', issuedAt: now.toISOString() }
      this.store(db, issued, now)
      if (issued.team !== undefined) this.adoptItems(db, issued.team)
      this.acceptOnIssue(db, campaign, issued, now)
      // A follow-on for this day that nothing was placed for goes no further: the team is not left with a task the game
      // knows nothing of (save one judged without a task, such as a road watch).
      if (dayOf(issued) > 1) {
        const rows = db.prepare("SELECT id, mission_type, target_kind, follow_on, team FROM mission_item WHERE follow_on IS NOT NULL AND status = 'accepted'").all() as { id: number; mission_type: string; target_kind: string | null; follow_on: string; team: number | null }[]
        const mine = followOnsOf(rows.map((r) => ({ id: r.id, missionType: r.mission_type, ...(r.target_kind ? { targetKind: r.target_kind } : {}), followOn: JSON.parse(r.follow_on) as { mission: number; day: number }, ...(r.team !== null ? { team: r.team } : {}) }) as MissionItem), issued)
        for (const item of mine.filter((m) => m.followOn!.day === dayOf(issued!) && !this.playedWithNothing(campaign.profileId, m) && !placedFor(m.id, issued!.instructions))) {
          db.prepare("UPDATE mission_item SET status = 'cancelled', response = 'Withdrawn: no task was placed for it before the day went to the game.', updated_at = ? WHERE id = ?").run(now.toISOString(), item.id)
        }
      }
      db.prepare('UPDATE campaign SET cycle = MAX(cycle, ?)').run(mission.cycle)
      db.prepare("INSERT INTO exchange_log (cycle, direction, at, sha256, text, note) VALUES (?, 'import', ?, ?, ?, ?)").run(mission.cycle, now.toISOString(), sha(text), text, target ?? folder!)
    })
    if (result.ok && issued) {
      // Each world entity remembers the ID it went into the mission under, so its results can find it again.
      for (const ins of issued.instructions) {
        if (ins.entity !== null) this.world.apply(campaignId, { op: 'update', table: 'entity', id: ins.entity, values: { instructionId: ins.id } }, { actor: 'app', reason: `Put into the mission for cycle ${issued.cycle}.` }, now)
      }
      this.world.note(campaignId, `Mission for cycle ${issued.cycle} issued: ${issued.instructions.length} instructions written to rw_import.txt for ${issued.map}.${this.partyText(campaignId, issued)}`, { actor: 'human' }, now)
      return { ok: true, ...this.view(campaignId)! }
    }
    return result
  }

  // Sending the mission out is accepting its tasking (the user, 1 January 2027): a mission is judged on the taskings its
  // team accepted, and one nobody had pressed Accept on earned nothing. Those it was planned to are accepted, when the
  // team has accepted none itself: the live ones on its map. A lead is selected before the planning, a call-out answered,
  // a patrol has nothing behind it, and a later day goes out on what day 1 accepted. One of the campaign chain is made
  // for no team and becomes the team's that takes it, as when it is accepted by hand.
  private acceptOnIssue(db: DatabaseSync, campaign: CampaignSummary, mission: Mission, now: Date): void {
    if (getProfile(campaign.profileId).briefer.flow !== 'tasking' || campaign.kind === 'single' || dayOf(mission) > 1 || mission.callOut !== undefined || isPatrol(mission)) return
    const items = new BriefingStore(this.campaigns).get(campaign.id).missions
    if (acceptedFor(items, mission).length > 0) return
    for (const item of items.filter((m) => m.status === 'open' && isLiveItem(m, firstCycleOf(mission)) && forTeam(m, mission.team) && onMap(m, mission.map))) {
      db.prepare("UPDATE mission_item SET status = 'accepted', response = 'Accepted when the order was issued.', team = ?, updated_at = ? WHERE id = ?").run(teamOnAnswer(item, 'accepted', mission.team), now.toISOString(), item.id)
    }
  }

  // Saves another copy of the mission in play's rw_import.txt, word for word as it was issued, to a file the user
  // chose. Nothing in the campaign changes.
  saveImportCopy(campaignId: string, target: string): MissionResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    try {
      const refused = this.campaigns.withDb(campaignId, (db) => {
        const mission = this.load(db, campaign)
        if (mission.status !== 'issued' && mission.status !== 'results') return 'There is no mission in play to save.'
        const row = db.prepare("SELECT text FROM exchange_log WHERE cycle = ? AND direction = 'import' ORDER BY id DESC LIMIT 1").get(mission.cycle) as { text: string } | undefined
        if (!row) return 'The issued file was not found in the exchange log.'
        const problem = this.io.fileProblem(target)
        if (problem) return problem
        this.io.writeImportFile(target, row.text)
        return undefined
      })
      if (refused) return fail(refused)
      return { ok: true, message: `Saved a copy to ${target}.`, ...this.view(campaignId)! }
    } catch (e) {
      return fail((e as Error).message)
    }
  }

  // The mission in play as it was issued, for packing it (packing.ts): its day, its folder with what is wrong with that,
  // and the import text word for word. `text` is undefined while nothing is in play.
  issuedFile(campaignId: string): { cycle: number; issuedAt?: string; folder?: string; problem?: string; text?: string } | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    return this.campaigns.withDb(campaignId, (db) => {
      const mission = this.load(db, campaign)
      const folder = this.folderOf(db, mission.map, mission.team)
      const problem = folder === undefined ? undefined : (this.io.folderProblem(folder) ?? this.campaignIdProblem(folder, campaign.id))
      const inPlay = mission.status === 'issued' || mission.status === 'results'
      const row = inPlay ? (db.prepare("SELECT text FROM exchange_log WHERE cycle = ? AND direction = 'import' ORDER BY id DESC LIMIT 1").get(mission.cycle) as { text: string } | undefined) : undefined
      return { cycle: mission.cycle, ...(mission.issuedAt ? { issuedAt: mission.issuedAt } : {}), ...(folder !== undefined ? { folder } : {}), ...(problem ? { problem } : {}), ...(row ? { text: row.text } : {}) }
    })
  }

  // Sets who goes out: one team, and the people who go (and, apart from them, who flies or runs support). Allowed at any step until the mission is closed, so the
  // people can be corrected after the session for someone who did not make it.
  setParty(campaignId: string, team: unknown, people: unknown, now = new Date(), inSupport: unknown = []): MissionResult {
    const party = cleanParty(people)
    const support = cleanParty(inSupport ?? [])
    if (!Number.isInteger(team) || !party) return fail('Choose a team and who is going.')
    if (!support) return fail('The people in support could not be read.')
    const state = this.world.state(campaignId, now)
    if (!state) return fail('That campaign was not found.')
    const chosen = state.team.find((t) => t.id === team)
    if (!chosen || !isPatrolTeam(chosen)) return fail('Choose one of your active teams.')
    const working = this.workingTeamOf(campaignId)
    if (working !== undefined && working !== team) return fail(`You are working as ${nameOf('team', state.team.find((t) => t.id === working)!.values)}. Switch teams at the top of the window to send another.`)
    if (party.length === 0) return fail('Tick at least one person who is going.')
    const both = state.person.find((p) => party.includes(p.id) && support.includes(p.id))
    if (both) return fail(`${nameOf('person', both.values)} cannot both go with the team and be in support.`)
    const everyone = [...party, ...support]
    const unknown = everyone.filter((id) => !state.person.some((p) => p.id === id))
    if (unknown.length > 0) return fail('One of those people is not in the task organization.')
    return this.step(campaignId, (db, _campaign, mission) => {
      if (mission.status === 'closed' || mission.status === 'void') return 'There is no mission to send anyone on.'
      // Someone lost on an earlier day of the mission went on it, and stays in its record when the others change.
      const went = inTheField(mission) ? [...(mission.party ?? []), ...(mission.support ?? [])] : []
      const unfit = state.person.find((p) => everyone.includes(p.id) && !went.includes(p.id) && !['active', 'wounded'].includes(String(p.values.status)))
      if (unfit) return `${nameOf('person', unfit.values)} is ${String(unfit.values.status)} and cannot go.`
      const { support: _old, ...rest } = mission
      this.store(db, { ...rest, team: team as number, party, ...(support.length > 0 ? { support } : {}) }, now)
    })
  }

  // Report In (Home; docs/EASE_OF_USE_PROPOSAL.md section 4): the callsign going out and who goes with it, before the
  // mission is planned. A callsign is a team of this campaign, so its orders, board and record are kept as any team's.
  // One used before is carried on with. A new one is made here through the change service and never through the roster,
  // so it is no roster group, and whoever goes stays in the group they are in. The mission in hand, still empty, goes to
  // the callsign named, and so do the leads the others left open (handOver). All of it is kept, or none.
  reportIn(campaignId: string, callsign: unknown, people: unknown, inSupport: unknown = [], now = new Date()): MissionResult {
    const name = typeof callsign === 'string' ? callsign.replace(/\s+/g, ' ').trim() : ''
    if (name === '') return fail('Name the callsign going out.')
    if (name.length > CALLSIGN_LIMIT) return fail(`A callsign has at most ${CALLSIGN_LIMIT} characters.`)
    const before = this.view(campaignId)
    if (!before) return fail('That campaign was not found.')
    if (before.campaign.ended) return fail(ENDED_TEXT)
    if (this.aiWorking(campaignId)) return fail('The AI is working on this team’s mission. Wait for it to finish.')
    return this.whole(campaignId, () => this.reportInNow(campaignId, name, people, inSupport, now))
  }

  private reportInNow(campaignId: string, name: string, people: unknown, inSupport: unknown, now: Date): MissionResult {
    const state = this.world.state(campaignId, now)!
    const called = state.team.filter((t) => nameOf('team', t.values).toLowerCase() === name.toLowerCase())
    const known = called.find(isPatrolTeam) ?? called.find((t) => !isSupportTeam(t))
    if (!known && called.length > 0) return fail(`${name} is a support team. Give the team going out a callsign of its own.`)
    const { mission, workingTeam } = this.view(campaignId)!
    const same = known !== undefined && known.id === workingTeam
    if (!same && !isUnplanned(mission)) return fail('The order is written for the callsign going out, so it stays until the mission is over.')
    const made = known
      ? known.values.status === 'active'
        ? undefined
        : this.world.apply(campaignId, { op: 'update', table: 'team', id: known.id, values: { status: 'active' } }, { actor: 'human', reason: 'Named as the callsign going out.' }, now)
      : this.world.apply(campaignId, { op: 'create', table: 'team', values: { name, status: 'active', kind: 'patrol' } }, { actor: 'human', reason: 'A callsign named on Report In.' }, now)
    if (made && !made.ok) return fail(made.message)
    const team = known?.id ?? (made as { event: { recordId: number | null } }).event.recordId!
    if (!same) {
      // The mission in hand is empty still, so it goes to the callsign named; one that has a mission of its own goes on with that.
      const moved = this.step(campaignId, (db, _campaign, current) => {
        const own = this.all(db).filter((m) => m.status !== 'closed' && m.status !== 'void' && m.team === team).at(-1)
        if (own && inTheField(own)) return `${name} is in the field. Choose it beside “Working as” at the top of the window to go on with its mission.`
        if (!own) this.store(db, { ...current, team }, now)
      })
      if (!moved.ok) return moved
      const switched = this.setWorkingTeam(campaignId, team, now)
      if (!switched.ok) return switched
    }
    const inHand = this.view(campaignId)!.mission
    const handed = isUnplanned(inHand) ? this.handOver(campaignId, inHand, team, workingTeam, now) : 0
    if (handed) this.world.note(campaignId, `${name} reports in and takes over ${handed === 1 ? 'a lead' : `${handed} leads`} another callsign left open.`, { actor: 'app' }, now)
    return this.setParty(campaignId, team, people, now, inSupport)
  }

  // What the other callsigns left behind goes to the one reporting in (the user, 1 January 2027: a new name never loses
  // what was earned), save what belongs to one with a mission of its own under way: the leads and taskings still open or
  // accepted, a call-out waiting when it has none, and on a map it has no mission folder for, theirs (the last callsign's
  // first), since it is the same mission file. A follow-on belongs to the mission it was given on and stays. Returns how
  // many leads went over.
  private handOver(campaignId: string, mission: Mission, team: number, last: number | undefined, now: Date): number {
    const items = new BriefingStore(this.campaigns).get(campaignId).missions
    return this.campaigns.withDb(campaignId, (db) => {
      const busy = new Set(this.all(db).filter((m) => m.status !== 'closed' && m.status !== 'void' && !isUnplanned(m)).map((m) => m.team))
      const others = (this.world.state(campaignId, now)?.team ?? []).map((t) => t.id).filter((id) => id !== team && !busy.has(id))
      const open = items.filter((m) => m.team !== undefined && others.includes(m.team) && (m.status === 'open' || m.status === 'accepted') && !m.followOn)
      // The call-out already answered goes with the mission built to it.
      const callOut = open.find((m) => m.callOut && m.id === mission.callOut) ?? (openCallOut(items, team) || mission.callOut !== undefined ? undefined : open.find((m) => m.callOut && m.status === 'open'))
      const theirs = [...open.filter(isOrdinary), ...(callOut ? [callOut] : [])]
      for (const item of theirs) db.prepare('UPDATE mission_item SET team = ?, updated_at = ? WHERE id = ?').run(team, now.toISOString(), item.id)
      for (const map of this.campaigns.get(campaignId)!.maps) {
        if (this.folderOf(db, map, team) !== undefined) continue
        const from = [...others].sort((a, b) => Number(b === last) - Number(a === last)).map((id) => this.setting(db, folderKey(map, id))).find((f) => f !== undefined)
        if (from !== undefined) this.put(db, folderKey(map, team), from)
      }
      return theirs.length
    })
  }

  // The callsigns there are to send out again (MissionView.callsigns).
  private callsignsOf(state: WorldState, missions: readonly Mission[]): NonNullable<MissionView['callsigns']> {
    const wentOut = (id: number) => missions.filter((m) => m.team === id && (m.status === 'closed' || inTheField(m)))
    return state.team
      .filter(isPatrolTeam)
      .map((t) => ({ t, went: wentOut(t.id) }))
      .filter(({ t, went }) => went.length > 0 || rosterTeamOf(t) === undefined)
      .sort((a, b) => (b.went.at(-1)?.cycle ?? 0) - (a.went.at(-1)?.cycle ?? 0))
      .map(({ t, went }) => {
        const last = [...went].reverse().find((m) => m.party?.length)
        return { id: t.id, name: nameOf('team', t.values), party: last?.party ?? [], support: last?.support ?? [], out: went.some(inTheField) }
      })
  }

  // Keeps the mission brief with the mission in hand, whatever step it is at. Clearing it is passing undefined.
  // `cycle` is given with an order the AI wrote: the mission it wrote it for, which must still be the one in hand.
  setBrief(campaignId: string, input: unknown, now = new Date(), cycle?: number): MissionResult {
    const brief = input === undefined || input === null ? undefined : cleanBrief(input)
    if (input !== undefined && input !== null && !brief) return fail('The brief could not be read.')
    return this.step(campaignId, (db, _campaign, mission) => {
      if (cycle !== undefined && mission.cycle !== cycle) return 'Another mission is in hand now.'
      const { brief: _old, ...rest } = mission
      this.store(db, brief ? { ...rest, brief } : rest, now)
    })
  }

  // Takes an issued mission back to a draft so it can be changed and written again, as long as no results are in.
  reopen(campaignId: string, now = new Date()): MissionResult {
    return this.step(campaignId, (db, _campaign, mission) => {
      if (mission.status !== 'issued') return 'Only a mission that is in play with no results yet can go back to a draft.'
      this.store(db, { ...mission, status: 'draft' }, now)
    })
  }

  // Takes the text pasted from the #rwexport window. A later paste for the same cycle replaces the earlier one;
  // every paste is kept in the exchange log. Read from the host's RPT, it also brings what RW_2 put on the ground
  // (spawns, from its spawn lines); a paste keeps what an earlier read of the log found.
  acceptExport(campaignId: string, text: unknown, now = new Date(), spawns?: MissionSpawns): MissionResult {
    if (typeof text !== 'string' || text.trim() === '') return fail('Paste the text from the #rwexport window first.')
    if (text.length > 10 * 1024 * 1024) return fail('This text is too large to be an export.')
    if (!this.campaigns.get(campaignId)) return fail('That campaign was not found.')
    return this.whole(campaignId, () => this.takeExport(campaignId, text.trim(), now, spawns))
  }

  private takeExport(campaignId: string, trimmed: string, now: Date, spawns?: MissionSpawns): MissionResult {
    let message = ''
    let sensorsOn: { map: string; cycle: number } | undefined
    let basesOn: { map: string; cycle: number; bases: HomeBase[] } | undefined
    const result = this.step(campaignId, (db, campaign, mission) => {
      if (mission.status !== 'issued' && mission.status !== 'results') return 'There is no mission in play to take results for.'
      const { doc, issues } = readExport(trimmed)
      if (!doc) return issues[0]?.message ?? 'This is not #rwexport text.'
      const check = checkExport(doc, { campaignId: campaign.id, map: mission.map, cycle: mission.cycle, instructionIds: mission.instructions.map((i) => i.id) })
      const all = [...issues, ...check.issues]
      if (hasErrors(all)) return all.find((i) => i.level === 'error')!.message
      const hash = sha(trimmed)
      const last = db.prepare("SELECT sha256 FROM exchange_log WHERE cycle = ? AND direction = 'export' ORDER BY id DESC LIMIT 1").get(mission.cycle) as { sha256: string } | undefined
      if (last?.sha256 === hash) {
        if (!spawns) return 'This is the same export that is already saved.'
        this.store(db, { ...mission, spawns }, now)
        message = 'These results were already saved; what RW_2 put on the ground was read from the log.'
        return
      }
      db.prepare("INSERT INTO exchange_log (cycle, direction, at, sha256, text, note) VALUES (?, 'export', ?, ?, ?, ?)").run(
        mission.cycle,
        now.toISOString(),
        hash,
        trimmed,
        all.map((i) => i.message).join(' ')
      )
      this.store(db, { ...mission, status: 'results', resultsAt: now.toISOString(), ...(spawns ? { spawns } : {}) }, now)
      // The Eldest Son supply chance carries on: the newest export's is sent back with the next mission. An export
      // without the result (the module not in that session) changes nothing.
      const eldestSon = eldestSonFrom(doc)
      if (eldestSon) db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(ELDEST_SON_KEY, JSON.stringify({ side: eldestSon.side, chance: eldestSon.chance, maxChance: eldestSon.maxChance }))
      const sensors = sensorsFrom(doc)
      if (sensors) {
        const latest = Number((db.prepare('SELECT MAX(id) AS id FROM event').get() as { id: number | null }).id ?? 0)
        const merged = mergeSensors(this.sensorStore(db), mission.map, sensors, mission.cycle, latest)
        db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(SENSOR_SETTING, JSON.stringify(merged))
        sensorsOn = { map: mission.map, cycle: mission.cycle }
      }
      const remains = campaign.kind === 'single' ? undefined : remainsFrom(doc)
      if (remains) this.keepRemains(db, mergeRemains(this.remainsStore(db), mission.map, remains, mission.cycle, now.toISOString()))
      basesOn = { map: mission.map, cycle: mission.cycle, bases: homeBasesIn(doc) }
      message = last ? 'This export replaces the one pasted earlier for this cycle.' : ''
    })
    if (result.ok && sensorsOn) this.keepSensors(campaignId, sensorsOn.map, sensorsOn.cycle, now)
    const news = result.ok && basesOn ? this.keepBases(campaignId, basesOn.map, basesOn.bases, basesOn.cycle, now) : ''
    if (!result.ok) return result
    const said = [message, news].filter(Boolean).join(' ')
    // The mission's checks count the bases, so it is looked at again once they have changed.
    return { ...result, ...(news ? this.view(campaignId)! : {}), ...(said ? { message: said } : {}) }
  }

  // The people who went, or were in support: the only ones a report from the field may say anything of, once the app has
  // been told who they are. Someone taken off the party after a casualty was entered was not there.
  private whoWent<P extends { id: number }>(mission: Mission, people: P[]): P[] {
    return mission.party ? people.filter((p) => mission.party!.includes(p.id) || mission.support?.includes(p.id)) : people
  }

  // The debrief: records what happened to people and to the enemy, closes the cycle and moves the clock.
  close(campaignId: string, input: unknown, now = new Date()): MissionResult {
    const debrief = cleanDebrief(input)
    if (!debrief) return fail('The debrief could not be read.')
    const before = this.view(campaignId)
    if (!before) return fail('That campaign was not found.')
    const { mission } = before
    if (mission.status !== 'results' && mission.status !== 'issued') return fail('There is no mission in play to debrief.')

    const file = this.campaigns.fileFor(campaignId)
    if (file) this.io.snapshot(file, `cycle-${mission.cycle}-before-debrief`)
    const closed = this.whole(campaignId, () => this.closeNow(campaignId, before, debrief, now))
    if (!closed.ok) return closed
    // The chain, once the mission is closed for good, so a failure here never undoes the close: the yield's report, then
    // the leads of a stage now passed withdrawn.
    this.fileYieldReports(campaignId, now)
    this.withdrawPassed(campaignId, now)
    return { ok: true, ...this.view(campaignId)!, ...(closed.message ? { message: closed.message } : {}) }
  }

  private closeNow(campaignId: string, { mission, campaign }: MissionView, debrief: Debrief, now: Date): MissionResult {
    const reason = `Debrief, cycle ${mission.cycle}.`
    const questions = questionsFor(campaign.profileId, this.typesBuiltTo(campaignId, mission))
    const answers = cleanAnswers(debrief.answers, questions)
    const noGrid = this.strikeProblem(campaign, answers)
    if (noGrid) return fail(noGrid)
    const people = this.leftInField(campaignId, mission, this.whoWent(mission, debrief.people), `Team debrief, cycle ${mission.cycle}`, now)
    for (const person of people) {
      const values: Record<string, unknown> = { status: person.status }
      if (person.notes !== undefined) values.notes = person.notes
      const applied = this.world.apply(campaignId, { op: 'update', table: 'person', id: person.id, values }, { actor: 'human', reason: person.left ? `${reason} ${LEFT_REASON}` : reason }, now)
      if (!applied.ok) return fail(`The debrief stopped at a person: ${applied.message}`)
    }
    for (const entity of debrief.entities) {
      const { id, ...values } = entity
      const applied = this.world.apply(campaignId, { op: 'update', table: 'entity', id, values }, { actor: 'human', reason }, now)
      if (!applied.ok) return fail(`The debrief stopped at a world entity: ${applied.message}`)
    }
    const home = this.broughtHome(campaignId, mission, debrief.broughtHome ?? [], reason, now)
    this.keepWrecks(campaignId, mission, this.timeOf(campaign, mission), now)
    const builtTo = this.builtTo(campaignId, mission)
    this.keepDebrief(campaignId, mission, answers, campaign.profileId, this.timeOf(campaign, mission), now)
    this.confirmReports(campaignId, mission, this.campaigns.withDb(campaignId, (db) => this.photosOf(db, mission)), now)
    const answered = answeredQuestions(questions, answers)
    const landings = this.judgedLandings(campaign, mission, answers)
    // The strikes called in on this last day; the mission is judged with them.
    const strikes = this.reportStrikes(campaignId, campaign, mission, answers, now)
    const struck: Mission = strikes.length > 0 ? { ...mission, strikes } : mission

    // The tasking the mission was built to is complete only when the game confirmed every task done. Otherwise it is
    // closed as unfinished, so the briefing officer has room to issue a follow-up for what is left.
    // A mission that ran over several days is judged on all of them together.
    // A prisoner snatch is judged by the prisoners brought back: the game's count over all the mission's days, or what
    // the team says in its debrief, whichever is more.
    const report = this.campaigns.withDb(campaignId, (db) => this.operationReport(db, mission))
    const prisoners = Math.max(0, answers.prisoners?.counts?.brought ?? 0, prisonersTaken(report))
    // A patrol had no lead or tasking behind it: what it saw is its report, kept from the debrief. Nothing is followed
    // up and no lead or tasking is closed by it.
    const patrol = isPatrol(mission)
    // Each tasking is judged on its own tasks, by its own type: a road watch from the traffic the team reported, an
    // Eldest Son mission from the rounds the game counted, a snatch from the prisoners.
    const judge = (type: string | undefined, tasks: Mission['instructions']) =>
      taskingOutcome({ ...mission, instructions: tasks }, report, type === SNATCH ? { prisoners } : undefined, {
        ...(type === ROAD_WATCH ? { roadWatch: { sightings: roadWatchSightings(answers) } } : {}),
        ...(type === ELDEST_SON ? { eldestSon: true as const } : {}),
        ...(type === RECOVERY ? { recovery: { home: Math.max(home, report?.remainsRecovered ?? 0) } } : {})
      })
    const { briefer } = getProfile(campaign.profileId)
    const briefing = new BriefingStore(this.campaigns)
    // A call-out mission is judged on its call-out alone; any other on the team's accepted leads and taskings on
    // its map (one accepted on another map waits for a mission there), never a call-out (one left accepted by a voided
    // mission waits for the team to answer it again) or a follow-on.
    const items = briefing.get(campaignId).missions
    const itsCallOut = callOutOf(items, mission)
    const accepted = patrol ? [] : mission.callOut !== undefined ? (itsCallOut && itsCallOut.status === 'accepted' ? [itsCallOut] : []) : acceptedFor(items, mission)
    // A target the mission was built to is judged by its recipe's judges (judges.ts): the call-out, the one lead or
    // tasking accepted, or a single mission's own type and kind. An item with no kind is judged as before.
    const judged: JudgedLine[] = []
    const facts = { prisoners, roundsPlanted: report?.riggedRounds ?? 0, remainsHome: Math.max(home, report?.remainsRecovered ?? 0) }
    const ownItem = accepted.length === 1 ? accepted[0] : undefined
    const ownJudged = patrol ? undefined : this.campaigns.withDb(campaignId, (db) => this.judgeTarget(db, campaign, struck, items, ownItem ?? (accepted.length === 0 ? OWN_TARGET : undefined), report, facts, judged))
    // The mission's own tasking: every task but those drafted for a follow-on given in the field.
    const outcome = patrol ? { complete: true, unfinished: [] } : (ownJudged ?? judge(builtTo, mission.instructions.filter((i) => i.followOn === undefined)))
    for (const item of accepted) {
      briefing.updateMission(campaignId, item.id, {
        status: outcome.complete ? 'complete' : 'cancelled',
        response: outcome.complete ? `Completed in cycle ${mission.cycle}.` : `Not finished in cycle ${mission.cycle}: ${outcome.unfinished.join(' ')} The ${briefer.title} will follow up.`.slice(0, 1000),
        updatedAt: now.toISOString()
      })
    }
    // Each follow-on on the tasks drafted for it. One that got no task was never played: it is withdrawn, not judged
    // (unless its type is judged without a task), and its plan step is not settled by it.
    const followOns = followOnsOf(items, mission).filter((m) => m.status === 'accepted')
    const played: MissionItem[] = []
    const followUnfinished: string[] = []
    for (const item of followOns) {
      const tasks = mission.instructions.filter((i) => i.followOn === item.id)
      if (!placedFor(item.id, mission.instructions) && !this.playedWithNothing(campaign.profileId, item)) {
        briefing.updateMission(campaignId, item.id, { status: 'cancelled', response: 'Not played: no task was placed for this follow-on.', updatedAt: now.toISOString() })
        continue
      }
      played.push(item)
      const result = this.campaigns.withDb(campaignId, (db) => this.judgeTarget(db, campaign, struck, items, item, report, facts, judged)) ?? judge(item.missionType, tasks)
      if (!result.complete) followUnfinished.push(...result.unfinished.map((u) => `Follow-on (${item.target}): ${u}`))
      briefing.updateMission(campaignId, item.id, {
        status: result.complete ? 'complete' : 'cancelled',
        response: result.complete ? `Completed in cycle ${mission.cycle}.` : `Not finished in cycle ${mission.cycle}: ${result.unfinished.join(' ')} The ${briefer.title} will follow up.`.slice(0, 1000),
        updatedAt: now.toISOString()
      })
    }
    const unfinished = [...(outcome.complete ? [] : outcome.unfinished), ...followUnfinished]
    // What the mission did for the campaign chain, when it was built to a lead or tasking of the stage it is at.
    const chainStep = patrol ? undefined : this.chainStepOf(campaign, mission, accepted, outcome.complete, prisoners, ownJudged?.onStrikeAlone)

    // The mission ends on its own clock; the campaign's clock is the furthest any team has reached.
    const gameTime = laterOf(campaign.gameTime, advanceGameTime(this.timeOf(campaign, mission), debrief.hours))
    // The plan's steps this mission went out to are settled now, finished or not (campaignPlan.ts).
    const planSteps = [...new Set([...accepted, ...played].flatMap((m) => (m.planStep !== undefined ? [m.planStep] : [])))]
    const result = this.step(campaignId, (db, _campaign, current) => {
      this.store(db, { ...current, status: 'closed', notes: debrief.notes, closedAt: now.toISOString(), ...(chainStep ? { chainStep } : {}), ...(planSteps.length > 0 ? { planSteps } : {}), ...(answered.length > 0 ? { debriefAnswers: answered } : {}), ...(landings.length > 0 ? { landings } : {}), ...(strikes.length > 0 ? { strikes } : {}), ...(unfinished.length > 0 ? { unfinished } : {}), ...(judged.length > 0 ? { judged } : {}) }, now)
      db.prepare('UPDATE campaign SET game_time = ?').run(gameTime)
    })
    if (result.ok) {
      this.world.note(campaignId, `Cycle ${mission.cycle} closed. ${debrief.hours} hours pass; it is now ${formatGameTime(gameTime)}.`, { actor: 'human', reason: debrief.notes }, now)
      const item = briefer.item
      const own =
        accepted.length === 0
          ? undefined
          : outcome.complete
            ? `The ${item} is complete.`
            : `The ${item} was not finished, so the ${briefer.title} will follow up with the next mission.`
      const follow = played.length === 0 ? undefined : followUnfinished.length === 0 ? (played.length === 1 ? 'The follow-on is complete.' : 'The follow-ons are complete.') : `The follow-on was not finished, so the ${briefer.title} will follow up.`
      const assess = this.assessNext(campaignId, mission, now) ? 'The next tasking is to go back and assess the air strikes the team called in.' : undefined
      const message = [own, follow, assess].filter(Boolean).join(' ') || undefined
      return { ...result, ...(message ? { message } : {}) }
    }
    return result
  }

  // The team remains overnight. The day ends without a debrief: who was lost is recorded, the clock moves, and
  // the same mission is made ready for the next day under the next cycle, with what was done kept done. The
  // tasking stays as it is. Results must be in, since the next day is built from them.
  remainOvernight(campaignId: string, input: unknown, now = new Date()): MissionResult {
    const report = cleanRon(input)
    if (!report) return fail('The report could not be read.')
    const before = this.view(campaignId)
    if (!before) return fail('That campaign was not found.')
    const { mission } = before
    if (mission.status === 'issued') return fail('Paste the day’s results first. The next day is built from them.')
    if (mission.status !== 'results') return fail('There is no mission in play.')

    const file = this.campaigns.fileFor(campaignId)
    if (file) this.io.snapshot(file, `cycle-${mission.cycle}-before-ron`)
    return this.whole(campaignId, () => this.remainNow(campaignId, before, report, now))
  }

  private remainNow(campaignId: string, { mission, campaign }: MissionView, report: RonReport, now: Date): MissionResult {
    const reason = `Day ${dayOf(mission)} of the mission, cycle ${mission.cycle}: remained overnight.`
    // The night's report asks the debrief's questions answered in places: the landings so far, and the day's strikes.
    const answers = report.landings && cleanAnswers(report.landings, questionsFor(campaign.profileId).filter((q) => q.kind === 'points'))
    const noGrid = answers && this.strikeProblem(campaign, answers)
    if (noGrid) return fail(noGrid)
    for (const person of this.leftInField(campaignId, mission, this.whoWent(mission, report.people), `Team report, day ${dayOf(mission)}, cycle ${mission.cycle}`, now)) {
      const applied = this.world.apply(campaignId, { op: 'update', table: 'person', id: person.id, values: { status: person.status } }, { actor: 'human', reason: person.left ? `${reason} ${LEFT_REASON}` : reason }, now)
      if (!applied.ok) return fail(`The report stopped at a person: ${applied.message}`)
    }
    this.keepWrecks(campaignId, mission, this.timeOf(campaign, mission), now)
    // Kept even when none are left, so rows taken out tonight do not come back from the night before.
    const landings = answers && this.judgedLandings(campaign, mission, answers)
    const strikes = answers ? this.reportStrikes(campaignId, campaign, mission, answers, now) : []

    const morning = advanceGameTime(this.timeOf(campaign, mission), report.hours)
    const gameTime = laterOf(campaign.gameTime, morning)
    const result = this.step(campaignId, (db, _campaign, current) => {
      // The next day takes the next cycle number free: another team's mission may hold the one after this.
      const free = Number((db.prepare('SELECT MAX(cycle) AS n FROM mission').get() as { n: number }).n) + 1
      const next = this.withWreckScenery(campaignId, nextDay(current, this.exportOf(db, current.cycle), free, { hours: report.hours, time: morning }), morning)
      this.store(db, { ...current, status: 'closed', ron: true, closedAt: now.toISOString(), ...(landings ? { landings } : {}), ...(strikes.length > 0 ? { strikes } : {}) }, now)
      this.store(db, next, now)
      db.prepare('UPDATE campaign SET game_time = ?').run(gameTime)
    })
    if (result.ok) {
      this.world.note(campaignId, `Day ${dayOf(mission)} of the mission ended (cycle ${mission.cycle}); the team remains overnight. ${report.hours} hours pass; for the team it is now ${formatGameTime(morning)}.`, { actor: 'human' }, now)
      if (strikes.length > 0) this.assessTomorrow(campaignId, campaign, mission, strikes, now)
      return { ok: true, ...this.view(campaignId)! }
    }
    return result
  }

  // Records that the enemy's turn for the night before this day has been run, so it is not run twice.
  markNightWorked(campaignId: string, now = new Date()): MissionResult {
    return this.step(campaignId, (db, _campaign, mission) => {
      if (mission.status !== 'draft' || dayOf(mission) < 2) return 'There is no night to account for.'
      this.store(db, { ...mission, nightWorked: true }, now)
    })
  }

  // Abandons the mission in hand: nothing in the world changes and the clock does not move.
  voidMission(campaignId: string, reason: unknown, now = new Date()): MissionResult {
    const why = typeof reason === 'string' ? reason.trim().slice(0, 500) : ''
    let cycle = 0
    const result = this.step(campaignId, (db, _campaign, mission) => {
      if (mission.status === 'draft') return 'A draft is not in play. Change it or clear its instructions instead.'
      cycle = mission.cycle
      this.store(db, { ...mission, status: 'void', notes: why, closedAt: now.toISOString() }, now)
      // A call-out it answered waits for the team again, to answer or leave to another unit.
      if (mission.callOut !== undefined) db.prepare("UPDATE mission_item SET status = 'open', response = NULL, updated_at = ? WHERE id = ? AND status = 'accepted'").run(now.toISOString(), mission.callOut)
      // A follow-on given to it in the field goes with it.
      const given = followOnsOf((db.prepare("SELECT id, follow_on, team FROM mission_item WHERE follow_on IS NOT NULL AND status = 'accepted'").all() as { id: number; follow_on: string; team: number | null }[]).map((r) => ({ id: r.id, followOn: JSON.parse(r.follow_on) as { mission: number; day: number }, ...(r.team !== null ? { team: r.team } : {}) }) as MissionItem), mission)
      for (const item of given) db.prepare("UPDATE mission_item SET status = 'cancelled', response = 'Withdrawn: the mission was abandoned.', updated_at = ? WHERE id = ?").run(now.toISOString(), item.id)
    })
    if (result.ok) {
      this.world.note(campaignId, `Mission for cycle ${cycle} abandoned. The world is left as it was.`, { actor: 'human', reason: why }, now)
      return { ok: true, ...this.view(campaignId)! }
    }
    return result
  }
}
