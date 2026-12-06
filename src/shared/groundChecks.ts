// Ground checks: what RW_2's systems did on the ground, read from a replay recording (docs/RW2_REPLAY_RECORDER_IDEA.md).
// RW_2 reports that a system spawned; the recording shows where its men and vehicles then went. Each recorded unit is
// tied to its instruction by its netId through RW_2's spawn lines (spawnLines.ts). Units with no spawn line (players,
// RW_2's untagged helpers, animals) are never judged; players' tracks are used only to tell a halt in contact from a
// unit that is stuck.
//
// This works over plain tracks (positions over time per unit), so it does not depend on the recorder's format: the
// reader of the Drewski recording turns its file into Track[]. The thresholds are data, in groundChecks.json.
//
// Checks so far:
// - wet: a man on foot or a land vehicle standing in a waterway of the Map Index for longer than `wet.seconds`.
// - stuck: a unit of a moving system that stays within a few metres of one spot for some minutes, with no player near.

import settings from './groundChecks.json'
import { distance, distanceTo, gridOf, pointsOf, type Point } from './mapSearch'
import type { MapFeature } from './rw2/mapIndex'
import type { SpawnLog } from './rw2/spawnLines'

export type TrackKind = 'man' | 'land' | 'air' | 'boat'

export interface TrackSample {
  // Seconds since the recording started.
  t: number
  x: number
  y: number
  // In a vehicle (a man's own position is then the vehicle's).
  mounted?: boolean
  alive?: boolean
}

export interface Track {
  netId: string
  kind: TrackKind
  isPlayer: boolean
  // In time order.
  samples: TrackSample[]
}

export type GroundCheck = 'wet' | 'stuck'

export interface GroundFinding {
  check: GroundCheck
  instructionId: string
  system: string
  // The units it was seen in, and when it was first seen: the time to jump to in the replay.
  netIds: string[]
  from: number
  to: number
  grid: string
  text: string
}

export interface GroundInput {
  tracks: Track[]
  spawns: SpawnLog
  // The mission's instructions: id and system.
  instructions: { id: string; type: string }[]
  // Whether a point is in water.
  water: (p: Point) => boolean
}

interface StuckRule {
  minutes?: number
  afterMoving?: boolean
}

const STUCK = settings.stuck
const MOVING = STUCK.moving as Record<string, StuckRule>

// A test for water from the Map Index's waterways: within half a waterway's average width of its line. Pass the
// terrain's `water.lines`. The index misses ponds and low hollows, so a man reported dry may still be wet; one
// reported wet is in a waterway the index knows.
export function waterFrom(lines: MapFeature[]): (p: Point) => boolean {
  const ways = lines.flatMap((f) => {
    const pts = pointsOf(f)
    const width = typeof f.data.avgWidth === 'number' && Number.isFinite(f.data.avgWidth) ? (f.data.avgWidth as number) : 0
    if (pts.length < 2 || width <= 0) return []
    const xs = pts.map((p) => p[0])
    const ys = pts.map((p) => p[1])
    const r = width / 2
    return [{ f, r, box: [Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r] as const }]
  })
  return (p) => ways.some((w) => p[0] >= w.box[0] && p[0] <= w.box[2] && p[1] >= w.box[1] && p[1] <= w.box[3] && (distanceTo(w.f, p) ?? Infinity) <= w.r)
}

const pointOf = (s: TrackSample): Point => [s.x, s.y]

// The sample nearest in time to t, in samples sorted by time.
function nearestInTime(samples: TrackSample[], t: number): TrackSample | undefined {
  let lo = 0
  let hi = samples.length - 1
  if (hi < 0) return undefined
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (samples[mid]!.t < t) lo = mid + 1
    else hi = mid
  }
  const after = samples[lo]!
  const before = samples[lo - 1]
  return before && t - before.t < after.t - t ? before : after
}

// A track thinned to one sample every `seconds` (the recorder writes up to ten a second; the checks need far fewer).
// A change of mounted or alive is always kept.
export function thinned(track: Track, seconds = 2): Track {
  const out: TrackSample[] = []
  for (const s of track.samples) {
    const last = out.at(-1)
    if (!last || s.t - last.t >= seconds || s.mounted !== last.mounted || s.alive !== last.alive) out.push(s)
  }
  return { ...track, samples: out }
}

// The judged stretch of each tracked unit RW_2 spawned: its living samples.
function judged(input: GroundInput) {
  const systems = new Map(input.instructions.map((i) => [i.id, i.type]))
  return input.tracks.flatMap((track) => {
    if (track.isPlayer) return []
    const unit = input.spawns.byNetId.get(track.netId)
    if (!unit) return []
    const samples = track.samples.filter((s) => s.alive !== false)
    return samples.length ? [{ track, samples, instructionId: unit.instructionId, system: systems.get(unit.instructionId) ?? '?' }] : []
  })
}

// One finding per instruction and check: the units it was seen in, from the first time to the last.
function gather(check: GroundCheck, hits: { instructionId: string; system: string; netId: string; from: number; to: number; at: Point }[], say: (n: number, system: string) => string): GroundFinding[] {
  const by = new Map<string, typeof hits>()
  for (const h of hits) by.set(h.instructionId, [...(by.get(h.instructionId) ?? []), h])
  return [...by.entries()].map(([instructionId, list]) => {
    const first = list.reduce((a, b) => (b.from < a.from ? b : a))
    const netIds = [...new Set(list.map((h) => h.netId))]
    return { check, instructionId, system: first.system, netIds, from: first.from, to: Math.max(...list.map((h) => h.to)), grid: gridOf(first.at), text: say(netIds.length, first.system) }
  })
}

export function wetFindings(input: GroundInput): GroundFinding[] {
  const allowed = new Set(settings.wet.systemsAllowed as string[])
  const hits: Parameters<typeof gather>[1] = []
  for (const u of judged(input)) {
    if (u.track.kind !== 'man' && u.track.kind !== 'land') continue
    if (allowed.has(u.system)) continue
    let start: TrackSample | undefined
    const close = (end: TrackSample) => {
      if (start && end.t - start.t >= settings.wet.seconds) hits.push({ instructionId: u.instructionId, system: u.system, netId: u.track.netId, from: start.t, to: end.t, at: pointOf(start) })
      start = undefined
    }
    let last: TrackSample | undefined
    for (const s of u.samples) {
      const wet = !s.mounted && input.water(pointOf(s))
      if (wet && !start) start = s
      if (!wet && start) close(last ?? s)
      last = s
    }
    if (start && last) close(last)
  }
  return gather('wet', hits, (n, system) => `${n} ${n === 1 ? 'unit' : 'units'} of ${system} stood in water for ${settings.wet.seconds} s or more.`)
}

export function stuckFindings(input: GroundInput): GroundFinding[] {
  const players = input.tracks.filter((t) => t.isPlayer)
  // Whether any player was within reach of p at about time t (their nearest sample in time).
  const playerNear = (p: Point, t: number) =>
    players.some((pl) => {
      const best = nearestInTime(pl.samples, t)
      return best !== undefined && Math.abs(best.t - t) <= 30 && distance(pointOf(best), p) <= STUCK.playersWithinMetres
    })
  const hits: Parameters<typeof gather>[1] = []
  for (const u of judged(input)) {
    const rule = MOVING[u.system]
    if (!rule) continue
    if (u.track.kind === 'man' && u.samples.every((s) => s.mounted)) continue
    const window = (rule.minutes ?? STUCK.minutes) * 60
    const spawn = u.samples[0]!
    let from = u.samples.findIndex((s) => s.t - spawn.t >= STUCK.graceSeconds)
    if (rule.afterMoving) from = u.samples.findIndex((s) => distance(pointOf(s), pointOf(spawn)) >= STUCK.startMetres)
    if (from < 0) continue
    // Slide a window: the stretch starting at i that stays within `metres` of sample i for `window` seconds.
    for (let i = from; i < u.samples.length; i++) {
      const anchor = u.samples[i]!
      if (u.track.kind === 'man' && anchor.mounted) continue
      let j = i
      while (j + 1 < u.samples.length && distance(pointOf(u.samples[j + 1]!), pointOf(anchor)) <= STUCK.metres) j++
      const end = u.samples[j]!
      if (end.t - anchor.t >= window && !u.samples.slice(i, j + 1).some((s) => playerNear(pointOf(s), s.t))) {
        hits.push({ instructionId: u.instructionId, system: u.system, netId: u.track.netId, from: anchor.t, to: end.t, at: pointOf(anchor) })
        break
      }
    }
  }
  return gather('stuck', hits, (n, system) => `${n} ${n === 1 ? 'unit' : 'units'} of ${system} barely moved for ${(MOVING[system]?.minutes ?? STUCK.minutes)} minutes or more, with no player near.`)
}

export function groundFindings(input: GroundInput): GroundFinding[] {
  return [...wetFindings(input), ...stuckFindings(input)].sort((a, b) => a.from - b.from)
}

// "1:05:30", for the replay's timeline.
export function replayTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
