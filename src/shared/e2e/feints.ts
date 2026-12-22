// The feint landing test (--feints): on the night out of the first mission the test team reports a real and a feint
// landing near enemy positions and one of each far from all of them, and at close one more feint far off on day 2.
// Pure, so it can be tested and used by the driver alike. The app's own rules are in shared/landings.ts.

import type { DebriefAnswers, DebriefRow } from '../debriefForm'
import type { Landing } from '../habits'

export interface FeintPosition {
  name: string
  grid: string
}

export interface FeintPlan {
  // The rows given on the night's report, as the debrief's landing questions are answered.
  night: DebriefAnswers
  // The one row added at close (a day-2 feint far off).
  closeFeint: DebriefRow
  // What each landing is expected to be: near (some enemy position within reach) or far.
  expected: { use: 'in' | 'feint'; grid: string; near: boolean; day: number }[]
  // Why the plan could not be made, if it could not.
  problem?: string
}

const pointOf = (grid: string): [number, number] => [Number(grid.slice(0, 4)) * 10 + 5, Number(grid.slice(4)) * 10 + 5]
const gridAt = (e: number, n: number): string => `${String(Math.floor(e / 10)).padStart(4, '0')}${String(Math.floor(n / 10)).padStart(4, '0')}`
const metres = (a: string, b: string): number => {
  const [ae, an] = pointOf(a)
  const [be, bn] = pointOf(b)
  return Math.hypot(ae - be, an - bn)
}

// The nearest enemy position to a grid, in metres (Infinity with none).
export const nearestMetres = (grid: string, positions: FeintPosition[]): number => Math.min(Infinity, ...positions.map((p) => metres(grid, p.grid)))

// The plan: near landings 300 m off the first two positions (night, so the 500 m reach holds), far landings at the
// spot of the map farthest from every position, at least 1.5 km from all of them.
export function feintPlan(positions: FeintPosition[], worldSize: number): FeintPlan {
  const empty: FeintPlan = { night: {}, closeFeint: {}, expected: [] }
  const usable = positions.filter((p) => /^[0-9]{8}$/.test(p.grid))
  if (usable.length === 0) return { ...empty, problem: 'no enemy position with a grid on the map' }
  const inside = (e: number, n: number) => e > 200 && n > 200 && e < worldSize - 200 && n < worldSize - 200
  const offset = (p: FeintPosition, de: number, dn: number): string => {
    const [e, n] = pointOf(p.grid)
    const [x, y] = inside(e + de, n + dn) ? [e + de, n + dn] : [e - de, n - dn]
    return gridAt(x, y)
  }
  const a = usable[0]!
  const b = usable[1] ?? usable[0]!
  const nearReal = offset(a, 300, 0)
  const nearFeint = offset(b, 0, 300)
  let best = { grid: '', d: 0 }
  for (let e = 500; e < worldSize - 400; e += 250) {
    for (let n = 500; n < worldSize - 400; n += 250) {
      const g = gridAt(e, n)
      const d = nearestMetres(g, usable)
      if (d > best.d) best = { grid: g, d }
    }
  }
  if (best.d < 1500) return { ...empty, problem: `no spot on the map is 1.5 km from every enemy position (best ${Math.round(best.d)} m)` }
  const [fe, fn] = pointOf(best.grid)
  const farReal = best.grid
  const farFeint = gridAt(fe + (inside(fe + 150, fn) ? 150 : -150), fn)
  const farFeint2 = gridAt(fe, fn + (inside(fe, fn + 150) ? 150 : -150))
  const row = (method: string, grid: string, time: string): DebriefRow => ({ method, grid, time })
  return {
    night: {
      insertionPoints: { rows: [row('helicopter', nearReal, '0200'), row('helicopter', farReal, '0215')] },
      feintPoints: { rows: [row('helicopter', nearFeint, '0210'), row('helicopter', farFeint, '0230')] }
    },
    closeFeint: row('helicopter', farFeint2, '0300'),
    expected: [
      { use: 'in', grid: nearReal, near: true, day: 1 },
      { use: 'in', grid: farReal, near: false, day: 1 },
      { use: 'feint', grid: nearFeint, near: true, day: 1 },
      { use: 'feint', grid: farFeint, near: false, day: 1 },
      { use: 'feint', grid: farFeint2, near: false, day: 2 }
    ]
  }
}

// The close's answers: the pre-fill (which should carry day 1's landings) plus the day-2 feint.
export function closeAnswers(prefill: DebriefAnswers | undefined, plan: FeintPlan): DebriefAnswers {
  const answers: DebriefAnswers = { ...(prefill ?? {}) }
  const feints = answers.feintPoints?.rows ?? []
  answers.feintPoints = { ...(answers.feintPoints ?? {}), rows: [...feints, plan.closeFeint] }
  return answers
}

// Rows of one landing question in the pre-fill.
export const rowsOf = (answers: DebriefAnswers | undefined, id: string): DebriefRow[] => answers?.[id]?.rows ?? []

// Words that would tell the enemy a landing was false.
export const FALSE_WORDS = /\b(feint|feints|feinted|false (landing|insertion)s?|decoy|decoys|deceiv\w*|decept\w*|fake\w*|dummy|ruse|bluff\w*|sham)\b/i

export interface LandingCheck {
  level: 'pass' | 'fail' | 'warn' | 'info'
  what: string
}

// The closed mission's landings against the plan.
export function landingChecks(landings: Landing[] | undefined, plan: FeintPlan): LandingCheck[] {
  const out: LandingCheck[] = []
  const all = landings ?? []
  out.push({ level: all.length === plan.expected.length ? 'pass' : 'fail', what: `Feints: the closed mission keeps ${all.length} landing(s), want ${plan.expected.length} (day 1's not doubled at close).` })
  for (const want of plan.expected) {
    const got = all.filter((l) => l.use === want.use && l.grid === want.grid)
    if (got.length !== 1) {
      out.push({ level: 'fail', what: `Feints: ${want.use} landing at ${want.grid} kept ${got.length} time(s), want once.` })
      continue
    }
    const l = got[0]!
    const seen = l.seenBy ?? undefined
    const dayOk = l.day === want.day
    const seenOk = seen !== undefined && (want.near ? seen.length > 0 : seen.length === 0)
    out.push({
      level: dayOk && seenOk ? 'pass' : 'fail',
      what: `Feints: ${want.use} landing at ${want.grid} (${want.near ? 'near' : 'far'}): day ${l.day ?? '-'} (want ${want.day}), seen by ${seen === undefined ? 'not judged' : seen.length === 0 ? 'nobody' : seen.map((s) => `${s.name} ${s.metres} m`).join(', ')}.`
    })
  }
  return out
}
