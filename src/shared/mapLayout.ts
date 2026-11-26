import { mapLabel } from './maps'
import { beyondEdge, joined, neighboursOf, setsIn, tileOffset, type Point, type Side } from './mapSets'
import { normalizeGrid } from './rw2/contract'
import type { WorldState } from './world'

// The campaign's joined maps as the AI is told of them (mapSets.ts): one world over several maps. Geography only,
// nothing of either side, so it may go to the enemy commander as well as the game master.

const MAP_SIZE = 8192

// How a campaign's maps of one set lie, for an AI request; undefined when the campaign has no two maps of a set.
export function joinedMapsView(campaignMaps: readonly string[]):
  | { note: string; sets: { name: string; maps: { worldName: string; name: string; neighbours: Partial<Record<Side, string>> }[] }[] }
  | undefined {
  const sets = setsIn(campaignMaps)
  if (sets.length === 0) return undefined
  return {
    note:
      'These maps join edge to edge into one stretch of country: rivers, canals, roads and trails carry on across the edges, and forces and people may move from one map to the next between missions. A map\'s north edge is the south edge of the map north of it, and so on. Each map keeps its own grid, starting at 0000 0000 at its own south-west corner, so a grid always goes with the map it is on: name the map with every grid. A mission is played on one map at a time.',
    sets: sets.map(({ set, maps }) => ({
      name: set.label,
      maps: maps.map((m) => ({
        worldName: m,
        name: mapLabel(m),
        neighbours: Object.fromEntries(
          neighboursOf(m)
            .filter((n) => maps.some((c) => c.toLowerCase() === n.map.toLowerCase()))
            .map((n) => [n.side, n.map])
        ) as Partial<Record<Side, string>>
      }))
    }))
  }
}

// The world entities on the maps joined to this one that lie within `within` metres of its edge, with how far off
// which edge, for a job about this map that should know what is just across it. Wreck sites are left out: each is
// laid out on its own map.
export function acrossTheEdges(state: WorldState, map: string, within = 2000, size = MAP_SIZE) {
  const here = tileOffset(map, size)
  return state.entity.flatMap((e) => {
    const on = typeof e.values.map === 'string' ? e.values.map : ''
    if (on === '' || on.toLowerCase() === map.toLowerCase() || !joined(on, map) || e.values.kind === 'wreck') return []
    const digits = typeof e.values.grid === 'string' ? normalizeGrid(e.values.grid) : undefined
    if (!digits) return []
    const there = tileOffset(on, size)
    const pos: Point = [Number(digits.slice(0, 4)) * 10 + 5 + there[0] - here[0], Number(digits.slice(4)) * 10 + 5 + there[1] - here[1]]
    const off = beyondEdge(pos, size)
    if (!off || off.metres > within) return []
    // No id: a mission on this map must not stand for an entity on another (draftToMission takes any id it is given).
    return [
      {
        name: e.values.name,
        kind: e.values.kind,
        side: e.values.side,
        status: e.values.status,
        strength: e.values.strength,
        map: on,
        grid: e.values.grid,
        lies: `${Math.round(off.metres)} m beyond this map's ${off.side} edge`
      }
    ]
  })
}
