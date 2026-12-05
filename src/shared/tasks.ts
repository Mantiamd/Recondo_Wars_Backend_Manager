import catalog from './missionCatalog.json'
import type { Mission, MissionInstruction } from './mission'

// What the players are sent to do in a mission. Most tasks are systems that are always the team's (`playerTasks` in
// missionCatalog.json); a few enemy systems are the team's only when the mission hunts them (`huntedTasks`, marked
// `MissionInstruction.hunted`: a call-out's mortar hunt). A Generic Composition (`scenery`) is never a task. Ask here,
// never `catalog.playerTasks[instruction.type]`, so that a hunted mortar is a task and an ordinary one is not.
export const PLAYER_TASKS: Record<string, string> = catalog.playerTasks
export const HUNTED_TASKS: Record<string, string> = catalog.huntedTasks

export const playerTask = (i: Pick<MissionInstruction, 'type'> & { scenery?: boolean; hunted?: boolean }): string | undefined =>
  i.scenery ? undefined : i.hunted ? (HUNTED_TASKS[i.type] ?? PLAYER_TASKS[i.type]) : PLAYER_TASKS[i.type]

export const isPlayerTask = (i: Pick<MissionInstruction, 'type'> & { scenery?: boolean; hunted?: boolean }): boolean => playerTask(i) !== undefined

// A mission built to a call-out that hunts enemy systems (the SEALs' mortar hunt): every instruction of a hunted kind
// its mission type needs is the team's task. Any other mission is returned as it was.
export function markHunted(mission: Mission, needs: readonly string[] | undefined): Mission {
  if (mission.callOut === undefined || !needs) return mission
  const hunted = (type: string) => type in HUNTED_TASKS && needs.includes(type)
  if (!mission.instructions.some((i) => hunted(i.type) && !i.scenery && !i.hunted)) return mission
  return { ...mission, instructions: mission.instructions.map((i) => (hunted(i.type) && !i.scenery ? { ...i, hunted: true } : i)) }
}
