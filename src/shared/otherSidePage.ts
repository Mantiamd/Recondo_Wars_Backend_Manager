import type { LandingUse } from './habits'
import type { EnemyOutcome } from './outcome'

// The page of The Other Side: what is on it, its parts and their names. How it is built, and who may see it, is
// otherSide.ts. This file imports only types, so the players' page may use it (tests/webBundle.test.ts).

// What became of something the enemy had on a mission: the team and it met; it was there and never touched; the game never
// brought it up (nobody came near, or it was never called); or the results do not say.
export const FATES = ['met', 'untouched', 'notUp', 'unknown'] as const
export type Fate = (typeof FATES)[number]
export const FATE_WORDS: Record<Fate, string> = {
  met: 'Met the team',
  untouched: 'There, and never touched',
  notUp: 'Never called or brought up',
  unknown: 'Not recorded'
}

export interface EnemyPlacement {
  id: string
  name: string
  // What it was, by the system's own label: "Area Patrol".
  what: string
  // Eight digits each; an enemy with several positions (guns) has several.
  grids: string[]
  fate: Fate
  // Its own men lost and those it killed, when the game counted them.
  lost?: number
  killed?: number
  // The nearest of the team's landings: how far, and which.
  landing?: { use: LandingUse; metres: number }
}

export interface Believed {
  id: string
  text: string
  grid?: string
  status: string
  // Held when the team went out, or brought home from this mission.
  when: 'before' | 'after'
  // How far off it was from the thing it was about, when that thing was on this mission.
  off?: number
}

export interface Spotted {
  by: string
  day: number
  // The game's clock ("09:01") and place, when it gave them.
  clock?: string
  grid?: string
}

export interface PageLanding {
  use: LandingUse
  method: string
  grid: string
  time: string
  day?: number
  // Who was near enough to notice, nearest first; undefined when the app does not judge it (a boat, on foot).
  seenBy?: { name: string; metres: number }[]
}

export interface OtherMission {
  // The mission's first cycle, which names it.
  cycle: number
  title: string
  map: string
  // The map's width in metres, for drawing on its sheet.
  metres?: number
  team?: string
  wentOut?: string
  days: number
  account?: string
  enemy?: EnemyPlacement[]
  believed?: Believed[]
  spotted?: Spotted[]
  landings?: PageLanding[]
  // What the enemy commander made of it, by turn.
  commander?: { title: string; text: string }[]
}

export interface PageCharacter {
  id: string
  name: string
  role: string
  became: string
}

export interface OtherWhole {
  outcome?: EnemyOutcome
  verdict?: string
  background?: string
  plan?: { cycle: number; gameTime: string; text: string }[]
  people?: PageCharacter[]
}

export interface OtherSidePage {
  endedOn: string
  missions: OtherMission[]
  whole: OtherWhole
}

export const MISSION_PARTS = ['account', 'enemy', 'believed', 'spotted', 'landings', 'commander'] as const
export type MissionPart = (typeof MISSION_PARTS)[number]
export const WHOLE_PARTS = ['outcome', 'verdict', 'background', 'plan', 'people'] as const
export type WholePart = (typeof WHOLE_PARTS)[number]
export const PART_WORDS: Record<MissionPart | WholePart, string> = {
  account: 'Both sides of it',
  enemy: 'What the enemy had there',
  believed: 'What you believed',
  spotted: 'Where you were spotted',
  landings: 'Your landings, and who noticed',
  commander: 'What the enemy commander made of it',
  outcome: 'How it came out for the enemy',
  verdict: 'The verdict',
  background: 'What was really behind it',
  plan: 'The enemy’s plan, as it changed',
  people: 'What became of them'
}

// A part of the page by name: "m3" a mission, "m3/enemy" a part of one, "whole/plan" a part of the campaign's.
export const missionKey = (cycle: number): string => `m${cycle}`
export const partKey = (section: string, part: MissionPart | WholePart): string => `${section}/${part}`
