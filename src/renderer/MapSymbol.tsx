import type { CSSProperties, ReactElement } from 'react'
import {
  facingOf,
  FRAME_COLOURS,
  FRAME_LABELS,
  hasFrame,
  isAction,
  MARK_COLOURS,
  MARK_FRAMES,
  SYMBOL_FILLS,
  SYMBOL_INKS,
  TURNING,
  turns,
  UNIT_GROUPS,
  UNIT_LABELS,
  type ActionUnit,
  type BareUnit,
  type FramedUnit,
  type MarkFrame,
  type MarkSymbol,
  type MarkUnit
} from '../shared/mapMark'

// A military map symbol after APP-6, drawn by hand in SVG: the frame for whose it is, filled with the chosen colour,
// and the unit's sign inside it; or, for the units and actions drawn with no frame, the sign alone in the colour's ink.
// With it the picker a symbol is chosen from. Shared by the players' page (BoardView.tsx) and the in-app Operations
// Map, so it imports nothing but mapMark.ts (tests/webBundle.test.ts).

// Each frame in a 100 by 100 box, and the box inside it the unit's sign is drawn across.
interface FrameShape {
  draw: (fill: string) => ReactElement
  // The sign's box: left, top, right, bottom.
  box: [number, number, number, number]
}

const DARK = '#1d1d1b'
const LETTERS = { textAnchor: 'middle', dominantBaseline: 'central', fontFamily: 'Arial, Helvetica, sans-serif', fontWeight: 700 } as const
const LINE = { stroke: DARK, strokeWidth: 5, fill: 'none', strokeLinejoin: 'round', strokeLinecap: 'round' } as const

const FRAMES: Record<MarkFrame, FrameShape> = {
  friendly: { draw: (fill) => <rect x={8} y={24} width={84} height={56} {...{ ...LINE, fill }} />, box: [8, 24, 92, 80] },
  enemy: { draw: (fill) => <polygon points="50,6 94,50 50,94 6,50" {...{ ...LINE, fill }} />, box: [26, 26, 74, 74] },
  neutral: { draw: (fill) => <rect x={18} y={18} width={64} height={64} {...{ ...LINE, fill }} />, box: [18, 18, 82, 82] },
  // Four lobes: drawn outlined, then filled again on top, so only the outer edge of the outline shows.
  unknown: {
    draw: (fill) => {
      const lobes: [number, number][] = [[50, 29], [71, 50], [50, 71], [29, 50]]
      return (
        <g>
          {lobes.map(([cx, cy]) => <circle key={`o${cx}${cy}`} cx={cx} cy={cy} r={20} fill={fill} stroke={DARK} strokeWidth={10} />)}
          {lobes.map(([cx, cy]) => <circle key={`f${cx}${cy}`} cx={cx} cy={cy} r={20} fill={fill} />)}
          <rect x={30} y={30} width={40} height={40} fill={fill} />
        </g>
      )
    },
    box: [26, 26, 74, 74]
  }
}

function sign(unit: FramedUnit, [x1, y1, x2, y2]: [number, number, number, number]): ReactElement | null {
  const w = x2 - x1
  const h = y2 - y1
  const cx = (x1 + x2) / 2
  const cy = (y1 + y2) / 2
  const cross = <path d={`M${x1},${y1} L${x2},${y2} M${x1},${y2} L${x2},${y1}`} {...LINE} />
  switch (unit) {
    case 'none':
      return null
    case 'infantry':
      return cross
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
    case 'commandPost':
      return (
        <text x={cx} y={cy} {...LETTERS} fontSize={Math.min(h * 0.55, w * 0.4)} fill={DARK}>
          CP
        </text>
      )
    case 'artillery':
      return <circle cx={cx} cy={cy} r={Math.min(w, h) * 0.13} fill={DARK} />
    case 'antiTank':
      return <path d={`M${x1},${y2} L${cx},${y1} L${x2},${y2}`} {...LINE} />
    case 'sensor':
      // The radar's zigzag.
      return <path d={`M${x1 + w * 0.12},${cy + h * 0.22} L${cx - w * 0.1},${cy - h * 0.22} L${cx + w * 0.1},${cy + h * 0.22} L${x2 - w * 0.12},${cy - h * 0.22}`} {...LINE} />
  }
}

// A mark with no frame, in the same box: its lines, its filled parts (arrowheads) and its letters.
interface BareShape {
  line?: string
  solid?: string
  letters?: { text: string; x: number; y: number; size: number }
  // The spot in the box that stands on the marked place, when that is not the middle.
  foot?: [number, number]
}

const BARE: Record<BareUnit | ActionUnit, BareShape> = {
  armor: { line: 'M28,30 L72,30 A20,20 0 0 1 72,70 L28,70 A20,20 0 0 1 28,30 Z' },
  hq: { letters: { text: 'HQ', x: 50, y: 51, size: 58 } },
  // A small ring with the tube rising from it.
  mortar: { line: 'M50,60 L50,30 M36,74 A14,14 0 0 1 64,74 A14,14 0 0 1 36,74 Z', solid: 'M50,8 L63,34 L37,34 Z' },
  weapons: { line: 'M50,88 L50,12 M30,32 L50,12 L70,32 M30,88 L70,88' },
  airDefense: { line: 'M10,70 A40,42 0 0 1 90,70' },
  // The tube standing in a small dome.
  manpad: { line: 'M50,86 L50,30 M24,90 A26,26 0 0 1 76,90', solid: 'M50,8 L63,34 L37,34 Z' },
  // A box with its lid and latch.
  cache: { line: 'M12,22 L88,22 L88,78 L12,78 Z M12,41 L88,41 M50,41 L50,58' },
  // The support-by-fire position: its line, and an arrow from each end angled in toward the target.
  sbf: { line: 'M8,58 L92,58 M8,58 L24,26 M24,26 L13,31 M24,26 L26,39 M92,58 L76,26 M76,26 L87,31 M76,26 L74,39', letters: { text: 'SBF', x: 50, y: 86, size: 26 } },
  withdraw: { line: 'M24,24 A18,18 0 0 0 24,60 L32,60 M66,60 L76,60', solid: 'M97,60 L74,48 L74,72 Z', letters: { text: 'W', x: 49, y: 61, size: 28 } },
  // The line of men, bowed toward the killing ground.
  ambush: { line: 'M20,16 Q46,50 20,84 M29.75,33 L10,33 M29.75,67 L10,67 M10,50 L76,50', solid: 'M97,50 L74,38 L74,62 Z' },
  // The left and right limits, from where the sector is held.
  sector: { line: 'M25,36 L50,88 L75,36', solid: 'M15,14 L35.5,31 L15,41 Z M85,14 L64.5,31 L85,41 Z', foot: [50, 88] },
  lz: { line: 'M20,6 L80,6 L80,58 L50,94 L20,58 Z', letters: { text: 'LZ', x: 50, y: 34, size: 32 }, foot: [50, 97] },
  rv: { line: 'M20,6 L80,6 L80,58 L50,94 L20,58 Z', letters: { text: 'RV', x: 50, y: 34, size: 32 }, foot: [50, 97] },
  op: { line: 'M50,6 L90,74 L10,74 Z' },
  mark: { line: 'M18,18 L82,82 M18,82 L82,18' },
  query: { letters: { text: '?', x: 50, y: 54, size: 96 } }
}

// How far a mark is turned from the way it was drawn.
const turnOf = (symbol: MarkSymbol): number => (turns(symbol) ? facingOf(symbol) - TURNING[symbol.unit]! : 0)

// In its colour's ink over a pale halo, so it reads on any part of the sheet. Turned about the middle of the box, its
// letters kept upright.
function BareMark({ unit, ink, turn }: { unit: BareUnit | ActionUnit; ink: string; turn: number }): ReactElement {
  const halo = ink === '#ffffff' ? DARK : '#ffffff'
  const { line, solid, letters } = BARE[unit]
  const lines = (stroke: string, width: number) => line && <path d={line} fill="none" stroke={stroke} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
  const solids = (colour: string, width: number) => solid && <path d={solid} fill={colour} stroke={colour} strokeWidth={width} strokeLinejoin="round" />
  // Upright letters under a turned line come nearer to it as they are wider than they are high: they stand off further.
  const y = letters && letters.y + (unit === 'sbf' ? 14 * Math.abs(Math.sin((turn * Math.PI) / 180)) : 0)
  return (
    <g transform={turn ? `rotate(${turn} 50 50)` : undefined}>
      {lines(halo, 15)}
      {solids(halo, 9)}
      {lines(ink, 8)}
      {solids(ink, 2)}
      {letters && (
        <text x={letters.x} y={y} transform={turn ? `rotate(${-turn} ${letters.x} ${y})` : undefined} {...LETTERS} fontWeight={unit === 'query' ? 900 : 700} fontSize={letters.size} fill={ink} stroke={halo} strokeWidth={letters.size > 50 ? 8 : 5} paintOrder="stroke">
          {letters.text}
        </text>
      )}
    </g>
  )
}

// Without a title the words are beside it or on its button, so its letters are not read out as well.
export function SymbolIcon({ symbol, size, title }: { symbol: MarkSymbol; size: number; title?: string }) {
  const { unit } = symbol
  const frame = FRAMES[symbol.frame]
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })} style={{ display: 'block', overflow: 'visible' }}>
      {title && <title>{title}</title>}
      {hasFrame(unit) ? (
        <>
          {frame.draw(SYMBOL_FILLS[symbol.colour])}
          {sign(unit, frame.box)}
        </>
      ) : (
        <BareMark unit={unit} ink={SYMBOL_INKS[symbol.colour]} turn={turnOf(symbol)} />
      )}
    </svg>
  )
}

// The spot in a symbol's 100 by 100 box that stands on the marked place: the tip of an LZ's or RV's pointer, the
// foot of a sector however it is turned, else the middle.
export function symbolFoot(symbol: MarkSymbol): [number, number] {
  const foot = hasFrame(symbol.unit) ? undefined : BARE[symbol.unit].foot
  if (!foot) return [50, 50]
  const turn = (turnOf(symbol) * Math.PI) / 180
  const [dx, dy] = [foot[0] - 50, foot[1] - 50]
  return [50 + dx * Math.cos(turn) - dy * Math.sin(turn), 50 + dx * Math.sin(turn) + dy * Math.cos(turn)]
}

// Where a symbol of this size goes, measured from the marked place.
export function symbolPlace(symbol: MarkSymbol, size: number): CSSProperties {
  const [x, y] = symbolFoot(symbol)
  return { left: (-size * x) / 100, top: (-size * y) / 100, width: size }
}

// The symbol to place: whose it is (which sets the colour to its own), the unit or the action, the colour, and for a
// mark that turns the way it points.
export function SymbolPicker({ symbol, onChange }: { symbol: MarkSymbol; onChange: (symbol: MarkSymbol) => void }) {
  // Another mark starts the way it was drawn.
  const as = (unit: MarkUnit): MarkSymbol => ({ frame: symbol.frame, unit, colour: symbol.colour })
  const facing = facingOf(symbol)
  return (
    <div className="symbol-picker">
      {/* An action is nobody's: the row keeps its room, so the choices beneath do not jump. */}
      <div className="button-row" style={isAction(symbol) ? { visibility: 'hidden' } : undefined}>
        {MARK_FRAMES.map((f) => (
          <button key={f} type="button" className={symbol.frame === f ? '' : 'secondary'} onClick={() => onChange({ ...symbol, frame: f, colour: FRAME_COLOURS[f] })}>
            {FRAME_LABELS[f]}
          </button>
        ))}
      </div>
      {UNIT_GROUPS.map((group) => (
        <div key={group.label} role="group" aria-label={group.label}>
          <div className="symbol-group">{group.label}</div>
          <div className="symbol-choices">
            {group.units.map((u) => (
              <button key={u} type="button" className={['symbol-choice', symbol.unit === u && 'chosen'].filter(Boolean).join(' ')} title={UNIT_LABELS[u]} onClick={() => onChange(u === symbol.unit ? symbol : as(u))}>
                <SymbolIcon symbol={u === symbol.unit ? symbol : as(u)} size={32} />
                <span>{UNIT_LABELS[u]}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="button-row">
        {MARK_COLOURS.map((c) => (
          <button key={c} type="button" aria-label={`${c} fill`} onClick={() => onChange({ ...symbol, colour: c })} style={{ background: SYMBOL_FILLS[c], color: DARK, outline: symbol.colour === c ? `2px solid ${DARK}` : 'none' }}>
            {c}
          </button>
        ))}
      </div>
      {turns(symbol) && (
        <label className="field symbol-facing">
          Points toward {String(facing).padStart(3, '0')}°
          <input type="range" min={0} max={355} step={5} value={facing} onChange={(e) => onChange({ ...symbol, facing: Number(e.target.value) })} />
        </label>
      )}
    </div>
  )
}
