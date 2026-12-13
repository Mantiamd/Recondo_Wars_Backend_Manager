import catalog from './missionCatalog.json'
import { dayOf, firstCycleOf, formatGameTime, type Mission } from './mission'
import { isObjective, taskType } from './rules'
import { normalizeGrid } from './rw2/contract'
import { systemFor } from './rw2/registry'

// Mission variety memory: what the unit's last few finished missions were, so the next one is not the same again.
// It is the game master's record (it holds the enemy's layout), given to the mission planner and to the briefing
// officer's staff. It is never given to the enemy commander or shown to the players.

export interface PastMission {
  title: string
  map: string
  // When the team went out, in game time, when the mission recorded it.
  wentOut?: string
  days: number
  // Whether it was a mission of the team the next one is for.
  byThisTeam: boolean
  // What the team was sent to, and the 1 km square each was in.
  // `site` is the composition from the library it was given, when one was.
  objectives: { kind: string; square: string; site?: string }[]
  // How the enemy was laid out around them: how many of each system.
  enemyLayout: Record<string, number>
  // Set when the team came home with tasks not done.
  leftUnfinished?: string[]
}

export const MISSIONS_REMEMBERED: number = catalog.recentMissionsRemembered

// The composition each world entity was last given, from every mission that was not abandoned, the latest winning.
// It lets a site look the same when the team comes back to it.
export function entitySites(all: Mission[]): Record<number, string> {
  const sites: Record<number, string> = {}
  for (const m of [...all].filter((x) => x.status !== 'void').sort((a, b) => a.cycle - b.cycle)) {
    for (const i of m.instructions) if (i.entity !== null && i.composition) sites[i.entity] = i.composition
  }
  return sites
}

// The 1 km square a grid is in, written as the map tools write it: "0512" is east of line 05 and north of line 12.
const squareOf = (grid: string): string => {
  const g = normalizeGrid(grid)
  return g ? `${g.slice(0, 2)}${g.slice(4, 6)}` : ''
}

const labelOf = (type: string) => systemFor('instruction', type)?.label ?? type

// The last finished missions, newest first. A mission of several days counts once, as its last day holds everything
// it carried. A mission still under way (the one in hand, or another team's) and a void one are left out.
export function recentMissions(all: Mission[], current: Mission, limit = MISSIONS_REMEMBERED): PastMission[] {
  const byMission = new Map<number, Mission[]>()
  for (const m of all) {
    if (m.status === 'void') continue
    byMission.set(firstCycleOf(m), [...(byMission.get(firstCycleOf(m)) ?? []), m])
  }
  const finished: Mission[] = []
  for (const [first, days] of byMission) {
    if (first === firstCycleOf(current)) continue
    const last = days.reduce((a, b) => (dayOf(b) > dayOf(a) ? b : a))
    if (last.status === 'closed' && !last.ron) finished.push(last)
  }
  return finished
    .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''))
    .slice(0, limit)
    .map((m) => {
      const enemyLayout: Record<string, number> = {}
      for (const i of m.instructions.filter((x) => !isObjective(taskType(x)) && !x.background)) enemyLayout[labelOf(i.type)] = (enemyLayout[labelOf(i.type)] ?? 0) + 1
      const first = all.find((d) => firstCycleOf(d) === firstCycleOf(m) && dayOf(d) === 1)
      return {
        title: m.title,
        map: m.map,
        ...(first?.time ? { wentOut: formatGameTime(first.time) } : {}),
        days: dayOf(m),
        byThisTeam: current.team === undefined || m.team === undefined || m.team === current.team,
        objectives: m.instructions.filter((i) => isObjective(taskType(i))).map((i) => ({ kind: labelOf(i.type), square: squareOf(i.grid), ...(i.composition ? { site: i.composition } : {}) })),
        enemyLayout,
        ...(m.unfinished?.length ? { leftUnfinished: m.unfinished } : {})
      }
    })
}
