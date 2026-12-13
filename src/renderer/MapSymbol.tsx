import type { ReactElement } from 'react'
import { isFreeMark, SYMBOL_FILLS, SYMBOL_INKS, type MarkFrame, type MarkSymbol, type MarkUnit } from '../shared/mapMark'

// A military map symbol after APP-6, drawn by hand in SVG: the frame for whose it is, filled with the chosen colour,
// and the unit's sign inside it. Shared by the players' page (BoardView.tsx) and the in-app Operations Map, so it
// imports nothing but mapMark.ts (tests/webBundle.test.ts).

// Each frame in a 100 by 100 box, and the box inside it the unit's sign is drawn across.
interface FrameShape {
  draw: (fill: string) => ReactElement
  // The sign's box: left, top, right, bottom.
  box: [number, number, number, number]
  // Where the headquarters staff hangs from.
  staff: [number, number]
}

const LINE = { stroke: '#1d1d1b', strokeWidth: 5, fill: 'none', strokeLinejoin: 'round', strokeLinecap: 'round' } as const

const FRAMES: Record<MarkFrame, FrameShape> = {
  friendly: { draw: (fill) => <rect x={8} y={24} width={84} height={56} {...{ ...LINE, fill }} />, box: [8, 24, 92, 80], staff: [8, 80] },
  enemy: { draw: (fill) => <polygon points="50,6 94,50 50,94 6,50" {...{ ...LINE, fill }} />, box: [26, 26, 74, 74], staff: [6, 50] },
  neutral: { draw: (fill) => <rect x={18} y={18} width={64} height={64} {...{ ...LINE, fill }} />, box: [18, 18, 82, 82], staff: [18, 82] },
  // Four lobes: drawn outlined, then filled again on top, so only the outer edge of the outline shows.
  unknown: {
    draw: (fill) => {
      const lobes: [number, number][] = [[50, 29], [71, 50], [50, 71], [29, 50]]
      return (
        <g>
          {lobes.map(([cx, cy]) => <circle key={`o${cx}${cy}`} cx={cx} cy={cy} r={20} fill={fill} stroke="#1d1d1b" strokeWidth={10} />)}
          {lobes.map(([cx, cy]) => <circle key={`f${cx}${cy}`} cx={cx} cy={cy} r={20} fill={fill} />)}
          <rect x={30} y={30} width={40} height={40} fill={fill} />
        </g>
      )
    },
    box: [26, 26, 74, 74],
    staff: [9, 50]
  }
}

function sign(unit: MarkUnit, [x1, y1, x2, y2]: [number, number, number, number], staff: [number, number]): ReactElement | null {
  const w = x2 - x1
  const h = y2 - y1
  const cx = (x1 + x2) / 2
  const cy = (y1 + y2) / 2
  const cross = <path d={`M${x1},${y1} L${x2},${y2} M${x1},${y2} L${x2},${y1}`} {...LINE} />
  const letters = (text: string) => (
    <text x={cx} y={cy} textAnchor="middle" dominantBaseline="central" fontFamily="Arial, Helvetica, sans-serif" fontWeight={700} fontSize={Math.min(h * 0.55, w * 0.4)} fill="#1d1d1b">
      {text}
    </text>
  )
  switch (unit) {
    case 'none':
      return null
    case 'infantry':
      return cross
    case 'armor':
      return <rect x={x1 + w * 0.18} y={cy - h * 0.22} width={w * 0.64} height={h * 0.44} rx={h * 0.22} {...LINE} />
    case 'recon':
      return <path d={`M${x1},${y2} L${x2},${y1}`} {...LINE} />
    case 'airAssault':
      // The infantry cross with the rotor wing beneath it.
      return (
        <g>
          {cross}
          <path d={`M${cx - w * 0.2},${y2 - h * 0.06} Q${cx - w * 0.1},${y2 - h * 0.26} ${cx},${y2 - h * 0.1} Q${cx + w * 0.1},${y2 - h * 0.26} ${cx + w * 0.2},${y2 - h * 0.06}`} {...LINE} strokeWidth={4} />
        </g>
      )
    case 'hq':
      return (
        <g>
          <path d={`M${staff[0]},${staff[1]} L${staff[0]},98`} {...LINE} />
          {letters('HQ')}
        </g>
      )
    case 'commandPost':
      return letters('CP')
    case 'artillery':
      return <circle cx={cx} cy={cy} r={Math.min(w, h) * 0.13} fill="#1d1d1b" />
    case 'mortar': {
      // A small ring with the tube rising from it.
      const r = Math.min(w, h) * 0.1
      const base = y2 - h * 0.12 - r
      const top = y1 + h * 0.12
      return (
        <g>
          <circle cx={cx} cy={base} r={r} {...LINE} />
          <path d={`M${cx},${base - r} L${cx},${top} M${cx - w * 0.1},${top + h * 0.14} L${cx},${top} L${cx + w * 0.1},${top + h * 0.14}`} {...LINE} />
        </g>
      )
    }
    case 'airDefense':
      // The dome across the foot of the frame.
      return <path d={`M${x1 + w * 0.04},${y2} Q${cx},${y2 - h * 0.75} ${x2 - w * 0.04},${y2}`} {...LINE} />
    case 'antiTank':
      return <path d={`M${x1},${y2} L${cx},${y1} L${x2},${y2}`} {...LINE} />
    // The free-standing marks are drawn by FreeMark, never in a frame.
    case 'sbf':
    case 'mark':
    case 'query':
      return null
    case 'sensor':
      // The radar's zigzag.
      return <path d={`M${x1 + w * 0.12},${cy + h * 0.22} L${cx - w * 0.1},${cy - h * 0.22} L${cx + w * 0.1},${cy + h * 0.22} L${x2 - w * 0.12},${cy - h * 0.22}`} {...LINE} />
  }
}

// A mark with no frame, in its colour's ink over a pale halo so it reads on any part of the sheet.
function FreeMark({ unit, ink }: { unit: MarkUnit; ink: string }): ReactElement {
  const halo = ink === '#ffffff' ? '#1d1d1b' : '#ffffff'
  const both = (shape: (stroke: string, width: number) => ReactElement) => (
    <g>
      {shape(halo, 15)}
      {shape(ink, 8)}
    </g>
  )
  const line = (d: string) => (stroke: string, width: number) => <path d={d} fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
  if (unit === 'sbf')
    // The support-by-fire position: its line, an arrow from each end angled in toward the target, and SBF beneath.
    return (
      <g>
        {both(line('M8,58 L92,58 M8,58 L24,26 M24,26 L13,31 M24,26 L26,39 M92,58 L76,26 M76,26 L87,31 M76,26 L74,39'))}
        <text x={50} y={86} textAnchor="middle" dominantBaseline="central" fontFamily="Arial, Helvetica, sans-serif" fontWeight={700} fontSize={26} fill={ink} stroke={halo} strokeWidth={5} paintOrder="stroke">
          SBF
        </text>
      </g>
    )
  if (unit === 'mark') return both(line('M18,18 L82,82 M18,82 L82,18'))
  return (
    <text x={50} y={54} textAnchor="middle" dominantBaseline="central" fontFamily="Arial, Helvetica, sans-serif" fontWeight={900} fontSize={96} fill={ink} stroke={halo} strokeWidth={8} paintOrder="stroke">
      ?
    </text>
  )
}

export function SymbolIcon({ symbol, size, title }: { symbol: MarkSymbol; size: number; title?: string }) {
  if (isFreeMark(symbol))
    return (
      <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={title} style={{ display: 'block', overflow: 'visible' }}>
        {title && <title>{title}</title>}
        <FreeMark unit={symbol.unit} ink={SYMBOL_INKS[symbol.colour]} />
      </svg>
    )
  const frame = FRAMES[symbol.frame]
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={title} style={{ display: 'block', overflow: 'visible' }}>
      {title && <title>{title}</title>}
      {frame.draw(SYMBOL_FILLS[symbol.colour])}
      {sign(symbol.unit, frame.box, frame.staff)}
    </svg>
  )
}
