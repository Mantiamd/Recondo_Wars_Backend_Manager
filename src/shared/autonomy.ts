import { PLAYER_REPORT, type Proposal } from './aiJobs'
import { find, GOAL, STRENGTHS, type WorldState } from './world'

// Who decides what (proposal section 10). Everything the AI proposes belongs to a responsibility, and each
// responsibility either applies on its own or is held for the game master.
//
// This governs the player's flow, where the campaign runs straight through (decision B19): a proposal whose
// responsibility applies on its own is applied behind the scenes as before; one that is held stays waiting under
// Game Master → Approvals and the flow goes on without it. Every responsibility applies on its own unless the
// user says otherwise, so a campaign behaves as it always has until they change one.
//
// Which responsibility a proposal belongs to is decided here, by rules on what the proposal would change. It is
// never the model's own opinion of how important its change is.

export const RESPONSIBILITIES = [
  { id: 'setup', label: 'The starting picture', what: 'Areas and the enemy’s forces and sites, proposed when a map is set up.' },
  { id: 'characters', label: 'New characters', what: 'Named people proposed with the campaign background.' },
  { id: 'results', label: 'What a mission changed', what: 'Losses, destruction and what your side learned, from a mission’s results and debrief.' },
  { id: 'enemyLearns', label: 'What the enemy learns', what: 'New beliefs of the enemy about your teams. The enemy commander acts on these.' },
  { id: 'enemyRoutine', label: 'Enemy movement and routine', what: 'Between missions: forces that move, patrol, run down or withdraw.' },
  { id: 'enemyMajor', label: 'Enemy reinforcement and new sites', what: 'Between missions: a force that grows stronger, or a new camp, cache or force.' },
  { id: 'strikes', label: 'Enemy sites destroyed between missions', what: 'Between missions: an enemy site or force destroyed. In MACV-SOG it is a strike from the air, which the team hears of and may be sent to assess.' },
  { id: 'enemyGoals', label: 'Enemy goals', what: 'The count of an enemy goal moving, between missions or from a mission’s results, or a goal given up.' },
  { id: 'intel', label: 'Intel reports and leads or taskings', what: 'What goes onto the briefing officer’s screens for the team to read.' },
  { id: 'callOuts', label: 'Call-outs', what: 'An emergency that replaces the team’s planned mission: a downed aircrew, a mortar firing on the base.' },
  { id: 'followOns', label: 'Follow-ons', what: 'A new task sent to a team in the field during a night out, for its next day, with a FRAGO.' },
  { id: 'playerReports', label: 'Player reports', what: 'Spot reports your players send from their team board on the web.' }
] as const
export type ResponsibilityId = (typeof RESPONSIBILITIES)[number]['id']

// auto: applied at once and logged. hold: waits for the game master's decision.
export const AUTONOMY_MODES = [
  { id: 'auto', label: 'Applies on its own' },
  { id: 'hold', label: 'Waits for the game master' }
] as const
export type AutonomyMode = (typeof AUTONOMY_MODES)[number]['id']

export type Autonomy = Record<ResponsibilityId, AutonomyMode>

export const DEFAULT_AUTONOMY: Autonomy = Object.fromEntries(RESPONSIBILITIES.map((r) => [r.id, 'auto'])) as Autonomy

// Reads stored or typed settings. Anything missing or not understood applies on its own, as it always has.
export function cleanAutonomy(value: unknown): Autonomy {
  const given = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  // Sites destroyed between missions were enemy routine before they had their own heading: a campaign that held that
  // holds these too until it says otherwise.
  const said = (id: string) => (id === 'strikes' && !(id in given) ? given.enemyRoutine : given[id])
  return Object.fromEntries(RESPONSIBILITIES.map((r) => [r.id, said(r.id) === 'hold' ? 'hold' : 'auto'])) as Autonomy
}

export const responsibilityLabel = (id: ResponsibilityId): string => RESPONSIBILITIES.find((r) => r.id === id)!.label

// The responsibility a proposal belongs to, from what it would change. `state` is the world as it stands, so a
// change of strength can be told from the strength the entity has now.
export function responsibilityOf(proposal: Pick<Proposal, 'job' | 'change'>, state: WorldState): ResponsibilityId {
  const { change, job } = proposal
  if (job === PLAYER_REPORT) return 'playerReports'
  if (change.op === 'lead' && change.item.callOut) return 'callOuts'
  if (change.op === 'lead' && change.item.followOn) return 'followOns'
  if (change.op === 'report' || change.op === 'lead') return 'intel'
  if (change.op !== 'remove') {
    if (change.table === 'knowledge' && change.values.side === 'opfor') return 'enemyLearns'
    if (change.table === 'entity' && change.op === 'create' && change.values.kind === 'character') return 'characters'
  }
  if (change.op === 'update' && change.table === 'entity' && find(state, 'entity', change.id)?.values.kind === GOAL) return 'enemyGoals'
  if (job === 'writeBackstory') return 'characters'
  if (job === 'setupCampaign') return 'setup'
  if (job === 'advanceWorld') {
    if (change.op === 'update' && change.table === 'entity' && change.values.status === 'destroyed') {
      const entity = find(state, 'entity', change.id)
      if (entity?.values.side === 'opfor' && entity.values.status !== 'destroyed') return 'strikes'
    }
    if (change.op === 'create') return change.table === 'entity' ? 'enemyMajor' : 'enemyRoutine'
    if (change.op === 'update' && change.table === 'entity' && typeof change.values.strength === 'string') {
      const bands = STRENGTHS as readonly string[]
      const now = bands.indexOf(String(find(state, 'entity', change.id)?.values.strength ?? ''))
      if (bands.indexOf(change.values.strength) > now) return 'enemyMajor'
    }
    return 'enemyRoutine'
  }
  return 'results'
}

// Whether a proposal is held for the game master rather than applied behind the scenes.
export const isHeld = (proposal: Pick<Proposal, 'job' | 'change'>, state: WorldState, autonomy: Autonomy): boolean => autonomy[responsibilityOf(proposal, state)] === 'hold'
