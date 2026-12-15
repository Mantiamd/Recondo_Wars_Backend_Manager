import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react'

// The map protractor, as on the in-app Operations Map and the players' boards alike: a clear square plate like the
// issue protractor (GTA 5-2-12), laid on the map at true scale.
//
// - A ring round its centre hole, degrees on the inside and mils (6400 to the circle) on the outside, read against
//   grid north (the map's up).
// - Its base lines through the centre are the coordinate scale: the north line reads up from the centre and the
//   west line reads leftwards, 0 to 1000 m in hundreds. Lay the centre on the south-west corner of a grid square,
//   keep the west line on the square's bottom grid line, slide the plate east until the north line touches the point:
//   the easting is read where the square's west grid line crosses the west scale, the northing where the point lies
//   on the north scale. The centre catches on a grid line when brought close to one.
// - A distance scale along its bottom edge.
// - An arm from the centre, swung and stretched by its handle, marked every 100 m, reading its bearing and length;
//   or set from a bearing and distance, to plot a point.
//
// It is only a reading aid: it is never sent, saved or shown to anyone else. Positions are in the shown sheet's
// metres; the map that shows it gives the way to window pixels and back. It imports nothing but React, since the
// players' page (src/web) draws it too.

export type MPoint = [number, number]

export interface ProtractorState {
  // Where the centre hole is, and where the arm's end is from it, in metres.
  centre: MPoint
  arm: MPoint
}

// The ring's radius, and so the coordinate scale's length: one grid square.
export const RING_METRES = 1000
const BOTTOM_SCALE_METRES = 2000
// How close (in screen pixels) the centre must come to a grid line to catch on it.
export const SNAP_PX = 7

export const bearingOf = (arm: MPoint): number => ((Math.atan2(arm[0], arm[1]) * 180) / Math.PI + 360) % 360
export const degreesText = (deg: number): string => `${String(Math.round(deg) % 360).padStart(3, '0')}°`
export const milsText = (deg: number): string => `${String(Math.round((deg * 6400) / 360) % 6400).padStart(4, '0')} mils`
export const lengthText = (m: number): string => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km` : `${Math.round(m)} m`)

// The arm for a bearing (in degrees or mils) and a distance in metres, as typed; undefined when either is blank or not a number.
export function armFor(bearingText: string, unit: 'deg' | 'mils', metresText: string): MPoint | undefined {
  if (bearingText.trim() === '' || metresText.trim() === '') return undefined
  const bearing = Number(bearingText)
  const metres = Number(metresText)
  if (!Number.isFinite(bearing) || !Number.isFinite(metres) || metres <= 0) return undefined
  const rad = ((unit === 'mils' ? (bearing * 360) / 6400 : bearing) * Math.PI) / 180
  return [Math.sin(rad) * metres, Math.cos(rad) * metres]
}

// A point in one map's own metres caught on the nearest 1 km grid line on either axis, when within `reach` metres.
export function snapToGrid(p: MPoint, reach: number): MPoint {
  const near = (v: number) => {
    const line = Math.round(v / 1000) * 1000
    return Math.abs(v - line) <= reach ? line : v
  }
  return [near(p[0]), near(p[1])]
}

// The 1 km grid lines of a sheet, in its metres, with each line's two-digit number: the printed sheets carry only every
// second line. `maps` gives each map's south-west corner in the sheet and its size (one map, or a map set's tiles).
export interface GridLine {
  at: number
  label: string
}
export function gridLines(maps: { offset: MPoint; size: number }[]): { xs: GridLine[]; ys: GridLine[] } {
  const xs = new Map<number, GridLine>()
  const ys = new Map<number, GridLine>()
  for (const m of maps)
    for (let k = 0; k * 1000 <= m.size; k++) {
      const label = String(k % 100).padStart(2, '0')
      xs.set(m.offset[0] + k * 1000, { at: m.offset[0] + k * 1000, label })
      ys.set(m.offset[1] + k * 1000, { at: m.offset[1] + k * 1000, label })
    }
  return { xs: [...xs.values()], ys: [...ys.values()] }
}

// A protractor laid at the middle of what is in view.
export const protractorAt = (centre: MPoint): ProtractorState => ({ centre, arm: [0, RING_METRES] })

interface Props {
  state: ProtractorState
  // Shown sheet metres to pixels of the box the protractor is drawn in, and back.
  toPx: (p: MPoint) => MPoint
  toMetres: (px: MPoint) => MPoint
  // Catches the centre on a grid line (the map knows where each map's grid lies); `reach` in metres.
  snap: (p: MPoint, reach: number) => MPoint
  // Whether it takes the pointer: when another tool is in hand it lies on the map and the pointer passes through.
  grabbable: boolean
  width: number
  height: number
  // The sheet's 1 km grid lines, drawn faintly while the protractor is out.
  grid: { xs: GridLine[]; ys: GridLine[] }
  onChange: (next: ProtractorState) => void
}

export function Protractor({ state, toPx, toMetres, snap, grabbable, width, height, grid, onChange }: Props) {
  const grab = useRef<{ kind: 'plate' | 'arm'; id: number; offset: MPoint } | undefined>(undefined)
  const [c0, c1] = toPx(state.centre)
  // Pixels per metre across and down (the sheet may not be scaled quite the same both ways).
  const east = toPx([state.centre[0] + 1000, state.centre[1]])
  const north = toPx([state.centre[0], state.centre[1] + 1000])
  const kx = (east[0] - c0) / 1000
  const ky = (c1 - north[1]) / 1000
  const at = (mx: number, my: number): MPoint => [c0 + mx * kx, c1 - my * ky]
  const R = RING_METRES * Math.min(kx, ky)
  // Too small to read: a plain ring and lines only.
  const tiny = R < 50
  const half = R + Math.max(22, R * 0.09)
  // Room under the ring for the distance scale.
  const plate = { left: c0 - half, top: c1 - half, size: half * 2, height: half * 2 + 30 }
  const bottomScale = Math.min(BOTTOM_SCALE_METRES, (plate.size - 16) / kx)

  const start = (kind: 'plate' | 'arm') => (e: ReactPointerEvent<SVGElement>) => {
    if (!grabbable || (e.pointerType === 'mouse' && e.button !== 0)) return
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    const box = (e.currentTarget as SVGElement).ownerSVGElement?.getBoundingClientRect() ?? (e.currentTarget as SVGSVGElement).getBoundingClientRect()
    const here = toMetres([e.clientX - box.left, e.clientY - box.top])
    grab.current = { kind, id: e.pointerId, offset: kind === 'plate' ? [state.centre[0] - here[0], state.centre[1] - here[1]] : [0, 0] }
  }
  const move = (e: ReactPointerEvent<SVGElement>) => {
    const g = grab.current
    if (!g || g.id !== e.pointerId) return
    e.stopPropagation()
    const box = (e.currentTarget as SVGElement).ownerSVGElement?.getBoundingClientRect() ?? (e.currentTarget as SVGSVGElement).getBoundingClientRect()
    const here = toMetres([e.clientX - box.left, e.clientY - box.top])
    if (g.kind === 'plate') onChange({ ...state, centre: snap([here[0] + g.offset[0], here[1] + g.offset[1]], SNAP_PX / Math.max(kx, 1e-6)) })
    else onChange({ ...state, arm: [here[0] - state.centre[0], here[1] - state.centre[1]] })
  }
  const end = (e: ReactPointerEvent<SVGElement>) => {
    if (grab.current?.id !== e.pointerId) return
    e.stopPropagation()
    grab.current = undefined
  }
  const handlers = (kind: 'plate' | 'arm') => ({ onPointerDown: start(kind), onPointerMove: move, onPointerUp: end, onPointerCancel: end })

  // The ring: degrees inward, mils outward, as dense as the size allows.
  const circ = 2 * Math.PI * R
  const degStep = circ / 360 >= 3.5 ? 1 : circ / 72 >= 3.5 ? 5 : 10
  const degLabel = circ / 36 >= 26 ? 10 : 30
  const milStep = circ / 320 >= 3.5 ? 20 : circ / 64 >= 3.5 ? 100 : 400
  const milLabel = circ / 16 >= 30 ? 400 : 800
  const ring: ReactElement[] = []
  if (!tiny) {
    for (let d = 0; d < 360; d += degStep) {
      const len = d % 10 === 0 ? 11 : d % 5 === 0 ? 7 : 4
      const a = (d * Math.PI) / 180
      const [s, co] = [Math.sin(a), Math.cos(a)]
      ring.push(<line key={`d${d}`} x1={c0 + s * R} y1={c1 - co * R} x2={c0 + s * (R - len)} y2={c1 - co * (R - len)} className="prot-tick" />)
      if (d % degLabel === 0) ring.push(<text key={`dl${d}`} x={c0 + s * (R - 20)} y={c1 - co * (R - 20)} className="prot-deg">{d}</text>)
    }
    for (let m = 0; m < 6400; m += milStep) {
      const len = m % 400 === 0 ? 9 : m % 100 === 0 ? 6 : 3
      const a = (m * 2 * Math.PI) / 6400
      const [s, co] = [Math.sin(a), Math.cos(a)]
      ring.push(<line key={`m${m}`} x1={c0 + s * R} y1={c1 - co * R} x2={c0 + s * (R + len)} y2={c1 - co * (R + len)} className="prot-tick mil" />)
      if (m % milLabel === 0) ring.push(<text key={`ml${m}`} x={c0 + s * (R + 15)} y={c1 - co * (R + 15)} className="prot-mil">{m / 100}</text>)
    }
  }

  // The coordinate scale along the north and west base lines: 100 m marks numbered in hundreds, 50 m and 10 m between.
  const scale: ReactElement[] = []
  if (!tiny) {
    const step = 10 * Math.min(kx, ky) >= 3 ? 10 : 50
    for (let m = step; m <= RING_METRES; m += step) {
      const len = m % 100 === 0 ? 7 : m % 50 === 0 ? 5 : 3
      const [nx, ny] = at(0, m)
      const [wx, wy] = at(-m, 0)
      scale.push(<line key={`n${m}`} x1={nx} y1={ny} x2={nx + len} y2={ny} className="prot-tick" />)
      scale.push(<line key={`w${m}`} x1={wx} y1={wy} x2={wx} y2={wy + len} className="prot-tick" />)
      if (m % 100 === 0 && m < RING_METRES) {
        scale.push(<text key={`nl${m}`} x={nx + 12} y={ny} className="prot-num start">{m / 100}</text>)
        scale.push(<text key={`wl${m}`} x={wx} y={wy + 14} className="prot-num">{m / 100}</text>)
      }
    }
  }

  // The distance scale along the bottom edge, from its left end.
  const bottom: ReactElement[] = []
  if (!tiny) {
    const y = plate.top + plate.height - 4
    const x0 = plate.left + 8
    const step = 10 * kx >= 3 ? 10 : 50 * kx >= 3 ? 50 : 100
    for (let m = 0; m <= bottomScale + 0.01; m += step) {
      const x = x0 + m * kx
      const len = m % 500 === 0 ? 10 : m % 100 === 0 ? 7 : 3
      bottom.push(<line key={`b${m}`} x1={x} y1={y} x2={x} y2={y - len} className="prot-tick" />)
      if (m % 500 === 0) bottom.push(<text key={`bl${m}`} x={x} y={y - 15} className="prot-num">{m === 0 ? '0 m' : m}</text>)
    }
  }

  // The arm, with a mark every 100 m and a bigger one each kilometre, and its reading by the handle.
  const armLength = Math.hypot(state.arm[0], state.arm[1])
  const tip = at(state.arm[0], state.arm[1])
  const bearing = bearingOf(state.arm)
  const unit: MPoint = armLength > 0 ? [state.arm[0] / armLength, state.arm[1] / armLength] : [0, 1]
  const armTicks: ReactElement[] = []
  const tickEvery = 100 * Math.min(kx, ky) >= 4 ? 100 : 1000
  for (let m = tickEvery; m < armLength && armTicks.length < 400; m += tickEvery) {
    const [x, y] = at(unit[0] * m, unit[1] * m)
    const len = m % 1000 === 0 ? 7 : 4
    // Across the arm: its direction on screen turned a quarter.
    const ux = unit[0] * kx
    const uy = -unit[1] * ky
    const n = Math.hypot(ux, uy) || 1
    armTicks.push(<line key={`a${m}`} x1={x - (uy / n) * len} y1={y + (ux / n) * len} x2={x + (uy / n) * len} y2={y - (ux / n) * len} className="prot-tick arm" />)
  }
  const tagLeft = tip[0] > c0

  // The 1 km grid, when its squares are big enough to see.
  const gridShown = Math.min(kx, ky) * 1000 >= 24
  const origin = toPx([0, 0])
  const xLine = (x: number) => origin[0] + x * kx
  const yLine = (y: number) => origin[1] - y * ky

  return (
    <svg className={`protractor${grabbable ? ' grabbable' : ''}`} width={width} height={height} aria-label="Protractor">
      {gridShown && (
        <g className="prot-grid">
          {grid.xs.filter((l) => xLine(l.at) >= 0 && xLine(l.at) <= width).map((l) => (
            <g key={`gx${l.at}`}>
              <line x1={xLine(l.at)} y1={0} x2={xLine(l.at)} y2={height} />
              <text x={xLine(l.at) + 3} y={9} className="start">{l.label}</text>
            </g>
          ))}
          {grid.ys.filter((l) => yLine(l.at) >= 0 && yLine(l.at) <= height).map((l) => (
            <g key={`gy${l.at}`}>
              <line x1={0} y1={yLine(l.at)} x2={width} y2={yLine(l.at)} />
              <text x={3} y={yLine(l.at) - 7} className="start">{l.label}</text>
            </g>
          ))}
        </g>
      )}
      <g {...handlers('plate')}>
        <rect x={plate.left} y={plate.top} width={plate.size} height={plate.height} rx={6} className="prot-plate" />
        <circle cx={c0} cy={c1} r={R} className="prot-ring" />
        <line x1={c0} y1={plate.top} x2={c0} y2={plate.top + plate.size} className="prot-base" />
        <line x1={plate.left} y1={c1} x2={plate.left + plate.size} y2={c1} className="prot-base" />
        {ring}
        {scale}
        {bottom}
        <circle cx={c0} cy={c1} r={3} className="prot-hole" />
      </g>
      <g className="prot-arm-group">
        <line x1={c0} y1={c1} x2={tip[0]} y2={tip[1]} className="prot-arm" />
        {armTicks}
        <circle cx={tip[0]} cy={tip[1]} r={8} className="prot-handle" {...handlers('arm')} />
        <text x={tip[0] + (tagLeft ? 14 : -14)} y={tip[1] - 6} className={`prot-reading${tagLeft ? ' start' : ' end'}`}>
          {degreesText(bearing)} · {milsText(bearing)}
        </text>
        <text x={tip[0] + (tagLeft ? 14 : -14)} y={tip[1] + 10} className={`prot-reading${tagLeft ? ' start' : ' end'}`}>
          {lengthText(armLength)}
        </text>
      </g>
    </svg>
  )
}

// The controls above the map: put it on or away, and set the arm from a bearing and distance to plot a point.
export function ProtractorControls({ state, onPlace, onAway, onArm }: { state: ProtractorState | undefined; onPlace: () => void; onAway: () => void; onArm: (arm: MPoint) => void }) {
  const [bearing, setBearing] = useState('')
  const [unit, setUnit] = useState<'deg' | 'mils'>('deg')
  const [metres, setMetres] = useState('')
  const arm = armFor(bearing, unit, metres)
  if (!state)
    return (
      <button type="button" className="secondary" onClick={onPlace} title="A clear protractor on the map: bearings in degrees and mils, a coordinate scale for reading a grid, and a distance scale. Only you see it.">
        Protractor
      </button>
    )
  return (
    <span className="prot-controls">
      <button type="button" className="active" aria-pressed onClick={onAway} title="Take the protractor off the map">
        Put Protractor Away
      </button>
      <label>
        Bearing{' '}
        <input type="number" inputMode="decimal" value={bearing} onChange={(e) => setBearing(e.target.value)} style={{ width: '5.5em' }} />
      </label>
      <select value={unit} onChange={(e) => setUnit(e.target.value as 'deg' | 'mils')} aria-label="Bearing in">
        <option value="deg">degrees</option>
        <option value="mils">mils</option>
      </select>
      <label>
        Distance{' '}
        <input type="number" inputMode="decimal" value={metres} onChange={(e) => setMetres(e.target.value)} style={{ width: '6em' }} /> m
      </label>
      <button type="button" className="secondary" disabled={!arm} onClick={() => arm && onArm(arm)}>
        Set the Arm
      </button>
    </span>
  )
}

export const PROTRACTOR_HINT =
  'Drag the plate to move it; its centre catches on grid lines. Drag the round handle to swing the arm. To read a grid: centre on the square’s south-west corner, keep the west scale on the bottom grid line, slide east until the north scale touches the point, then read across and up in hundreds of metres.'
