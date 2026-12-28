import type { DatabaseSync } from 'node:sqlite'
import type { AiSettings } from '../shared/ai'
import { readBrief, writeFragoRequest, writeOpordRequest } from '../shared/aiBrief'
import { followOnRequest, metresFromTheTeam, readFollowOn, shownReports, stepAsFollowOn, toFollowOn } from '../shared/aiFollowOn'
import { draftPlanRequest, MAX_PLAN_WORDS, planFromDraft, readPlanDraft } from '../shared/aiPlan'
import { checkCharacters, cleanEnemyOrders, cleanStoryEdit, opforStoryOf, type StoryEditResult, gmStoryOf, journalOf, playerStoryOf, readBackstory, readDigest, readJournal, recordOf, writeBackstoryRequest, writeDigestRequest, writeJournalRequest, type CampaignRecord, type Journal, type NewStoryEntry, type StoryEntry } from '../shared/aiStory'
import { BUTTONS } from '../shared/guide'
import { firstCycleOf } from '../shared/mission'
import { StoryStore } from './storage/storyStore'
import { ENEMY_FIRST_HOURS, ENEMY_FIRST_KEY, guardEnemyFirst, readAccount, readEnemyFirst, writeOtherSideRequest, type OtherMission } from '../shared/otherSide'
import { chapterCycle, chapterNow, writeEndingRecordRequest, writeEndingRequest, type ChapterView } from '../shared/aiEnding'
import { checkSetup, readSetup, resolveAreaName, setupCampaignRequest } from '../shared/aiSetup'
import { mapLabel } from '../shared/maps'
import { draftMissionRequest, draftToMission, gridToPoint, missedTargetsFor, readDraft, roadKindsOf, runJoinedMapTool, runMapTool, type DraftInput, type MapLookups } from '../shared/aiDraft'
import { placedFor } from '../shared/leadTarget'
import { KIND_REACH, kindFrom, kindMapProblem, offerableTargets, targetKind, type KindLookups } from '../shared/recipes'
import { systemFor } from '../shared/rw2/registry'
import { joinedMapsView } from '../shared/mapLayout'
import { joined } from '../shared/mapSets'
import {
  checkProposal,
  cleanCycleLimit,
  estimateCost,
  evaluateResultsRequest,
  formatCost,
  isWorldChange,
  PLAYER_REPORT,
  readEvaluation,
  type AiJob,
  type AiRequest,
  type AiRun,
  type AiRunLine,
  type AiUsage,
  type AiView,
  type CheckedProposal,
  type Proposal,
  type ProposalChange,
  type ProposalJob,
  type RunStatus
} from '../shared/aiJobs'
import { advanceWorldRequest, askAgainForChoice, askAgainForWork, findOpportunitiesRequest, matchNewBasis, newBasisOf, newestReports, planStepOf, replacedItem, opforTurnRequest, readOpforTurn, type OpforReply, readOpportunities, toItem, toReport, type OpportunitiesReply, type WorldInput } from '../shared/aiWorld'
import { callOutOf, followOnFor, isLiveItem, isOrdinary, prepareCallOut, prepareMission, prepareReport, forTeam, onMap, type MissionItem } from '../shared/briefing'
import { choiceLabel, getGuidance, isPatrol, missionTypesFor } from '../shared/guidance'
import { holdsObjectiveMove, isOutsideChain, mayMoveObjective, runningObjective, sparesObjective, offerableWays, stageProblem, staffChainView, type Stage } from '../shared/chain'
import { checkObjectiveTarget, finishesFor, finishId, finishLabel, gmObjectiveView, objectiveFromAnswer, objectiveTarget } from '../shared/objective'
import { dayOf, hoursBetween, RON_HOURS, type Mission } from '../shared/mission'
import { fieldedAt, forbiddenSystems, isObjective, taskType, tooCloseToOtherTeams } from '../shared/rules'
import { CALL_OUT_TEST_KEY, callOutRequest, readCallOut, toCallOut } from '../shared/aiCallOut'
import { markHunted } from '../shared/tasks'
import { propagandaMaps } from '../shared/remains'
import { baseZones } from '../shared/homeBases'
import { find, nameOf, scopeToTheater, theaterOfMap, type Change, type WorldState } from '../shared/world'
import { cleanAutonomy, isHeld, type Autonomy } from '../shared/autonomy'
import { ideaTexts } from '../shared/ideas'
import { placesForAi } from '../shared/terrainNames'
import { RULES, ruleContext, ruleTexts, type RuleContext } from '../shared/rules'
import { gmPlanView, planRules, planStepsOf, staffPlanView, type CampaignPlan } from '../shared/campaignPlan'
import { getAggressor } from '../shared/aggressors'
import type { AiResult, MissionResult } from '../shared/api'
import type { CampaignSummary } from '../shared/campaign'
import { getProfile } from '../shared/profiles'
import type { AiProvider } from './ai/provider'
import { mapToolsFor, type MapTools } from './mapTools'
import type { MissionService } from './missionService'
import { SensorWatch } from './sensorWatch'
import { BriefingStore } from './storage/briefingStore'
import type { MapStore } from './storage/mapStore'
import { ENDED_TEXT } from '../shared/ending'
import type { CampaignStore } from './storage/campaignStore'
import type { WorldStore } from './storage/worldStore'
import { guardFeints } from '../shared/landings'
import { anyStruck, assessedKind, calledNear, isStrike, onlyOnAStrike, strikeLimits, strikeReport, wreckNear } from '../shared/strikes'

// The AI orchestrator. It builds what the model is given, calls it, keeps the whole exchange, checks every change
// the model proposes and holds it for the user's decision. An approved change goes through the change service
// like any other, recorded as made by the AI. Nothing here writes to the world directly.

// Where the key and the settings come from, so tests can run without either.
export interface AiAccess {
  settings(): AiSettings
  // The decrypted key, or undefined when none is saved. It is passed to the provider and nowhere else.
  key(): string | undefined
  provider(settings: AiSettings): AiProvider
  // Turns a failed call into plain advice for the user.
  describeError(error: unknown, model: string): string
}

const LIMIT_KEY = 'ai.cycleLimit'
// The enemy commander's turn when the world could not be advanced after it: kept, so the next try does not pay for it
// again. JSON: `for` says which turn it was, `value` is the answer.
const ENEMY_TURN_KEY = 'ai.enemyTurnKept'
// The game time the world was last advanced to, so the next advance covers only the time since.
const ADVANCED_KEY = 'ai.worldAdvancedTo'
// Which responsibilities apply on their own and which are held for the game master (shared/autonomy.ts).
const AUTONOMY_KEY = 'ai.autonomy'
// The enemy commander's orders from higher, written by the game master on the Campaign Record. Absent: none.
const ENEMY_ORDERS_KEY = 'opfor.orders'
const NO_USAGE: AiUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
const fail = (message: string): AiResult => ({ ok: false, message })

interface RunLineRow {
  id: number
  at: string
  cycle: number
  billed_cycle: number | null
  job: AiJob
  model: string
  effort: string
  status: RunStatus
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  cost: number
  duration_ms: number
  summary: string
  error: string
}

interface RunRow extends RunLineRow {
  prompt: string
  reply: string
}

const RUN_LINE = 'id, at, cycle, billed_cycle, job, model, effort, status, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost, duration_ms, summary, error'

interface ProposalRow {
  id: number
  run_id: number
  cycle: number
  at: string
  job: ProposalJob
  change: string
  summary: string
  reason: string
  problem: string
  status: Proposal['status']
  decided_at: string | null
  note: string
  event_id: number | null
}

const toRunLine = (r: RunLineRow): AiRunLine => ({
  id: r.id,
  at: r.at,
  cycle: r.cycle,
  billedCycle: r.billed_cycle ?? r.cycle,
  job: r.job,
  model: r.model,
  effort: r.effort,
  status: r.status,
  usage: { inputTokens: r.input_tokens, outputTokens: r.output_tokens, cacheReadTokens: r.cache_read_tokens, cacheWriteTokens: r.cache_write_tokens },
  cost: r.cost,
  durationMs: r.duration_ms,
  summary: r.summary,
  error: r.error
})

const readProposals = (db: DatabaseSync, only = '', ...values: number[]): Proposal[] => (db.prepare(`SELECT * FROM proposal ${only} ORDER BY id`).all(...values) as unknown as ProposalRow[]).map(toProposal)
const PENDING = "WHERE status = 'pending'"

const toProposal = (r: ProposalRow): Proposal => ({
  id: r.id,
  runId: r.run_id,
  cycle: r.cycle,
  at: r.at,
  job: r.job,
  change: JSON.parse(r.change) as ProposalChange,
  summary: r.summary,
  reason: r.reason,
  problem: r.problem,
  status: r.status,
  decidedAt: r.decided_at ?? undefined,
  note: r.note,
  eventId: r.event_id ?? undefined
})

export class AiService {
  // One run per campaign at a time: a second click while the model is answering must not pay twice.
  private readonly running = new Set<string>()
  // The campaigns whose mission in hand is being planned now, which nothing else may change meanwhile.
  private readonly planning = new Set<string>()

  constructor(
    private readonly campaigns: CampaignStore,
    private readonly world: WorldStore,
    private readonly missions: MissionService,
    private readonly access: AiAccess,
    private readonly maps: MapStore
  ) {
    this.mapTools = mapToolsFor(maps)
    this.briefing = new BriefingStore(campaigns)
    this.story = new StoryStore(campaigns)
    this.sensors = new SensorWatch(campaigns, world, this.briefing)
    missions.aiWorking = (id) => (this.planning.has(id) ? 'planning' : this.running.has(id) ? 'working' : undefined)
  }

  private readonly mapTools: MapTools
  private readonly briefing: BriefingStore
  private readonly story: StoryStore
  private readonly sensors: SensorWatch

  private mapLookups(mapName: string): MapLookups {
    return {
      squares: () => this.mapTools.squares(mapName),
      probe: (pos) => this.mapTools.probe(mapName, pos),
      flatSites: (pos, within, minRadius) => this.mapTools.flatSites(mapName, pos, within, minRadius),
      route: (from, to, mode) => this.mapTools.route(mapName, from, to, mode),
      fields: (pos, within) => this.mapTools.fields(mapName, pos, within),
      offRoad: (pos, metres, radius, gap) => this.mapTools.offRoad(mapName, pos, metres, radius, gap),
      clearSpot: (pos, radius, gap, avoid, awayBy, flatOnly, ring) => this.mapTools.clearSpot(mapName, pos, radius, gap, avoid, awayBy, flatOnly, ring),
      places: () => placesForAi(mapName, this.maps.get(mapName)?.places ?? [])
    }
  }

  // What the map shows near a lead's grid, for its target kind's needs (recipes.ts): a trail of the kinds a Foot Patrol
  // walks by default, and water a Boat Route can reach from the map's edge. Undefined (never refusing) when the map is
  // not in the library.
  private kindLookups(mapName: string, campaignId?: string): KindLookups {
    const state = campaignId ? this.world.state(campaignId) : undefined
    const called = campaignId ? this.missions.strikesCalled(campaignId) : undefined
    const known = () => this.mapTools.terrain(mapName) !== undefined
    const at = (grid: string) => gridToPoint(grid)
    const routeTypes = systemFor('instruction', 'footPatrol')?.settings.find((s) => s.key === 'routeTypes')?.default
    const trailKinds = roadKindsOf(Array.isArray(routeTypes) ? routeTypes : ['trail', 'track', 'hidden'])
    return {
      trail: (grid) => {
        const p = at(grid)
        return p && known() ? this.mapTools.nearRoad(mapName, p, trailKinds, KIND_REACH) !== undefined : undefined
      },
      waterway: (grid) => {
        const p = at(grid)
        if (!p || !known()) return undefined
        // From the grid itself: the way out starts on the nearest water a boat can use, which must be within reach.
        const out = this.mapTools.edgeWater(mapName, p)
        const start = out?.path[0]
        return start !== undefined && Math.hypot(start[0] - p[0], start[1] - p[1]) <= KIND_REACH
      },
      // A struck site within reach of a bomb damage assessment's grid (strikes.ts).
      wreck: (grid) => (state ? wreckNear(state, mapName, grid) : undefined),
      // A strike the team called in there itself, hit or not.
      strike: (grid) => (called ? calledNear(called, mapName, grid) : undefined)
    }
  }

  // The map tools for a job across the campaign's joined maps (mapSets.ts): the job's own map for "", or another of the
  // campaign's maps joined to it that has map data.
  private joinedLookups(campaign: CampaignSummary, mapName: string): (map: string) => MapLookups | string {
    return (which) => {
      if (which === '' || which.toLowerCase() === mapName.toLowerCase()) return this.mapLookups(mapName)
      const map = campaign.maps.find((m) => m.toLowerCase() === which.toLowerCase())
      if (!map || !joined(map, mapName)) return `"${which}" is not one of the joined maps given. Use one of their world names, or "" for ${mapName}.`
      if (!this.maps.get(map)) return `${mapLabel(map)} has no map data in the Map Library yet, so it cannot be read. Place things there only where you know the ground from what you were given.`
      return this.mapLookups(map)
    }
  }

  private setting(campaignId: string, key: string): string | undefined {
    return this.campaigns.withDb(campaignId, (db) => (db.prepare('SELECT value FROM setting WHERE key = ?').get(key) as { value: string } | undefined)?.value)
  }

  private autonomy(campaignId: string): Autonomy {
    try {
      return cleanAutonomy(JSON.parse(this.setting(campaignId, AUTONOMY_KEY) ?? '{}'))
    } catch {
      return cleanAutonomy(undefined)
    }
  }

  setAutonomy(campaignId: string, value: unknown): AiResult {
    if (!this.campaigns.get(campaignId)) return fail('That campaign was not found.')
    this.campaigns.withDb(campaignId, (db) =>
      db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(AUTONOMY_KEY, JSON.stringify(cleanAutonomy(value)))
    )
    return this.done(campaignId)
  }

  // The waiting proposals that stand in the way of asking again: every one that is not held for the game master.
  // A held one may wait as long as the game master likes, so it must not stop the campaign moving on.
  private inTheWay(campaignId: string): Proposal[] {
    const state = this.world.state(campaignId)
    const autonomy = this.autonomy(campaignId)
    return this.campaigns.withDb(campaignId, (db) => readProposals(db, PENDING)).filter((p) => !(state && !p.problem && isHeld(p, state, autonomy)))
  }

  // The part of the world a job about one map is given (proposal section 13): that map's theater, when the
  // campaign has more than one. With one theater it is the whole world, and no theater is named.
  private scoped(campaignId: string, map: string | undefined, now: Date): { state: WorldState; theater?: string } {
    const state = this.world.state(campaignId, now)!
    const theater = map === undefined || state.theater.length <= 1 ? undefined : theaterOfMap(state, map)
    return theater ? { state: scopeToTheater(state, theater.id), theater: nameOf('theater', theater.values) } : { state }
  }

  // The date and maps a world job is about, for the rules and ideas that hold then and there: the theater of the
  // map in hand when the campaign has several, else every map of the campaign.
  // The enemy's assets with what the author's rules forbid at this date and on these maps marked unused (an SR-71 before
  // 1968), so no job is offered a mission type that needs it. A system waiting on the team being detected is not.
  private assetsAt(campaign: CampaignSummary, when: RuleContext) {
    return fieldedAt(this.campaigns.assets(campaign.id) ?? [], campaign.profileId, when)!
  }

  private worldWhen(campaignId: string, campaign: CampaignSummary, time: string, map: string | undefined): RuleContext {
    const state = this.world.state(campaignId)
    const theater = state && map !== undefined && state.theater.length > 1 ? theaterOfMap(state, map) : undefined
    const maps = theater && Array.isArray(theater.values.maps) ? (theater.values.maps as string[]) : campaign.maps
    return ruleContext(time, maps)
  }

  // Where the world's clock is kept for a map: each theater is advanced on its own, so moving one on does not
  // count as having moved the others.
  private advancedKey(campaignId: string, map: string | undefined): string {
    const state = this.world.state(campaignId)
    const theater = state && map !== undefined && state.theater.length > 1 ? theaterOfMap(state, map) : undefined
    return theater ? `${ADVANCED_KEY}:t${theater.id}` : ADVANCED_KEY
  }

  // Whether the enemy still has to move first at this clock's next turn (shared/otherSide.ts): the campaign was reopened after
  // its players could read the enemy's side, and the game master let the enemy move first.
  private enemyFirst(campaignId: string, advancedKey: string): boolean {
    const moved = readEnemyFirst(this.setting(campaignId, ENEMY_FIRST_KEY))
    return moved !== undefined && !moved.includes(advancedKey)
  }

  // It has, on this turn. Each theater is advanced on its own, so the campaign is done with it once every one has been.
  private enemyMovedFirst(campaignId: string, advancedKey: string): void {
    const moved = [...(readEnemyFirst(this.setting(campaignId, ENEMY_FIRST_KEY)) ?? []), advancedKey]
    const theaters = Math.max(1, this.world.state(campaignId)?.theater.length ?? 1)
    this.campaigns.withDb(campaignId, (db) => {
      if (moved.length >= theaters) db.prepare('DELETE FROM setting WHERE key = ?').run(ENEMY_FIRST_KEY)
      else db.prepare('UPDATE setting SET value = ? WHERE key = ?').run(JSON.stringify(moved), ENEMY_FIRST_KEY)
    })
  }

  // The enemy commander's turn kept from a try that got no further, when it was for this very turn.
  private keptEnemyTurn(campaignId: string, turnFor: string): OpforReply | undefined {
    const kept = this.setting(campaignId, ENEMY_TURN_KEY)
    if (!kept) return undefined
    const { for: was, value } = JSON.parse(kept) as { for: string; value: unknown }
    return was === turnFor ? readOpforTurn(JSON.stringify(value)) : undefined
  }

  // Why a job cannot start right now, or undefined when it can. `whenEnded`: a job that only writes up what has happened
  // may run in a campaign that has ended (shared/ending.ts); every other moves it on, and may not.
  private blocked(campaignId: string, whenEnded = false): string | undefined {
    const notReady = this.notReady()
    if (notReady) return notReady
    if (this.running.has(campaignId)) return 'The AI is already working on this campaign. Wait for it to finish.'
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return 'That campaign was not found.'
    if (campaign.ended && !whenEnded) return ENDED_TEXT
    return this.overLimit(campaignId)
  }

  // Why nothing more may be spent this cycle, or undefined. Asked before every call to the model, not only when a job
  // starts: one job may make several.
  private overLimit(campaignId: string): string | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    return this.campaigns.withDb(campaignId, (db) => {
      const limit = this.limit(db)
      if (limit === null) return undefined
      const { spent } = db.prepare('SELECT COALESCE(SUM(cost), 0) AS spent FROM ai_run WHERE COALESCE(billed_cycle, cycle) = ?').get(campaign.cycle) as { spent: number }
      const cost = Math.round(spent * 10_000) / 10_000
      return cost >= limit ? `This cycle has reached its spending limit (${formatCost(cost)} of ${formatCost(limit)}). Raise the limit to run the AI again.` : undefined
    })
  }

  // Makes one call for a job and keeps the whole exchange. Returns what the model answered, read into shape, or
  // the reason there is nothing to use. The caller holds the running lock.
  private async ask<T>(
    campaign: CampaignSummary,
    request: AiRequest,
    read: (text: string) => T | undefined,
    summaryOf: (value: T) => string,
    now: Date,
    lookups?: MapLookups | ((map: string) => MapLookups | string)
  ): Promise<{ ok: true; value: T; runId: number; cost: number } | { ok: false; message: string }> {
    const over = this.overLimit(campaign.id)
    if (over) return { ok: false, message: over }
    const settings = this.access.settings()
    const base = { at: now.toISOString(), cycle: campaign.cycle, job: request.job, effort: settings.effort, prompt: `${request.system}\n\n---\n\n${request.user}` }
    const started = Date.now()
    try {
      const reply = await this.access.provider(settings).run({
        apiKey: this.access.key()!,
        model: settings.model,
        effort: settings.effort,
        request,
        ...(lookups ? { runTool: (name: string, input: unknown) => (typeof lookups === 'function' ? runJoinedMapTool(lookups, name, input) : runMapTool(lookups, name, input)) } : {})
      })
      const cost = estimateCost(reply.model, reply.usage)
      const value = reply.problem ? undefined : read(reply.text)
      const error = reply.problem ?? (value === undefined ? 'The answer was not in the form asked for, so nothing was taken from it.' : '')
      const lookedUp = reply.toolCalls.map((c) => `[${c.name} ${JSON.stringify(c.input)}]\n${c.output.slice(0, 4000)}`).join('\n\n')
      const runId = this.record(campaign, {
        ...base,
        model: reply.model,
        status: reply.refused ? 'refused' : error ? 'failed' : 'ok',
        usage: reply.usage,
        cost,
        durationMs: Date.now() - started,
        reply: lookedUp ? `${reply.text}\n\n--- What it looked up on the map (${reply.toolCalls.length} calls) ---\n\n${lookedUp}` : reply.text,
        summary: value === undefined ? '' : summaryOf(value),
        error
      })
      if (value === undefined) return { ok: false, message: `${error} It cost about ${formatCost(cost)}. The full exchange is in the AI Decision History.` }
      return { ok: true, value, runId, cost }
    } catch (e) {
      const error = this.access.describeError(e, settings.model)
      this.record(campaign, { ...base, model: settings.model, status: 'failed', usage: NO_USAGE, cost: 0, durationMs: Date.now() - started, reply: '', summary: '', error })
      return { ok: false, message: error }
    }
  }

  private propose(campaign: CampaignSummary, runId: number, job: AiJob, items: { change: ProposalChange; summary: string; reason: string; problem?: string }[], now: Date): void {
    this.campaigns.withDb(campaign.id, (db) => {
      const add = db.prepare("INSERT INTO proposal (run_id, cycle, at, job, change, summary, reason, problem, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')")
      for (const p of items) add.run(runId, campaign.cycle, now.toISOString(), job, JSON.stringify(p.change), p.summary, p.reason, p.problem ?? '')
    })
  }

  // The team the user is working as, by name, and its mission's own clock (decision B22).
  private teamName(campaignId: string, now: Date): string | undefined {
    const team = this.missions.workingTeamOf(campaignId)
    const record = team === undefined ? undefined : this.world.state(campaignId, now)?.team.find((t) => t.id === team)
    return record ? nameOf('team', record.values) : undefined
  }

  // The game master's rule texts: the author's, and the campaign plan's own directions for this campaign.
  private gmRules(campaign: CampaignSummary, when: RuleContext | undefined): string[] {
    return ruleTexts(campaign.profileId, 'gameMaster', when, [...RULES, ...planRules(this.plan(campaign.id))])
  }

  // The campaign's plan, when it has one.
  private plan(campaignId: string): CampaignPlan | undefined {
    const view = this.missions.plan(campaignId)
    return view?.progress ? view.plan : undefined
  }

  // The campaign plan as the game master's jobs see it: the whole of it and where it stands. Undefined without one.
  // The chain's hold on the objective over a job's proposals (chain.ts): never ended between missions, and moved only
  // once a chain, between missions, after the team was detected near it. Nothing while no chain runs.
  // `free`: the enemy moves first after a release, and the objective with it (shared/otherSide.ts).
  private guardObjective<T extends CheckedProposal>(campaignId: string, state: WorldState, checked: T[], night: boolean, free = false): T[] {
    if (!this.missions.chain(campaignId)) return checked
    const objective = runningObjective(this.missions.objectiveSetting(campaignId), state)
    const moves = free ? { movedBefore: false, detectedNear: true, underWay: false } : this.missions.objectiveMoves(campaignId)
    const spared = sparesObjective(checked, objective)
    return moves ? holdsObjectiveMove(spared, objective, objective ? objectiveTarget(objective, state) : undefined, moves, night) : spared
  }

  // The campaign objective for the game master's world turn, while the chain runs: only when its target lies on one of
  // the turn's maps or has no place yet (the game master gives it one). Never for the enemy commander.
  private gmObjective(campaign: CampaignSummary, maps: readonly string[], night: boolean): (NonNullable<ReturnType<typeof gmObjectiveView>> & { mayMoveNow?: boolean }) | undefined {
    const state = this.world.state(campaign.id)
    const setting = this.missions.objectiveSetting(campaign.id)
    if (!state || !runningObjective(setting, state)) return undefined
    const view = gmObjectiveView(setting, state, getGuidance(campaign.profileId))
    const map = String((view && 'map' in view ? view.map : '') ?? '').toLowerCase()
    if (!view || (map && !maps.some((m) => m.toLowerCase() === map))) return undefined
    // Whether the enemy may move it this turn (chain.ts holdsObjectiveMove): never before it has a place.
    const moves = this.missions.objectiveMoves(campaign.id)
    return 'grid' in view && view.grid ? { ...view, mayMoveNow: moves !== undefined && mayMoveObjective(moves, night) } : view
  }

  private gmPlan(campaign: CampaignSummary): ReturnType<typeof gmPlanView> {
    const view = this.missions.plan(campaign.id)
    const guidance = getGuidance(campaign.profileId)
    return view?.progress ? gmPlanView(view.plan, view.progress, (t) => choiceLabel(guidance.missionTypes, t)) : undefined
  }

  private clock(campaignId: string, campaign: CampaignSummary): string {
    return this.missions.view(campaignId)?.time ?? campaign.gameTime
  }

  // The working team's mission, when it is a day after the first whose night the enemy has not yet acted on.
  private nightDue(campaignId: string): Mission | undefined {
    const mission = this.missions.view(campaignId)?.mission
    return mission && mission.status === 'draft' && dayOf(mission) > 1 && !mission.nightWorked ? mission : undefined
  }

  private worldInput(campaign: CampaignSummary, hours: number, now: Date): WorldInput {
    const { state, theater } = this.scoped(campaign.id, this.missions.view(campaign.id)?.mission.map, now)
    const when = this.worldWhen(campaign.id, campaign, this.clock(campaign.id, campaign), this.missions.view(campaign.id)?.mission.map)
    const habits = this.missions.habitsFor(campaign.id, when.maps)
    return {
      campaign: { name: campaign.name, cycle: campaign.cycle, gameTime: this.clock(campaign.id, campaign), blufor: getProfile(campaign.profileId).label, enemy: getAggressor(campaign.aggressorId).label, ...(theater ? { theater } : {}), ...(this.missions.view(campaign.id)?.endDate ? { campaignEndsOn: this.missions.view(campaign.id)!.endDate } : {}) },
      hours,
      assets: this.assetsAt(campaign, when),
      state,
      profileId: campaign.profileId,
      ...(joinedMapsView(campaign.maps) ? { joinedMaps: joinedMapsView(campaign.maps) } : {}),
      story: gmStoryOf(this.story.all(campaign.id)),
      ...(this.setting(campaign.id, ENEMY_ORDERS_KEY) ? { enemyOrders: this.setting(campaign.id, ENEMY_ORDERS_KEY) } : {}),
      rules: { gameMaster: this.gmRules(campaign, when), bluforToc: ruleTexts(campaign.profileId, 'bluforToc', when), opforCommander: ruleTexts(campaign.profileId, 'opforCommander', when) },
      // Each role's ideas go to one job here: the game master's to advanceWorld, the TOC's to findOpportunities.
      teamHabits: habits,
      remains: this.missions.fallenFor(campaign.id, when.maps, now),
      ideas: { gameMaster: ideaTexts(campaign.profileId, 'gameMaster', { job: 'advanceWorld', when }), bluforToc: ideaTexts(campaign.profileId, 'bluforToc', { job: 'findOpportunities', when }), opforCommander: ideaTexts(campaign.profileId, 'opforCommander', { job: 'opforTurn', when }) }
    }
  }

  // Between missions. First the enemy commander, shown only the enemy's own forces and beliefs, says what its
  // forces will do. Then the game master, shown everything, proposes what actually changes in the time that has
  // passed. Every change waits for approval.
  async advanceWorld(campaignId: string, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    const blocked = this.blocked(campaignId)
    if (blocked) return fail(blocked)
    const waiting = this.inTheWay(campaignId).filter((p) => p.job === 'advanceWorld').length
    if (waiting > 0) return fail(`Decide the ${waiting} world changes already waiting before advancing again.`)

    const advancedKey = this.advancedKey(campaignId, this.missions.view(campaignId)?.mission.map)
    const last = this.setting(campaignId, advancedKey)
    // A team's night in the field is its own turn: the hours of that night, around where the team is, whether or
    // not the campaign's clock moved (another team may be further on). Otherwise the first advance covers a day
    // and later ones the game time since the last.
    const night = this.nightDue(campaignId)
    const hours = night ? (night.nightHours ?? RON_HOURS) : last === undefined ? 24 : hoursBetween(last, campaign.gameTime)
    // The enemy moves first after a release (shared/otherSide.ts): with this turn's other work, or, when no game time has
    // passed since the last, as a turn of nothing else, which the enemy commander has no part in.
    const first = !night && this.enemyFirst(campaignId, advancedKey)
    const only = first && hours === 0
    if (hours === 0 && !first) return fail('No game time has passed since the world was last advanced. Close a cycle first.')
    const mapName = this.missions.view(campaignId)!.mission.map
    if (!this.maps.get(mapName)) return fail(`The AI places things from map data, and ${mapName} is not in the Map Library yet. Import its Map Index first.`)

    this.running.add(campaignId)
    try {
      const input = this.worldInput(campaign, only ? ENEMY_FIRST_HOURS : hours, now)
      // Only the game master is told where the team was; the enemy commander works from what the enemy knows.
      // Call-outs the players left to another unit leave their mark on the world in a full turn, never a night's.
      // Only those on this turn's maps: another theater's wait for its own turn.
      const turnMaps = this.worldWhen(campaignId, campaign, this.clock(campaignId, campaign), mapName).maps ?? campaign.maps
      const elsewhere = night || only ? [] : this.briefing.get(campaignId).missions.filter((m) => m.callOut?.handledElsewhere === 'pending' && (!m.map || turnMaps.some((x) => x.toLowerCase() === m.map!.toLowerCase())))
      const guidance = getGuidance(campaign.profileId)
      const handled = elsewhere.map((m) => ({ kind: choiceLabel(guidance.missionTypes, m.missionType), ...(m.map ? { map: m.map } : {}), ...(m.grid ? { grid: m.grid } : {}), target: m.target, whatTheTocKnew: m.summary, cameIn: m.createdAt }))
      const gmPlan = this.gmPlan(campaign)
      const mine = this.gmObjective(campaign, turnMaps, night !== undefined)
      const gmObjective = mine && first && 'grid' in mine && mine.grid ? { ...mine, mayMoveNow: true } : mine
      const forGameMaster = { ...(first ? { enemyFirst: { only } } : {}), ...(night ? { ...input, night: { day: dayOf(night) - 1, around: night.instructions.filter((i) => isObjective(taskType(i)) && i.grid).map((i) => i.grid) } } : { ...input, ...(handled.length > 0 ? { callOutsHandledElsewhere: handled } : {}) }), ...(gmPlan ? { gmPlan } : {}), ...(gmObjective ? { gmObjective } : {}) }
      // A turn already decided for these very hours, when the world could not be advanced after it, is taken as it is.
      const turnFor = [advancedKey, last ?? '', campaign.gameTime, night?.cycle ?? '', input.enemyOrders ?? ''].join('|')
      const decided: OpforReply | undefined = only ? { assessment: '', intents: [] } : this.keptEnemyTurn(campaignId, turnFor)
      const turn = decided ? { ok: true as const, value: decided, cost: 0 } : await this.ask(campaign, opforTurnRequest({ ...input, opforStory: opforStoryOf(this.story.all(campaignId)) }), readOpforTurn, (v) => v.assessment, now)
      if (!turn.ok) return fail(turn.message)
      if (!only) {
        this.campaigns.withDb(campaignId, (db) => db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(ENEMY_TURN_KEY, JSON.stringify({ for: turnFor, value: turn.value })))
        // The commander's own account of this turn is kept as its memory. It was written from what the enemy knows.
        const kept = { view: 'opfor' as const, cycle: campaign.cycle, gameTime: campaign.gameTime, createdAt: now.toISOString() }
        const orders = turn.value.intents.map((i) => `- ${i.description}`).join('\n')
        this.story.put(campaignId, [
          { ...kept, kind: 'turn', title: `The enemy’s turn after cycle ${campaign.cycle}`, text: `${turn.value.assessment.trim()}${orders ? `\n\n${orders}` : ''}`.slice(0, 6000) },
          ...(turn.value.standingPlan?.trim() ? [{ ...kept, kind: 'plan' as const, title: 'The enemy commander’s standing plan', text: turn.value.standingPlan.trim().slice(0, 6000) }] : [])
        ])
      }
      const advance = await this.ask(campaign, advanceWorldRequest(forGameMaster, turn.value), readEvaluation, (v) => v.summary, now, input.joinedMaps ? this.joinedLookups(campaign, mapName) : this.mapLookups(mapName))
      if (!advance.ok) return fail(`The enemy's turn was decided, but the world could not be advanced: ${advance.message}`)

      const data = this.world.data(campaignId, now)!
      // A strike from the air (strikes.ts): one a turn, never on a night's turn or a site a mission in play is built on.
      const inPlay = new Set(this.missions.operations(campaignId).filter((o) => o.mission.status !== 'closed').flatMap((o) => o.mission.instructions.flatMap((i) => (i.entity === null ? [] : [i.entity]))))
      // And never the campaign objective's end: the team finishes it (chain.ts).
      // It moves at most once a chain, between missions, and only after the team was detected near it.
      // Nor does the enemy learn that a landing was a feint (landings.ts).
      const held = guardFeints(this.guardObjective(campaignId, data.state, strikeLimits(campaign.profileId, advance.value.changes.map((proposed) => checkProposal(proposed, data, campaign, mapName, [], hours)), data.state, { night: night !== undefined, inPlay }), night !== undefined, first), data.state, input.teamHabits?.falseLandings !== undefined)
      const checked = first ? guardEnemyFirst(held, data.state, only) : held
      this.propose(campaign, advance.runId, 'advanceWorld', checked, now)
      this.campaigns.withDb(campaignId, (db) =>
        db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(advancedKey, campaign.gameTime)
      )
      this.campaigns.withDb(campaignId, (db) => db.prepare('DELETE FROM setting WHERE key = ?').run(ENEMY_TURN_KEY))
      if (night) this.missions.markNightWorked(campaignId, now)
      if (first) this.enemyMovedFirst(campaignId, advancedKey)
      // Handed to the game master once: what it proposed is what came of them.
      for (const m of elsewhere) this.briefing.updateMission(campaignId, m.id, { status: m.status, response: m.response, callOut: { handledElsewhere: 'done' }, updatedAt: now.toISOString() })
      const cost = turn.cost + advance.cost
      if (only) {
        this.world.note(campaignId, `The enemy moved first after the campaign was reopened: the AI proposed ${checked.length} moves (about ${formatCost(cost)}).`, { actor: 'llm' }, now)
        return this.done(campaignId, checked.length === 0 ? `The AI found nothing of the enemy that could move (about ${formatCost(cost)}).` : `The AI proposed ${checked.length} moves for the enemy (about ${formatCost(cost)}). They are waiting below.`)
      }
      this.world.note(campaignId, `The AI advanced the world by ${hours} hours: the enemy set ${turn.value.intents.length} intentions and ${checked.length} changes were proposed (about ${formatCost(cost)}).`, { actor: 'llm' }, now)
      return this.done(campaignId, checked.length === 0 ? `The AI found nothing that changes in ${hours} hours (about ${formatCost(cost)}).` : `The AI proposed ${checked.length} changes for the ${hours} hours that passed (about ${formatCost(cost)}). They are waiting below.`)
    } finally {
      this.running.delete(campaignId)
    }
  }

  // Proposes the intel reports and the leads or taskings the players' sources would now produce. Each one waits
  // for approval before it appears on the briefing officer's screens.
  async findOpportunities(campaignId: string, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    const blocked = this.blocked(campaignId)
    if (blocked) return fail(blocked)
    const waiting = this.inTheWay(campaignId).filter((p) => p.job === 'findOpportunities').length
    if (waiting > 0) return fail(`Decide the ${waiting} reports and leads already waiting before asking for more.`)

    const { briefer } = getProfile(campaign.profileId)
    const guidance = getGuidance(campaign.profileId)
    // Leads no longer the next step toward the objective are withdrawn first (chain.ts passedLeads).
    this.missions.fileYieldReports(campaignId, now)
    this.missions.withdrawPassed(campaignId, now)
    const have = this.briefing.get(campaignId)
    // Each team has its own room for a lead or tasking, and is kept clear of where the others are working.
    const team = this.missions.workingTeamOf(campaignId)
    const state = this.world.state(campaignId, now)!
    const nameOfTeam = (id: number) => { const t = state.team.find((x) => x.id === id); return t ? nameOf('team', t.values) : `team ${id}` }
    // Leads are judged at the first cycle of the team's mission in hand, as the team will see them (see isStale).
    const leadCycle = this.missions.leadCycle(campaignId)
    const chain = this.missions.chain(campaignId)
    // While the chain runs its limit is the whole campaign's: every team's leads count (the user, 18 December 2026).
    const mine = have.missions.filter((m) => isLiveItem(m, leadCycle) && (chain !== undefined || forTeam(m, team)))
    const mapName = this.missions.view(campaignId)!.mission.map
    // The limit is the team's over every map (the chain's, the whole campaign's), with no extra room for a team whose
    // leads all lie on other maps (the user, 20 December 2026): its next mission goes to the map they are on.
    const limit = chain ? chain.limit : guidance.rules.maxActive
    const room = Math.max(0, limit - mine.length)
    // The chain's leads may all be with other teams: the staff could offer this one nothing, so they are not asked (and
    // paid for), and no mission is planned to no lead. A patrol needs none.
    if (room === 0 && !mine.some((m) => forTeam(m, team))) {
      const holders = [...new Set(mine.map((m) => nameOfTeam(m.team!)))].join(' and ')
      return fail(`${holders} ${holders.includes(' and ') ? 'have' : 'has'} the ${limit === 1 ? `one ${briefer.item}` : `${limit} ${briefer.itemPlural}`} the campaign allows at a time, so there is none for this team until ${limit === 1 ? 'that mission is' : 'one of those missions is'} over. In the S-3 Shop, choose ${BUTTONS.patrol} to go out without one.`)
    }
    if (room === 0 && !mine.some((m) => forTeam(m, team) && onMap(m, mapName))) {
      return fail(`The ${chain ? 'campaign' : 'team'} already has its ${limit === 1 ? briefer.item : `${limit} ${briefer.itemPlural}`}, on another map. Choose that map for the next mission in the S-3 Shop.`)
    }
    const tasked = have.missions.filter((m) => isLiveItem(m, leadCycle) && m.team !== undefined && m.team !== team)
    const out = this.missions.otherTeams(campaignId)
    const otherTeams = [...new Set([...tasked.map((m) => m.team!), ...out.map((m) => m.team)])].map((id) => ({
      team: nameOfTeam(id),
      target: tasked.find((m) => m.team === id)?.target,
      grids: [...tasked.filter((m) => m.team === id && m.grid).map((m) => m.grid!), ...(out.find((m) => m.team === id)?.grids ?? [])]
    }))
    const otherGrids = otherTeams.flatMap((t) => t.grids)

    this.running.add(campaignId)
    try {
      const unfinished = this.missions.lastUnfinished(campaignId)
      // A call-out is never replaced by a lead.
      // A chain lead (one with a stage) is every team's, so the staff see and may replace one another team selected.
      const theirs = have.missions.filter((m) => isOrdinary(m) && (m.stage !== undefined || forTeam(m, team)))
      // No live lead or tasking on this map: the mission about to be planned would have nothing to work to.
      const nothingToWorkTo = room > 0 && !mine.some((m) => onMap(m, mapName))
      // Leads: the team chooses its own next mission, so it should have a few to choose from on this map (minOnOffer),
      // unless it has already selected one.
      const here = mine.filter((m) => onMap(m, mapName))
      const short = briefer.flow === 'leads' && !here.some((m) => m.status === 'accepted') ? (guidance.rules.minOnOffer ?? 0) - here.filter((m) => m.status === 'open').length : 0
      const wantChoice = short > 0 && room > 0 ? { live: here.filter((m) => m.status === 'open').length, wanted: Math.min(short, room) } : undefined
      // The campaign plan's step due now, or the last left unfinished: never the steps to come.
      const planView = this.missions.plan(campaignId)
      const staffPlan = staffPlanView(planView?.progress, (t) => choiceLabel(guidance.missionTypes, t))
      const input = this.worldInput(campaign, 0, now)
      // The chain's stage: only its ways the enemy can be given now are offered, besides the types outside the chain and
      // the plan's step, whose lead is never set aside for its stage (a plan must not stall the chain).
      const offerable = chain ? offerableWays(guidance, chain.ways, input.assets) : []
      const planTypes = [planView?.progress?.due?.missionType, planView?.progress?.notFinished?.missionType].filter((t): t is string => t !== undefined)
      const chainInput = chain
        ? { view: staffChainView(guidance, chain, this.missions.playerObjective(campaignId) ?? '', new Set(newestReports(have.reports).map((r) => r.id))), ways: offerable, keep: [...(guidance.chain?.outside ?? []), ...planTypes] }
        : undefined
      const request = findOpportunitiesRequest({ ...input, ...(input.remains ? { fallen: input.remains.said, propaganda: propagandaMaps(input.remains.truth) } : {}), ...(staffPlan ? { staffPlan } : {}), guidance, briefer, reports: have.reports, items: have.missions.filter((m) => m.stage !== undefined || forTeam(m, team)), ...(chainInput ? { chain: chainInput } : {}), struck: this.struck(campaignId, now), room, nothingToWorkTo, wantChoice, leadCycle, unfinished, team: team === undefined ? undefined : nameOfTeam(team), otherTeams, recent: this.missions.recentFor(campaignId), ...(campaign.maps.length > 1 ? { maps: campaign.maps, nextMissionMap: mapName } : {}) })
      const summaryOf = (v: OpportunitiesReply) => `${v.reports.length} reports and ${v.items.length} ${briefer.itemPlural} proposed.`
      let asked = await this.ask(campaign, request, readOpportunities, summaryOf, now)
      if (!asked.ok) return fail(asked.message)
      // The staff offered nothing to work to when the team has nothing, or too few leads to choose from: asked once
      // more, saying so. If that fails, or does no better, the first answer stands.
      // A lead that replaces an open one adds nothing to the choice.
      // Each lead's target kind (recipes.ts): one of its type's the enemy can be given now, read leniently, and one the map
      // near its grid allows. A lead that fails is set aside, so it adds nothing to the choice either.
      // While the chain runs a lead must be of its stage (save a type outside the chain and the plan's step); one that
      // fits is stamped with the stage (`stage`).
      const stageOf = (i: OpportunitiesReply['items'][number], kind: string | undefined): { stage?: Stage; problem?: string } => {
        if (!chain || isOutsideChain(guidance, i.missionType)) return {}
        const fits = chain.ways.some((w) => w.missionType === i.missionType && (kind === undefined || w.targetKinds.includes(kind)))
        const planned = planStepOf(i, staffPlan) !== undefined
        const problem = planned ? undefined : stageProblem(guidance, chain, offerable, i.missionType, kind)
        // A plan step that is the objective's own finish is the finish, wherever the chain stands (chain.ts).
        const finish = planned && !fits && chain.objective.finish.missionType === i.missionType && (kind === undefined || kind === chain.objective.finish.targetKind)
        return { ...(fits ? { stage: chain.stage } : finish ? { stage: 'finish' as const } : {}), ...(problem ? { problem } : {}) }
      }
      const kindFor = (i: OpportunitiesReply['items'][number]): { targetKind?: string; stage?: Stage; problem?: string } => {
        const type = guidance.missionTypes.find((t) => t.id === i.missionType)
        if (!type?.targets) return stageOf(i, undefined)
        const offer = offerableTargets(type, input.assets)
        // Read against every kind of the type, so one the enemy cannot be given now is refused, never taken for another.
        const said = kindFrom(type.targets, offer, i.targetKind)
        const item = toItem(i, mapName, campaign.maps)
        const lookups = this.kindLookups(item.map ?? mapName, campaignId)
        const kind = said && assessedKind(said, type.targets, item.grid, lookups)
        if (!kind || !offer.some((k) => k.kind === kind)) return { problem: `A ${type.label} lead can be about only: ${offer.map((k) => targetKind(k.kind)?.label ?? k.kind).join('; ')}.` }
        const staged = stageOf(i, kind)
        if (staged.problem) return { targetKind: kind, problem: staged.problem }
        const problem = kindMapProblem(kind, item.grid, lookups)
        return { targetKind: kind, ...(staged.stage ? { stage: staged.stage } : {}), ...(problem ? { problem } : {}) }
      }
      const offeredHere = (v: OpportunitiesReply) => v.items.filter((i) => !replacedItem(i, theirs, leadCycle) && !kindFor(i).problem).slice(0, room).filter((i) => toItem(i, mapName, campaign.maps).map === undefined || toItem(i, mapName, campaign.maps).map === mapName).length
      // None that can be offered here counts as none: a lead set aside for its target kind leaves the team with nothing.
      // The staff are told which of their leads were set aside and why, so they do not offer them so again.
      const setAside = (v: OpportunitiesReply) => v.items.flatMap((i) => { const p = kindFor(i).problem; return p ? [`${i.target}: ${p}`] : [] })
      if (nothingToWorkTo && offeredHere(asked.value) === 0) {
        const again = await this.ask(campaign, askAgainForWork(request, setAside(asked.value)), readOpportunities, summaryOf, now)
        // An empty first answer gives way to the second; one with leads only to a second that offers more here.
        if (again.ok && (asked.value.items.length === 0 || offeredHere(again.value) > offeredHere(asked.value))) asked = again
      } else if (wantChoice && offeredHere(asked.value) < wantChoice.wanted) {
        const again = await this.ask(campaign, askAgainForChoice(request, setAside(asked.value)), readOpportunities, summaryOf, now)
        if (again.ok && offeredHere(again.value) > offeredHere(asked.value)) asked = again
      }

      // Each is tried against the briefing rules now, so the user sees which ones the app would refuse.
      const proposals = [
        ...asked.value.reports.map((r) => {
          const report = toReport(r, mapName, campaign.maps)
          const checked = prepareReport(report, campaign, now)
          return { change: { op: 'report' as const, report }, summary: `Intel report: ${r.subject}`, reason: r.reason, problem: 'problem' in checked ? checked.problem : undefined }
        }),
        ...(() => {
          // A lead that replaces an open one of the team's (once each) takes its place, so it needs no room of its own.
          const replacing = new Set<number>()
          let fresh = 0
          return asked.value.items.map((i) => {
            const old = replacedItem(i, theirs, leadCycle)
            const replaces = old && !replacing.has(old.id) ? old.id : undefined
            if (replaces !== undefined) replacing.add(replaces)
            // A lead set aside for its target kind takes no room from the rest.
            const index = replaces === undefined && !kindFor(i).problem ? fresh++ : -1
            return { i, index, replaces }
          })
        })().map(({ i, index, replaces }) => {
          // A step's lead keeps its step when a sharper one replaces it.
          const planStep = planStepOf(i, staffPlan) ?? (replaces !== undefined ? theirs.find((m) => m.id === replaces)?.planStep : undefined)
          const kind = kindFor(i)
          // The kind as the app read it (kindFor), never the words the staff gave.
          const { targetKind: _given, ...base } = toItem(i, mapName, campaign.maps, have.reports)
          const item = { ...base, ...(kind.targetKind ? { targetKind: kind.targetKind } : {}), ...(kind.stage ? { stage: kind.stage } : {}), ...(team !== undefined && !kind.stage ? { team } : {}), ...(planStep !== undefined ? { planStep } : {}) }
          const newBasis = newBasisOf(i, asked.value.reports)
          const checked = prepareMission(item, campaign, have.missions.filter((m) => m.id !== replaces), leadCycle, now, this.missions.fallenOn(campaignId), chain?.limit)
          const close = tooCloseToOtherTeams(item.grid, otherGrids, campaign.profileId, 'bluforToc', this.worldWhen(campaignId, campaign, this.clock(campaignId, campaign), item.map))
          const problem =
            'problem' in checked
              ? checked.problem
              : kind.problem
                ? kind.problem
                : index >= room
                ? `There is room for only ${room} more ${briefer.itemPlural}.`
                : close
                  ? `It is ${close.metres} m from where another team is working; teams are kept at least ${close.rule.enforce!.apart!.minMetres / 1000} km apart.`
                  : undefined
          return {
            change: { op: 'lead' as const, item, ...(newBasis.length > 0 ? { newBasis } : {}), ...(replaces !== undefined ? { replaces } : {}) },
            summary: `New ${briefer.item}: ${i.target}${replaces !== undefined ? ` (replaces #${replaces})` : ''}`,
            reason: i.reason,
            problem
          }
        })
      ]
      this.propose(campaign, asked.runId, 'findOpportunities', proposals, now)
      // Asked once for this mission's choice of leads: a short answer is not asked for again on every press.
      if (wantChoice) this.missions.markLeadsAsked(campaignId)
      return this.done(campaignId, proposals.length === 0 ? `The AI found nothing new to report (about ${formatCost(asked.cost)}).` : `The AI proposed ${asked.value.reports.length} reports and ${asked.value.items.length} ${briefer.itemPlural} (about ${formatCost(asked.cost)}). They are waiting below.`)
    } finally {
      this.running.delete(campaignId)
    }
  }

  // After a finished mission (closeCycle): the game master judges whether a call-out comes in for the team, an
  // emergency that replaces its next planned mission (the user's choice of 4 December 2026). Asked once per finished
  // mission, and only where one could come: the enemy fields what it needs, and for one near a base (the SEALs' mortar
  // hunt) a friendly base stands on a map. A "no" is remembered, so it is not paid for again.
  async callOut(campaignId: string, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    const guidance = getGuidance(campaign.profileId)
    const due = this.missions.callOutDue(campaignId)
    if (!guidance.callOut || !due) return this.done(campaignId)
    const callOut = guidance.callOut
    const type = guidance.missionTypes.find((t) => t.id === callOut.missionType)
    const assets = this.campaigns.assets(campaignId) ?? []
    const history = this.missions.historyFor(campaignId)
    const forbidden = forbiddenSystems(campaign.profileId, history)
    const fielded = (system: string) => !forbidden.includes(system) && (assets.length === 0 || assets.some((f) => !f.unusedSystems.includes(system)))
    const state = this.world.state(campaignId, now)!
    const bases = campaign.maps.flatMap((map) => baseZones(state, map, campaign.maps.length).map((b) => ({ ...b, map })))
    const maps = callOut.nearBase ? [...new Set(bases.map((b) => b.map))] : campaign.maps
    // MACV-SOG: a Bright Light may be for the remains of the unit's fallen, while the team says any lie in the field.
    const fallen = callOut.recoveryType ? this.missions.fallenFor(campaignId, maps, now) : undefined
    const forRemains = (fallen?.said.length ?? 0) > 0
    const aircrew = (type?.needsSystems ?? []).length === 0 || type!.needsSystems!.some(fielded)
    if (!aircrew && !forRemains) {
      this.missions.markCallOutAsked(campaignId, due.key)
      return this.done(campaignId)
    }
    if (maps.length === 0) {
      this.missions.markCallOutAsked(campaignId, due.key)
      return this.done(campaignId)
    }
    const blocked = this.blocked(campaignId)
    if (blocked) return fail(blocked)
    const team = this.missions.workingTeamOf(campaignId)
    this.running.add(campaignId)
    try {
      const time = this.clock(campaignId, campaign)
      const request = callOutRequest({
        campaign: { name: campaign.name, cycle: campaign.cycle, gameTime: time, blufor: getProfile(campaign.profileId).label, enemy: getAggressor(campaign.aggressorId).label },
        guidance,
        team: this.teamName(campaignId, now),
        maps,
        campaignMaps: campaign.maps,
        bases: bases.filter((b) => maps.includes(b.map)),
        missionsSinceLastCallOut: due.since,
        justFinished: { map: due.mission.map, title: due.mission.title },
        state,
        rules: this.gmRules(campaign, ruleContext(time, maps)),
        story: gmStoryOf(this.story.all(campaignId)),
        ...(forRemains ? { fallen: { ...fallen!, ...(!aircrew ? { recoveryOnly: true } : {}) } } : {}),
        ...(this.setting(campaignId, CALL_OUT_TEST_KEY) === 'always' ? { forTesting: true } : {})
      })
      const asked = await this.ask(campaign, request, readCallOut, (v) => (v.comes ? `A call-out: ${v.target}.` : 'No call-out.'), now)
      if (!asked.ok) return fail(asked.message)
      this.missions.markCallOutAsked(campaignId, due.key)
      if (!asked.value.comes) return this.done(campaignId, `No call-out this time (about ${formatCost(asked.cost)}).`)
      // With nothing a downed aircrew's Bright Light needs, it can only be for the remains.
      const item = toCallOut(aircrew ? asked.value : { ...asked.value, recovery: true }, guidance, team)
      const checked = prepareCallOut(item, campaign, this.briefing.get(campaignId).missions, now, this.missions.fallenOn(campaignId))
      this.propose(campaign, asked.runId, 'callOut', [{ change: { op: 'lead', item }, summary: `Call-out: ${item.target}`, reason: asked.value.reason, problem: 'problem' in checked ? checked.problem : undefined }], now)
      return this.done(campaignId, `A call-out came in (about ${formatCost(asked.cost)}).`)
    } finally {
      this.running.delete(campaignId)
    }
  }

  // During a night out (remainOvernight): the briefing officer's staff judge whether the team in the field is given a
  // follow-on for its next day (the user's choices of 8 December 2026). The campaign plan's step due tonight must be
  // given; otherwise one now and then. Asked once a night: a "no" is remembered, so it is not paid for again.
  async followOn(campaignId: string, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    const guidance = getGuidance(campaign.profileId)
    const due = this.missions.followOnDue(campaignId)
    if (!guidance.followOn || !due) return this.done(campaignId)
    const fallen = this.missions.fallenFor(campaignId, [due.mission.map], now).said
    const struck = this.struck(campaignId, now)
    const offered = missionTypesFor(guidance, this.assetsAt(campaign, this.worldWhen(campaignId, campaign, this.clock(campaignId, campaign), due.mission.map)), fallen.map((f) => f.map)).filter((t) => struck || !onlyOnAStrike(t))
    if (offered.length === 0) {
      this.missions.markFollowOnAsked(campaignId, now)
      return this.done(campaignId)
    }
    const blocked = this.blocked(campaignId)
    if (blocked) return fail(blocked)
    const { mission, step } = due
    const have = this.briefing.get(campaignId)
    const shown = shownReports(have.reports, mission.map)
    const time = this.clock(campaignId, campaign)
    this.running.add(campaignId)
    try {
      const request = followOnRequest({
        campaign: { name: campaign.name, gameTime: time },
        profile: getProfile(campaign.profileId),
        guidance,
        mission,
        state: this.scoped(campaignId, mission.map, now).state,
        reports: shown,
        items: have.missions.filter((m) => forTeam(m, mission.team) && onMap(m, mission.map)),
        offered,
        assets: this.campaigns.assets(campaignId),
        ...(due.soFar ? { yesterday: due.soFar } : {}),
        nights: due.nights,
        given: due.given,
        ...(step ? { step } : {}),
        rules: ruleTexts(campaign.profileId, 'bluforToc', ruleContext(time, [mission.map])),
        ideas: ideaTexts(campaign.profileId, 'bluforToc', { job: 'followOn', when: ruleContext(time, [mission.map]) }),
        ...(fallen.length > 0 ? { fallen } : {})
      })
      const asked = await this.ask(campaign, request, readFollowOn, (v) => (v.give ? `A follow-on: ${v.target}.` : 'No follow-on.'), now)
      if (!asked.ok) return fail(asked.message)
      this.missions.markFollowOnAsked(campaignId, now)
      // The plan's step is given as it stands when the staff would not give it.
      const answer = asked.value.give ? asked.value : step ? stepAsFollowOn(step) : undefined
      if (!answer) return this.done(campaignId, `No follow-on tonight (about ${formatCost(asked.cost)}).`)
      // A plan step keeps its own type, and its own grid when it has one: the game master chose it, so it is not
      // measured. Any other grid is measured from the team's tasks (or its own tasking's grid).
      const anchors = have.missions.filter((m) => isOrdinary(m) && forTeam(m, mission.team) && onMap(m, mission.map) && (m.status === 'accepted' || isLiveItem(m, firstCycleOf(mission))) && m.grid).map((m) => m.grid!)
      // The type's target kinds the enemy can be given now (recipes.ts): what a follow-on of it may be about.
      const targetsOf = (missionType: string) => { const t = offered.find((x) => x.id === missionType); return t ? offerableTargets(t, this.campaigns.assets(campaignId)) : [] }
      // The kind as the app reads it (kindFrom), against every kind of the type; problemOf refuses one not offerable now.
      const withKind = <T extends { missionType: string; targetKind: string; grid: string }>(r: T): T => {
        const all = guidance.missionTypes.find((x) => x.id === r.missionType)?.targets ?? []
        const kind = kindFrom(all, targetsOf(r.missionType), r.targetKind)
        return { ...r, targetKind: kind ? assessedKind(kind, all, r.grid || undefined, this.kindLookups(mission.map, campaignId)) : r.targetKind }
      }
      // A plan step given as it stands is the game master's, and a step due must be given: its grid (or none) and the
      // map near it are not checked against its kind, as its grid is not measured from the team.
      const problemOf = (candidate: typeof item, asPlanned = false): string | undefined => {
        const far = candidate.grid && !step?.grid ? metresFromTheTeam(candidate.grid, mission, anchors) : undefined
        const checked = this.missions.giveFollowOn(campaignId, candidate, now, true)
        if (!checked.ok) return checked.message
        if (candidate.targetKind && !targetsOf(candidate.missionType).some((k) => k.kind === candidate.targetKind)) return 'That target kind cannot be given for that type of mission now.'
        const kind = candidate.targetKind && !asPlanned ? kindMapProblem(candidate.targetKind, candidate.grid || undefined, this.kindLookups(mission.map, campaignId)) : undefined
        if (kind) return kind
        return far !== undefined && far > guidance.followOn!.withinKm * 1000 ? `It is ${(far / 1000).toFixed(1)} km from the team's nearest task, more than the ${guidance.followOn!.withinKm} km a team in the field can be sent.` : undefined
      }
      const proposed = step && !asked.value.give ? answer : { ...answer, missionType: step?.missionType ?? answer.missionType, grid: step?.grid ?? answer.grid }
      let item = toFollowOn(withKind(proposed), mission, shown, step)
      let problem = problemOf(item, step !== undefined && !asked.value.give)
      let reason = asked.value.reason
      // A plan step due tonight must be given: when the staff's own version of it cannot be, the step goes as it stands.
      if (problem && step && asked.value.give) {
        const asPlanned = toFollowOn(withKind(stepAsFollowOn(step)), mission, shown, step)
        const plannedProblem = problemOf(asPlanned, true)
        if (!plannedProblem) {
          reason = `The campaign plan's step, as it stands (the staff's version could not be given: ${problem})`.slice(0, 500)
          item = asPlanned
          problem = undefined
        }
      }
      this.propose(campaign, asked.runId, 'followOn', [{ change: { op: 'lead', item }, summary: `Follow-on: ${item.target}`, reason, problem }], now)
      return this.done(campaignId, `The team in the field was given a follow-on (about ${formatCost(asked.cost)}).`)
    } finally {
      this.running.delete(campaignId)
    }
  }

  // Whether anything has been struck: by the game master between missions, or by a strike the team called in, hit or not.
  private struck(campaignId: string, now: Date): boolean {
    return anyStruck(this.world.state(campaignId, now)!) || this.missions.strikesCalled(campaignId).length > 0
  }

  // Whether a follow-on is ready for the team to hear of: a task placed for it, or one played with nothing placed (the
  // assessment of a strike the team called in, whose place is on the map already).
  private readyToGive(campaignId: string, item: MissionItem, mission: Mission): boolean {
    return placedFor(item.id, mission.instructions) || this.missions.playedWithNothing(this.campaigns.get(campaignId)!.profileId, item)
  }

  // The follow-on for the day in hand still waiting for its FRAGO: given, ready (readyToGive), and none written.
  private fragoDue(campaignId: string): { mission: Mission; item: MissionItem } | undefined {
    const mission = this.missions.view(campaignId)?.mission
    if (!mission || mission.status !== 'draft' || dayOf(mission) < 2) return undefined
    const item = followOnFor(this.briefing.get(campaignId).missions, mission)
    if (!item || !this.readyToGive(campaignId, item, mission) || mission.fragos?.some((f) => f.item === item.id)) return undefined
    return { mission, item }
  }

  // The FRAGO sent with a follow-on, in the briefing officer's voice, from the players' picture only.
  async writeFrago(campaignId: string, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    const blocked = this.blocked(campaignId)
    if (blocked) return fail(blocked)
    const mission = this.missions.view(campaignId)?.mission
    if (!mission) return fail('That campaign was not found.')
    const item = dayOf(mission) > 1 ? followOnFor(this.briefing.get(campaignId).missions, mission) : undefined
    if (!item) return fail('The team has no follow-on for this day.')
    if (!this.readyToGive(campaignId, item, mission)) return fail('No task has been placed for the follow-on yet, so there is nothing for the FRAGO to give.')
    const have = this.briefing.get(campaignId)
    const time = this.clock(campaignId, campaign)
    this.running.add(campaignId)
    try {
      const guidance = getGuidance(campaign.profileId)
      const request = writeFragoRequest({
        campaign: { name: campaign.name, cycle: mission.cycle, gameTime: time },
        profile: getProfile(campaign.profileId),
        guidance,
        mission,
        state: this.scoped(campaignId, mission.map, now).state,
        reports: have.reports,
        items: have.missions.filter((m) => forTeam(m, mission.team)),
        places: placesForAi(mission.map, this.maps.get(mission.map)?.places ?? [], { forPlayers: true }),
        rules: ruleTexts(campaign.profileId, 'bluforToc', ruleContext(time, [mission.map])),
        ideas: ideaTexts(campaign.profileId, 'bluforToc', { job: 'writeOpord', when: ruleContext(time, [mission.map]) }),
        followOn: item
      })
      const form = guidance.order.frago ?? guidance.order
      const asked = await this.ask(campaign, request, (text) => readBrief(text, now, form), (brief) => brief.sections.find((s) => s.heading.startsWith('2.'))?.body ?? brief.title, now)
      if (!asked.ok) return fail(asked.message)
      const kept = this.missions.keepFrago(campaignId, item.id, asked.value, now)
      if (!kept.ok) return fail(`The FRAGO was written but could not be kept: ${kept.message}`)
      return this.done(campaignId, `The FRAGO is written (about ${formatCost(asked.cost)}).`)
    } finally {
      this.running.delete(campaignId)
    }
  }

  // What the people supporting the team from outside it reported during one cycle.
  private enablerReports(campaignId: string, campaign: CampaignSummary, cycle: number): { source: string; grade: string; grid?: string; subject: string; body: string }[] {
    const guidance = getGuidance(campaign.profileId)
    return this.briefing
      .get(campaignId)
      .reports.filter((r) => r.cycle === cycle && guidance.enablers.includes(r.source))
      .map((r) => ({ source: guidance.intelSources.find((s) => s.id === r.source)?.label ?? r.source, grade: `${r.reliability}-${r.credibility}`, grid: r.grid, subject: r.subject, body: r.body }))
  }

  private limit(db: DatabaseSync): number | null {
    const row = db.prepare('SELECT value FROM setting WHERE key = ?').get(LIMIT_KEY) as { value: string } | undefined
    return row ? Number(row.value) : null
  }

  private notReady(): string | undefined {
    const settings = this.access.settings()
    if (!settings.enabled) return 'AI is switched off. Turn it on under Settings.'
    if (!this.access.key()) return 'No API key is saved. Add one under Settings.'
    return undefined
  }

  view(campaignId: string): AiView | undefined {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return undefined
    const notReady = this.notReady()
    const advancedKey = this.advancedKey(campaignId, this.missions.view(campaignId)?.mission.map)
    const autonomy = this.autonomy(campaignId)
    const state = this.world.state(campaignId)
    return this.campaigns.withDb(campaignId, (db) => {
      const runs = (db.prepare(`SELECT ${RUN_LINE} FROM ai_run ORDER BY id DESC`).all() as unknown as RunLineRow[]).map(toRunLine)
      const proposals = readProposals(db)
      const advancedTo = (db.prepare('SELECT value FROM setting WHERE key = ?').get(advancedKey) as { value: string } | undefined)?.value
      return {
        ready: notReady === undefined,
        notReady,
        // Nothing is due before the first mission: the world has only just been laid out.
        worldDue: (!campaign.ended && this.enemyFirst(campaignId, advancedKey)) || (campaign.cycle > 0 && (advancedTo === undefined || hoursBetween(advancedTo, campaign.gameTime) > 0)) || this.nightDue(campaignId) !== undefined,
        followOnDue: getGuidance(campaign.profileId).followOn !== undefined && this.missions.followOnDue(campaignId) !== undefined,
        fragoDue: this.fragoDue(campaignId) !== undefined,
        model: this.access.settings().model,
        runs,
        proposals,
        cycle: campaign.cycle,
        cycleCost: Math.round(runs.filter((r) => r.billedCycle === campaign.cycle).reduce((sum, r) => sum + r.cost, 0) * 10_000) / 10_000,
        cycleLimit: this.limit(db),
        autonomy,
        held: state ? proposals.filter((p) => p.status === 'pending' && !p.problem && isHeld(p, state, autonomy)).length : 0
      }
    })
  }

  // One run in full, with what was sent and what came back.
  run(campaignId: string, runId: unknown): AiRun | undefined {
    if (!Number.isInteger(runId) || !this.campaigns.get(campaignId)) return undefined
    const row = this.campaigns.withDb(campaignId, (db) => db.prepare('SELECT * FROM ai_run WHERE id = ?').get(runId as number)) as unknown as RunRow | undefined
    return row && { ...toRunLine(row), prompt: row.prompt, reply: row.reply }
  }

  private done(campaignId: string, message?: string): AiResult {
    const view = this.view(campaignId)
    return view ? { ok: true, ...view, ...(message ? { message } : {}) } : fail('That campaign was not found.')
  }

  setCycleLimit(campaignId: string, value: unknown): AiResult {
    const limit = cleanCycleLimit(value)
    if (limit === undefined) return fail('The limit must be an amount in dollars above zero, or empty for no limit.')
    if (!this.campaigns.get(campaignId)) return fail('That campaign was not found.')
    this.campaigns.withDb(campaignId, (db) => {
      if (limit === null) db.prepare('DELETE FROM setting WHERE key = ?').run(LIMIT_KEY)
      else db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(LIMIT_KEY, String(limit))
    })
    return this.done(campaignId)
  }

  // A run is filed under the cycle it is about and billed to the one the campaign is in: the results of a team's mission
  // are evaluated under that mission's cycle, which another team may have left behind.
  private record(campaign: CampaignSummary, run: Omit<AiRun, 'id' | 'billedCycle'>): number {
    const billed = this.campaigns.get(campaign.id)?.cycle ?? campaign.cycle
    return this.campaigns.withDb(campaign.id, (db) =>
      Number(
        db
          .prepare(
            `INSERT INTO ai_run (at, cycle, billed_cycle, job, model, effort, status, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost, duration_ms, prompt, reply, summary, error)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            run.at,
            run.cycle,
            billed,
            run.job,
            run.model,
            run.effort,
            run.status,
            run.usage.inputTokens,
            run.usage.outputTokens,
            run.usage.cacheReadTokens,
            run.usage.cacheWriteTokens,
            run.cost,
            run.durationMs,
            run.prompt,
            run.reply,
            run.summary,
            run.error
          ).lastInsertRowid
      )
    )
  }

  // Asks the model what the newest pasted results changed, and holds each proposed change for approval.
  async evaluateResults(campaignId: string, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    if (campaign.ended) return fail(ENDED_TEXT)
    const notReady = this.notReady()
    if (notReady) return fail(notReady)
    if (this.running.has(campaignId)) return fail('The AI is already working on this campaign. Wait for it to finish.')

    const latest = this.missions.latestResults(campaignId)
    if (!latest || latest.rows.length === 0) return fail('There are no pasted results to evaluate yet.')
    const over = this.overLimit(campaignId)
    if (over) return fail(over)
    const pending = this.inTheWay(campaignId).filter((p) => p.cycle === latest.mission.cycle).length
    if (pending > 0) return fail(`Decide the ${pending} proposals already waiting for this cycle before asking again.`)

    const data = this.world.data(campaignId, now)!
    const theaterView = this.scoped(campaignId, latest.mission.map, now)
    const settings = this.access.settings()
    const teamHabits = this.missions.habitsFor(campaignId, this.worldWhen(campaignId, campaign, latest.mission.time ?? campaign.gameTime, latest.mission.map).maps)
    const request = evaluateResultsRequest({
      campaign: { name: campaign.name, cycle: latest.mission.cycle, gameTime: latest.mission.time ?? campaign.gameTime, blufor: getProfile(campaign.profileId).label, enemy: getAggressor(campaign.aggressorId).label, ...(theaterView.theater ? { theater: theaterView.theater } : {}) },
      ...(joinedMapsView(campaign.maps) ? { joinedMaps: joinedMapsView(campaign.maps) } : {}),
      mission: latest.mission,
      results: latest.rows,
      enablerReports: this.enablerReports(campaignId, campaign, latest.mission.cycle),
      // The request holds the mission's own theater; the proposals are still checked against the whole world.
      state: theaterView.state,
      rules: this.gmRules(campaign, ruleContext(latest.mission.time ?? campaign.gameTime, [latest.mission.map])),
      ideas: ideaTexts(campaign.profileId, 'gameMaster', { job: 'evaluateResults', when: ruleContext(latest.mission.time ?? campaign.gameTime, [latest.mission.map]) }),
      teamHabits,
      recon: this.missions.reconFor(campaignId, latest.mission),
      story: gmStoryOf(this.story.all(campaignId))
    })
    const base = { at: now.toISOString(), cycle: latest.mission.cycle, job: request.job, effort: settings.effort, prompt: `${request.system}\n\n---\n\n${request.user}` }

    this.running.add(campaignId)
    const started = Date.now()
    try {
      const reply = await this.access.provider(settings).run({ apiKey: this.access.key()!, model: settings.model, effort: settings.effort, request })
      const cost = estimateCost(reply.model, reply.usage)
      const evaluation = reply.problem ? undefined : readEvaluation(reply.text)
      const error = reply.problem ?? (evaluation ? '' : 'The answer was not in the form asked for, so nothing was taken from it.')
      const runId = this.record(campaign, {
        ...base,
        model: reply.model,
        status: reply.refused ? 'refused' : error ? 'failed' : 'ok',
        usage: reply.usage,
        cost,
        durationMs: Date.now() - started,
        reply: reply.text,
        summary: evaluation?.summary ?? '',
        error
      })
      if (!evaluation) return fail(`${error} It cost about ${formatCost(cost)}. The full exchange is in the AI Decision History.`)

      // Each proposal is tried against the world as it stands, without keeping the result, so the user sees now
      // which ones the app would refuse.
      // While the chain runs the evaluation, like the world turn, never ends the objective and moves it only as the
      // enemy may (chain.ts); once the chain is done it records what became of him freely.
      // Nor does the enemy learn that a landing was a feint (landings.ts).
      const checked = guardFeints(this.guardObjective(campaignId, data.state, evaluation.changes.map((proposed) => checkProposal(proposed, data, campaign, latest.mission.map, latest.rows.map((r) => r.id))), false), data.state, teamHabits.falseLandings !== undefined)
      this.campaigns.withDb(campaignId, (db) => {
        const add = db.prepare("INSERT INTO proposal (run_id, cycle, at, job, change, summary, reason, problem, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')")
        for (const p of checked) add.run(runId, latest.mission.cycle, now.toISOString(), request.job, JSON.stringify(p.change), p.summary, p.reason, p.problem ?? '')
      })
      this.world.note(campaignId, `The AI evaluated the results of cycle ${latest.mission.cycle} and proposed ${checked.length} changes (about ${formatCost(cost)}).`, { actor: 'llm' }, now)
      return this.done(campaignId, checked.length === 0 ? 'The AI found nothing to change.' : `The AI proposed ${checked.length} changes. They are waiting under Approvals.`)
    } catch (e) {
      const error = this.access.describeError(e, settings.model)
      this.record(campaign, { ...base, model: settings.model, status: 'failed', usage: NO_USAGE, cost: 0, durationMs: Date.now() - started, reply: '', summary: '', error })
      return fail(error)
    } finally {
      this.running.delete(campaignId)
    }
  }

  // Drafts the mission in hand from the user's guidance. The model decides what goes in and where, looking at the
  // map through read-only tools. The result replaces the draft's instructions; nothing is sent to the game until
  // the user writes the file themselves.
  async draftMission(campaignId: string, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    if (campaign.ended) return fail(ENDED_TEXT)
    const notReady = this.notReady()
    if (notReady) return fail(notReady)
    if (this.running.has(campaignId)) return fail('The AI is already working on this campaign. Wait for it to finish.')

    const mission = this.missions.view(campaignId)!.mission
    if (mission.status !== 'draft') return fail('The mission has already been issued. Take it back to a draft before asking for a new one.')
    const briefing = this.briefing.get(campaignId)
    // Judged at the mission's own first cycle, so a lead the plan is built to is still live when the team selects it.
    // Only the leads on this mission's map: another map's grid would put the plan on the wrong ground.
    const live = briefing.missions.filter((m) => isLiveItem(m, firstCycleOf(mission)) && forTeam(m, mission.team) && onMap(m, mission.map))
    // Leads: once the team has selected one, the mission is planned to that one alone; the others stay on offer.
    const selected = live.filter((m) => m.kind === 'leads' && m.status === 'accepted')
    // A call-out replaces the planned mission: the planner is given it alone. A patrol has no lead or tasking behind it.
    const callOut = callOutOf(briefing.missions, mission)
    const openItems = callOut ? [callOut] : isPatrol(mission) ? [] : selected.length > 0 ? selected : live
    // A follow-on given in the field for this day, while no task has been placed for it (a rerun never adds it twice).
    const followOn = dayOf(mission) > 1 ? followOnFor(briefing.missions, mission) : undefined
    const followOnAbout = followOn?.planStep !== undefined ? this.plan(campaignId)?.steps.find((s) => s.id === followOn.planStep)?.about : undefined
    const followOnToday = followOn && !placedFor(followOn.id, mission.instructions) ? { item: followOn, ...(followOnAbout ? { about: followOnAbout } : {}) } : undefined
    const map = this.maps.get(mission.map)
    if (!map) return fail(`The AI places things from map data, and ${mission.map} is not in the Map Library yet. Import its Map Index first.`)
    const over = this.overLimit(campaignId)
    if (over) return fail(over)

    const assets = this.campaigns.assets(campaignId)!
    const state = this.world.state(campaignId, now)!
    const history = this.missions.historyFor(campaignId)
    const settings = this.access.settings()
    // The campaign objective's man, when the mission is built to finishing him: the HVT the plan places for him keeps
    // his name and his one face (cast.ts).
    const objective = runningObjective(this.missions.objectiveSetting(campaignId), state)
    const theMan = objective && objective.entity !== null ? find(state, 'entity', objective.entity) : undefined
    const objectiveMan = theMan && theMan.values.kind === 'character' && openItems.length === 1 && openItems[0]!.stage === 'finish' && this.missions.objectiveGoneFrom(campaignId, openItems).length === 0 ? { id: theMan.id, name: String(theMan.values.name ?? '') } : undefined
    const input: DraftInput = {
      campaign: { name: campaign.name, cycle: mission.cycle, gameTime: this.clock(campaignId, campaign), blufor: getProfile(campaign.profileId).label, enemy: getAggressor(campaign.aggressorId).label },
      team: this.teamName(campaignId, now),
      campaignMaps: campaign.maps,
      mission,
      assets,
      state,
      worldSize: map.worldSize,
      profileId: campaign.profileId,
      rules: this.gmRules(campaign, ruleContext(this.clock(campaignId, campaign), [mission.map])),
      ideas: ideaTexts(campaign.profileId, 'gameMaster', { job: 'draftMission', standAlone: campaign.kind === 'single', when: ruleContext(this.clock(campaignId, campaign), [mission.map]) }),
      items: openItems,
      ...(this.missions.objectiveGoneFrom(campaignId, openItems).length > 0 ? { goneFrom: this.missions.objectiveGoneFrom(campaignId, openItems) } : {}),
      ...planStepsOf(openItems, this.plan(campaignId)),
      ...(followOnToday ? { followOnToday } : {}),
      ...(campaign.kind !== 'single' ? { fallen: this.missions.fallenFor(campaignId, [mission.map], now) } : {}),
      ...(this.plan(campaignId) && Object.keys(this.plan(campaignId)!.settings).length > 0 ? { campaignSettings: this.plan(campaignId)!.settings } : {}),
      reports: briefing.reports,
      history,
      recent: this.missions.recentFor(campaignId),
      sites: this.missions.sitesFor(campaignId),
      cast: this.missions.castFor(campaignId),
      random: Math.random,
      story: gmStoryOf(this.story.all(campaignId)),
      standAlone: campaign.kind === 'single'
    }
    const request = draftMissionRequest(input)
    const lookups: MapLookups = {
      squares: () => this.mapTools.squares(mission.map),
      probe: (pos) => this.mapTools.probe(mission.map, pos),
      flatSites: (pos, within, minRadius) => this.mapTools.flatSites(mission.map, pos, within, minRadius),
      route: (from, to, mode) => this.mapTools.route(mission.map, from, to, mode),
      fields: (pos, within) => this.mapTools.fields(mission.map, pos, within),
      offRoad: (pos, metres, radius, gap) => this.mapTools.offRoad(mission.map, pos, metres, radius, gap),
      clearSpot: (pos, radius, gap, avoid, awayBy, flatOnly, ring) => this.mapTools.clearSpot(mission.map, pos, radius, gap, avoid, awayBy, flatOnly, ring),
      places: () => placesForAi(mission.map, map.places)
    }
    // The run is filed under the campaign's current cycle, which is the one whose spending it counts against.
    const base = { at: now.toISOString(), cycle: campaign.cycle, job: request.job, effort: settings.effort, prompt: `${request.system}\n\n---\n\n${request.user}` }

    this.running.add(campaignId)
    this.planning.add(campaignId)
    const started = Date.now()
    try {
      // The plan is asked for once more, and only once (a second full planner call), when it misses what the mission is
      // built to: the call-out's target or the lead's (leadTarget.ts). The second plan is kept only when it misses less;
      // otherwise, or when it fails, the first stands. A plan that comes back empty is not asked again here: the
      // player's flow plans an empty one once more itself (runThrough.ts).
      let cost = 0
      let missed: string[] = []
      let asks = 0
      let secondKept = false
      let kept: { saved: Extract<MissionResult, { ok: true }>; drafted: Mission; dropped: string[]; toSave: Mission; missing: number } | undefined
      for (let attempt = 0; attempt < 2; attempt++) {
      asks = attempt + 1
      const ask = attempt === 0 ? request : draftMissionRequest({ ...input, missedTargets: missed })
      const asked = attempt === 0 ? base : { ...base, at: new Date().toISOString(), prompt: `${ask.system}\n\n---\n\n${ask.user}` }
      const reply = await this.access
        .provider(settings)
        .run({ apiKey: this.access.key()!, model: settings.model, effort: settings.effort, request: ask, runTool: (name, input) => runMapTool(lookups, name, input) })
        .catch((e: unknown) => {
          if (!kept) throw e
          this.record(campaign, { ...asked, model: settings.model, status: 'failed', usage: NO_USAGE, cost: 0, durationMs: Date.now() - started, reply: '', summary: '', error: this.access.describeError(e, settings.model) })
          return undefined
        })
      if (!reply) break
      const runCost = estimateCost(reply.model, reply.usage)
      cost += runCost
      const draft = reply.problem ? undefined : readDraft(reply.text)
      const error = reply.problem ?? (draft ? '' : 'The answer was not in the form asked for, so nothing was taken from it.')
      const lookedUp = reply.toolCalls.map((c) => `[${c.name} ${JSON.stringify(c.input)}]\n${c.output.slice(0, 4000)}`).join('\n\n')
      this.record(campaign, {
        ...asked,
        model: reply.model,
        status: reply.refused ? 'refused' : error ? 'failed' : 'ok',
        usage: reply.usage,
        cost: runCost,
        durationMs: Date.now() - started,
        reply: lookedUp ? `${reply.text}\n\n--- What it looked up on the map (${reply.toolCalls.length} calls) ---\n\n${lookedUp}` : reply.text,
        summary: draft?.concept ?? '',
        error
      })
      // A second answer that cannot be read leaves the first plan as it was saved.
      if (!draft && kept) break
      if (!draft) return fail(`${error} It cost about ${formatCost(cost)}. The full exchange is in the AI Decision History.`)

      const { mission: drafted, dropped, leftOut } = draftToMission(draft, mission, assets, state, campaign.profileId, history, {
        ...(this.plan(campaignId) ? { campaignSettings: this.plan(campaignId)!.settings } : {}),
        fields: lookups.fields,
        offRoad: lookups.offRoad,
        clearSpot: lookups.clearSpot,
        waterPath: (from, to) => lookups.route(from, to, 'boat')?.points,
        footPath: (from, to) => { const r = lookups.route(from, to, 'foot'); return r ? r.distance + r.start.offset + r.end.offset : undefined },
        roadChain: (from, anchor, stops, to, options) => this.mapTools.roadChain(mission.map, from, anchor, stops, to, options),
        nearRoad: (pos, kinds, within) => this.mapTools.nearRoad(mission.map, pos, kinds, within),
        roadsJoin: (a, b, kinds, within) => this.mapTools.roadsJoin(mission.map, a, b, kinds, within),
        nearChannel: (pos, least, most, within) => this.mapTools.nearChannel(mission.map, pos, least, most, within),
        nearWater: (pos, within) => this.mapTools.nearWater(mission.map, pos, within),
        nearHomes: (pos, radius, within) => this.mapTools.nearHomes(mission.map, pos, radius, within),
        edgeWater: (from, accept, avoid) => this.mapTools.edgeWater(mission.map, from, accept, avoid),
        isWater: this.mapTools.isWater(mission.map),
        photographSites: true,
        villages: this.mapTools.villages(mission.map),
        now: mission.time ?? this.clock(campaignId, campaign),
        roadside: (losses, how, stage, seed) => this.mapTools.roadside(mission.map, losses, how, stage, seed),
        sites: this.missions.sitesFor(campaignId),
        cast: this.missions.castFor(campaignId),
        ...(objectiveMan ? { objectiveMan } : {}),
        worldSize: map.worldSize
      })
      // In a mortar hunt the mortar the team is sent for is its task (tasks.ts). A call-out plan without what the
      // call-out is about (the tube, the crash site) is no plan: it is not kept, and the planner is asked again.
      const needs = getGuidance(campaign.profileId).missionTypes.find((t) => t.id === drafted.missionType)?.needsSystems
      // What this plan itself placed: on a later day, what it added to the day before's.
      const placed = drafted.instructions.filter((i) => !i.background && !(dayOf(mission) > 1 && mission.instructions.some((m) => m.id === i.id))).length
      if (drafted.callOut !== undefined && (needs ?? []).length > 0 && !drafted.instructions.some((i) => needs!.includes(i.type) && !i.scenery)) {
        missed = [`The plan placed nothing the call-out is about: it must hold a ${needs!.map((s) => systemFor('instruction', s)?.label ?? s).join(' or ')}.`]
        if (attempt === 0 && placed > 0 && this.canAskAgain(campaignId)) continue
        if (kept) break
        return fail(`The plan placed nothing the call-out is about, so it was not kept (about ${formatCost(cost)}). Plan it again.`)
      }
      // A second plan that places nothing never replaces the first.
      if (kept && placed === 0) break
      const toSave = markHunted(drafted, needs)
      const saved = this.missions.saveDraft(campaignId, toSave, now, { cycle: mission.cycle })
      if (!saved.ok) return fail(`The AI's draft could not be saved: ${saved.message}`)
      const missing = this.missions.missingTargets(campaignId)
      if (kept && missing.length >= kept.missing) {
        // No better than the first: the first plan is put back.
        const back = this.missions.saveDraft(campaignId, kept.toSave, now, { cycle: mission.cycle })
        if (back.ok) kept = { ...kept, saved: back }
        break
      }
      secondKept = kept !== undefined
      kept = { saved, drafted, dropped, toSave, missing: missing.length }
      missed = missedTargetsFor(missing, leftOut)
      if (missed.length === 0 || placed === 0 || !this.canAskAgain(campaignId)) break
      }
      const { saved, drafted, dropped } = kept!
      const stillMissing = this.missions.missingTargets(campaignId).length
      // The villages the app placed across the map are not the AI's (aiDraft.ts backgroundVillages).
      const own = drafted.instructions.filter((i) => !i.background).length
      this.world.note(campaignId, `The AI drafted the mission for cycle ${mission.cycle}: ${own} instructions (about ${formatCost(cost)}).`, { actor: 'llm' }, now)
      const added = own - (dayOf(mission) > 1 ? mission.instructions.filter((i) => !i.background).length : 0)
      const unplaced = followOnToday && !this.readyToGive(campaignId, followOnToday.item, saved.mission) ? ['No task was placed for the follow-on; place one by hand, or it is not played.'] : []
      const problems = saved.issues.filter((i) => i.level === 'error').length
      const broken = saved.issues.filter((i) => i.level === 'warning' && i.message.includes('ule')).length
      return this.done(
        campaignId,
        [
          dayOf(mission) > 1 ? `The AI added ${added} instructions for day ${dayOf(mission)} for about ${formatCost(cost)}.` : `The AI drafted ${own} instructions for about ${formatCost(cost)}.`,
          problems > 0 ? `${problems} need fixing before the mission can be sent; they are listed under Check and send.` : 'Review them, change what you like, then write the file.',
          ...(broken > 0 ? [`${broken} of your rules are not met; see Check and send.`] : []),
          ...(asks > 1 ? [`The first plan missed what the mission is built to, so it was planned once more (both are counted in the cost); ${secondKept ? 'the second plan is kept' : 'the second was no better, so the first is kept'}.`] : []),
          ...(stillMissing > 0 ? [`The plan still does not hold what the mission is built to (${stillMissing === 1 ? 'one target' : `${stillMissing} targets`}); place it by hand, see Check and send.`] : []),
          ...unplaced,
          ...dropped
        ].join(' ')
      )
    } catch (e) {
      const error = this.access.describeError(e, settings.model)
      this.record(campaign, { ...base, model: settings.model, status: 'failed', usage: NO_USAGE, cost: 0, durationMs: Date.now() - started, reply: '', summary: '', error })
      return fail(error)
    } finally {
      this.planning.delete(campaignId)
      this.running.delete(campaignId)
    }
  }

  // Whether the planner may be asked once more: not past the cycle's spending limit.
  private canAskAgain(campaignId: string): boolean {
    return this.overLimit(campaignId) === undefined
  }

  // Lays out a starting picture for one of the campaign's maps: named areas and the enemy's forces and sites in
  // them, placed with the map tools. Everything is a proposal for the user to approve.
  async setupCampaign(campaignId: string, mapName: unknown, guidance: unknown, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    const blocked = this.blocked(campaignId)
    if (blocked) return fail(blocked)
    const waiting = this.inTheWay(campaignId).filter((p) => p.job === 'setupCampaign').length
    if (waiting > 0) return fail(`Decide the ${waiting} areas and entities already waiting before asking for more.`)
    const name = campaign.maps.find((m) => typeof mapName === 'string' && m.toLowerCase() === mapName.toLowerCase()) ?? campaign.maps[0]
    const map = name === undefined ? undefined : this.maps.get(name)
    if (!name || !map) return fail(`The AI places things from map data, and ${name ?? 'this map'} is not in the Map Library yet. Import its Map Index first.`)

    this.running.add(campaignId)
    try {
      const data = this.world.data(campaignId, now)!
      const request = setupCampaignRequest({
        campaign: { name: campaign.name, gameTime: campaign.gameTime, blufor: getProfile(campaign.profileId).label, enemy: getAggressor(campaign.aggressorId).label },
        map: { worldName: name, label: mapLabel(name), metresAcross: map.worldSize },
        assets: this.campaigns.assets(campaignId)!,
        state: data.state,
        rules: this.gmRules(campaign, ruleContext(campaign.gameTime, [name])),
        ideas: ideaTexts(campaign.profileId, 'gameMaster', { job: 'setupCampaign', when: ruleContext(campaign.gameTime, [name]) }),
        profileId: campaign.profileId,
        places: placesForAi(name, map.places),
        campaignMaps: campaign.maps,
        ...(this.gmPlan(campaign) ? { plan: this.gmPlan(campaign) } : {}),
        guidance: typeof guidance === 'string' ? guidance.slice(0, 2000) : undefined
      })
      const asked = await this.ask(campaign, request, readSetup, (v) => v.summary, now, this.mapLookups(name))
      if (!asked.ok) return fail(asked.message)
      const proposals = checkSetup(asked.value, data, campaign, name)
      this.propose(campaign, asked.runId, 'setupCampaign', proposals, now)
      this.world.note(campaignId, `The AI proposed a starting picture for ${mapLabel(name)}: ${asked.value.areas.length} areas and ${asked.value.entities.length} enemy entities (about ${formatCost(asked.cost)}).`, { actor: 'llm' }, now)
      return this.done(campaignId, `The AI proposed ${asked.value.areas.length} areas and ${asked.value.entities.length} enemy entities for ${mapLabel(name)} (about ${formatCost(asked.cost)}). Approve the areas first, so the entities can be put in them.`)
    } finally {
      this.running.delete(campaignId)
    }
  }

  // Drafts a campaign plan from the user's own words (docs/CAMPAIGN_PLAN_PROPOSAL.md, step 3). The draft is kept for the
  // Campaign Plan screen, with everything it could not hold, and is never in force until the user saves it.
  async draftPlan(campaignId: string, words: unknown, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    if (campaign.kind === 'single') return fail('A single mission has no campaign plan.')
    const text = typeof words === 'string' ? words.trim() : ''
    if (!text) return fail('Describe the campaign you want first.')
    if (text.length > MAX_PLAN_WORDS) return fail(`The description is too long (${MAX_PLAN_WORDS} characters at most).`)
    const blocked = this.blocked(campaignId)
    if (blocked) return fail(blocked)
    const ctx = this.missions.planCheckContext(campaignId)!
    const view = this.missions.plan(campaignId)
    const current = view?.progress ? { plan: view.plan, progress: view.progress } : undefined

    this.running.add(campaignId)
    try {
      const request = draftPlanRequest({
        campaign: { name: campaign.name, gameTime: campaign.gameTime, blufor: getProfile(campaign.profileId).label, enemy: getAggressor(campaign.aggressorId).label, ...(this.missions.view(campaignId)?.endDate ? { endsOn: this.missions.view(campaignId)!.endDate } : {}) },
        profileId: campaign.profileId,
        maps: campaign.maps,
        assets: this.campaigns.assets(campaignId)!,
        words: text,
        // The author's rules only: the plan's own directions are in the plan so far.
        rules: ruleTexts(campaign.profileId, 'gameMaster', ruleContext(campaign.gameTime, campaign.maps)),
        ...(current ? { current } : {})
      })
      const asked = await this.ask(campaign, request, readPlanDraft, (v) => v.summary, now)
      if (!asked.ok) return fail(asked.message)
      const { plan, notPossible } = planFromDraft(asked.value, ctx, current)
      this.missions.keepPlanDraft(campaignId, { plan, notPossible, summary: asked.value.summary.trim(), words: text, at: now.toISOString() })
      const left = notPossible.length > 0 ? ` ${notPossible.length === 1 ? 'One thing' : `${notPossible.length} things`} could not go in: see the list.` : ''
      return this.done(campaignId, `The AI drafted a plan of ${plan.steps.length} step${plan.steps.length === 1 ? '' : 's'} (about ${formatCost(asked.cost)}). Look it over: nothing of it is used until you save it.${left}`)
    } finally {
      this.running.delete(campaignId)
    }
  }

  // Writes the mission brief for the players, in the briefing officer's voice, from the players' own picture.
  // The brief is kept with the mission; it is never sent to the game.
  async writeOpord(campaignId: string, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    const blocked = this.blocked(campaignId)
    if (blocked) return fail(blocked)
    const mission = this.missions.view(campaignId)!.mission
    if (mission.instructions.length === 0) return fail('The mission has no instructions yet, so there is nothing to brief. Build or draft the mission first.')

    const have = this.briefing.get(campaignId)
    this.running.add(campaignId)
    try {
      const request = writeOpordRequest({
        campaign: { name: campaign.name, cycle: mission.cycle, gameTime: this.clock(campaignId, campaign) },
        profile: getProfile(campaign.profileId),
        guidance: getGuidance(campaign.profileId),
        mission,
        state: this.scoped(campaignId, mission.map, now).state,
        reports: have.reports,
        items: have.missions.filter((m) => forTeam(m, mission.team)),
        places: placesForAi(mission.map, this.maps.get(mission.map)?.places ?? [], { forPlayers: true }),
        rules: ruleTexts(campaign.profileId, 'bluforToc', ruleContext(this.clock(campaignId, campaign), [mission.map])),
        ideas: ideaTexts(campaign.profileId, 'bluforToc', { job: 'writeOpord', standAlone: campaign.kind === 'single', when: ruleContext(this.clock(campaignId, campaign), [mission.map]) }),
        story: playerStoryOf(this.story.all(campaignId)),
        standAlone: campaign.kind === 'single',
        ...(this.missions.playerObjective(campaignId) ? { objective: this.missions.playerObjective(campaignId) } : {})
      })
      const { order } = getGuidance(campaign.profileId)
      const asked = await this.ask(campaign, request, (text) => readBrief(text, now, order), (brief) => brief.sections.find((s) => s.heading.startsWith('2.'))?.body ?? brief.title, now)
      if (!asked.ok) return fail(asked.message)
      const saved = this.missions.setBrief(campaignId, asked.value, now, mission.cycle)
      if (!saved.ok) return fail(`The brief was written but could not be saved: ${saved.message}`)
      return this.done(campaignId, `The ${order.document} is written (about ${formatCost(asked.cost)}). Read it through before it goes to the team.`)
    } finally {
      this.running.delete(campaignId)
    }
  }

  // The unit's journal: the players' own story. Safe to show in Player mode.
  journal(campaignId: string): Journal | undefined {
    return this.campaigns.get(campaignId) ? journalOf(this.story.all(campaignId)) : undefined
  }

  // The game master's record of the campaign: the truth. For Dev mode only.
  campaignRecord(campaignId: string): CampaignRecord | undefined {
    if (!this.campaigns.get(campaignId)) return undefined
    const orders = this.setting(campaignId, ENEMY_ORDERS_KEY)
    return { ...recordOf(this.story.all(campaignId)), ...(orders ? { enemyOrders: orders } : {}) }
  }

  // Sets or clears the enemy commander's orders from higher. The game master's doing, from Dev mode. Empty clears
  // them, and the commander is then given none.
  setEnemyOrders(campaignId: string, text: unknown): StoryEditResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return { ok: false, message: 'That campaign was not found.' }
    if (campaign.ended) return { ok: false, message: ENDED_TEXT }
    const cleaned = cleanEnemyOrders(text)
    if (cleaned === undefined) return { ok: false, message: 'The orders are too long.' }
    this.campaigns.withDb(campaignId, (db) => {
      if (cleaned === '') db.prepare('DELETE FROM setting WHERE key = ?').run(ENEMY_ORDERS_KEY)
      else db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(ENEMY_ORDERS_KEY, cleaned)
    })
    return { ok: true }
  }

  // Changes the heading or the words of one entry by hand. The game master's doing, from Dev mode.
  editStory(campaignId: string, entryId: unknown, change: unknown): StoryEditResult {
    if (!this.campaigns.get(campaignId)) return { ok: false, message: 'That campaign was not found.' }
    const cleaned = cleanStoryEdit(change)
    if (!cleaned) return { ok: false, message: 'An entry needs a heading and some words, and neither can be too long.' }
    if (!this.story.all(campaignId).some((e) => e.id === entryId)) return { ok: false, message: 'That entry is no longer there.' }
    this.story.edit(campaignId, entryId as number, cleaned.title, cleaned.text)
    return { ok: true }
  }

  // Writes the campaign's background once the world is laid out: the version the unit is briefed on, the game
  // master's own, and a few named characters, which are proposals like any other change to the world. Asked
  // again without `again`, it does nothing and costs nothing.
  async writeBackstory(campaignId: string, guidance: unknown, again: unknown, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    if (again !== true && recordOf(this.story.all(campaignId)).background) return this.done(campaignId, 'The campaign background is already written.')
    const blocked = this.blocked(campaignId)
    if (blocked) return fail(blocked)
    const data = this.world.data(campaignId, now)!
    if (!data.state.entity.some((e) => e.values.side === 'opfor')) return fail('Lay out the campaign world first: the background is written from it.')

    // The campaign chain is on and has no objective yet: the game master proposes one with the background.
    const objective = this.missions.objectiveSetting(campaignId)
    const guidanceOf = getGuidance(campaign.profileId)
    const finishes = objective?.on && !objective.objective ? finishesFor(guidanceOf, this.campaigns.assets(campaignId)) : []
    this.running.add(campaignId)
    try {
      const request = writeBackstoryRequest({
        ...(finishes.length > 0 ? { objective: { ways: finishes.map((f) => ({ finish: finishId(f), means: finishLabel(f, guidanceOf) })) } } : {}),
        campaign: { name: campaign.name, gameTime: campaign.gameTime, blufor: getProfile(campaign.profileId).label, enemy: getAggressor(campaign.aggressorId).label, maps: campaign.maps },
        profile: getProfile(campaign.profileId),
        assets: this.campaigns.assets(campaignId)!,
        state: data.state,
        rules: this.gmRules(campaign, ruleContext(campaign.gameTime, campaign.maps)),
        ideas: ideaTexts(campaign.profileId, 'gameMaster', { job: 'writeBackstory', when: ruleContext(campaign.gameTime, campaign.maps) }),
        guidance: typeof guidance === 'string' ? guidance.slice(0, 2000) : undefined
      })
      const asked = await this.ask(campaign, request, readBackstory, (v) => v.title, now)
      if (!asked.ok) return fail(asked.message)
      const entry = { kind: 'backstory' as const, cycle: 0, gameTime: campaign.gameTime, createdAt: now.toISOString() }
      this.story.put(campaignId, [
        { ...entry, view: 'blufor', title: asked.value.title, text: asked.value.forThePlayers },
        { ...entry, view: 'gm', title: 'The game master’s background', text: asked.value.forTheGameMaster }
      ])
      const characters = checkCharacters(asked.value, data, campaign)
      this.propose(campaign, asked.runId, 'writeBackstory', characters, now)
      // The objective, held to the world and the characters the app accepted; one that could never be tied is not kept.
      let objectiveNote = ''
      if (finishes.length > 0) {
        const proposed = objectiveFromAnswer(asked.value.objective, finishes)
        const accepted = characters.filter((c) => !c.problem && 'values' in c.change).map((c) => {
          const values = (c.change as { values: Record<string, unknown> }).values
          return { name: String(values.name), side: String(values.side), kind: String(values.kind) }
        })
        const checked = proposed ? checkObjectiveTarget(proposed, data.state, accepted) : { problem: 'The answer gave no objective this campaign can use.' }
        if ('value' in checked && this.missions.keepAiObjective(campaignId, checked.value)) {
          objectiveNote = ` The objective is ${checked.value.entityName} (${finishLabel(checked.value.finish, guidanceOf)}).`
        } else if ('problem' in checked) {
          objectiveNote = ` No objective was kept: ${checked.problem} Choose one on the Campaign Plan screen.`
        }
      }
      this.world.note(campaignId, `The AI wrote the campaign background and proposed ${characters.length} characters (about ${formatCost(asked.cost)}).${objectiveNote}`, { actor: 'llm' }, now)
      return this.done(campaignId, `The campaign background is written, with ${characters.length} characters proposed (about ${formatCost(asked.cost)}).${objectiveNote}`)
    } finally {
      this.running.delete(campaignId)
    }
  }

  // Writes up the last mission the working team finished: the game master's digest with the running account of
  // the campaign, and the unit's own journal entry. Two calls with two different views. Whichever is already
  // written for that mission is not written, or paid for, again unless `again` is set.
  async writeStory(campaignId: string, again: unknown, now = new Date()): Promise<AiResult> {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    const operation = this.missions.lastOperation(campaignId)
    if (!operation) return fail('No mission has finished yet, so there is nothing to write up.')
    const last = operation.days[operation.days.length - 1]!
    const cycle = firstCycleOf(last)
    const cycles = new Set(operation.days.map((d) => d.cycle))
    const have = this.story.all(campaignId).filter((e) => e.kind === 'mission' && e.cycle === cycle)
    const wantDigest = again === true || !have.some((e) => e.view === 'gm')
    const wantJournal = again === true || !have.some((e) => e.view === 'blufor')
    if (!wantDigest && !wantJournal) return this.done(campaignId, `The mission of cycle ${cycle} is already written up.`)
    const blocked = this.blocked(campaignId, true)
    if (blocked) return fail(blocked)

    const profile = getProfile(campaign.profileId)
    const state = this.world.state(campaignId, now)!
    const gameTime = campaign.gameTime
    const stamp = { cycle, gameTime, createdAt: now.toISOString() }
    this.running.add(campaignId)
    try {
      let cost = 0
      if (wantDigest) {
        const before = this.view(campaignId)!
        // Left out of the story it is given: the account of this very mission, when it is being written again.
        const entries = this.story.all(campaignId).filter((e) => !(e.cycle === cycle && e.kind !== 'backstory'))
        const request = writeDigestRequest({
          campaign: { name: campaign.name, gameTime, blufor: profile.label, enemy: getAggressor(campaign.aggressorId).label },
          operation,
          state,
          evaluations: before.runs.filter((r) => r.job === 'evaluateResults' && r.status === 'ok' && cycles.has(r.cycle)).map((r) => r.summary).reverse(),
          changes: before.proposals.filter((p) => p.status === 'approved' && p.job === 'evaluateResults' && cycles.has(p.cycle)).map((p) => ({ summary: p.summary, reason: p.reason })),
          story: gmStoryOf(entries),
          rules: this.gmRules(campaign, ruleContext(gameTime, campaign.maps)),
          recon: this.missions.reconFor(campaignId, last)
        })
        const asked = await this.ask(campaign, request, readDigest, (v) => v.missionDigest, now)
        if (!asked.ok) return fail(asked.message)
        cost += asked.cost
        const title = last.title.trim() || `Mission, cycle ${cycle}`
        const written: NewStoryEntry[] = [
          { ...stamp, kind: 'mission', view: 'gm', title, text: asked.value.missionDigest },
          { ...stamp, kind: 'campaign', view: 'gm', title: `The campaign after cycle ${cycle}`, text: asked.value.campaignSoFar }
        ]
        this.story.put(campaignId, written)
      }
      if (wantJournal) {
        const briefing = this.briefing.get(campaignId)
        const entries = this.story.all(campaignId).filter((e) => !(e.cycle === cycle && e.kind === 'mission'))
        const request = writeJournalRequest({
          campaign: { name: campaign.name, gameTime },
          profile,
          guidance: getGuidance(campaign.profileId),
          operation,
          state,
          reports: briefing.reports,
          items: briefing.missions,
          story: playerStoryOf(entries),
          rules: ruleTexts(campaign.profileId, 'bluforToc', ruleContext(gameTime, campaign.maps))
        })
        const asked = await this.ask(campaign, request, readJournal, (v) => v.title, now)
        if (!asked.ok) return fail(`${wantDigest ? 'The game master’s digest was written, but the journal entry was not: ' : ''}${asked.message}`)
        cost += asked.cost
        this.story.put(campaignId, [{ ...stamp, kind: 'mission', view: 'blufor', title: asked.value.title, text: asked.value.entry }])
      }
      this.world.note(campaignId, `The AI wrote up the mission of cycle ${cycle} (about ${formatCost(cost)}).`, { actor: 'llm' }, now)
      return this.done(campaignId, `The mission of cycle ${cycle} is written up (about ${formatCost(cost)}).`)
    } finally {
      this.running.delete(campaignId)
    }
  }

  // The final chapter of the end the campaign stands at (shared/aiEnding.ts), in one view. EndingService gives the game
  // master's to no one else.
  chapter(campaignId: string, view: ChapterView): StoryEntry | undefined {
    return this.campaigns.get(campaignId)?.ended ? chapterNow(this.story.all(campaignId), view, this.lastPlayed(campaignId)) : undefined
  }

  // When the last mission was closed.
  private lastPlayed(campaignId: string): string | undefined {
    return this.missions.finishedOperations(campaignId).map((o) => o.days[o.days.length - 1]!.closedAt ?? '').sort().at(-1)
  }

  // Files a chapter: in the place of the one this end already has, or beside those of earlier ends.
  private putChapter(campaign: CampaignSummary, view: ChapterView, title: string, text: string, now: Date): void {
    const cycle = this.chapter(campaign.id, view)?.cycle ?? chapterCycle(this.story.all(campaign.id), view, campaign.cycle)
    this.story.put(campaign.id, [{ kind: 'ending', view, cycle, title, text, gameTime: campaign.gameTime, createdAt: now.toISOString() }])
  }

  // Keeps a chapter the game master wrote by hand.
  keepChapter(campaignId: string, view: ChapterView, change: unknown, now = new Date()): StoryEditResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign?.ended) return { ok: false, message: 'The final chapter is written once the campaign has ended.' }
    const cleaned = cleanStoryEdit(change)
    if (!cleaned) return { ok: false, message: 'An entry needs a heading and some words, and neither can be too long.' }
    this.putChapter(campaign, view, cleaned.title, cleaned.text, now)
    return { ok: true }
  }

  // Writes the final chapter of an ended campaign: the unit's own last entry, then the game master's account of how it
  // really went. Two calls with two different views. Whichever this end already has is not written, or paid for, again
  // unless it is the one named in `again`, which is then the only one written.
  async writeEnding(campaignId: string, again: ChapterView | undefined, now = new Date()): Promise<{ ok: boolean; message: string }> {
    const refuse = (message: string) => ({ ok: false, message })
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return refuse('That campaign was not found.')
    if (!campaign.ended) return refuse('The final chapter is written once the campaign has ended.')
    const operations = this.missions.finishedOperations(campaignId)
    if (operations.length === 0) return refuse('No mission was played, so there is no final chapter to write.')
    const wanted = (['blufor', 'gm'] as const).filter((view) => (again ? view === again : !this.chapter(campaignId, view)))
    if (wanted.length === 0) return { ok: true, message: 'The final chapter is already written.' }
    const blocked = this.blocked(campaignId, true)
    if (blocked) return refuse(blocked)

    const profile = getProfile(campaign.profileId)
    const when = ruleContext(campaign.gameTime, campaign.maps)
    this.running.add(campaignId)
    try {
      const outcome = this.missions.outcome(campaignId, now)!
      let cost = 0
      for (const view of wanted) {
        const entries = this.story.all(campaignId)
        const request =
          view === 'blufor'
            ? writeEndingRequest({
                campaign: { name: campaign.name, gameTime: campaign.gameTime },
                profile,
                guidance: getGuidance(campaign.profileId),
                operations,
                state: this.world.state(campaignId, now)!,
                outcome: outcome.players,
                journal: journalOf(entries),
                items: this.briefing.get(campaignId).missions,
                rules: ruleTexts(campaign.profileId, 'bluforToc', when)
              })
            : writeEndingRecordRequest({
                campaign: { name: campaign.name, gameTime: campaign.gameTime, blufor: profile.label, enemy: getAggressor(campaign.aggressorId).label },
                record: recordOf(entries),
                outcome: { players: outcome.players, enemy: outcome.gm.enemy, verdict: outcome.gm.verdict },
                rules: this.gmRules(campaign, when)
              })
        const asked = await this.ask(campaign, request, readJournal, (v) => v.title, now)
        if (!asked.ok) return refuse(view === 'gm' && !again ? `The final chapter is written, but the game master’s own account of the end is not: ${asked.message}` : asked.message)
        cost += asked.cost
        this.putChapter(campaign, view, asked.value.title, asked.value.entry, now)
      }
      this.world.note(campaignId, `The AI wrote ${wanted.includes('blufor') ? 'the final chapter' : 'the game master’s account of the end'} (about ${formatCost(cost)}).`, { actor: 'llm' }, now)
      return { ok: true, message: `${wanted.includes('blufor') ? 'The final chapter' : 'Your account of the end'} is written (about ${formatCost(cost)}).` }
    } finally {
      this.running.delete(campaignId)
    }
  }

  // The accounts of The Other Side (shared/otherSide.ts), one mission at a time. Each request holds what the page shows of the
  // mission and the unit's own journal entry, and nothing else. Each is kept (`keep`) as soon as it is written, so one that
  // fails costs nothing already paid for.
  async writeOtherSide(campaignId: string, missions: readonly OtherMission[], keep: (cycle: number, account: string) => void, now = new Date()): Promise<{ ok: boolean; message: string }> {
    const refuse = (message: string) => ({ ok: false, message })
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return refuse('That campaign was not found.')
    const blocked = this.blocked(campaignId, true)
    if (blocked) return refuse(blocked)
    const entries = journalOf(this.story.all(campaignId)).entries.filter((e) => e.kind === 'mission')
    // The players' side's rules only: the game master's could tell what the page leaves out.
    const rules = ruleTexts(campaign.profileId, 'bluforToc', ruleContext(campaign.gameTime, campaign.maps))
    this.running.add(campaignId)
    let cost = 0
    let written = 0
    try {
      for (const mission of missions) {
        const asked = await this.ask(campaign, writeOtherSideRequest(mission, entries.find((e) => e.cycle === mission.cycle)?.text, rules), readAccount, (v) => v.account.slice(0, 200), now)
        if (!asked.ok) return refuse(`${written > 0 ? `${written} of ${missions.length} accounts are written. ` : ''}${asked.message}`)
        cost += asked.cost
        written++
        keep(mission.cycle, asked.value.account)
      }
      return { ok: true, message: `${written === 1 ? 'One account is' : `${written} accounts are`} written (about ${formatCost(cost)}).` }
    } finally {
      this.running.delete(campaignId)
      if (written > 0) this.world.note(campaignId, `The AI wrote ${written === 1 ? 'one account' : `${written} accounts`} for The Other Side (about ${formatCost(cost)}).`, { actor: 'llm' }, now)
    }
  }

  // Approves or rejects one proposal. Approving applies the change through the change service, as made by the AI.
  decide(campaignId: string, proposalId: unknown, approve: unknown, note: unknown, now = new Date()): AiResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    if (campaign.ended) return fail(ENDED_TEXT)
    const decided = this.decideOne(campaignId, proposalId, approve, note, now)
    return decided.ok ? this.done(campaignId, decided.message) : fail(decided.message ?? '')
  }

  // The deciding itself, without the whole view a screen wants afterwards. What it changes and the decision are kept
  // together or not at all, so a proposal can never be applied and still be waiting.
  private decideOne(campaignId: string, proposalId: unknown, approve: unknown, note: unknown, now: Date): { ok: boolean; message?: string } {
    try {
      return this.campaigns.atomic(campaignId, () => this.applyDecision(campaignId, proposalId, approve, note, now), (result) => result.ok)
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  }

  private applyDecision(campaignId: string, proposalId: unknown, approve: unknown, note: unknown, now: Date): { ok: boolean; message?: string } {
    const refuse = (message: string) => ({ ok: false, message })
    const proposal = Number.isInteger(proposalId) ? this.campaigns.withDb(campaignId, (db) => readProposals(db, 'WHERE id = ?', proposalId as number))[0] : undefined
    if (!proposal) return refuse('That proposal was not found.')
    if (proposal.status !== 'pending') return refuse('That proposal has already been decided.')
    const why = typeof note === 'string' ? note.trim().slice(0, 500) : ''
    let eventId: number | null = null
    let afterNote: string | undefined
    if (approve === true) {
      if (proposal.problem) return refuse(`This proposal cannot be applied: ${proposal.problem}`)
      const change = proposal.change
      if (isWorldChange(change)) {
        // A player's report is written as the player's; everything else here was proposed by the AI.
        const actor = proposal.job === PLAYER_REPORT ? 'player' : 'llm'
        // A strike from the air is heard of by the team, from the report the app files once it is applied.
        const before = this.world.state(campaignId, now)
        const campaign = this.campaigns.get(campaignId)!
        const struck = before && isStrike(campaign.profileId, proposal.job, change, before) ? find(before, 'entity', (change as { id: number }).id) : undefined
        const applied = this.world.apply(campaignId, resolveAreaName(change, this.world.state(campaignId, now)!), { actor, reason: proposal.reason.slice(0, 500) }, now)
        if (!applied.ok) return refuse(`The world has changed since this was proposed: ${applied.message}`)
        eventId = applied.event.id
        // The objective given a place: any yield that came home before it can now be reported.
        if (change.table === 'entity') this.missions.fileYieldReports(campaignId, now)
        const report = struck ? strikeReport(campaign.profileId, struck) : undefined
        if (report) {
          const checked = prepareReport(report, campaign, now, this.clock(campaignId, campaign))
          if (!('problem' in checked)) this.briefing.addReport(campaignId, checked.value)
        }
      } else {
        // A report or a lead goes onto the briefing officer's screens, through the same checks as one typed in.
        const campaign = this.campaigns.get(campaignId)!
        if (change.op === 'report') {
          // Dated by the clock of the team's mission, so the team can tell how fresh it is.
          const checked = prepareReport(change.report, campaign, now, this.clock(campaignId, campaign))
          if ('problem' in checked) return refuse(checked.problem)
          this.briefing.addReport(campaignId, checked.value)
        } else if (change.item.followOn) {
          // A follow-on goes to the team in the field, through the same check as the game master's own; one for a day
          // that has since gone to the game is refused.
          const given = this.missions.giveFollowOn(campaignId, change.item, now)
          if (!given.ok) return refuse(given.message)
          // Approved by hand after the night's draft, it has no task yet: say so, or it is withdrawn when the day goes out.
          const mission = this.missions.view(campaignId)?.mission
          if (mission && !mission.instructions.some((i) => i.followOn !== undefined && followOnFor(this.briefing.get(campaignId).missions, mission)?.id === i.followOn)) {
            afterNote = 'The follow-on is given, but no task is placed for it yet: run the mission draft again or place one in the Mission Builder, then write the FRAGO. Without a task it is withdrawn when the day goes out.'
          }
        } else if (change.item.callOut) {
          // A call-out needs no room and replaces nothing: it waits for the team in the S-3 Shop.
          const checked = prepareCallOut(change.item, campaign, this.briefing.get(campaignId).missions, now, this.missions.fallenOn(campaignId))
          if ('problem' in checked) return refuse(checked.problem)
          this.briefing.addMission(campaignId, checked.value)
        } else {
          // The reports of the same answer it rests on are tied to it now, if they were approved.
          const held = this.briefing.get(campaignId)
          const basis = [...new Set([...(change.item.basis ?? []), ...matchNewBasis(change.newBasis, held.reports)])]
          // The lead it replaces is withdrawn, if it is still open (the team may have selected it meanwhile).
          const leadCycle = this.missions.leadCycle(campaignId)
          const old = change.replaces ? replacedItem({ replaces: change.replaces }, held.missions.filter((m) => isOrdinary(m) && forTeam(m, change.item.team)), leadCycle) : undefined
          const checked = prepareMission({ ...change.item, basis }, campaign, held.missions.filter((m) => m.id !== old?.id), leadCycle, now, this.missions.fallenOn(campaignId), this.missions.chain(campaignId)?.limit)
          if ('problem' in checked) return refuse(checked.problem)
          this.briefing.addMission(campaignId, checked.value)
          if (old) {
            const { briefer } = getProfile(campaign.profileId)
            this.briefing.updateMission(campaignId, old.id, { status: 'cancelled', response: `Replaced by a newer ${briefer.item} on newer intel: ${checked.value.target}.`.slice(0, 500), updatedAt: now.toISOString() })
          }
        }
      }
    }
    this.campaigns.withDb(campaignId, (db) =>
      db.prepare('UPDATE proposal SET status = ?, decided_at = ?, note = ?, event_id = ? WHERE id = ?').run(approve === true ? 'approved' : 'rejected', now.toISOString(), why, eventId, proposal.id)
    )
    // An enemy that moved past one of the players' sensors is picked up at once.
    if (eventId !== null) this.sensors.sweep(campaignId, now)
    return { ok: true, ...(afterNote ? { message: afterNote } : {}) }
  }

  // Running straight through (decision B19): the user plays in the missions and must not read the game master's
  // work, so nothing waits for a decision. Every waiting proposal the app can apply is applied, in the order
  // proposed, through the same path as an approval; one it cannot apply is set aside with the reason. Each is
  // still kept as a proposal and in the Duty Log, where it can be read and corrected in Dev mode.
  settle(campaignId: string, now = new Date()): AiResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    if (campaign.ended) return fail(ENDED_TEXT)
    let applied = 0
    let setAside = 0
    let held = 0
    const autonomy = this.autonomy(campaignId)
    for (const proposal of this.campaigns.withDb(campaignId, (db) => readProposals(db, PENDING))) {
      // Held for the game master: left waiting under Approvals, and the campaign goes on without it. The world is
      // read afresh each time, since the proposals before this one may have changed it.
      const state = this.world.state(campaignId, now)
      // One the app could never apply is not worth holding: it is set aside with its reason, as before.
      if (state && !proposal.problem && isHeld(proposal, state, autonomy)) {
        held += 1
        continue
      }
      const result = proposal.problem ? undefined : this.decideOne(campaignId, proposal.id, true, 'Applied without review (running straight through).', now)
      if (result?.ok) {
        applied += 1
        continue
      }
      const why = proposal.problem || (result?.message ?? 'It could not be applied.')
      this.decideOne(campaignId, proposal.id, false, `Set aside without review: ${why}`.slice(0, 500), now)
      setAside += 1
    }
    return this.done(campaignId, `${applied} applied${setAside > 0 ? `, ${setAside} set aside` : ''}${held > 0 ? `, ${held} held for the game master` : ''}.`)
  }

  // A player's report from their team board (Player Access), kept as a proposal like the AI's and then applied at
  // once, or left waiting under Approvals when the campaign holds Player reports for the game master. It belongs
  // to no AI run (run 0) and costs nothing. Returns what became of it.
  takePlayerReport(campaignId: string, change: Change, summary: string, reason: string, now = new Date()): { id: number; outcome: 'applied' | 'held' | 'setAside'; message?: string } | undefined {
    const campaign = this.campaigns.get(campaignId)
    const state = this.world.state(campaignId, now)
    if (!campaign || campaign.ended || !state) return undefined
    const id = this.campaigns.withDb(campaignId, (db) =>
      Number(
        db
          .prepare("INSERT INTO proposal (run_id, cycle, at, job, change, summary, reason, problem, status) VALUES (0, ?, ?, ?, ?, ?, ?, '', 'pending')")
          .run(campaign.cycle, now.toISOString(), PLAYER_REPORT, JSON.stringify(change), summary.slice(0, 500), reason.slice(0, 2000)).lastInsertRowid
      )
    )
    if (isHeld({ job: PLAYER_REPORT, change }, state, this.autonomy(campaignId))) return { id, outcome: 'held' }
    const result = this.decideOne(campaignId, id, true, 'Applied on its own (player report).', now)
    if (result.ok) return { id, outcome: 'applied' }
    this.decideOne(campaignId, id, false, `Set aside: ${result.message}`.slice(0, 500), now)
    return { id, outcome: 'setAside', message: result.message }
  }

  // Approves every waiting proposal the app can apply, in the order they were proposed.
  approveAll(campaignId: string, now = new Date()): AiResult {
    const campaign = this.campaigns.get(campaignId)
    if (!campaign) return fail('That campaign was not found.')
    if (campaign.ended) return fail(ENDED_TEXT)
    for (const proposal of this.campaigns.withDb(campaignId, (db) => readProposals(db, PENDING)).filter((p) => !p.problem)) {
      const result = this.decideOne(campaignId, proposal.id, true, '', now)
      if (!result.ok) return fail(result.message ?? '')
    }
    return this.done(campaignId)
  }
}
