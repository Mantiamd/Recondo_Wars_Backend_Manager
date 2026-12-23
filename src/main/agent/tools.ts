import { SIGN_TEXT } from '../../shared/ending'
import type { MissionView, RwbmApi } from '../../shared/api'
import { AGGRESSOR_IDS } from '../../shared/aggressors'
import { costSummary } from '../../shared/aiJobs'
import { RESPONSIBILITIES } from '../../shared/autonomy'
import { getGuidance } from '../../shared/guidance'
import { targetKind } from '../../shared/recipes'
import { MAPS } from '../../shared/maps'
import { EMPLACED_RESULT_ID, RON_RESULT_ID, type Mission } from '../../shared/mission'
import { SENSOR_RESULT_ID } from '../../shared/sensors'
import { getProfile, PROFILE_IDS } from '../../shared/profiles'
import { buildWorld, prepareMission, type RunResult } from '../../shared/runThrough'
import type { AgentTool } from './mcp'

// The agent's tools (docs/CAMPAIGN_PLAN_PROPOSAL.md, Part 2): the game master's calls of the app's own API, through the
// same handlers the window and the end-to-end runner use. Game master only (the user, 8 December 2026): the agent
// never does the team's part, so the calls for it are simply not here: choosing or answering a lead or tasking, a
// patrol, a call-out, who goes or who is in support, writing rw_import.txt, pasting or reading results, a night out,
// voiding or closing a mission (which carries the team's debrief). Nor anything outside the campaign: passwords, the
// AI key, Player Access and publishing, copying, importing or deleting campaigns. `tests/agent.test.ts` holds the list.

export const AGENT_INSTRUCTIONS = [
  'This is the Recondo Wars Backend Manager: the app that runs persistent Arma 3 campaigns beside the RW_2 mod. You act as its game master only.',
  'You may create campaigns, lay out and change the world, set the campaign plan (draft_plan turns the user’s own words into a draft for them to look over; set_plan puts a plan in force), run the game master’s AI jobs, decide proposals held for approval, and read everything the game master sees.',
  'You never do the team’s part, and the tools for it are not offered: the players choose their leads, patrols and call-outs, say who goes, send the mission to the game, paste the results and fill in the debrief, in the app’s window or on their boards. When a chain stops because the team must act, say so and stop.',
  'AI jobs are billed to the user’s API key and held to the campaign’s spending limit per cycle; say what each cost. Every change you make to the world is recorded in the history as made by the agent.'
].join(' ')

const ID = { campaignId: { type: 'string', description: 'The campaign’s id, from list_campaigns.' } }
const schema = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: 'object', properties: { ...ID, ...properties }, required: ['campaignId', ...required], additionalProperties: false })
const text = (value: unknown) => JSON.stringify(value, null, 1)
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const result = (r: { ok: boolean; message?: string }, value?: unknown): string | { error: string } => (r.ok ? (value === undefined ? r.message || 'Done.' : text(value)) : { error: r.message ?? 'It could not be done.' })

// What the agent reads of the mission: the game master's view less what is the players' own and goes back to the game
// untouched (where each stood at a RON, the mines they left, the sensors they planted, with Steam UIDs), and less the
// photos, which are images.
const PLAYERS_OWN_RESULTS = new Set([SENSOR_RESULT_ID, RON_RESULT_ID, EMPLACED_RESULT_ID])
const PLAYERS_OWN_FIELDS = ['sensors', 'ronSaves', 'emplaced'] as const
export function agentMissionView(view: MissionView) {
  const mission: Record<string, unknown> = { ...view.mission }
  for (const key of PLAYERS_OWN_FIELDS) {
    if (mission[key] !== undefined) mission[key] = 'kept by the app'
  }
  const out: Record<string, unknown> = { ...view, mission, results: view.results.map((r) => (PLAYERS_OWN_RESULTS.has(r.id) ? { ...r, fields: [] } : r)) }
  delete out.photos
  return out
}

// The parts of a mission draft that are the game master's (the Mission Builder). Everything else (its team, who goes and
// who is in support, the map the team chose, a patrol or a call-out, the order, the days) stays as stored.
export const GM_MISSION_FIELDS = ['title', 'guidance', 'concept', 'instructions', 'sections', 'notes', 'debug', 'forecast', 'startTime'] as const

// A linked campaign's names and teams come from the roster, which this entry does not have.
const ROSTER_KEYS: Record<string, string[]> = { team: ['name'], person: ['name', 'team'] }

// The AI jobs the agent may start one by one. Each is the game master's in the window too.
export const AGENT_AI_JOBS = ['advanceWorld', 'findOpportunities', 'draftMission', 'writeOpord', 'evaluateResults', 'callOut', 'followOn', 'writeFrago', 'writeStory', 'writeBackstory', 'setupCampaign'] as const

export function agentTools(api: RwbmApi): AgentTool[] {
  const campaignOf = async (id: unknown) => (await api.listCampaigns()).find((c) => c.id === id)
  const runSay = async (run: (say: (line: string) => void) => Promise<RunResult>) => {
    const lines: string[] = []
    const r = await run((line) => lines.push(line))
    const stops = [r.choose ? 'The team must choose a lead in the S-3 Shop before the mission is planned.' : '', r.callOut ? 'A call-out waits for the team to answer in the S-3 Shop.' : ''].filter(Boolean)
    const out = { ok: r.ok, message: r.message, cost: `$${r.cost.toFixed(2)}`, ...(stops.length > 0 ? { waitingOnTheTeam: stops } : {}), progress: lines }
    return r.ok ? text(out) : { error: text(out) }
  }

  const tools: AgentTool[] = [
    {
      name: 'list_campaigns',
      description: 'Every campaign and single mission on this computer: id, name, profile, enemy, maps, cycle and game time.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: async () => text((await api.listCampaigns()).map((c) => ({ id: c.id, name: c.name, kind: c.kind ?? 'campaign', profile: c.profileId, enemy: c.aggressorId, maps: c.maps, cycle: c.cycle, gameTime: c.gameTime })))
    },
    {
      name: 'create_campaign',
      description: 'Creates a campaign. profileId: sog (MACV-SOG) or seal (SEAL Teams). maps: world names. gameTime (YYYY-MM-DDTHH:MM) is the first morning; left out, the start of the profile’s period. Teams and people are added after with change_world.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          profileId: { type: 'string', enum: [...PROFILE_IDS] },
          aggressorId: { type: 'string', enum: [...AGGRESSOR_IDS] },
          maps: { type: 'array', items: { type: 'string', enum: MAPS.map((m) => m.worldName) } },
          gameTime: { type: 'string' }
        },
        required: ['name', 'profileId', 'aggressorId', 'maps'],
        additionalProperties: false
      },
      run: async (a) => {
        const r = await api.createCampaign({ name: str(a.name), profileId: a.profileId as never, aggressorId: a.aggressorId as never, maps: Array.isArray(a.maps) ? (a.maps as string[]) : [], ...(str(a.gameTime) ? { gameTime: str(a.gameTime) } : {}) })
        return r.ok ? text({ id: r.campaign.id, name: r.campaign.name }) : { error: r.message }
      }
    },
    {
      name: 'campaign_status',
      description: 'Where a campaign stands: the working team’s mission (status, day, map, type), what waits on the team, the plan’s step due, proposals waiting, and the AI’s spend this cycle.',
      inputSchema: schema(),
      run: async (a) => {
        const id = str(a.campaignId)
        const [campaign, view, ai, plan] = await Promise.all([campaignOf(id), api.mission(id), api.aiView(id), api.campaignPlan(id)])
        if (!campaign || !view || !ai) return { error: 'That campaign was not found.' }
        const m = view.mission
        return text({
          campaign: { name: campaign.name, profile: campaign.profileId, cycle: campaign.cycle, gameTime: campaign.gameTime, maps: campaign.maps, ...(view.endDate ? { endsOn: view.endDate } : {}), ...(view.tourOver ? { over: view.tourOverText ?? true } : {}), ...(view.ending?.ended ? { ended: view.ending.ended } : {}), ...(view.ending?.signs.length ? { couldEnd: view.ending.signs.map((s) => SIGN_TEXT[s.why]) } : {}) },
          mission: { cycle: m.cycle, status: m.status, day: m.day ?? 1, map: m.map, title: m.title, team: m.team, missionType: m.missionType, instructions: m.instructions.length, orderWritten: m.brief !== undefined, clock: view.time },
          ...(view.choice ? { leadChoice: view.choice } : {}),
          ...(view.callOut ? { callOut: view.callOut } : {}),
          ...(plan?.progress ? { plan: { due: plan.progress.due, sessionsPlayed: plan.progress.sessionsGoneOut, over: plan.progress.over } } : {}),
          ...(plan?.draft ? { planDraftWaiting: true } : {}),
          ai: { ready: ai.ready, ...(ai.notReady ? { notReady: ai.notReady } : {}), worldDue: ai.worldDue, proposalsWaiting: ai.proposals.filter((p) => p.status === 'pending').length, held: ai.held ?? 0, cycleCost: ai.cycleCost, cycleLimit: ai.cycleLimit, totals: costSummary(ai.runs) }
        })
      }
    },
    {
      name: 'get_mission',
      description: 'The working team’s mission in full, as the game master’s Mission Builder shows it: the enemy’s placements, the checks, the order, the results.',
      inputSchema: schema(),
      run: async (a) => {
        const view = await api.mission(str(a.campaignId))
        return view ? text(agentMissionView(view)) : { error: 'That campaign was not found.' }
      }
    },
    {
      name: 'save_mission_draft',
      description: `Saves the game master’s parts of the working team’s mission draft (the Mission Builder): ${GM_MISSION_FIELDS.join(', ')}. Only while it is a draft; the rest (team, who goes, map, patrol or call-out, the order) stays as it is. Nothing is sent to the game; the team sends it from the S-3 Shop.`,
      inputSchema: schema({ mission: { type: 'object', description: 'The mission, as get_mission returns it under mission; only the game master’s parts are taken.' } }, ['mission']),
      run: async (a) => {
        const id = str(a.campaignId)
        const view = await api.mission(id)
        if (!view) return { error: 'That campaign was not found.' }
        if (view.mission.status !== 'draft') return { error: 'The mission is no longer a draft: it has gone to the game.' }
        const given = typeof a.mission === 'object' && a.mission !== null ? (a.mission as Record<string, unknown>) : {}
        const mission: Record<string, unknown> = { ...view.mission }
        for (const key of GM_MISSION_FIELDS) {
          if (key in given) mission[key] = given[key]
        }
        return result(await api.saveMission(id, mission as unknown as Mission), undefined)
      }
    },
    {
      name: 'give_follow_on',
      description: 'Gives the team in the field a follow-on for the next day of its mission, as the game master may by hand: a new task sent with a FRAGO during a night out. Only while that day is a draft, one a day, on the map the team is on. Then place its task in the draft (save_mission_draft: every task new that day is the follow-on’s) and run writeFrago. followOn: { missionType, targetKind, target, grid, summary }; targetKind is one of the type’s target kinds (its id, from get_briefing’s types, or its label), or left out.',
      inputSchema: schema({ followOn: { type: 'object' } }, ['followOn']),
      run: async (a) => {
        const r = await api.giveFollowOn(str(a.campaignId), a.followOn)
        return r.ok ? 'The follow-on is given.' : { error: r.message }
      }
    },
    {
      name: 'set_working_team',
      description: 'Chooses which team’s mission the mission tools and AI jobs work on. It does not say who goes.',
      inputSchema: schema({ teamId: { type: 'integer' } }, ['teamId']),
      run: async (a) => result(await api.setWorkingTeam(str(a.campaignId), Number(a.teamId)))
    },
    {
      name: 'get_world',
      description: 'The campaign’s world: theaters, areas, entities (the truth), teams, people and each side’s beliefs, and the newest history events.',
      inputSchema: schema({ events: { type: 'integer', description: 'How many of the newest history events to include (default 30).' } }),
      run: async (a) => {
        const view = await api.world(str(a.campaignId))
        if (!view) return { error: 'That campaign was not found.' }
        const n = typeof a.events === 'number' && a.events >= 0 ? Math.min(500, Math.floor(a.events)) : 30
        return text({ state: view.state, events: view.events.slice(-n) })
      }
    },
    {
      name: 'change_world',
      description: 'One change to the world through the app’s change service, checked like a person’s edit and recorded as made by the agent. change: { op: "create", table, values } | { op: "update", table, id, values } | { op: "delete", table, id }. Tables: theater, area, entity, team, person, knowledge.',
      inputSchema: schema({ change: { type: 'object' }, reason: { type: 'string' } }, ['change', 'reason']),
      run: async (a) => {
        const change = (typeof a.change === 'object' && a.change !== null ? a.change : {}) as { op?: string; table?: string; id?: number; values?: Record<string, unknown> }
        const linked = ROSTER_KEYS[change.table ?? '']
        if (change.op === 'update' && linked && Object.keys(change.values ?? {}).some((k) => linked.includes(k))) {
          const record = (await api.world(str(a.campaignId)))?.state[change.table as 'team' | 'person']?.find((r) => r.id === change.id)
          if (record && (record.values.rosterTeam || record.values.member)) return { error: 'That record is linked to the roster: change its name or team on the Roster screen in the app.' }
        }
        const r = await api.changeWorld(str(a.campaignId), a.change as never, str(a.reason))
        return r.ok ? text({ ok: true, lastEvent: r.events.at(-1) }) : { error: r.message }
      }
    },
    {
      name: 'correct_world',
      description: 'Undoes one history event with a correction event that says why. Events are never removed.',
      inputSchema: schema({ eventId: { type: 'integer' }, reason: { type: 'string' } }, ['eventId', 'reason']),
      run: async (a) => {
        const r = await api.correctWorld(str(a.campaignId), Number(a.eventId), str(a.reason))
        return r.ok ? text({ ok: true, lastEvent: r.events.at(-1) }) : { error: r.message }
      }
    },
    {
      name: 'get_briefing',
      description: 'The intel reports and the leads or taskings, with their status, and the mission types of the campaign with the target kinds each may be about (a lead’s or follow-on’s targetKind).',
      inputSchema: schema(),
      run: async (a) => {
        const r = await api.getBriefing(str(a.campaignId))
        if (!r.ok) return { error: r.message }
        const campaign = await campaignOf(a.campaignId)
        const types = campaign ? getGuidance(campaign.profileId).missionTypes.map((t) => ({ id: t.id, label: t.label, targetKinds: (t.targets ?? []).map((k) => ({ kind: k.kind, label: targetKind(k.kind)?.label ?? k.kind })) })) : []
        return text({ ...r.briefing, missionTypes: types })
      }
    },
    {
      name: 'get_assets',
      description: 'The enemy’s assets in this campaign: variants, the systems switched off, classnames.',
      inputSchema: schema(),
      run: async (a) => {
        const assets = await api.campaignAssets(str(a.campaignId))
        return assets ? text(assets) : { error: 'That campaign was not found.' }
      }
    },
    {
      name: 'set_assets',
      description: 'Replaces the enemy’s assets for this campaign (Enemy Assets), as get_assets returns them.',
      inputSchema: schema({ assets: { type: 'array' } }, ['assets']),
      run: async (a) => {
        const r = await api.setCampaignAssets(str(a.campaignId), a.assets as never)
        return r.ok ? 'Saved.' : { error: r.message }
      }
    },
    {
      name: 'get_plan',
      description: 'The campaign plan, where it stands step by step, and any draft waiting to be looked over.',
      inputSchema: schema(),
      run: async (a) => {
        const view = await api.campaignPlan(str(a.campaignId))
        return view ? text(view) : { error: 'That campaign was not found.' }
      }
    },
    {
      name: 'draft_plan',
      description: 'The game master AI drafts a campaign plan from words (billed). The draft is kept for the user to look over on the Campaign Plan screen and is not in force until saved with set_plan. Read it with get_plan.',
      inputSchema: schema({ words: { type: 'string', description: 'The campaign wanted, in plain words.' } }, ['words']),
      run: async (a) => result(await api.aiDraftPlan(str(a.campaignId), str(a.words)))
    },
    {
      name: 'set_plan',
      description: 'Puts a campaign plan in force (an empty plan takes it away), checked as the Campaign Plan screen checks it. Ask the user before replacing one they made.',
      inputSchema: schema({ plan: { type: 'object', description: 'As get_plan returns it under plan or draft.plan.' } }, ['plan']),
      run: async (a) => {
        const r = await api.setCampaignPlan(str(a.campaignId), a.plan as never)
        return r.ok ? text({ plan: r.plan, progress: r.progress }) : { error: r.message }
      }
    },
    {
      name: 'discard_plan_draft',
      description: 'Throws away the plan draft waiting to be looked over.',
      inputSchema: schema(),
      run: async (a) => result(await api.discardPlanDraft(str(a.campaignId)))
    },
    {
      name: 'get_objective',
      description: 'The campaign objective (the one enemy person or site the campaign works toward through find, fix and finish): whether it is on, the target, the words the players are told, how it is finished, the enemy people and sites that could be it, and what stands in its way.',
      inputSchema: schema(),
      run: async (a) => {
        const view = await api.campaignObjective(str(a.campaignId))
        return view ? text(view) : { error: 'That campaign was not found.' }
      }
    },
    {
      name: 'set_objective',
      description: 'Sets the campaign objective, checked as the Campaign Plan screen checks it: on (true or false) and, to change it, objective { entity (an enemy entity id from get_objective candidates), words (what the players are told, no grid), finish { missionType, targetKind } (one of get_objective finishes), yieldsNeeded (1 to 5) }. Switching off keeps the objective. Ask the user before replacing one they chose.',
      inputSchema: schema({ on: { type: 'boolean' }, objective: { type: 'object' } }, ['on']),
      run: async (a) => {
        const r = await api.setCampaignObjective(str(a.campaignId), { on: a.on === true, ...(a.objective && typeof a.objective === 'object' ? { objective: { ...(a.objective as object), by: 'user' } } : {}) })
        return r.ok ? text({ setting: r.setting, ...(r.problem ? { problem: r.problem } : {}) }) : { error: r.message }
      }
    },
    {
      name: 'count_chain_step',
      description: 'Counts a step of the campaign chain by the game master’s word, at the stage it is at now (get_objective: stage and mayCount): result "yield" at find, "fixed" or "moved" at fix, "finished" or "moved" at finish, with a note saying why it counts and optionally the report id it rests on. For where the game missed what the team did, or a campaign played before its chain began. Ask the user first.',
      inputSchema: schema({ result: { type: 'string' }, note: { type: 'string' }, report: { type: 'integer' } }, ['result', 'note']),
      run: async (a) => {
        const r = await api.countChainStep(str(a.campaignId), { result: str(a.result), note: str(a.note), ...(typeof a.report === 'number' ? { report: a.report } : {}) })
        return r.ok ? text(await api.campaignObjective(str(a.campaignId))) : { error: r.message }
      }
    },
    {
      name: 'build_world',
      description: 'Lays out the campaign world on one map and writes its background, as Campaign Setup does (billed; a few minutes).',
      inputSchema: schema({ map: { type: 'string' }, guidance: { type: 'string' } }, ['map']),
      run: async (a) => runSay((say) => buildWorld(api, str(a.campaignId), str(a.map), str(a.guidance), say))
    },
    {
      name: 'prepare_mission',
      description: 'Gets the working team’s next mission ready, as the S-3 Shop’s Get Mission does: the world moved on, reports and leads or a tasking, the mission planned and the order written (billed). It stops where the team must act (choosing a lead, answering a call-out, saying who goes) and never sends anything to the game.',
      inputSchema: schema(),
      run: async (a) => {
        const id = str(a.campaignId)
        const campaign = await campaignOf(id)
        if (!campaign) return { error: 'That campaign was not found.' }
        const words = { briefer: getProfile(campaign.profileId).briefer.title, order: getGuidance(campaign.profileId).order.document }
        return runSay((say) => prepareMission(api, id, words, say))
      }
    },
    {
      name: 'run_ai_job',
      description: `Starts one of the game master’s AI jobs by hand, as on the Game Master screens (billed). Its proposals wait under get_proposals unless they apply on their own. setupCampaign takes map and guidance; writeBackstory takes guidance and again; writeStory takes again.`,
      inputSchema: schema({ job: { type: 'string', enum: [...AGENT_AI_JOBS] }, map: { type: 'string' }, guidance: { type: 'string' }, again: { type: 'boolean' } }, ['job']),
      run: async (a) => {
        const id = str(a.campaignId)
        const again = a.again === true
        const run = {
          advanceWorld: () => api.aiAdvanceWorld(id),
          findOpportunities: () => api.aiFindOpportunities(id),
          draftMission: () => api.aiDraftMission(id),
          writeOpord: () => api.aiWriteOpord(id),
          evaluateResults: () => api.aiEvaluateResults(id),
          callOut: () => api.aiCallOut(id),
          followOn: () => api.aiFollowOn(id),
          writeFrago: () => api.aiWriteFrago(id),
          writeStory: () => api.aiWriteStory(id, again),
          writeBackstory: () => api.aiWriteBackstory(id, str(a.guidance) || undefined, again),
          setupCampaign: () => api.aiSetupCampaign(id, str(a.map), str(a.guidance) || undefined)
        }[a.job as (typeof AGENT_AI_JOBS)[number]]
        if (!run) return { error: `Not a job the agent may start: ${String(a.job)}.` }
        return result(await run())
      }
    },
    {
      name: 'get_proposals',
      description: 'What the AI jobs proposed: the ones waiting (default) or all.',
      inputSchema: schema({ all: { type: 'boolean' } }),
      run: async (a) => {
        const ai = await api.aiView(str(a.campaignId))
        if (!ai) return { error: 'That campaign was not found.' }
        return text(ai.proposals.filter((p) => a.all === true || p.status === 'pending').map(({ id, job, cycle, change, summary, reason, problem, status, note }) => ({ id, job, cycle, change, summary, reason, problem, status, note })))
      }
    },
    {
      name: 'decide_proposal',
      description: 'Approves or rejects one waiting proposal, as on Approvals. An approved one is applied through the change service.',
      inputSchema: schema({ proposalId: { type: 'integer' }, approve: { type: 'boolean' }, note: { type: 'string' } }, ['proposalId', 'approve']),
      run: async (a) => result(await api.aiDecide(str(a.campaignId), Number(a.proposalId), a.approve === true, str(a.note) || undefined))
    },
    {
      name: 'settle_proposals',
      description: 'Applies every waiting proposal the app can apply and sets aside the rest, as running straight through does. Held ones stay for the game master.',
      inputSchema: schema(),
      run: async (a) => result(await api.aiSettle(str(a.campaignId)))
    },
    {
      name: 'set_autonomy',
      description: `Which kinds of AI change apply on their own ("auto") and which wait for the game master ("hold"). Kinds: ${RESPONSIBILITIES.map((r) => r.id).join(', ')}.`,
      inputSchema: schema({ autonomy: { type: 'object', additionalProperties: { type: 'string', enum: ['auto', 'hold'] } } }, ['autonomy']),
      run: async (a) => {
        const ai = await api.aiView(str(a.campaignId))
        if (!ai) return { error: 'That campaign was not found.' }
        return result(await api.aiSetAutonomy(str(a.campaignId), { ...ai.autonomy, ...(a.autonomy as object) } as never))
      }
    },
    {
      name: 'set_cycle_limit',
      description: 'Sets or lowers the most the AI may spend in one cycle, in dollars. The agent may never raise or remove a limit the user set: only the user may.',
      inputSchema: schema({ limit: { type: 'number' } }, ['limit']),
      run: async (a) => {
        const ai = await api.aiView(str(a.campaignId))
        if (!ai) return { error: 'That campaign was not found.' }
        if (typeof a.limit !== 'number' || !(a.limit >= 0)) return { error: 'Give the limit in dollars.' }
        if (ai.cycleLimit !== null && a.limit > ai.cycleLimit) return { error: `The limit is $${ai.cycleLimit.toFixed(2)}: only the user may raise it, in the app.` }
        return result(await api.aiSetCycleLimit(str(a.campaignId), a.limit))
      }
    },
    {
      name: 'set_campaign_end',
      description: 'The campaign’s end date (YYYY-MM-DD), or "" for none.',
      inputSchema: schema({ date: { type: 'string' } }, ['date']),
      run: async (a) => result(await api.setCampaignEnd(str(a.campaignId), str(a.date)))
    },
    {
      name: 'set_enemy_orders',
      description: 'The enemy commander’s orders from higher, or "" for none. The game master’s; never shown to players.',
      inputSchema: schema({ orders: { type: 'string' } }, ['orders']),
      run: async (a) => result(await api.setEnemyOrders(str(a.campaignId), str(a.orders)))
    },
    {
      name: 'get_campaign_record',
      description: 'The game master’s record of the campaign (the truth, and the enemy commander’s own record).',
      inputSchema: schema(),
      run: async (a) => {
        const record = await api.campaignRecord(str(a.campaignId))
        return record ? text(record) : { error: 'That campaign was not found.' }
      }
    },
    {
      name: 'get_journal',
      description: 'The unit’s own journal: the players’ story.',
      inputSchema: schema(),
      run: async (a) => {
        const journal = await api.journal(str(a.campaignId))
        return journal ? text(journal) : { error: 'That campaign was not found.' }
      }
    }
  ]
  return tools
}
