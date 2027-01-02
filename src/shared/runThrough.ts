import { ENDED_TEXT } from './ending'
import type { AiResult, RwbmApi } from './api'
import type { CampaignSummary } from './campaign'
import type { Debrief, RonReport } from './mission'
import { isPatrol } from './guidance'
import { blurGrids } from './squares'

// Running straight through (decision B19). The user plays in the missions, so the game master's work is done
// behind the scenes: each of these runs a chain of AI jobs one after another, applies what they propose without
// stopping, and tells the player only what their own side would know. Nothing here names what the enemy has or
// does; the messages and progress lines are safe to show in Player mode.
//
// Each chain picks up where it left off: a stage already done for this cycle is not run, or paid for, again.

export type Api = Pick<
  RwbmApi,
  'aiView' | 'mission' | 'aiAdvanceWorld' | 'aiFindOpportunities' | 'aiDraftMission' | 'aiWriteOpord' | 'aiSetupCampaign' | 'aiEvaluateResults' | 'aiWriteBackstory' | 'aiWriteStory' | 'aiCallOut' | 'aiFollowOn' | 'aiWriteFrago' | 'aiSettle' | 'closeMission' | 'ronMission'
>

export interface RunResult {
  ok: boolean
  message: string
  // What the chain spent, in dollars, as estimated from the runs it made.
  cost: number
  // The campaign as it stands afterwards, when the chain changed it.
  campaign?: CampaignSummary
  // prepareMission only: the leads are in and the team must select one before the mission is planned (SEAL Teams).
  choose?: boolean
  // prepareMission only: a call-out is waiting, and the team must answer it or leave it to another unit first.
  callOut?: boolean
}

// The words of the campaign's profile used in what the player is told.
export interface Words {
  // "Ops Officer", "NILO".
  briefer: string
  // "Operation Order", "Patrol Leader's Order".
  order: string
}

class Stopped extends Error {}

// Runs one billed stage, then applies what it proposed. A stage that fails stops the chain with its message.
async function stage(api: Pick<RwbmApi, 'aiSettle'>, id: string, say: (line: string) => void, line: string, call: () => Promise<AiResult>): Promise<void> {
  say(line)
  const result = await call()
  if (!result.ok) throw new Stopped(result.message)
  const settled = await api.aiSettle(id)
  if (!settled.ok) throw new Stopped(settled.message)
}

async function spentSince(api: Pick<RwbmApi, 'aiView'>, id: string, lastRun: number): Promise<number> {
  const view = await api.aiView(id)
  const cost = (view?.runs ?? []).filter((r) => r.id > lastRun).reduce((sum, r) => sum + r.cost, 0)
  return Math.round(cost * 100) / 100
}

const lastRunOf = (runs: { id: number }[]): number => runs.reduce((max, r) => Math.max(max, r.id), 0)

const STORY_BY_HAND = 'It can be written in Dev mode under Game Master → Campaign Record.'

const NEEDS_GM = 'Switch to Dev mode and open Game Master → Mission Builder to put it right; that screen shows the enemy’s placements.'

// Gets the next mission ready: time is brought up to date, the reports and the tasking or lead come in, the
// mission is planned and the order is written.
export async function prepareMission(api: Api, id: string, words: Words, say: (line: string) => void): Promise<RunResult> {
  const [ai, view] = await Promise.all([api.aiView(id), api.mission(id)])
  if (!ai || !view) return { ok: false, message: 'That campaign was not found.', cost: 0 }
  if (!ai.ready) return { ok: false, message: ai.notReady ?? 'The AI is not connected.', cost: 0 }
  if (view.ending?.ended) return { ok: false, message: ENDED_TEXT, cost: 0 }
  if (view.mission.status !== 'draft') return { ok: false, message: 'The mission is already in play.', cost: 0 }
  // Past the campaign's end date, or once the campaign plan's sessions are played, no new mission is got; a day of a
  // mission already under way still goes out.
  if (view.tourOver && (view.mission.day ?? 1) <= 1 && view.mission.instructions.length === 0) return { ok: false, message: view.tourOverText ?? `The campaign ended on ${view.endDate}. No new missions are given.`, cost: 0 }
  const before = lastRunOf(ai.runs)
  const done = async (ok: boolean, message: string): Promise<RunResult> => ({ ok, message, cost: await spentSince(api, id, before) })

  try {
    // Anything left waiting from an earlier attempt is dealt with first, since a job will not start over it.
    const settled = await api.aiSettle(id)
    if (!settled.ok) return done(false, settled.message)

    if (ai.worldDue) await stage(api, id, say, 'Bringing the situation up to date… this can take a few minutes', () => api.aiAdvanceWorld(id))

    // A call-out replaces the planned mission: the team answers it, or leaves it to another unit, before anything else.
    if (view.callOut && !view.callOut.answered && view.mission.instructions.length === 0) {
      return { ...(await done(true, `Call-out: ${blurGrids(view.callOut.target)}. ${blurGrids(view.callOut.summary)}`)), callOut: true }
    }

    // Reports and a tasking are asked for when this team has none of its own. Another team's do not count. Where the
    // team picks its own mission from leads, also when it has fewer to choose from than the guidance wants; then a
    // failure does not stop it, since it has a lead to work to already.
    let mission = view
    // A patrol has no lead or tasking behind it, so none is asked for; nor is one for a call-out the team answered.
    const wanted = isPatrol(view.mission) || view.mission.callOut !== undefined ? false : view.choice ? view.choice.wanted > 0 : view.activeItems === 0
    if (wanted && view.mission.instructions.length === 0) {
      try {
        await stage(api, id, say, `The ${words.briefer} is going through the reports…`, () => api.aiFindOpportunities(id))
      } catch (e) {
        if (!(e instanceof Stopped) || !view.choice || view.choice.live === 0) throw e
      }
      mission = (await api.mission(id)) ?? mission
    }

    // The team chooses which lead to run before anything is planned; with none on offer the planner picks.
    if (!isPatrol(mission.mission) && mission.choice && !mission.choice.selected && mission.choice.live > 0 && mission.mission.instructions.length === 0) {
      const n = mission.choice.live
      return { ...(await done(true, `The ${words.briefer} has ${n === 1 ? 'one lead' : `${n} leads`} for you. Weigh the intel behind each, select the one to run, then report in again to plan it.`)), choose: true }
    }

    if (mission.mission.instructions.length === 0) {
      await stage(api, id, say, 'The mission is being planned… this can take a few minutes', () => api.aiDraftMission(id))
      mission = (await api.mission(id)) ?? mission
      // Now and then a plan comes back empty (the planner answers with nothing, or nothing it drafted could be placed):
      // it is planned once more before the player is asked to try again.
      if (mission.mission.instructions.length === 0) {
        await stage(api, id, say, 'The first plan came back empty. Planning again…', () => api.aiDraftMission(id))
        mission = (await api.mission(id)) ?? mission
      }
    }
    const problems = mission.issues.filter((i) => i.level === 'error').length
    if (mission.mission.instructions.length === 0) return done(false, 'No mission could be planned. Try again.')
    if (problems > 0) return done(false, `The mission was planned, but ${problems === 1 ? 'one thing in it has' : `${problems} things in it have`} to be fixed before it can be sent to the game. ${NEEDS_GM}`)
    // A plan that misses what the team is sent against could never be judged on it (leadTarget.ts).
    if (mission.targetsMissing) return done(false, `The mission was planned, but it does not hold what the team is being sent against, so it could not be judged. ${NEEDS_GM}`)

    if (!mission.mission.brief) await stage(api, id, say, `The ${words.briefer} is writing the ${words.order}…`, () => api.aiWriteOpord(id))
    return done(true, `The ${words.order} is ready.`)
  } catch (e) {
    if (e instanceof Stopped) return done(false, e.message)
    throw e
  }
}

// A single mission (shared/single.ts): the mission is planned from the type and notes the user gave, then its order
// is written. There is no world to bring up to date and no reports or tasking. With `again` the mission and order
// already there are thrown away first. Like the others it picks up where it left off.
export type SingleApi = Pick<RwbmApi, 'aiView' | 'mission' | 'saveMission' | 'aiDraftMission' | 'aiWriteOpord' | 'aiSettle'>

const SINGLE_NEEDS_FIX = 'Open Enemy placements to put it right; that screen shows where the enemy is.'

export async function generateSingle(api: SingleApi, id: string, words: Words, say: (line: string) => void, again = false): Promise<RunResult> {
  const [ai, view] = await Promise.all([api.aiView(id), api.mission(id)])
  if (!ai || !view) return { ok: false, message: 'That mission was not found.', cost: 0 }
  if (!ai.ready) return { ok: false, message: ai.notReady ?? 'The AI is not connected.', cost: 0 }
  if (view.mission.status !== 'draft') return { ok: false, message: 'The mission has already been sent to the game. Take it back first to change it.', cost: 0 }
  const before = lastRunOf(ai.runs)
  const done = async (ok: boolean, message: string): Promise<RunResult> => ({ ok, message, cost: await spentSince(api, id, before) })

  try {
    let mission = view
    if (again && (mission.mission.instructions.length > 0 || mission.mission.brief)) {
      const { brief: _brief, concept: _concept, forecast: _forecast, ...kept } = mission.mission
      const cleared = await api.saveMission(id, { ...kept, title: '', instructions: [] })
      if (!cleared.ok) return done(false, cleared.message)
      mission = cleared
    }
    if (mission.mission.instructions.length === 0) {
      await stage(api, id, say, 'The mission is being planned… this can take a few minutes', () => api.aiDraftMission(id))
      mission = (await api.mission(id)) ?? mission
      // Now and then a plan comes back empty (the planner answers with nothing, or nothing it drafted could be placed):
      // it is planned once more before the player is asked to try again.
      if (mission.mission.instructions.length === 0) {
        await stage(api, id, say, 'The first plan came back empty. Planning again…', () => api.aiDraftMission(id))
        mission = (await api.mission(id)) ?? mission
      }
    }
    const problems = mission.issues.filter((i) => i.level === 'error').length
    if (mission.mission.instructions.length === 0) return done(false, 'No mission could be planned. Try again.')
    if (problems > 0) return done(false, `The mission was planned, but ${problems === 1 ? 'one thing in it has' : `${problems} things in it have`} to be fixed before it can be sent to the game. ${SINGLE_NEEDS_FIX}`)
    // A plan that misses what the team is sent against could never be judged on it (leadTarget.ts).
    if (mission.targetsMissing) return done(false, `The mission was planned, but it does not hold what the team is being sent against, so it could not be judged. ${SINGLE_NEEDS_FIX}`)

    if (!mission.mission.brief) await stage(api, id, say, `The ${words.briefer} is writing the ${words.order}…`, () => api.aiWriteOpord(id))
    return done(true, `The ${words.order} is ready.`)
  } catch (e) {
    if (e instanceof Stopped) return done(false, e.message)
    throw e
  }
}

// Lays out the campaign's world on one map: named areas and what the enemy has in them.
export async function buildWorld(api: Api, id: string, map: string, guidance: string, say: (line: string) => void): Promise<RunResult> {
  const ai = await api.aiView(id)
  if (!ai) return { ok: false, message: 'That campaign was not found.', cost: 0 }
  if (!ai.ready) return { ok: false, message: ai.notReady ?? 'The AI is not connected.', cost: 0 }
  const before = lastRunOf(ai.runs)
  try {
    const settled = await api.aiSettle(id)
    if (!settled.ok) return { ok: false, message: settled.message, cost: 0 }
    await stage(api, id, say, 'The campaign world is being laid out… this can take a few minutes', () => api.aiSetupCampaign(id, map, guidance))
    // The background is written from the world just laid out. The world stands whether or not it can be written.
    let background = ' The background you are briefed on is in the Unit Journal.'
    try {
      await stage(api, id, say, 'The campaign’s background is being written… this can take a minute', () => api.aiWriteBackstory(id, guidance))
    } catch (e) {
      if (!(e instanceof Stopped)) throw e
      background = ` The background could not be written: ${e.message} ${STORY_BY_HAND}`
    }
    return { ok: true, message: `The campaign world is laid out. What is in it is for you to find out.${background}`, cost: await spentSince(api, id, before) }
  } catch (e) {
    if (e instanceof Stopped) return { ok: false, message: e.message, cost: await spentSince(api, id, before) }
    throw e
  }
}

// After the mission: the debrief closes the cycle and moves the clock, then the game master works the results and
// the debrief into the world. The cycle stays closed even if that second part fails; it can be run again from
// Game Master → Approvals.
export async function closeCycle(api: Api, id: string, debrief: Debrief, say: (line: string) => void): Promise<RunResult> {
  const [ai, view] = await Promise.all([api.aiView(id), api.mission(id)])
  if (!ai || !view) return { ok: false, message: 'That campaign was not found.', cost: 0 }
  const cycle = view.mission.cycle
  const hadResults = view.results.length > 0
  const before = lastRunOf(ai.runs)

  say('Closing the cycle…')
  const closed = await api.closeMission(id, debrief)
  if (!closed.ok) return { ok: false, message: closed.message, cost: 0 }
  const campaign = closed.campaign
  const head = `Cycle ${cycle} is closed.${closed.message ? ` ${closed.message}` : ''}`

  if (!hadResults) return { ok: true, message: `${head} No results were pasted, so nothing in the campaign world changed because of this mission.`, cost: 0, campaign }
  if (!ai.ready) return { ok: true, message: `${head} The AI is not connected, so the results were not worked into the campaign world.`, cost: 0, campaign }
  try {
    const settled = await api.aiSettle(id)
    if (!settled.ok) throw new Stopped(settled.message)
    await stage(api, id, say, 'The results and your debrief are being worked into the campaign… this can take a minute', () => api.aiEvaluateResults(id))
    // Then the mission is written up: the game master's record and the unit's journal. The cycle stands either way.
    let journal = ' The Unit Journal has an entry for it.'
    try {
      await stage(api, id, say, 'The journal is being written up… this can take a minute', () => api.aiWriteStory(id))
    } catch (e) {
      if (!(e instanceof Stopped)) throw e
      journal = ` The journal could not be written up: ${e.message} ${STORY_BY_HAND}`
    }
    // Last, whether an emergency comes in before the team's next mission. Nothing is lost if it fails.
    try {
      await stage(api, id, say, 'Checking the radio log…', () => api.aiCallOut(id))
    } catch (e) {
      if (!(e instanceof Stopped)) throw e
    }
    return { ok: true, message: `${head} The results and your debrief have been worked into the campaign.${journal}`, cost: await spentSince(api, id, before), campaign }
  } catch (e) {
    if (!(e instanceof Stopped)) throw e
    return {
      ok: true,
      message: `${head} The results could not be worked into the campaign world: ${e.message} It can be run again in Dev mode under Game Master → Approvals.`,
      cost: await spentSince(api, id, before),
      campaign
    }
  }
}

// The team remains overnight. The day ends and the same mission is made ready for the next day, with what was
// done kept done. Then, behind the scenes, the game master works the day's results into the world, the enemy takes
// its turn on what it learned, and anything it sends after the team is added to the next day. The next day can be
// played even if that part fails: it is then the mission as it stood, without the enemy's reaction.
export async function remainOvernight(api: Api, id: string, report: RonReport, say: (line: string) => void): Promise<RunResult> {
  const ai = await api.aiView(id)
  if (!ai) return { ok: false, message: 'That campaign was not found.', cost: 0 }
  const before = lastRunOf(ai.runs)

  say('Settling in for the night…')
  const night = await api.ronMission(id, report)
  if (!night.ok) return { ok: false, message: night.message, cost: 0 }
  const campaign = night.campaign
  const day = night.mission.day ?? 2
  const head = `The team remains overnight. Day ${day} is ready`
  const send = 'Issue its order on Home.'
  if (!ai.ready) return { ok: true, message: `${head}, as the mission stood: the AI is not connected, so nothing changed overnight. ${send}`, cost: 0, campaign }

  try {
    const settled = await api.aiSettle(id)
    if (!settled.ok) throw new Stopped(settled.message)
    await stage(api, id, say, 'The day is being accounted for… this can take a minute', () => api.aiEvaluateResults(id))
    const now = await api.aiView(id)
    if (now?.worldDue) await stage(api, id, say, 'The night passes… this can take a few minutes', () => api.aiAdvanceWorld(id))
    // A follow-on: the staff are asked once a night whether the team is given a new task for tomorrow (step 5 of
    // docs/CAMPAIGN_PLAN_PROPOSAL.md). Asked only while it is due, so a night picked up again is not paid for twice.
    // A failure here never stops the day being planned: the team simply gets no follow-on tonight.
    if ((await api.aiView(id))?.followOnDue) {
      try {
        await stage(api, id, say, 'The radio watch…', () => api.aiFollowOn(id))
      } catch (e) {
        if (!(e instanceof Stopped)) throw e
      }
    }
    await stage(api, id, say, 'First light… this can take a few minutes', () => api.aiDraftMission(id))
    // The FRAGO goes with a follow-on once a task has been placed for it.
    const frago = (await api.aiView(id))?.fragoDue === true
    if (frago) await stage(api, id, say, 'A message comes in over the radio…', () => api.aiWriteFrago(id))
    const mission = await api.mission(id)
    const problems = mission?.issues.filter((i) => i.level === 'error').length ?? 0
    if (problems > 0) return { ok: false, message: `Day ${day} was made ready, but ${problems === 1 ? 'one thing in it has' : `${problems} things in it have`} to be fixed before it can be sent to the game. ${NEEDS_GM}`, cost: await spentSince(api, id, before), campaign }
    const fragoText = frago ? ' The TOC has sent the team a FRAGO: it is with the order.' : ''
    return { ok: true, message: `${head}.${fragoText} ${send}`, cost: await spentSince(api, id, before), campaign }
  } catch (e) {
    if (!(e instanceof Stopped)) throw e
    return { ok: true, message: `${head}, but the night could not be fully worked through: ${e.message} It can still be played as it stands. ${send}`, cost: await spentSince(api, id, before), campaign }
  }
}
