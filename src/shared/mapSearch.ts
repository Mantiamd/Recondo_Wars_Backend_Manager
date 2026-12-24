import type { Box, MapFeature } from './rw2/mapIndex'

// Searches over one terrain's map data: flat ground near a point, the nearest feature of a kind, a route along
// roads, trails or water, and a summary of what an area holds. Pure code: the main process loads the terrain
// from the map library and the campaign engine's map tools call these.

export type Point = [number, number]

// Every list of the terrain's Map Index, keyed "section.list" (roads.lines, flatAreas.sites, ...).
export interface Terrain {
  worldName: string
  worldSize: number
  lists: Record<string, MapFeature[]>
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const isPoint = (v: unknown): v is number[] => Array.isArray(v) && num(v[0]) !== undefined && num(v[1]) !== undefined

export const distance = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1])

// Arma's 8-digit grid for a position: 10 m squares, easting then northing.
export function gridOf([x, y]: Point): string {
  const part = (v: number) => String(Math.max(0, Math.floor(v / 10))).padStart(4, '0')
  return part(x) + part(y)
}

// Compass bearing in degrees from one point to another (0 = north, 90 = east).
export function bearing(from: Point, to: Point): number {
  return (Math.round((Math.atan2(to[0] - from[0], to[1] - from[1]) * 180) / Math.PI) + 360) % 360
}

export function positionOf(f: MapFeature): Point | undefined {
  if (isPoint(f.data.pos)) return [f.data.pos[0]!, f.data.pos[1]!]
  return f.box ? [(f.box[0] + f.box[2]) / 2, (f.box[1] + f.box[3]) / 2] : undefined
}

// The line a road, trail or waterway follows. Water points also carry width and depth; only x and y are used.
export function pointsOf(f: MapFeature): Point[] {
  return Array.isArray(f.data.points) ? f.data.points.filter(isPoint).map((p) => [p[0]!, p[1]!]) : []
}

export function lengthOf(points: Point[]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1]!, points[i]!)
  return total
}

// Points along a path no more than `step` metres apart, without its first point and always with its last: every
// bend of the path is kept, and a long straight stretch gets points in between. For a system that steers straight
// from point to point, so that it follows the path.
export function alongPath(points: Point[], step: number): Point[] {
  const out: Point[] = []
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    const parts = Math.max(1, Math.ceil(distance(a, b) / step))
    for (let k = 1; k <= parts; k++) out.push([a[0] + ((b[0] - a[0]) * k) / parts, a[1] + ((b[1] - a[1]) * k) / parts])
  }
  return out
}

interface Snap {
  point: Point
  distance: number
  // Metres from the start of the line to the snapped point.
  along: number
}

// The closest point on a line to p.
function snapToLine(points: Point[], p: Point): Snap | undefined {
  let best: Snap | undefined
  let walked = 0
  if (points.length === 1) return { point: points[0]!, distance: distance(points[0]!, p), along: 0 }
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const len2 = dx * dx + dy * dy
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
    const point: Point = [a[0] + t * dx, a[1] + t * dy]
    const d = distance(point, p)
    const segment = Math.sqrt(len2)
    if (!best || d < best.distance) best = { point, distance: d, along: walked + t * segment }
    walked += segment
  }
  return best
}

export function distanceTo(f: MapFeature, p: Point): number | undefined {
  const points = pointsOf(f)
  if (points.length > 0) return snapToLine(points, p)?.distance
  const pos = positionOf(f)
  return pos && distance(pos, p)
}

export interface Found {
  feature: MapFeature
  // The feature's position, or the closest point on it when it is a line.
  pos: Point
  grid: string
  distance: number
  bearing: number
}

export interface NearestOptions {
  // Only features of these kinds (road type, building role, water body kind, ...).
  kinds?: string[]
  maxDistance?: number
  limit?: number
  where?: (f: MapFeature) => boolean
}

// Each line's bounding box, kept once per feature, so a search within a distance passes over the lines too far off
// without measuring them (a placement may ask hundreds of times round one point).
const boxes = new WeakMap<MapFeature, readonly [number, number, number, number] | null>()
function boxOf(f: MapFeature): readonly [number, number, number, number] | null {
  let box = boxes.get(f)
  if (box === undefined) {
    const points = pointsOf(f)
    box = points.length === 0 ? null : [Math.min(...points.map((q) => q[0])), Math.min(...points.map((q) => q[1])), Math.max(...points.map((q) => q[0])), Math.max(...points.map((q) => q[1]))]
    boxes.set(f, box)
  }
  return box
}

// The closest features to a point, nearest first.
export function nearest(features: MapFeature[], p: Point, { kinds, maxDistance = Infinity, limit = 5, where }: NearestOptions = {}): Found[] {
  const found: Found[] = []
  for (const feature of features) {
    if (kinds && (feature.kind === undefined || !kinds.includes(feature.kind))) continue
    if (Number.isFinite(maxDistance)) {
      const box = boxOf(feature)
      if (box && (p[0] < box[0] - maxDistance || p[0] > box[2] + maxDistance || p[1] < box[1] - maxDistance || p[1] > box[3] + maxDistance)) continue
    }
    if (where && !where(feature)) continue
    const points = pointsOf(feature)
    const pos = points.length > 0 ? snapToLine(points, p)?.point : positionOf(feature)
    if (!pos) continue
    const d = distance(pos, p)
    if (d <= maxDistance) found.push({ feature, pos, grid: gridOf(pos), distance: d, bearing: bearing(p, pos) })
  }
  return found.sort((a, b) => a.distance - b.distance).slice(0, limit)
}

// --- Off the road ---------------------------------------------------------------------------------------------

// A site set back from a road or trail (trucks hidden under the trees beside it).
export interface OffRoadSpot {
  // The centre of the 8-digit grid square chosen, and its grid.
  pos: Point
  grid: string
  // The road or trail it is set back from, and how far its centre lies from the nearest one.
  roadKind: string
  fromRoad: number
  // How far it was moved from the point asked for; 0 when that point was already right.
  moved: number
}

export interface OffRoadOptions {
  // How far off the point may be moved, in metres. A point further than this from any road is left alone.
  maxMove?: number
  // How close to the distance asked for is close enough, in metres.
  tolerance?: number
  // Whether the site may stand at a point (not in water, not on a building). Any point when not given.
  clear?: (q: Point) => boolean
  // Spots to try when no grid square beside the nearest stretches will do (the Map Index's flat sites), nearest first.
  fallback?: Point[]
}

// The centre of the 10 m grid square a point lies in.
const squareCentre = ([x, y]: Point): Point => [Math.floor(x / 10) * 10 + 5, Math.floor(y / 10) * 10 + 5]

// The point `metres` off the road or trail segment nearest p, on the side p lies, measured from the centre of an
// 8-digit grid square because that is all a mission can say. The spot is measured again against every road and
// trail, so at a bend or junction it is not left closer to another one: the other side is tried, then neither.
// A point that already lies at about that distance is kept as it is, so a site given again stays put. A spot that
// is not `clear` (water, a building) is never chosen.
export function offRoadSpot(lines: MapFeature[], p: Point, metres: number, { maxMove = 500, tolerance = 5, clear = () => true, fallback = [] }: OffRoadOptions = {}): OffRoadSpot | undefined {
  const roads = lines.filter((f) => pointsOf(f).length > 1)
  const fromNearest = (q: Point): { distance: number; kind: string } => {
    let best = { distance: Infinity, kind: '' }
    for (const f of roads) {
      const d = snapToLine(pointsOf(f), q)!.distance
      if (d < best.distance) best = { distance: d, kind: f.kind ?? '' }
    }
    return best
  }
  const good = (q: Point) => Math.abs(fromNearest(q).distance - metres) <= tolerance && clear(q)
  const spot = (q: Point, moved: number): OffRoadSpot => {
    const near = fromNearest(q)
    return { pos: q, grid: gridOf(q), roadKind: near.kind, fromRoad: Math.round(near.distance), moved: Math.round(moved) }
  }
  const start = squareCentre(p)
  if (good(start)) return spot(start, 0)
  // The stretches of road or trail near p, nearest first. At a junction or a tight bend both sides of the nearest
  // may lie too close to another road, or in water, so the next ones along are tried too.
  const segments: { a: Point; b: Point; at: Point; distance: number }[] = []
  for (const f of roads) {
    const points = pointsOf(f)
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1]!, points[i]!]
      if (distance(a, b) === 0) continue
      const snap = snapToLine([a, b], p)!
      if (snap.distance <= maxMove) segments.push({ a, b, at: snap.point, distance: snap.distance })
    }
  }
  segments.sort((x, y) => x.distance - y.distance)
  for (const { a, b, at } of segments.slice(0, 30)) {
    const length = distance(a, b)
    // The unit normal to the segment, turned to the side p lies on (either side when p is on the road).
    let normal: Point = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length]
    if ((p[0] - at[0]) * normal[0] + (p[1] - at[1]) * normal[1] < 0) normal = [-normal[0], -normal[1]]
    for (const side of [1, -1]) {
      const target: Point = [at[0] + side * normal[0] * metres, at[1] + side * normal[1] * metres]
      // Of the grid squares around the target, the one whose distance from the roads is nearest to the one asked for.
      const centre = squareCentre(target)
      const squares: Point[] = []
      for (const dx of [-10, 0, 10]) for (const dy of [-10, 0, 10]) squares.push([centre[0] + dx, centre[1] + dy])
      const chosen = squares
        .map((q) => ({ q, off: Math.abs(fromNearest(q).distance - metres) }))
        .filter((x) => x.off <= tolerance && clear(x.q))
        .sort((x, y) => x.off - y.off || distance(x.q, target) - distance(y.q, target))[0]
      if (chosen) return spot(chosen.q, distance(start, chosen.q))
    }
  }
  // None beside the stretches near p: the nearest of the fallback spots that lies that far off every road and is clear.
  const found = fallback
    .map(squareCentre)
    .filter((q) => distance(q, start) <= maxMove)
    .sort((a, b) => distance(a, p) - distance(b, p))
    .find(good)
  return found ? spot(found, distance(start, found)) : undefined
}

// --- Clear ground -----------------------------------------------------------------------------------------------

// Where a site may stand, and how far it was moved to get there.
export interface ClearSpot {
  pos: Point
  grid: string
  moved: number
}

// Where a system that needs homes within `radius` of its grid should stand, given the homes' positions: p itself
// (distance 0) when one is in reach; otherwise the middle of the homes within `radius` of the nearest home within
// `within` metres (that middle is always within `radius` of the home it was taken around); undefined when none is
// that near.
export function homesSpot(homes: Point[], p: Point, radius: number, within: number): { pos: Point; distance: number } | undefined {
  let nearestHome: Point | undefined
  let best = Infinity
  for (const h of homes) {
    const d = distance(h, p)
    if (d < best) {
      best = d
      nearestHome = h
    }
  }
  if (!nearestHome || best > within) return undefined
  if (best <= radius) return { pos: p, distance: 0 }
  const around = homes.filter((h) => distance(h, nearestHome!) <= radius)
  const pos: Point = [Math.round(around.reduce((s, h) => s + h[0], 0) / around.length), Math.round(around.reduce((s, h) => s + h[1], 0) / around.length)]
  return { pos, distance: Math.round(distance(pos, p)) }
}

// The nearest 8-digit grid square centre to p where `clear` holds, searching outwards ring by ring up to maxMove
// metres. p's own square is kept when it is clear, so a site given again stays put.
export function nearestClearSpot(p: Point, clear: (q: Point) => boolean, { maxMove = 300 } = {}): ClearSpot | undefined {
  const start = squareCentre(p)
  if (clear(start)) return { pos: start, grid: gridOf(start), moved: 0 }
  for (let ring = 1; ring * 10 <= maxMove; ring++) {
    const squares: Point[] = []
    for (let dx = -ring; dx <= ring; dx++)
      for (let dy = -ring; dy <= ring; dy++) if (Math.max(Math.abs(dx), Math.abs(dy)) === ring) squares.push([start[0] + dx * 10, start[1] + dy * 10])
    // Within a ring, the squares nearest p first.
    const found = squares
      .filter((q) => distance(q, start) <= maxMove)
      .sort((a, b) => distance(a, p) - distance(b, p))
      .find(clear)
    if (found) return { pos: found, grid: gridOf(found), moved: Math.round(distance(start, found)) }
  }
  return undefined
}

// The nearest of the Map Index's flat sites to p where `clear` holds, within maxMove metres. RW_2 measures a flat
// site only on dry ground (its scan refuses any spot whose circle touches surface water), so a flat site is dry even
// where the water list is blind: ponds, flooded ground and channels under the index's minimum width or depth are
// never in it, and RW_2 skips an objective whose grid is on water. Used for dry ground, not level ground: any flat
// site will do, however small (sites are not kept off slopes). Undefined when no flat site within reach is clear.
export function nearestFlatClearSpot(sites: MapFeature[], p: Point, clear: (q: Point) => boolean, { maxMove = 300 } = {}): ClearSpot | undefined {
  return flatClearSpots(sites, p, clear, { maxMove, limit: 1 })[0]
}

// The flat sites within maxMove of p where `clear` holds, nearest first, at most `limit` of them.
export function flatClearSpots(sites: MapFeature[], p: Point, clear: (q: Point) => boolean, { maxMove = 300, limit = Infinity } = {}): ClearSpot[] {
  const start = squareCentre(p)
  const found: ClearSpot[] = []
  for (const site of flatSitesNear(sites, start, { within: maxMove, limit: Infinity })) {
    if (found.length >= limit) break
    const at = squareCentre(site.pos)
    if (clear(at)) found.push({ pos: at, grid: gridOf(at), moved: Math.round(distance(start, at)) })
  }
  return found
}

// A ring round a site, in metres from it: where RW_2 rolls a Mobile Mortar's firing positions (moveMin to moveMax).
export interface Ring {
  min: number
  max: number
}

// Whether the straight line from a to b crosses the segment c-d.
const segmentsCross = (a: Point, b: Point, c: Point, d: Point): boolean => {
  const side = (p: Point, q: Point, r: Point) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))
  return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)
}

// How much flat, dry ground in a ring round p a crew on foot can reach: the Map Index's flat sites in the ring whose
// straight line from p crosses no waterway. RW_2 rolls a Mobile Mortar's firing spots in such a ring and refuses one on
// water or one the crew cannot walk to (`calculatePath`); on Tien Giang the canals cut most rings up (a mortar at
// 06260102, with 15 such sites against 50 to 110 for most others, found no firing position, 2 December 2026). Pass the
// sites and waterways near enough to matter.
export function ringReach(sites: MapFeature[], water: MapFeature[], p: Point, ring: Ring): number {
  const lines = water.filter((f) => (distanceTo(f, p) ?? Infinity) <= ring.max).map(pointsOf)
  let count = 0
  for (const site of flatSitesNear(sites, p, { within: ring.max, limit: Infinity })) {
    if (site.distance < ring.min) continue
    const blocked = lines.some((ps) => {
      for (let i = 1; i < ps.length; i++) if (segmentsCross(p, site.pos, ps[i - 1]!, ps[i]!)) return true
      return false
    })
    if (!blocked) count++
  }
  return count
}

// Whether a point lies inside one of the Map Index's flat sites, within the largest circle RW_2 measured there. RW_2
// measures those only on dry ground, so such a point is dry even where the water list is blind (ponds, hollows):
// what RW_2 checks before it builds an objective (`surfaceIsWater` at its grid). Pass the sites near enough to matter.
export function onFlatSite(sites: MapFeature[]): (q: Point) => boolean {
  const circles = sites.flatMap((s) => {
    const pos = positionOf(s)
    const fit = largestFit(s)
    return pos && fit ? [{ pos, r: fit[0] }] : []
  })
  return (q) => circles.some((c) => distance(c.pos, q) <= c.r)
}

// How a site of this radius stands clear of roads, trails and water: its edge at least `gap` metres from the edge
// of each (a road's width, a waterway's average width). Lines are only those near enough to matter; pass the
// features within reach of the search. `water` false leaves waterways out, for a site built to stand at the water.
export function siteClearOf(roads: MapFeature[], water: MapFeature[], radius: number, gap: number): (q: Point) => boolean {
  const width = (f: MapFeature, key: string) => (typeof f.data[key] === 'number' && Number.isFinite(f.data[key]) ? (f.data[key] as number) : 0)
  return (q) =>
    roads.every((f) => (distanceTo(f, q) ?? Infinity) >= width(f, 'width') / 2 + radius + gap) &&
    water.every((f) => (distanceTo(f, q) ?? Infinity) >= width(f, 'avgWidth') / 2 + radius + gap)
}

// A field from the Map Index, as RW_2's Civilian Activity takes it: centre, size and direction.
export interface FieldRow {
  pos: Point
  size: [number, number]
  dir: number
}

// The fields within a distance of a point, nearest first.
export function fieldsNear(fields: MapFeature[], p: Point, within: number, limit = 8): FieldRow[] {
  return fields
    .flatMap((f) => {
      const pos = positionOf(f)
      const size = f.data.size
      if (!pos || !isPoint(size) || distance(pos, p) > within) return []
      const dir = typeof f.data.dir === 'number' && Number.isFinite(f.data.dir) ? f.data.dir : 0
      return [{ pos, size: [size[0]!, size[1]!] as [number, number], dir, d: distance(pos, p) }]
    })
    .sort((a, b) => a.d - b.d)
    .slice(0, limit)
    .map(({ pos, size, dir }) => ({ pos, size, dir }))
}

export interface FlatSite {
  pos: Point
  grid: string
  distance: number
  bearing: number
  // The largest clear radius the mod measured as flat here, with the height difference and slope at that radius.
  radius: number
  heightDiff: number
  slope: number
}

function largestFit(f: MapFeature): [number, number, number] | undefined {
  if (!Array.isArray(f.data.fits)) return undefined
  let best: [number, number, number] | undefined
  for (const fit of f.data.fits) {
    if (!Array.isArray(fit)) continue
    const radius = num(fit[0])
    if (radius !== undefined && (!best || radius > best[0])) best = [radius, num(fit[1]) ?? 0, num(fit[2]) ?? 0]
  }
  return best
}

// Flat ground within `within` metres of a point that fits at least `minRadius`, nearest first. These are the
// candidates for landing zones, camps and anything else that needs level ground.
export function flatSitesNear(sites: MapFeature[], p: Point, { within = 1000, minRadius = 0, limit = 20 } = {}): FlatSite[] {
  const found: FlatSite[] = []
  for (const site of sites) {
    const pos = positionOf(site)
    const fit = largestFit(site)
    if (!pos || !fit || fit[0] < minRadius) continue
    const d = distance(pos, p)
    if (d <= within) found.push({ pos, grid: gridOf(pos), distance: d, bearing: bearing(p, pos), radius: fit[0], heightDiff: fit[1], slope: fit[2] })
  }
  return found.sort((a, b) => a.distance - b.distance).slice(0, limit)
}

// --- Routes -----------------------------------------------------------------------------------------------------

export interface RouteOptions {
  // Which lines may be used (for example only trails, or only water at least 10 m wide). Default: all.
  allow?: (line: MapFeature) => boolean
  // How far from each end the network may be before there is no route. Default 1000 m.
  maxSnap?: number
}

export interface Route {
  // Metres along the network, between the two points where the route joins and leaves it.
  distance: number
  straightLine: number
  // Where the route joins and leaves the network, and how far each is from the point asked for.
  start: { pos: Point; grid: string; offset: number }
  end: { pos: Point; grid: string; offset: number }
  points: Point[]
  lineIds: string[]
  // Metres travelled on each kind of line. Lines without a kind (water) are counted under "water".
  byKind: Record<string, number>
}

interface Edge {
  feature: MapFeature
  points: Point[]
  length: number
  a: string
  b: string
}

interface Joined extends Snap {
  edge: Edge
}

// A network is often in several parts that do not touch (a pond beside a river, a dike path that stops at a
// canal). Returns which part each line end belongs to.
function partsOf(edges: Edge[]): (node: string) => string {
  const parent = new Map<string, string>()
  const find = (node: string): string => {
    let root = node
    for (let up = parent.get(root); up !== undefined && up !== root; up = parent.get(root)) root = up
    parent.set(node, root)
    return root
  }
  for (const edge of edges) parent.set(find(edge.a), find(edge.b))
  return find
}

// The closest point of each part of the network to p, within reach.
function closestPerPart(edges: Edge[], part: (node: string) => string, p: Point, reach: number): Map<string, Joined> {
  const best = new Map<string, Joined>()
  for (const edge of edges) {
    const snap = snapToLine(edge.points, p)
    if (!snap || snap.distance > reach) continue
    const key = part(edge.a)
    if (snap.distance < (best.get(key)?.distance ?? Infinity)) best.set(key, { ...snap, edge })
  }
  return best
}

// The part of a line between two distances along it.
function slice(points: Point[], from: number, to: number): Point[] {
  if (from > to) return slice(points, to, from).reverse()
  const out: Point[] = []
  let walked = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    const segment = distance(a, b)
    const at = (d: number): Point => {
      const t = segment === 0 ? 0 : (d - walked) / segment
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
    }
    if (out.length === 0 && from <= walked + segment) out.push(at(Math.max(from, walked)))
    if (out.length > 0) {
      if (to <= walked + segment) {
        out.push(at(to))
        return out
      }
      out.push(b)
    }
    walked += segment
  }
  return out
}

// The shortest way along a network of lines (roads and trails, or water) between two points. Each end joins the
// network at its closest point on a part of the network that reaches the other end, so a pond beside the start
// does not hide the river behind it. Returns undefined when no one part of the network comes within maxSnap of
// both ends.
function edgesOf(lines: MapFeature[], allow?: (line: MapFeature) => boolean): Edge[] {
  const edges: Edge[] = []
  for (const feature of lines) {
    if (allow && !allow(feature)) continue
    const points = pointsOf(feature)
    const a = num(feature.data.startNode)
    const b = num(feature.data.endNode)
    if (points.length < 2 || a === undefined || b === undefined) continue
    edges.push({ feature, points, length: lengthOf(points), a: String(a), b: String(b) })
  }
  return edges
}

// Which part of the network each line belongs to (lines of one part are joined, end to end), for asking many times
// whether two lines join without routing between them each time. Undefined for a line not in the network.
export function networkParts(lines: MapFeature[], allow?: (line: MapFeature) => boolean): (line: MapFeature) => string | undefined {
  const edges = edgesOf(lines, allow)
  const part = partsOf(edges)
  const byLine = new Map(edges.map((e) => [e.feature, part(e.a)]))
  return (line) => byLine.get(line)
}

export function findRoute(lines: MapFeature[], from: Point, to: Point, { allow, maxSnap = 1000 }: RouteOptions = {}): Route | undefined {
  const edges = edgesOf(lines, allow)
  const part = partsOf(edges)
  const starts = closestPerPart(edges, part, from, maxSnap)
  const ends = closestPerPart(edges, part, to, maxSnap)
  let start: Joined | undefined
  let end: Joined | undefined
  for (const [key, a] of starts) {
    const b = ends.get(key)
    if (b && (!start || !end || a.distance + b.distance < start.distance + end.distance)) [start, end] = [a, b]
  }
  if (!start || !end) return undefined
  const [joined, left] = [start, end]

  const byKind: Record<string, number> = {}
  const count = (edge: Edge, metres: number) => {
    const kind = edge.feature.kind ?? 'water'
    byKind[kind] = (byKind[kind] ?? 0) + metres
  }
  const result = (total: number, points: Point[], lineIds: string[]): Route => ({
    distance: Math.round(total),
    straightLine: Math.round(distance(from, to)),
    start: { pos: joined.point, grid: gridOf(joined.point), offset: Math.round(joined.distance) },
    end: { pos: left.point, grid: gridOf(left.point), offset: Math.round(left.distance) },
    points,
    lineIds,
    byKind: Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, Math.round(v)]))
  })

  // Shortest distances between line ends, starting from the two ends of the line the route joins at.
  const out = new Map<string, Edge[]>()
  for (const edge of edges) {
    for (const node of [edge.a, edge.b]) {
      const list = out.get(node)
      if (list) list.push(edge)
      else out.set(node, [edge])
    }
  }
  const dist = new Map<string, number>()
  const via = new Map<string, { edge: Edge; from: string }>()
  const queue: [number, string][] = []
  const push = (d: number, node: string) => {
    queue.push([d, node])
    for (let i = queue.length - 1; i > 0; ) {
      const parent = (i - 1) >> 1
      if (queue[parent]![0] <= queue[i]![0]) break
      ;[queue[parent], queue[i]] = [queue[i]!, queue[parent]!]
      i = parent
    }
  }
  const pop = (): [number, string] => {
    const top = queue[0]!
    const last = queue.pop()!
    if (queue.length > 0) {
      queue[0] = last
      for (let i = 0; ; ) {
        const left = 2 * i + 1
        const right = left + 1
        let small = i
        if (left < queue.length && queue[left]![0] < queue[small]![0]) small = left
        if (right < queue.length && queue[right]![0] < queue[small]![0]) small = right
        if (small === i) break
        ;[queue[small], queue[i]] = [queue[i]!, queue[small]!]
        i = small
      }
    }
    return top
  }
  const reach = (node: string, d: number, from?: { edge: Edge; from: string }) => {
    if (d >= (dist.get(node) ?? Infinity)) return
    dist.set(node, d)
    if (from) via.set(node, from)
    else via.delete(node)
    push(d, node)
  }
  reach(start.edge.a, start.along)
  reach(start.edge.b, start.edge.length - start.along)
  while (queue.length > 0) {
    const [d, node] = pop()
    if (d > dist.get(node)!) continue
    for (const edge of out.get(node) ?? []) reach(edge.a === node ? edge.b : edge.a, d + edge.length, { edge, from: node })
  }

  // The route leaves the network part-way along the end line, reached from whichever of its ends is closer.
  const viaA = (dist.get(end.edge.a) ?? Infinity) + end.along
  const viaB = (dist.get(end.edge.b) ?? Infinity) + (end.edge.length - end.along)
  const direct = start.edge === end.edge ? Math.abs(start.along - end.along) : Infinity
  const total = Math.min(viaA, viaB, direct)
  if (!Number.isFinite(total)) return undefined
  if (direct === total) {
    count(start.edge, direct)
    return result(direct, slice(start.edge.points, start.along, end.along), [start.edge.feature.id ?? ''])
  }

  const lastNode = viaA <= viaB ? end.edge.a : end.edge.b
  const hops: { edge: Edge; from: string }[] = []
  let node = lastNode
  for (let hop = via.get(node); hop; hop = via.get(node)) {
    hops.unshift(hop)
    node = hop.from
  }
  const points = slice(start.edge.points, start.along, node === start.edge.a ? 0 : start.edge.length)
  const lineIds = [start.edge.feature.id ?? '']
  count(start.edge, node === start.edge.a ? start.along : start.edge.length - start.along)
  for (const hop of hops) {
    points.push(...(hop.edge.a === hop.from ? hop.edge.points : [...hop.edge.points].reverse()).slice(1))
    lineIds.push(hop.edge.feature.id ?? '')
    count(hop.edge, hop.edge.length)
  }
  const endFrom = lastNode === end.edge.a ? 0 : end.edge.length
  points.push(...slice(end.edge.points, endFrom, end.along).slice(1))
  lineIds.push(end.edge.feature.id ?? '')
  count(end.edge, Math.abs(end.along - endFrom))
  return result(total, points, lineIds)
}

// --- Road chains ------------------------------------------------------------------------------------------------

// One stop of a road chain: where it is now, and how far it was moved to get there (0 when left alone).
export interface ChainStop {
  pos: Point
  grid: string
  moved: number
}

export interface RoadChain {
  start: ChainStop | 'edge'
  stops: ChainStop[]
  end: ChainStop | 'edge'
  // A map edge start or end RW_2 would take on other roads: the edge road on the chain's own stretch to use instead.
  pinnedStart?: ChainStop
  pinnedEnd?: ChainStop
  // Where the drive begins and ends on the roads (a map edge road, or the start or end stop).
  startAt: Point
  endAt: Point
  // The sides of the map those are on (mapSide).
  startSide: number
  endSide: number
}

export interface RoadChainOptions {
  // The road kinds the vehicles may use (the Map Index's own: MAIN ROAD, ROAD, TRACK, HIDE, TRAIL).
  kinds: readonly string[]
  worldSize: number
  // How far RW_2 looks for the road nearest each stop (the system's snapRadius). Default 200 m.
  snap?: number
  // How far the app may move a stop onto the network. Default 1000 m.
  maxMove?: number
  // How RW_2 picks a map edge end among the edge roads more than 1 km from the start: the first of the five farthest
  // from the start that it can reach (Convoy, fn_cvRoute), or the one nearest the last stop (a Logistics Route truck
  // leg, fn_lrPlan). Default farthest.
  edgeEnd?: 'farthest' | 'nearestToLast'
  // A map edge end must not be on this side of the map (mapSide), as a Logistics Route must leave by another side.
  endNotOnSide?: number
}

// RW_2's side of the map for a point (fn_lrPlan _fnc_side): the nearest edge, 0 south, 1 west, 2 north, 3 east.
export function mapSide([x, y]: Point, worldSize: number): number {
  const gaps = [y, x, worldSize - y, worldSize - x]
  return gaps.indexOf(Math.min(...gaps))
}

// Where a boat leaves the map by water from `from`, the way a Boat Route comes in from the edge and goes out by it (the
// user, 13 December 2026: a patrol that starts and ends mid-map appears and vanishes in sight of the players). The
// candidates are the water lines' points within `near` metres of the map's border that `accept` allows (the app keeps
// them clear of the players' bases), one for each stretch of border (`apart` metres), nearest to `from` first; of the
// first `tries`, the one nearest along the water is taken, and its path from `from` is given. With `avoid` (the other
// end's exit), another exit is preferred when one is not much further: at most twice as far plus 2 km. The point is set
// `inset` metres inside the border, as RW_2's own edge points are. RW_2's "edge" steers straight to the nearest border
// water, which may be a canal that joins nothing, so the app finds it by water instead. Undefined when no water
// reaches the border, or none joins `from`.
export function edgeWater(
  lines: MapFeature[],
  from: Point,
  worldSize: number,
  { allow, accept, avoid, near = 60, apart = 300, tries = 8, inset = 10 }: { allow?: (line: MapFeature) => boolean; accept?: (p: Point) => boolean; avoid?: Point; near?: number; apart?: number; tries?: number; inset?: number } = {}
): { pos: Point; path: Point[]; distance: number } | undefined {
  const gap = ([x, y]: Point) => Math.min(x, y, worldSize - x, worldSize - y)
  const inside = (v: number) => Math.min(worldSize - inset, Math.max(inset, v))
  const found: Point[] = []
  for (const line of lines) {
    if (allow && !allow(line)) continue
    for (const p of pointsOf(line)) {
      const q: Point = [inside(p[0]), inside(p[1])]
      if (gap(p) <= near && (!accept || accept(q))) found.push(p)
    }
  }
  // One point for each stretch of border: the one nearest the border.
  const kept: Point[] = []
  for (const p of found.sort((a, b) => gap(a) - gap(b))) if (!kept.some((q) => distance(p, q) < apart)) kept.push(p)
  const ways: { pos: Point; path: Point[]; distance: number; offset: number }[] = []
  for (const p of kept.sort((a, b) => distance(a, from) - distance(b, from)).slice(0, tries)) {
    const way = findRoute(lines, from, p, { allow })
    if (!way || way.end.offset > near || way.points.length < 2) continue
    const pos: Point = [Math.round(inside(p[0])), Math.round(inside(p[1]))]
    ways.push({ pos, path: [...way.points.slice(0, -1), pos], distance: Math.round(way.distance + way.start.offset), offset: way.start.offset })
  }
  if (ways.length === 0) return undefined
  // An exit the water nearest `from` reaches comes before one that is reached from another waterway further off.
  const own = Math.min(...ways.map((w) => w.offset)) + near
  const reached = ways.filter((w) => w.offset <= own).map(({ pos, path, distance }) => ({ pos, path, distance }))
  const nearest = reached.reduce((x, y) => (y.distance < x.distance ? y : x))
  const other = avoid ? reached.filter((r) => distance(r.pos, avoid) >= apart) : []
  const elsewhere = other.length > 0 ? other.reduce((x, y) => (y.distance < x.distance ? y : x)) : undefined
  return elsewhere && elsewhere.distance <= nearest.distance * 2 + 2000 ? elsewhere : nearest
}

// What pinning a map edge start or end counts for against metres of moving, when choosing the stretch of road.
const PIN_COST = 500

// Checks a chain of stops RW_2 drives between on the roads (a Convoy, or a Logistics Route truck leg: start, points,
// end) the way RW_2 plans it: each stop goes to the road of an allowed kind nearest it within the snap radius, a map
// edge start to the edge road nearest `anchor`, a map edge end by `edgeEnd`, and every leg must be drivable, so all of
// them must lie on one connected part of the network. Tien Giang's trails are in many pieces, and the nearest piece
// often joins nothing. Picks the part that needs the least moving (none when RW_2's own choice already joins up),
// moves each stop not on it to its closest point, and pins a map edge start or end that would miss it to an edge road
// on it. Returns why not when no one part comes within maxMove of every stop, or reaches the map edge it must.
export function roadChain(lines: MapFeature[], from: Point | 'edge', anchor: Point, stops: Point[], to: Point | 'edge', options: RoadChainOptions): RoadChain | string {
  const { kinds, worldSize, snap = 200, maxMove = 1000, edgeEnd = 'farthest', endNotOnSide } = options
  const edges = edgesOf(lines, (line) => line.kind !== undefined && kinds.includes(line.kind))
  if (edges.length === 0) return 'the map has no road it may drive on'
  const part = partsOf(edges)
  // Where RW_2 puts a point: the nearest road within the snap radius, and the part it is on.
  const snapped = (p: Point): string | undefined => {
    let best: { key: string; d: number } | undefined
    for (const edge of edges) {
      const s = snapToLine(edge.points, p)
      if (s && s.distance <= snap && (!best || s.distance < best.d)) best = { key: part(edge.a), d: s.distance }
    }
    return best?.key
  }
  // Map edge roads (fn_rnEdgeEntries): dead ends within 100 m of the edge, or any road end there when there are none.
  const degree = new Map<string, number>()
  for (const edge of edges) for (const node of [edge.a, edge.b]) degree.set(node, (degree.get(node) ?? 0) + 1)
  const nearEdge = ([x, y]: Point) => Math.min(x, y, worldSize - x, worldSize - y) <= 100
  const ends = edges.flatMap((edge) => [[edge.a, edge.points[0]!], [edge.b, edge.points.at(-1)!]] as [string, Point][]).filter(([, p]) => nearEdge(p))
  const dead = ends.filter(([node]) => (degree.get(node) ?? 0) <= 1)
  const entries = (dead.length > 0 ? dead : ends).map(([node, pos]) => ({ pos, key: part(node) }))
  type Entry = (typeof entries)[number]
  const nearestTo = (list: Entry[], at: Point) => list.reduce<Entry | undefined>((best, e) => (!best || distance(e.pos, at) < distance(best.pos, at) ? e : best), undefined)
  const farthestFirst = (list: Entry[], at: Point) => [...list].sort((a, b) => distance(b.pos, at) - distance(a.pos, at))
  // An edge road's end can lie on the border itself; its grid is kept on the map.
  const inside = (v: number) => Math.min(Math.max(v, 0), worldSize - 1)
  const asStop = (e: Entry): ChainStop => {
    const pos: Point = [inside(e.pos[0]), inside(e.pos[1])]
    return { pos, grid: gridOf(pos), moved: 0 }
  }
  if ((from === 'edge' || to === 'edge') && entries.length === 0) return 'no road it may drive on reaches the map edge'

  const points = [...(from === 'edge' ? [] : [from]), ...stops, ...(to === 'edge' ? [] : [to])]
  const reach = points.map((p) => ({ p, own: snapped(p), parts: closestPerPart(edges, part, p, maxMove) }))
  const keys = reach.length > 0 ? [...reach[0]!.parts.keys()] : [...new Set(entries.map((e) => e.key))]
  const reaching = keys.filter((key) => reach.every((r) => r.parts.has(key)))
  if (reaching.length === 0) return `no one stretch of road it may drive on comes within ${maxMove} m of its start, every point it must pass and its end`
  const stopOn = (r: (typeof reach)[number], key: string): ChainStop => {
    if (r.own === key) return { pos: r.p, grid: gridOf(r.p), moved: 0 }
    const at = r.parts.get(key)!.point
    return { pos: at, grid: gridOf(at), moved: Math.max(1, Math.round(distance(at, r.p))) }
  }
  const naturalStart = from === 'edge' ? nearestTo(entries, anchor) : undefined
  const offset = from === 'edge' ? 0 : 1
  const sideOk = (e: Entry) => endNotOnSide === undefined || mapSide(e.pos, worldSize) !== endNotOnSide
  let best: { chain: RoadChain; cost: number } | undefined
  for (const key of reaching) {
    const start: ChainStop | 'edge' = from === 'edge' ? 'edge' : stopOn(reach[0]!, key)
    const middle = reach.slice(offset, offset + stops.length).map((r) => stopOn(r, key))
    let cost = [start, ...middle].reduce((sum, s) => sum + (s === 'edge' ? 0 : s.moved), 0)
    let pinnedStart: ChainStop | undefined
    let startAt: Point
    if (start !== 'edge') startAt = start.pos
    else if (naturalStart?.key === key) startAt = naturalStart.pos
    else {
      const own = nearestTo(entries.filter((e) => e.key === key), anchor)
      if (!own) continue
      pinnedStart = asStop(own)
      startAt = own.pos
      cost += PIN_COST
    }
    let end: ChainStop | 'edge' = 'edge'
    let pinnedEnd: ChainStop | undefined
    let endAt: Point
    if (to !== 'edge') {
      end = stopOn(reach.at(-1)!, key)
      endAt = end.pos
      cost += end.moved
    } else {
      const last = middle.at(-1)?.pos ?? startAt
      const far = entries.filter((e) => distance(e.pos, startAt) > 1000)
      // RW_2 tries the five farthest in turn and keeps the first it can drive to; a truck takes the nearest outright.
      const natural = edgeEnd === 'farthest' ? farthestFirst(far, startAt).slice(0, 5).find((e) => e.key === key) : nearestTo(far, last)
      if (natural && natural.key === key && sideOk(natural)) endAt = natural.pos
      else {
        const mine = far.filter((e) => e.key === key && sideOk(e))
        const own = edgeEnd === 'farthest' ? farthestFirst(mine, startAt)[0] : nearestTo(mine, last)
        if (!own) continue
        pinnedEnd = asStop(own)
        endAt = own.pos
        cost += PIN_COST
      }
    }
    if (!best || cost < best.cost) best = { cost, chain: { start, stops: middle, end, startAt, endAt, startSide: mapSide(startAt, worldSize), endSide: mapSide(endAt, worldSize), ...(pinnedStart ? { pinnedStart } : {}), ...(pinnedEnd ? { pinnedEnd } : {}) } }
    if (cost === 0) break
  }
  if (best) return best.chain
  if (to !== 'edge') return 'no stretch of road near its stops reaches the map edge'
  return `the roads its stops lie on reach no map edge more than 1 km from its start${endNotOnSide !== undefined ? ' on another side of the map than it came in by' : ''}`
}

// --- Area summaries ---------------------------------------------------------------------------------------------

export interface AreaSummary {
  // Metres of road and trail by type (TRAIL, TRACK, ROAD, MAIN ROAD, HIDE).
  roadMetres: Record<string, number>
  waterMetres: number
  // The widest waterway point in the area, in metres.
  widestWater: number
  buildings: number
  homes: number
  villages: { name: string; grid: string; buildings: number; homes: number }[]
  fields: number
  // Flat sites by the largest radius that fits (the map's own radii: 15, 25, 40, or 5, 8, 12.5).
  flatSites: Record<string, number>
}

const emptySummary = (): AreaSummary => ({ roadMetres: {}, waterMetres: 0, widestWater: 0, buildings: 0, homes: 0, villages: [], fields: 0, flatSites: {} })

// Adds every feature of the terrain to the summary `pick` returns for its position (or to none). Lines are counted
// segment by segment at each segment's midpoint, so a long trail is shared out among the areas it crosses.
function tally(terrain: Terrain, pick: (p: Point) => AreaSummary | undefined): void {
  const list = (name: string) => terrain.lists[name] ?? []
  for (const line of list('roads.lines')) {
    const points = pointsOf(line)
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!
      const b = points[i]!
      const area = pick([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
      if (area) area.roadMetres[line.kind ?? 'other'] = (area.roadMetres[line.kind ?? 'other'] ?? 0) + distance(a, b)
    }
  }
  for (const line of list('water.lines')) {
    const raw = Array.isArray(line.data.points) ? line.data.points.filter(isPoint) : []
    for (let i = 1; i < raw.length; i++) {
      const a = raw[i - 1]!
      const b = raw[i]!
      const area = pick([(a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2])
      if (!area) continue
      area.waterMetres += distance([a[0]!, a[1]!], [b[0]!, b[1]!])
      area.widestWater = Math.max(area.widestWater, num(a[2]) ?? 0, num(b[2]) ?? 0)
    }
  }
  const points = (name: string, add: (area: AreaSummary, f: MapFeature, pos: Point) => void) => {
    for (const f of list(name)) {
      const pos = positionOf(f)
      const area = pos && pick(pos)
      if (area) add(area, f, pos!)
    }
  }
  points('buildings.buildings', (area, f) => {
    area.buildings++
    if (f.kind === 'home') area.homes++
  })
  points('buildings.villages', (area, f, pos) => {
    area.villages.push({ name: typeof f.data.name === 'string' ? f.data.name : '', grid: gridOf(pos), buildings: num(f.data.buildings) ?? 0, homes: num(f.data.homes) ?? 0 })
  })
  points('fields.fields', (area) => void area.fields++)
  points('flatAreas.sites', (area, f) => {
    const fit = largestFit(f)
    if (fit) area.flatSites[fit[0]] = (area.flatSites[fit[0]] ?? 0) + 1
  })
}

function rounded(area: AreaSummary): AreaSummary {
  return {
    ...area,
    roadMetres: Object.fromEntries(Object.entries(area.roadMetres).map(([k, v]) => [k, Math.round(v)])),
    waterMetres: Math.round(area.waterMetres)
  }
}

// What one area of the terrain holds.
export function summarizeArea(terrain: Terrain, [minX, minY, maxX, maxY]: Box): AreaSummary {
  const area = emptySummary()
  tally(terrain, ([x, y]) => (x >= minX && x < maxX && y >= minY && y < maxY ? area : undefined))
  return rounded(area)
}

export interface SquareSummary extends AreaSummary {
  // The square's south-west corner as map-sheet grid lines: "0512" is the square east of line 05 and north of 12.
  square: string
  box: Box
}

// The terrain summarised square by square (1 km unless told otherwise), leaving out squares that hold nothing.
// This is the picture of a whole map that fits in an AI prompt.
export function summarizeSquares(terrain: Terrain, size = 1000): SquareSummary[] {
  const squares = new Map<string, SquareSummary>()
  const label = (v: number) => String(Math.round(v / size)).padStart(2, '0')
  tally(terrain, ([x, y]) => {
    if (x < 0 || y < 0 || x >= terrain.worldSize || y >= terrain.worldSize) return undefined
    const sx = Math.floor(x / size) * size
    const sy = Math.floor(y / size) * size
    const square = label(sx) + label(sy)
    let area = squares.get(square)
    if (!area) squares.set(square, (area = { ...emptySummary(), square, box: [sx, sy, sx + size, sy + size] }))
    return area
  })
  return [...squares.values()].map((s) => ({ ...s, ...rounded(s) })).sort((a, b) => a.square.localeCompare(b.square))
}
