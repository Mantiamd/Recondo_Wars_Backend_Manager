import { assetsFor } from './assets'
import { campaignClassnames, type CampaignAssets } from './assets/campaign'
import catalog from './missionCatalog.json'
import type { ProfileId } from './profiles'
import { normalizeGrid } from './rw2/contract'
import { parseSqf, writeSqf, type SqfValue } from './sqf/codec'

// Static Defense: the enemy's anti-aircraft guns. Unlike every other system it has no grid of its own; one
// instruction carries a `sites` list, one [grid, direction, classname] per gun. The planner gives only the grids.
// The app names the gun on each site: heavy or light by the odds for the campaign's profile
// (missionCatalog.json staticDefenseGuns), one roll for each pair of guns, then one at random from the faction's
// list of that calibre.

export const STATIC_DEFENSE = 'staticDefense'
const GUNS = catalog.staticDefenseGuns as { heavyPercent: Record<string, number>; direction: number }

export interface AaGuns {
  light: string[]
  heavy: string[]
}

// A faction's AA guns in this campaign. A campaign made before the heavy list existed has none stored, and takes
// the faction file's.
export function aaGunsOf(assets: CampaignAssets, faction: string, tier = ''): AaGuns {
  const mine = assets.find((f) => f.faction === faction)
  if (!mine) return { light: [], heavy: [] }
  const heavy = mine.roles.heavyAaGuns === undefined ? (assetsFor(faction)?.roles.heavyAaGuns ?? []) : campaignClassnames(mine, 'heavyAaGuns', tier || undefined)
  return { light: campaignClassnames(mine, 'staticGuns', tier || undefined), heavy }
}

// The chance, 0 to 100, that a gun is a heavy one in a campaign of this profile.
export const heavyPercent = (profileId?: ProfileId): number => (profileId ? (GUNS.heavyPercent[profileId] ?? 0) : 0)

// The calibre a gun or a pair gets: heavy by the profile's odds, else light. A calibre the faction does not field
// gives way to the other. Undefined when it fields no AA guns at all.
function pickCalibre(guns: AaGuns, profileId: ProfileId | undefined, random: () => number): string[] | undefined {
  const [wanted, other] = random() * 100 < heavyPercent(profileId) ? [guns.heavy, guns.light] : [guns.light, guns.heavy]
  const list = wanted.length > 0 ? wanted : other
  return list.length > 0 ? list : undefined
}

const pickFrom = (list: string[], random: () => number) => list[Math.floor(random() * list.length) % list.length]!

// One gun: heavy or light by the profile's odds, then one at random from that list. Undefined when the faction
// fields no AA guns at all, which leaves the choice to the mod.
export function pickAaGun(guns: AaGuns, profileId: ProfileId | undefined, random: () => number = Math.random): string | undefined {
  const list = pickCalibre(guns, profileId, random)
  return list ? pickFrom(list, random) : undefined
}

// The guns placed as pairs: each gun goes with the nearest gun not yet paired within PAIR_METRES, in the order
// given. A gun with none that close stands alone.
export const PAIR_METRES = 200
export function pairsOf(grids: string[]): number[][] {
  const at = grids.map((g) => [Number(g.slice(0, 4)) * 10, Number(g.slice(4)) * 10] as const)
  const taken = new Set<number>()
  const groups: number[][] = []
  at.forEach((p, i) => {
    if (taken.has(i)) return
    taken.add(i)
    let best = -1
    let bestDistance = Infinity
    at.forEach((q, j) => {
      const d = Math.hypot(p[0] - q[0], p[1] - q[1])
      if (!taken.has(j) && d <= PAIR_METRES && d < bestDistance) [best, bestDistance] = [j, d]
    })
    if (best !== -1) taken.add(best)
    groups.push(best === -1 ? [i] : [i, best])
  })
  return groups
}

// The `sites` field for a list of gun grids, each with its gun named. The two guns of a pair share a calibre (one
// roll for the pair); each still gets its own gun from that calibre's list. Grids that are not 8-digit grids are
// left out.
export function gunSites(grids: string[], guns: AaGuns, profileId: ProfileId | undefined, random: () => number = Math.random): { sites: string; kept: string[] } {
  const kept = grids.map((g) => normalizeGrid(g)).filter((g): g is string => g !== undefined)
  const named: (string | undefined)[] = kept.map(() => undefined)
  for (const group of pairsOf(kept)) {
    const list = pickCalibre(guns, profileId, random)
    if (list) for (const i of group) named[i] = pickFrom(list, random)
  }
  const rows = kept.map((grid, i) => (named[i] ? [grid, GUNS.direction, named[i]!] : [grid, GUNS.direction]))
  return { sites: writeSqf(rows), kept }
}

// The `sites` field for the day after: every gun but the ones the day's result (`guns`, one [grid, class, state] row
// a gun) shows destroyed. RW_2 spawns each gun it is sent and leaves the lost ones to the app. A gun only silenced
// (its crew dead) still stands and is sent again. Undefined when none is left; a field that cannot be read is kept.
export function sitesStanding(sites: string, guns: unknown): string | undefined {
  const lost: string[] = []
  for (const gun of Array.isArray(guns) ? (guns as unknown[]) : []) {
    if (!Array.isArray(gun)) continue
    const value = (key: string) => (gun as unknown[]).flatMap((f) => (Array.isArray(f) && f[0] === key ? [f[1] as unknown] : []))[0]
    const grid = value('grid')
    if (value('state') === 'destroyed' && typeof grid === 'string') lost.push(normalizeGrid(grid) ?? grid)
  }
  if (lost.length === 0) return sites
  let rows: SqfValue
  try {
    rows = parseSqf(sites)
  } catch {
    return sites
  }
  if (!Array.isArray(rows)) return sites
  // One gun taken out for each one lost, so of two guns on one grid only the lost one goes.
  const standing = rows.filter((row) => {
    const grid = Array.isArray(row) ? row[0] : row
    const at = typeof grid === 'string' ? lost.indexOf(normalizeGrid(grid) ?? grid) : -1
    if (at === -1) return true
    lost.splice(at, 1)
    return false
  })
  return standing.length > 0 ? writeSqf(standing) : undefined
}
