import type { CampaignProfile } from '../shared/profiles'
import type { HomeStep } from '../shared/home'
import { HOME_STEPS } from '../shared/home'
import data from '../shared/whereDoI.json'
import { SCREENS, screenLabel, type ScreenDef } from './navigation'

// Where do I…? (docs/EASE_OF_USE_PROPOSAL.md section 8): finds where a thing is done from the user's own words. The
// tasks are data (whereDoI.json); every screen can be found by its name and purpose too.

export type MenuPageId = 'main' | 'roster' | 'maps'

export interface Task {
  ask: string
  also?: string
  step?: HomeStep
  screen?: string
  menu?: MenuPageId
  heading?: string
  at?: string
  gm?: boolean
}

export const TASKS = data.tasks as Task[]

const MENU: Record<MenuPageId, string> = { main: 'Main menu', roster: 'Main menu: Roster', maps: 'Main menu: Map Library' }

// Words that say nothing of what is looked for.
const EMPTY = new Set('a an and are can do does for from get go how i in is it me my of on or our please the this to we what where with you'.split(' '))

const wordsIn = (text: string): string[] => text.toLowerCase().replace(/[’']/g, '').split(/[^\p{L}\p{N}#_.-]+/u).filter(Boolean)

export const screenOf = (task: Task): ScreenDef | undefined => SCREENS.find((s) => s.id === (task.step ? 'dashboard' : task.screen))

// The place as the menu names it, with what to press there.
export function placeOf(task: Task, profile: CampaignProfile): string {
  const screen = screenOf(task)
  const place = task.menu ? MENU[task.menu] : task.step ? `Home, step ${task.step}: ${HOME_STEPS[task.step - 1]!.title}` : screen ? screenLabel(screen, profile) : ''
  return task.at ? `${place}, ${task.at}` : place
}

// Done only in Dev mode: on a game master's screen, or on a part of a player's screen that Player mode leaves out.
export const needsDev = (task: Task): boolean => task.gm === true || screenOf(task)?.devOnly === true

// What answers the words typed, the best first: those that hold the most of them, by the start of each word. A word
// in the task itself counts for more than one that is only near it. Screens are found by name after the tasks.
export function findTasks(typed: string, profile: CampaignProfile, screens: readonly ScreenDef[]): Task[] {
  const all = wordsIn(typed)
  const sought = all.filter((w) => !EMPTY.has(w))
  if (sought.length === 0) return []
  const named: Task[] = screens.map((s) => ({ ask: `Open ${screenLabel(s, profile)}`, also: s.purpose, screen: s.id }))
  const scored = [...TASKS, ...named].map((task) => {
    const own = wordsIn(task.ask)
    const near = wordsIn(`${task.also ?? ''} ${placeOf(task, profile)}`)
    const hits = sought.map((w) => (own.some((o) => o.startsWith(w)) ? 3 : near.some((o) => o.startsWith(w)) ? 2 : 0))
    return { task, held: hits.filter((h) => h > 0).length, score: hits.reduce<number>((sum, h) => sum + h, 0) }
  })
  const most = Math.max(...scored.map((s) => s.held))
  if (most === 0) return []
  return scored
    .filter((s) => s.held === most)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((s) => s.task)
}
