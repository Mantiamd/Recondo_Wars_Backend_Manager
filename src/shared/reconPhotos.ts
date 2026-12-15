import { countOf, thingOfClass } from './aftermath'
import { distance, type Point } from './mapSearch'
import { normalizeGrid } from './rw2/contract'
import type { ExportDocument } from './rw2/exportDocument'
import type { SqfValue } from './sqf/codec'
import settings from './reconPhotos.json'

// Recon photos (RW_2 0.9.29): the film a team turns in at an Intel Turn-In carries, per photo, the enemy it shows
// (reconPhotos in each turn-in visit of results -> turnIns, Home Base rows too). The user's direction of
// 15 December 2026: a photo confirms what the team reported, and that drives the story. So a report of the team's
// (a debrief sighting, place or thing destroyed, or a spot report sent during the mission) that a photo backs is kept
// as confirmed, and the game master is told which reports the photos bore out and what they showed that nobody
// reported. A photo never writes a report for the team: what nobody reported stays with the game master.
//
// What the photos hold is the enemy's truth (classnames, factions, ids, exact grids). The players are given only
// counts and kinds of thing (recon lines in the after action report), never a subject's class, faction, id or grid.

export const RECON = settings as { confirmWithinMetres: number; placeArcDegrees: number; placeAnyWayMetres: number; unreportedShown: number }

// The source of a report a photo confirmed ends with this, so the app can tell which ones it raised.
export const CONFIRMED_BY_PHOTO = 'confirmed by recon photo'

// One enemy man or vehicle the photos show, once however often photographed: his last state counts.
export interface PhotoSubject {
  id: string
  className: string
  // man, vehicle, ...
  kind: string
  // The wreck table's thing for a vehicle or structure it knows (truck, boat ...); none for a man.
  thing?: string
  side: string
  // alive, dead, destroyed ...
  state: string
  moving: boolean
  crew: number
  grid: string
  // How many photos he is on.
  photos: number
}

// Where a photo was taken from and the way the camera faced (degrees from north): a place is borne out by a photo
// taken of it, enemy or none.
export interface PhotoSpot {
  grid: string
  facing: number
}

export interface PhotoRoll {
  // How many photos were turned in, over every visit.
  photos: number
  subjects: PhotoSubject[]
  // Where each photo was taken (one with no grid is left out). Missing in a roll built by hand: no place is confirmed.
  spots?: PhotoSpot[]
}

const record = (value: SqfValue | undefined): Map<string, SqfValue> => {
  const map = new Map<string, SqfValue>()
  if (!Array.isArray(value)) return map
  for (const pair of value) if (Array.isArray(pair) && typeof pair[0] === 'string') map.set(pair[0], pair[1] as SqfValue)
  return map
}
const list = (value: SqfValue | undefined): SqfValue[] => (Array.isArray(value) ? value : [])
const text = (value: SqfValue | undefined): string => (typeof value === 'string' ? value : '')

// Every recon photo turned in in these exports, in order (a mission's days, first to last): the subjects counted
// once by id, the last state seen winning (a man photographed alive and later dead is dead). No reconPhotos anywhere
// (RW_2 before 0.9.29, or no film turned in) gives no photos and no subjects.
export function reconPhotosFrom(docs: (ExportDocument | undefined)[]): PhotoRoll {
  const byId = new Map<string, PhotoSubject>()
  let photos = 0
  const spots: PhotoSpot[] = []
  for (const doc of docs) {
    if (!doc) continue
    for (const fields of doc.results.values()) {
      for (const visit of list(fields.get('turnIns'))) {
        for (const photo of list(record(visit).get('reconPhotos'))) {
          photos++
          const taken = record(photo)
          const at = normalizeGrid(text(taken.get('grid')))
          const facing = taken.get('facing')
          if (at) spots.push({ grid: at, facing: typeof facing === 'number' ? facing : 0 })
          for (const entry of list(taken.get('subjects'))) {
            const s = record(entry)
            const id = text(s.get('id'))
            const grid = normalizeGrid(text(s.get('grid')))
            if (!id || !grid) continue
            const className = text(s.get('class'))
            const had = byId.get(id)
            const thing = thingOfClass(className)
            byId.set(id, {
              id,
              className,
              kind: text(s.get('kind')) || 'unknown',
              ...(thing ? { thing } : {}),
              side: text(s.get('side')),
              state: text(s.get('state')) || 'alive',
              moving: s.get('moving') === true,
              crew: typeof s.get('crew') === 'number' ? (s.get('crew') as number) : 0,
              grid,
              photos: (had?.photos ?? 0) + 1
            })
          }
        }
      }
    }
  }
  return { photos, subjects: [...byId.values()], spots }
}

const pointOf = (grid: string): Point | undefined => {
  const g = normalizeGrid(grid)
  return g ? [Number(g.slice(0, 4)) * 10 + 5, Number(g.slice(4)) * 10 + 5] : undefined
}

const destroyed = (s: PhotoSubject): boolean => s.state !== 'alive'

// What a report says was there, for matching: seen (a sighting, a spot report), a place (a trail, a landing zone, a
// bunker) or destroyed (a thing the debrief says the team destroyed, with its wreck table key when given).
export type ReportClaim = { grid: string; claim: 'seen' | 'place' } | { grid: string; claim: 'destroyed'; thing?: string }

// The subjects that bear a report out: near its grid (a sighting or a place), and for a thing destroyed, a vehicle
// or structure no longer alive (of the same kind when both are known). A man is never a thing destroyed.
export function photoMatches(report: ReportClaim, subjects: PhotoSubject[], within = RECON.confirmWithinMetres): PhotoSubject[] {
  const at = pointOf(report.grid)
  if (!at) return []
  return subjects.filter((s) => {
    const p = pointOf(s.grid)
    if (!p || distance(p, at) > within) return false
    if (report.claim !== 'destroyed') return true
    if (s.kind === 'man' || !destroyed(s)) return false
    return !report.thing || report.thing === 'unknown' || !s.thing || s.thing === report.thing
  })
}

// A photo taken of a place: from within range, with the place in front of the camera (within placeArcDegrees of
// its facing), or so close the facing does not matter.
export function photoOfPlace(grid: string, spots: PhotoSpot[] = [], within = RECON.confirmWithinMetres): boolean {
  const at = pointOf(grid)
  if (!at) return false
  return spots.some((spot) => {
    const from = pointOf(spot.grid)
    if (!from) return false
    const far = distance(from, at)
    if (far > within) return false
    if (far <= RECON.placeAnyWayMetres) return true
    const bearing = (Math.atan2(at[0] - from[0], at[1] - from[1]) * 180) / Math.PI
    const off = Math.abs(((bearing - spot.facing + 540) % 360) - 180)
    return off <= RECON.placeArcDegrees
  })
}

// Whether the photos bear a report out: a subject that matches it, or for a place a photo taken of it.
export function photosConfirm(report: ReportClaim, roll: Pick<PhotoRoll, 'subjects' | 'spots'>): boolean {
  if (photoMatches(report, roll.subjects).length > 0) return true
  return report.claim === 'place' && photoOfPlace(report.grid, roll.spots)
}

// "a truck", "an enemy soldier": kinds and counts only, never a class or faction.
export function subjectWord(s: PhotoSubject): string {
  if (s.thing) return countOf(s.thing, 1).replace(/^1 /, '')
  return s.kind === 'man' ? 'enemy soldier' : s.kind
}
const many = (word: string, n: number): string => (n === 1 ? `1 ${word}` : `${n} ${word.endsWith('s') ? word : `${word}s`}`)

// What the team's recon photos show, for the after action report: counts and kinds only.
// "The team's recon photos (3) show 4 enemy soldiers (1 dead) and 1 truck."
export function reconLines(roll: PhotoRoll): string[] {
  if (roll.photos === 0) return []
  if (roll.subjects.length === 0) return [`The team turned in ${many('recon photo', roll.photos)}; none showed the enemy clearly.`]
  const groups = new Map<string, { n: number; down: number; thing?: string }>()
  for (const s of roll.subjects) {
    const word = subjectWord(s)
    const g = groups.get(word) ?? { n: 0, down: 0, ...(s.thing ? { thing: s.thing } : {}) }
    g.n++
    if (destroyed(s)) g.down++
    groups.set(word, g)
  }
  // A thing the wreck table knows takes its own plural ("2 boats or sampans").
  const parts = [...groups.entries()].map(([word, g]) => `${g.thing ? countOf(g.thing, g.n) : many(word, g.n)}${g.down > 0 ? ` (${g.down} ${word === 'enemy soldier' ? 'dead' : 'destroyed'})` : ''}`)
  const joined = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
  return [`The team's ${many('recon photo', roll.photos)} show ${joined}.`]
}

// The game master's view of the photos (evaluateResults, writeDigest): which of the team's reports they bore out,
// and what they showed that no report covered, grouped by kind, state and 100 m. The truth: never in a player view.
export interface ReconView {
  photosTurnedIn: number
  theTeamsReportsThePhotosConfirm: string[]
  photographedButNotReported: { what: string; state: string; count: number; grid: string; moving: boolean }[]
  // The team is still out or not yet debriefed: what it has not reported yet it may still report.
  theTeamsDebriefIsStillToCome?: boolean
}

// A report already marked confirmed (confirmed true: kept so at close) counts whatever the subjects show now, since
// a place may have been borne out by a photo with no enemy in it.
export function reconView(roll: PhotoRoll, reports: { text: string; claim: ReportClaim; confirmed?: boolean }[]): ReconView | undefined {
  if (roll.photos === 0) return undefined
  const used = new Set<string>()
  const confirmed: string[] = []
  for (const r of reports) {
    const hits = r.claim.claim === 'destroyed' ? photoMatches(r.claim, roll.subjects) : photoMatches({ grid: r.claim.grid, claim: 'seen' }, roll.subjects)
    if (!r.confirmed && !photosConfirm(r.claim, roll)) continue
    confirmed.push(r.text)
    for (const h of hits) used.add(h.id)
  }
  const rest = new Map<string, ReconView['photographedButNotReported'][number]>()
  for (const s of roll.subjects.filter((x) => !used.has(x.id))) {
    const square = `${s.grid.slice(0, 3)}${s.grid.slice(4, 7)}`
    const key = `${subjectWord(s)}|${s.state}|${square}`
    const had = rest.get(key)
    if (had) had.count++
    else rest.set(key, { what: subjectWord(s), state: s.state, count: 1, grid: s.grid, moving: s.moving })
  }
  return { photosTurnedIn: roll.photos, theTeamsReportsThePhotosConfirm: confirmed, photographedButNotReported: [...rest.values()].slice(0, RECON.unreportedShown) }
}

// What a kept report claims, from its words: the debrief's things destroyed begin "The team destroyed"; anything else
// with a grid (a sighting, a spot report) says the enemy was seen there.
export const claimOfReport = (belief: string, grid: string): ReportClaim => (belief.startsWith('The team destroyed') ? { grid, claim: 'destroyed' } : { grid, claim: 'seen' })
