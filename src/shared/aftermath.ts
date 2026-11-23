import type { CompositionObject } from './compositions'
import table from './compositions/wrecks.json'
import { bearing, distance, gridOf, pointsOf, type Point } from './mapSearch'
import { hoursBetween } from './mission'
import type { MapFeature } from './rw2/mapIndex'
import { HOWS } from './world'

// What is left where something was destroyed (docs/AFTERMATH_AND_DEBRIEF.md): a truck becomes its wreck on burned
// ground, a hut its ruin, an ammunition point craters, with burned trees about. The app builds the objects itself
// from the wreck table (compositions/wrecks.json); the AI never picks them. Everything here is pure: the same site,
// seed and stage always give the same objects, so a site looks the same in every mission and only ages.
//
// Wreck sites are the enemy's side, like compositions: never show their objects to the players.

// How it was destroyed. A strike leaves craters by everything; demolition only where the thing itself blows up.
export type How = (typeof HOWS)[number]
export { HOWS }
const STRIKES: readonly How[] = ['airStrike', 'artillery']

export interface WreckThing {
  label: string
  // The label for more than one, where adding "s" is wrong ("boats or sampans").
  plural?: string
  // The classnames that are this thing while it stands.
  live: string[]
  // A structure's own ruin, where one exists.
  ruinOf?: Record<string, string>
  // The wrecks or ruins it may leave; one is picked per thing. Empty: it leaves no object, only ground and craters.
  wreck: string[]
  // About one in `1 / ruinShare` leaves a ruin; the rest only burned ground (shelters mostly burn away). 1 when not given.
  ruinShare?: number
  // Its footprint in metres: how far apart two are set, and how far its burned ground spreads.
  size: number
  // Patches of burned ground (0 when not given), whether it leaves a crater, and burned trees about it.
  burn?: number
  crater?: boolean
  trees?: number
  // Things of this kind within this many metres of each other count as one (a stack of ammunition boxes).
  merge?: number
  // A boat: when it is lost on a waterway it is left at the bank, not set off a road.
  onWater?: boolean
}

export type StageId = 'fresh' | 'cold' | 'old'

export interface WreckStage {
  id: StageId
  // The stage lasts until this many game hours after the destruction, that hour included (a mission's next morning is
  // the same time of day, 24 hours on); the last stage has none and lasts for good.
  untilHours?: number
  ground: string[]
  embers: string[]
  trees: string[]
  // The share of burned trees and of the extra burned patches still shown at this stage.
  treeShare: number
  burnShare: number
  grass: string[]
}

export interface WreckTable {
  stages: WreckStage[]
  craters: { strike: string[]; demolition: string[]; decal: string[] }
  roadside: { metres: number; minFromEdge: number; maxMove: number }
  things: Record<string, WreckThing>
  unknown: WreckThing
}

export const WRECKS = table as WreckTable
export const UNKNOWN = 'unknown'

const LIVE = new Map<string, string>()
for (const [key, thing] of Object.entries(WRECKS.things)) for (const c of [...thing.live, ...Object.keys(thing.ruinOf ?? {})]) LIVE.set(c.toLowerCase(), key)

// The thing a live classname is, or undefined when the table does not know it. Arma classnames ignore case.
export const thingOfClass = (classname: string): string | undefined => LIVE.get(classname.toLowerCase())
export const thingFor = (key: string): WreckThing => WRECKS.things[key] ?? WRECKS.unknown
// "1 truck", "2 trucks", "2 boats or sampans".
export const countOf = (key: string, n: number): string => `${n} ${n === 1 ? thingFor(key).label : (thingFor(key).plural ?? `${thingFor(key).label}s`)}`

// What each wreck or ruin classname is the remains of, in the table's order (vehicles before buildings).
const WRECK_RANK = new Map<string, number>()
Object.values(WRECKS.things).forEach((thing, rank) => {
  for (const c of [...thing.wreck, ...Object.values(thing.ruinOf ?? {})]) if (!WRECK_RANK.has(c.toLowerCase())) WRECK_RANK.set(c.toLowerCase(), rank)
})
export const isWreckClass = (classname: string): boolean => WRECK_RANK.has(classname.toLowerCase())

// The object a battle damage assessment photographs in a wreckage: the wreck of the thing that matters most (a
// vehicle before a building, the first of them), else a crater, else the first object; -1 for none.
export function mainWreck(objects: CompositionObject[]): number {
  let best = -1
  let bestRank = Infinity
  objects.forEach(([c], i) => {
    const rank = WRECK_RANK.get(c.toLowerCase())
    if (rank !== undefined && rank < bestRank) [best, bestRank] = [i, rank]
  })
  if (best >= 0) return best
  const crater = objects.findIndex(([c]) => [...WRECKS.craters.strike, ...WRECKS.craters.demolition].includes(c))
  return crater >= 0 ? crater : objects.length > 0 ? 0 : -1
}

// The stage a site is at, from game times "1968-03-01T06:00".
export function stageOf(destroyedAt: string, now: string): WreckStage {
  const hours = hoursBetween(destroyedAt, now)
  return WRECKS.stages.find((s) => s.untilHours === undefined || hours <= s.untilHours) ?? WRECKS.stages[WRECKS.stages.length - 1]!
}

// One destroyed thing. `at` and `dir` are where it stood in its composition (offset from the centre, facing north);
// without them it is scattered over the site. `class` is the live classname when known, for its own ruin.
export interface Remains {
  what: string
  class?: string
  at?: Point
  dir?: number
}

// A list of { what, count } as a wreck site keeps it, one Remains per thing.
export const expand = (list: { what: string; count: number }[]): Remains[] => list.flatMap(({ what, count }) => Array.from({ length: Math.max(0, Math.floor(count)) }, () => ({ what })))

// --- Seeded randomness ------------------------------------------------------------------------------------------

// A small seeded generator (mulberry32 over a string hash). Each thing draws from its own stream, in the same order
// whatever the stage, so ageing a site never moves anything.
function stream(seed: string): () => number {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pick = <T>(list: readonly T[], u: number): T | undefined => list[Math.min(list.length - 1, Math.floor(u * list.length))]
const round2 = (v: number) => Math.round(v * 100) / 100
const heading = (d: number) => round2(((d % 360) + 360) % 360)
const obj = (classname: string, [x, y]: Point, dir: number): CompositionObject => [classname, [round2(x), round2(y), 0], heading(dir)]
const polar = ([x, y]: Point, angle: number, metres: number): Point => [x + Math.sin(angle) * metres, y + Math.cos(angle) * metres]

// --- From a composition -----------------------------------------------------------------------------------------

// What a composition leaves when objects in it are destroyed: every thing in it when `destroyed` is not given (the
// whole site went up, and its other objects, crates, fires and tarps, go with it), or the objects at those indexes
// (the rest of the composition stands, in `kept`). Things the table merges (ammunition boxes) count once per stack.
export function remainsOf(objects: CompositionObject[], destroyed?: number[]): { kept: CompositionObject[]; remains: Remains[] } {
  const gone = destroyed ? new Set(destroyed) : undefined
  const kept = gone ? objects.filter((_, i) => !gone.has(i)) : []
  const remains: Remains[] = []
  objects.forEach(([classname, [x, y], dir], i) => {
    if (gone && !gone.has(i)) return
    const what = thingOfClass(classname)
    if (!what) return
    const at: Point = [x, y]
    const merge = thingFor(what).merge
    if (merge && remains.some((r) => r.what === what && r.at && distance(r.at, at) <= merge)) return
    remains.push({ what, class: classname, at, dir })
  })
  return { kept, remains }
}

// --- One thing's remains ----------------------------------------------------------------------------------------

interface Draws {
  wreck: number
  ruin: number
  jitter: Point
  turn: number
  burns: { angle: number; spread: number; dir: number; keep: number }[]
  crater: { angle: number; spread: number; dir: number; cls: number }
  trees: { angle: number; metres: number; dir: number; cls: number; keep: number }[]
  grass: { angle: number; metres: number; dir: number }
}

// Every number a thing's remains need, drawn in a fixed order from its own stream.
function drawsFor(seed: string, thing: WreckThing): Draws {
  const r = stream(seed)
  const wreck = r()
  const ruin = r()
  const jitter: Point = [(r() - 0.5) * 3, (r() - 0.5) * 3]
  const turn = (r() - 0.5) * 40
  const burns = Array.from({ length: Math.max(0, thing.burn ?? 0) }, () => ({ angle: r() * Math.PI * 2, spread: 0.3 + r() * 0.4, dir: r() * 360, keep: r() }))
  const crater = { angle: r() * Math.PI * 2, spread: r() * 0.5, dir: r() * 360, cls: r() }
  const trees = Array.from({ length: Math.max(0, thing.trees ?? 0) }, () => ({ angle: r() * Math.PI * 2, metres: 6 + r() * 7, dir: r() * 360, cls: r(), keep: r() }))
  const grass = { angle: r() * Math.PI * 2, metres: 3 + r() * 4, dir: r() * 360 }
  return { wreck, ruin, jitter, turn, burns, crater, trees, grass }
}

// The wreck or ruin a thing leaves, or undefined when it leaves none.
function wreckClass(thing: WreckThing, remains: Remains, d: Draws): string | undefined {
  if (d.ruin >= (thing.ruinShare ?? 1)) return undefined
  const own = remains.class && Object.entries(thing.ruinOf ?? {}).find(([live]) => live.toLowerCase() === remains.class!.toLowerCase())?.[1]
  return own || pick(thing.wreck, d.wreck)
}

interface PlaceOptions {
  how: How
  stage: WreckStage
  // Beside a road: the unit vector pointing away from it. Burned ground and craters spread only to that side, and
  // no trees or grass are placed, so the road stays open.
  away?: Point
}

// The objects one destroyed thing leaves at a point: its wreck, burned ground under it, a crater, burned trees.
function thingObjects(thing: WreckThing, remains: Remains, at: Point, dir: number, d: Draws, { how, stage, away }: PlaceOptions): CompositionObject[] {
  const out: CompositionObject[] = []
  // A point about the wreck: anywhere round it, or beside a road within 60 degrees of straight away from it.
  const about = (angle: number, metres: number): Point => {
    if (!away) return polar(at, angle, metres)
    const turn = (angle / (Math.PI * 2) - 0.5) * (Math.PI * 2) / 3
    const [c, s] = [Math.cos(turn), Math.sin(turn)]
    return [at[0] + (away[0] * c - away[1] * s) * metres, at[1] + (away[0] * s + away[1] * c) * metres]
  }
  const ground = pick(stage.ground, 0)
  d.burns.forEach((b, i) => {
    if (!ground) return
    if (i > 0 && b.keep >= stage.burnShare) return
    const p = i === 0 ? at : about(b.angle, thing.size * b.spread)
    out.push(obj(ground, p, b.dir))
    if (i === 0 && stage.embers.length > 0) out.push(obj(pick(stage.embers, b.keep)!, p, b.dir))
  })
  const strike = STRIKES.includes(how)
  if (thing.crater || strike) {
    const list = strike ? WRECKS.craters.strike : WRECKS.craters.demolition
    const cls = pick(list, d.crater.cls)
    const p = about(d.crater.angle, thing.size * d.crater.spread)
    if (cls) out.push(obj(cls, p, d.crater.dir))
    const decal = pick(WRECKS.craters.decal, d.crater.cls)
    if (decal) out.push(obj(decal, p, d.crater.dir))
  }
  const wreck = wreckClass(thing, remains, d)
  if (wreck) out.push(obj(wreck, at, dir))
  if (!away) {
    for (const t of d.trees) {
      if (t.keep >= stage.treeShare) continue
      const cls = pick(stage.trees, t.cls)
      if (cls) out.push(obj(cls, polar(at, t.angle, t.metres), t.dir))
    }
    const grass = pick(stage.grass, d.grass.dir / 360)
    if (grass) out.push(obj(grass, polar(at, d.grass.angle, d.grass.metres), d.grass.dir))
  }
  return out
}

// --- A site -----------------------------------------------------------------------------------------------------

export interface SiteOptions {
  // The wreck site's id or any fixed string: the same seed always lays the site out the same way.
  seed: string
  remains: Remains[]
  // The site's radius in metres (the composition's that stood there). Scattered things stay within about 3/4 of it.
  radius: number
  how: How
  stage: WreckStage
}

// Where each thing without its own spot goes: scattered within the site, kept apart by their footprints, around
// the things that do have a spot.
function scatter(seed: string, remains: Remains[], radius: number): Point[] {
  const r = stream(`${seed}:layout`)
  const placed: { at: Point; size: number }[] = remains.filter((x) => x.at).map((x) => ({ at: x.at!, size: thingFor(x.what).size }))
  const reach = Math.max(4, radius * 0.75)
  return remains.map((x) => {
    if (x.at) return x.at
    const size = thingFor(x.what).size
    let best: Point = [0, 0]
    let bestGap = -Infinity
    for (let i = 0; i < 40; i++) {
      const angle = r() * Math.PI * 2
      const p = polar([0, 0], angle, Math.sqrt(r()) * reach)
      const gap = Math.min(Infinity, ...placed.map((q) => distance(p, q.at) - (q.size + size) / 2))
      if (gap >= 0) {
        best = p
        bestGap = gap
        break
      }
      if (gap > bestGap) [best, bestGap] = [p, gap]
    }
    placed.push({ at: best, size })
    return best
  })
}

// The objects a destroyed site shows, as a composition (offsets from its centre, facing north). Things with a spot
// lie about where they stood, turned a little; the rest are scattered.
export function siteObjects({ seed, remains, radius, how, stage }: SiteOptions): CompositionObject[] {
  const spots = scatter(seed, remains, radius)
  return remains.flatMap((x, i) => {
    const thing = thingFor(x.what)
    const d = drawsFor(`${seed}:${i}`, thing)
    const at: Point = x.at ? [x.at[0] + d.jitter[0], x.at[1] + d.jitter[1]] : spots[i]!
    const dir = (x.dir ?? d.wreck * 360) + d.turn
    return thingObjects(thing, x, at, dir, d, { how, stage })
  })
}

// A site part of which was destroyed: the composition with the destroyed objects left out, and their remains
// where they stood.
export function partlyDestroyed(objects: CompositionObject[], destroyed: number[], options: Omit<SiteOptions, 'remains' | 'radius'>): CompositionObject[] {
  const { kept, remains } = remainsOf(objects, destroyed)
  return [...kept, ...siteObjects({ ...options, remains, radius: radiusOf(objects) })]
}

// How far the furthest object lies from the centre, in whole metres.
export const radiusOf = (objects: CompositionObject[]): number => Math.ceil(Math.max(0, ...objects.map(([, [x, y]]) => Math.hypot(x, y))))

// The same objects about another centre (a composition must be centred on the grid a mission gives it).
export const recentre = (objects: CompositionObject[], from: Point, to: Point): CompositionObject[] =>
  objects.map(([c, [x, y, z], dir, ...rest]) => [c, [round2(x + from[0] - to[0]), round2(y + from[1] - to[1]), z], dir, ...rest] as CompositionObject)

// --- Beside a road or at the bank -------------------------------------------------------------------------------

export interface Loss {
  what: string
  // Where it was lost (a loss grid's centre). Several at one point are spread along the road.
  at: Point
  class?: string
}

export interface RoadsideOptions {
  seed: string
  losses: Loss[]
  // Roads and trails, and waterways for boats. Only those near the losses are needed.
  roads: MapFeature[]
  water?: MapFeature[]
  how: How
  stage: WreckStage
  // Whether a wreck may stand at a point (not in water, not on a building). Any point when not given.
  clear?: (q: Point) => boolean
}

// One wreck left beside a road or at a bank: where it lies, its grid, and its objects about that point.
export interface RoadsideWreck {
  pos: Point
  grid: string
  what: string
  objects: CompositionObject[]
}

const halfWidth = (f: MapFeature, key: string) => (typeof f.data[key] === 'number' && Number.isFinite(f.data[key]) ? (f.data[key] as number) / 2 : 0)

interface Segment {
  a: Point
  b: Point
  at: Point
  distance: number
  half: number
}

// The stretches of line within reach of p, nearest first, with the point on each closest to p.
function segmentsNear(lines: MapFeature[], p: Point, maxMove: number, widthKey: string): Segment[] {
  const out: Segment[] = []
  for (const f of lines) {
    const points = pointsOf(f)
    const half = halfWidth(f, widthKey)
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1]!, points[i]!]
      const dx = b[0] - a[0]
      const dy = b[1] - a[1]
      const len2 = dx * dx + dy * dy
      if (len2 === 0) continue
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
      const at: Point = [a[0] + t * dx, a[1] + t * dy]
      const d = distance(at, p)
      if (d <= maxMove) out.push({ a, b, at, distance: d, half })
    }
  }
  return out.sort((x, y) => x.distance - y.distance)
}

// The distance from q to the edge of the nearest road (negative on the road itself).
function fromEdges(roads: MapFeature[], q: Point): number {
  let best = Infinity
  for (const s of segmentsNear(roads, q, Infinity, 'width').slice(0, 1)) best = s.distance - s.half
  return best
}

// Wrecks lost on a road or route, set off it on one side, turned roughly along it as if pushed aside, so nothing
// lies on the road and a later convoy is never blocked. A boat lost on a waterway is left at the bank instead.
// No trees: the road stays open. A loss with no road or bank within reach is left where it was lost.
export function roadsideWrecks({ seed, losses, roads, water = [], how, stage, clear = () => true }: RoadsideOptions): RoadsideWreck[] {
  const { metres, minFromEdge, maxMove } = WRECKS.roadside
  const placed: { pos: Point; size: number }[] = []
  return losses.map((loss, i) => {
    const thing = thingFor(loss.what)
    const d = drawsFor(`${seed}:${i}`, thing)
    const remains: Remains = { what: loss.what, class: loss.class }
    const bank = thing.onWater && water.length > 0
    const segments = bank ? segmentsNear(water, loss.at, maxMove, 'avgWidth') : segmentsNear(roads, loss.at, maxMove, 'width')
    const free = (q: Point) => placed.every((x) => distance(x.pos, q) >= (x.size + thing.size) / 2)
    const fits = (q: Point) => free(q) && (bank || (fromEdges(roads, q) >= minFromEdge && clear(q)))
    let pos: Point = loss.at
    let dir = d.wreck * 360
    let away: Point | undefined
    found: for (const s of segments.slice(0, 10)) {
      const length = distance(s.a, s.b)
      const along: Point = [(s.b[0] - s.a[0]) / length, (s.b[1] - s.a[1]) / length]
      let normal: Point = [-along[1], along[0]]
      // The side the loss lies on, or one by the seed when it lies on the line.
      const side = (loss.at[0] - s.at[0]) * normal[0] + (loss.at[1] - s.at[1]) * normal[1]
      if (side < -0.5 || (Math.abs(side) <= 0.5 && d.ruin < 0.5)) normal = [-normal[0], -normal[1]]
      const off = bank ? s.half : Math.max(metres, s.half + minFromEdge)
      for (const slide of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
        for (const flip of [1, -1]) {
          const base: Point = [s.at[0] + along[0] * slide * thing.size, s.at[1] + along[1] * slide * thing.size]
          const q: Point = [base[0] + flip * normal[0] * off, base[1] + flip * normal[1] * off]
          if (!fits(q)) continue
          pos = q
          away = [flip * normal[0], flip * normal[1]]
          dir = bearing(s.a, s.b) + (d.wreck < 0.5 ? 0 : 180) + d.turn * 0.6
          break found
        }
      }
    }
    placed.push({ pos, size: thing.size })
    const objects = thingObjects(thing, remains, [0, 0], dir, d, { how, stage, away: away ?? [0, 1] })
    return { pos: [round2(pos[0]), round2(pos[1])], grid: gridOf(pos), what: loss.what, objects }
  })
}
