import type { ReactNode } from 'react'
import { mapSheet } from './mapImages'

// A part of a map sheet with things drawn on it, for the maps of an ended campaign (OtherSideView.tsx, EndingView.tsx). It is
// on the players' page too, so it may import only the sheets (tests/webBundle.test.ts).

const ROUND = 300

// The part of a sheet that holds every point given (map metres), with ground round them, and never less than `least` across.
// Down is how far a northing lies from the sheet's top.
export function cutOf(metres: number, points: [number, number][], least: number): { left: number; top: number; side: number; down: (northing: number) => number } {
  const down = (northing: number) => metres - northing
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => down(p[1]))
  const side = Math.min(metres, Math.max(least, Math.max(...xs) - Math.min(...xs) + 2 * ROUND, Math.max(...ys) - Math.min(...ys) + 2 * ROUND))
  const start = (all: number[]) => Math.max(0, Math.min(metres - side, (Math.max(...all) + Math.min(...all)) / 2 - side / 2))
  return { left: start(xs), top: start(ys), side, down }
}

// That part of the sheet, with what `draw` puts on it: it is given a hundredth of what is shown. Nothing for a map with no
// sheet, or with nothing to show on it.
export function SheetCut({ map, metres, points, least, caption, draw }: { map: string; metres: number; points: [number, number][]; least: number; caption: string; draw: (u: number, down: (northing: number) => number) => ReactNode }) {
  const sheet = mapSheet(map)
  if (!sheet || points.length === 0) return null
  const { left, top, side, down } = cutOf(metres, points, least)
  const { frame } = sheet
  const width = metres / (frame.right - frame.left)
  const height = metres / (frame.bottom - frame.top)
  return (
    <svg viewBox={`${left} ${top} ${side} ${side}`} role="img" aria-labelledby={caption}>
      <image href={sheet.src} x={-frame.left * width} y={-frame.top * height} width={width} height={height} preserveAspectRatio="none" />
      {draw(side / 100, down)}
    </svg>
  )
}

// The labels, drawn after every mark so that no mark covers one.
export function MarkLabels({ marks, u }: { marks: { label: string; labelX: number; labelY: number }[]; u: number }) {
  return marks.map((m, n) => (
    <text key={n} className="side-mark-label" x={m.labelX} y={m.labelY} fontSize={u * 2.6} strokeWidth={u * 0.6}>
      {m.label}
    </text>
  ))
}

// Where each mark's label goes. A mark always stands on its own grid; where marks are close, its label is put on the side
// that is free of the other marks and labels. `u` is a hundredth of what is shown.
export function placeLabels<T extends { x: number; y: number; label: string }>(marks: T[], u: number): (T & { labelX: number; labelY: number })[] {
  type Box = { left: number; top: number; right: number; bottom: number }
  const high = u * 2.2
  const taken: Box[] = marks.map((m) => ({ left: m.x - u * 1.4, top: m.y - u * 1.4, right: m.x + u * 1.4, bottom: m.y + u * 1.4 }))
  const clash = (a: Box) => taken.filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).length
  return marks.map((m) => {
    const wide = m.label.length * u * 1.6
    const right = m.x + u * 1.7
    const left = m.x - u * 1.7 - wide
    const middle = m.x - wide / 2
    const spots = [[right, 0.9], [left, 0.9], [middle, -1.8], [middle, 3.8], [right, -1.6], [right, 3.4], [left, -1.6], [left, 3.4]].map(([x, down]) => {
      const y = m.y + down! * u
      return { x: x!, y, box: { left: x!, top: y - high, right: x! + wide, bottom: y } }
    })
    const spot = spots.reduce((best, s) => (clash(s.box) < clash(best.box) ? s : best))
    taken.push(spot.box)
    return { ...m, labelX: spot.x, labelY: spot.y }
  })
}
