import { formatGameTime } from './mission'
import type { Side, WorldRecord, WorldState } from './world'

// What a side believes now, as an AI job is given it: the newest first, each with the day it was learned, so what is
// old can be told from what is fresh.

// The most beliefs of one side a job is given. A long campaign only ever adds to them, and the oldest say least about
// where anyone is now. They stay in the campaign and on its screens.
export const MAX_BELIEFS = 40

const learnedAt = (k: WorldRecord): string => (typeof k.values.learned === 'string' ? k.values.learned : '')

export function beliefsHeld(state: WorldState, side: Side, about: (k: WorldRecord) => boolean = () => true): WorldRecord[] {
  return state.knowledge
    .filter((k) => k.values.side === side && k.values.status !== 'superseded' && about(k))
    .sort((a, b) => learnedAt(b).localeCompare(learnedAt(a)) || b.id - a.id)
    .slice(0, MAX_BELIEFS)
}

// The day a belief was learned, in words. Left out when it is not known.
export const learnedOn = (k: WorldRecord): { learned?: string } => (learnedAt(k) ? { learned: formatGameTime(learnedAt(k)) } : {})
