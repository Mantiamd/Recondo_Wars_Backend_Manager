// How a campaign ends (docs/CAMPAIGN_ENDING_PROPOSAL.md, the user's decisions of 23 December 2026). The app says when a
// campaign could end; only the game master ends it. An ended campaign is kept as it stood: it can be read, a past result
// can be corrected, and the game master can reopen it at any time. Nothing else in it changes, whichever screen, job or
// player asks: the check is in the main process (`CampaignSummary.ended`), not only on the buttons.
//
// Pure: used by the main process, the window and the tests.

// The setting that says the campaign has ended (JSON, CampaignEnded). Absent: it is running.
export const ENDED_KEY = 'campaign.ended'
// The signs the game master has already chosen to play on past (JSON, a list of EndSign marks).
export const PLAYED_ON_KEY = 'campaign.playedOn'
// Set while the campaign stands at an end where the enemy's side has been released (otherSide.ts), even if it was taken back
// since: the players may have read it, so reopening asks whether the enemy moves first.
export const ENEMY_SIDE_READ_KEY = 'campaign.enemySideRead'

// Why it ended: the objective was finished, the end date passed, the plan's sessions were played, or none of these and
// the game master chose to.
export const END_REASONS = ['objective', 'date', 'sessions', 'choice'] as const
export type EndReason = (typeof END_REASONS)[number]

export interface CampaignEnded {
  // Real time, ISO. The campaign's own clock stands still from here, so its game time says when in the campaign.
  at: string
  why: EndReason
}

// What anyone is told who asks an ended campaign to change.
export const ENDED_TEXT = 'The campaign has ended, so nothing in it changes. The game master can reopen it in Dev mode, on Campaign Setup.'

export function readEnded(stored: string | undefined): CampaignEnded | undefined {
  if (!stored) return undefined
  try {
    const v = JSON.parse(stored) as Partial<CampaignEnded> | null
    // Whatever else is wrong with it, a campaign marked as ended is never taken for a running one.
    return { at: typeof v?.at === 'string' ? v.at : '', why: END_REASONS.includes(v?.why as EndReason) ? (v!.why as EndReason) : 'choice' }
  } catch {
    return { at: '', why: 'choice' }
  }
}

// A sign that the campaign could end now. `mark` tells this one from a later one of the same kind (another objective, a
// new end date, a longer plan), so playing on past one never hides the next.
export interface EndSign {
  why: Exclude<EndReason, 'choice'>
  mark: string
}

export interface EndFacts {
  // When the objective that is finished was set; undefined while none is.
  objectiveDone?: string
  // The end date, once the campaign's clock is past it.
  datePast?: string
  // The plan's most sessions, once they have all been played.
  sessionsPlayed?: number
}

export function endSigns(facts: EndFacts): EndSign[] {
  return [
    ...(facts.objectiveDone !== undefined ? [{ why: 'objective' as const, mark: `objective:${facts.objectiveDone}` }] : []),
    ...(facts.datePast !== undefined ? [{ why: 'date' as const, mark: `date:${facts.datePast}` }] : []),
    ...(facts.sessionsPlayed !== undefined ? [{ why: 'sessions' as const, mark: `sessions:${facts.sessionsPlayed}` }] : [])
  ]
}

export function readPlayedOn(stored: string | undefined): string[] {
  try {
    const v = JSON.parse(stored ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((m): m is string => typeof m === 'string') : []
  } catch {
    return []
  }
}

// Said to the game master and, on the guide, to the players: nothing here is the enemy's side.
export const SIGN_TEXT: Record<EndSign['why'], string> = {
  objective: 'The campaign objective is finished.',
  date: 'The campaign’s clock is past its end date.',
  sessions: 'The campaign’s planned sessions have all been played.'
}

// Said of an ended campaign.
export const END_REASON_TEXT: Record<EndReason, string> = {
  objective: 'Its objective was finished.',
  date: 'Its clock was past its end date.',
  sessions: 'Its planned sessions had all been played.',
  choice: 'The game master ended it.'
}

// Where the campaign stands toward its end, on MissionView. Undefined for a single mission, which has no ending.
export interface EndingView {
  ended?: CampaignEnded
  // The signs that it could end now which the game master has not played on past. None while a team is out.
  signs: EndSign[]
  // Why it cannot be ended this minute, in words, or undefined when it can.
  blocked?: string
  // Ended only: what reopening must be given, or it would be over again at once. `after`: the end date is past, the
  // campaign's own date being this. `played`: the plan's sessions are all played, being this many.
  reopen?: { after?: string; played?: number }
  // Ended only: the enemy's side is released, so the players can read it now (otherSide.ts).
  released?: true
  // Ended only: it has been released at this end, now or before it was taken back, so the players may have read it.
  enemySideRead?: true
}

// What the game master gives with Reopen: a new end date ("" for none) and the plan's new length (null for none); and, when
// the players may have read the enemy's side, whether the enemy moves first (true) or it goes on as it is.
export interface ReopenChoice {
  endDate?: string
  sessions?: number | null
  enemyFirst?: boolean
}

// Said to the game master before reopening a campaign whose enemy's side was released (the user's words).
export const ENEMY_SIDE_READ_TEXT = 'Your players may have read where the enemy is. Reopening hides it again, but they will not have forgotten.'
