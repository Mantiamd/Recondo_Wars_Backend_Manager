import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import type { TeamBoard } from '../shared/board'
import {
  cleanElement,
  ELEMENT_LABELS,
  FRAME_COLOURS,
  FRAME_LABELS,
  madeBy,
  MARK_ELEMENTS,
  parseLiveRef,
  MARK_COLOURS,
  MARK_FRAMES,
  MARK_LIMITS,
  MARK_PAPERS,
  MARK_PENS,
  MARK_UNITS,
  markLength,
  SYMBOL_FILLS,
  symbolLabel,
  thinLine,
  UNIT_LABELS,
  type ErasedKind,
  type LiveMark,
  type MapMark,
  type MarkElement,
  type MarkPoint,
  type MarkSymbol,
  type Stamp
} from '../shared/mapMark'
import type { MapLink, MapReply } from '../shared/tocMap'
import { useKept } from './kept'
import { dayOfEntry, groupColour, GROUPS, lineMarkKey, MapLog, MarkDetail, markEntries, readSeen, replyCounts, seenKeyOf, stringMarkKey, writeSeen, type MarkGroup, type Seen } from './BoardMapLog'
import { fromSet, setsIn, tileOffset } from '../shared/mapSets'
import { mapSheet, setSheet } from './mapImages'
import { SymbolIcon } from './MapSymbol'
import { Protractor, protractorAt, ProtractorControls, PROTRACTOR_HINT, snapToGrid, gridLines, type MPoint, type ProtractorState } from './Protractor'
import { RosterTable } from './PersonnelView'

// A team's board as a player reads it. The same component is the Player Access try-out in the app and the players'
// web page (src/web), so the try-out shows exactly what the players get.
//
// It is published in the clear as part of the web page's code, so it may import only types, mapImages and the map
// marks (mapMark.ts): nothing of the app's rules, guidance or catalogues. tests/webBundle.test.ts checks what the
// page imports.
//
// On the players' page the map also takes marks (`onMark`): a note pinned, grease pencil lines, a string from pin
// to pin. Each is sent to the inbox and shows on the board once the Game Master's app has taken it in and published.
// The try-out in the app gives no `onMark`, so it shows the board only.

const PEN_COLOURS: Record<string, string> = { black: '#1d1d1b', red: '#b3261e', blue: '#1f4e9c', green: '#2e6b30' }
const PAPER_COLOURS: Record<string, string> = { yellow: '#f2d649', orange: '#f0a04b', blue: '#8fb8de', tan: '#d8c3a0', green: '#9cc58c', white: '#f4f1ea', pink: '#f2a7c3', lilac: '#c7b3e5' }

export const boardTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export type SendMark = (mark: MapMark) => Promise<{ ok: boolean; message: string }>

type Tool = 'look' | 'pin' | 'symbol' | 'pencil' | 'string'
const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: 'look', label: 'Look', hint: '' },
  { id: 'pin', label: 'Pin a note', hint: 'Tap the map where the note goes, write it, then Keep note. Pin as many as you like.' },
  { id: 'symbol', label: 'Place a symbol', hint: 'Choose whose it is, the kind of unit and its colour, then tap the map where it goes. Place as many as you like.' },
  { id: 'pencil', label: 'Grease pencil', hint: 'Pick a pencil and draw; change pencils whenever you like. Each line keeps its colour.' },
  { id: 'string', label: 'Pin and string', hint: 'Tap from pin to pin to run a string; it measures as you go. New string starts another.' }
]

// What the player has put on the map but not sent yet. Each piece names its map, so work on two maps can wait together.
interface DraftNote {
  map: string
  pos: MarkPoint
  paper: string
  title: string
  body: string
  symbol?: MarkSymbol
}
interface DraftLine {
  map: string
  sheet: string
  pen: string
  points: MarkPoint[]
}
interface DraftString {
  map: string
  points: MarkPoint[]
}

const NO_NOTES: DraftNote[] = []
const NO_LINES: DraftLine[] = []
const NO_STRINGS: DraftString[] = []
const NO_PINS: MarkPoint[] = []

const round = ([x, y]: MarkPoint): MarkPoint => [Math.round(x), Math.round(y)]
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

// Everything waiting, as the marks to send: each note and each string on its own, and the lines of one map and
// overlay together, split so that no mark is too big for the inbox.
export function marksOf(notes: DraftNote[], lines: DraftLine[], strings: DraftString[], stamp: Stamp = {}): MapMark[] {
  const marks: MapMark[] = notes.map((n) => ({ op: 'pin', map: n.map, pos: round(n.pos), paper: n.paper, title: n.title, body: n.body, ...(n.symbol ? { symbol: n.symbol } : {}), ...stamp }))
  const groups = new Map<string, DraftLine[]>()
  for (const l of lines) groups.set(`${l.map}|${l.sheet}`, [...(groups.get(`${l.map}|${l.sheet}`) ?? []), l])
  for (const group of groups.values()) {
    let batch: { pen: string; points: MarkPoint[] }[] = []
    const flush = () => {
      if (batch.length > 0) marks.push({ op: 'lines', map: group[0]!.map, sheet: group[0]!.sheet, strokes: batch, ...stamp })
      batch = []
    }
    for (const l of group) {
      const stroke = { pen: l.pen, points: l.points }
      if (batch.length >= MARK_LIMITS.strokesAtOnce || JSON.stringify([...batch, stroke]).length > MARK_BYTES - 500) flush()
      batch.push(stroke)
    }
    flush()
  }
  for (const str of strings) marks.push({ op: 'string', map: str.map, points: str.points.map(round), ...stamp })
  return marks
}
// The most a mark may weigh when sent, under the inbox's limit with room for the signature.
const MARK_BYTES = 14_000

// How far the map zooms in. The sheet is 4096 px across, so even fully zoomed on a phone it stays sharp.
const MAX_ZOOM = 6
// A finger that moves less than this (in screen pixels) between down and up is a tap.
const TAP = 10

interface View {
  zoom: number
  x: number
  y: number
}

// The frame's size on screen, in pixels.
interface Box {
  w: number
  h: number
}

// Keeps the zoomed sheet covering the frame: no empty edge is ever pulled into view.
function clampView(view: View, box: Box): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom))
  return { zoom, x: Math.min(0, Math.max(box.w - box.w * zoom, view.x)), y: Math.min(0, Math.max(box.h - box.h * zoom, view.y)) }
}

// Zooms by `factor` about a point of the frame (in pixels from its top left), keeping that point where it is.
function zoomAbout(view: View, factor: number, cx: number, cy: number, box: Box): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, view.zoom * factor))
  const k = zoom / view.zoom
  return clampView({ zoom, x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k }, box)
}

// Distances, bearings and grids as the in-app Operations Map writes them (TocMap.tsx, gridOf and bearing in
// mapSearch.ts), so a string reads the same in both. Copied rather than imported: the page may not import app code.
const lengthText = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km` : `${Math.round(m)} m`)
const degrees = (d: number) => `${String(d).padStart(3, '0')}°`
const bearingOf = (a: MarkPoint, b: MarkPoint) => (Math.round((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI) + 360) % 360
const gridText = ([x, y]: MarkPoint) => {
  const part = (v: number) => String(Math.max(0, Math.floor(v / 10))).padStart(4, '0')
  return `${part(x)} ${part(y)}`
}
// A note's tilt, the same for the same note every time (as the in-app map, tiltOf in TocMap.tsx).
function tiltOf(key: string): number {
  let h = 0
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) | 0
  return ((Math.abs(h) % 90) - 45) / 10
}
const spacedGrid = (grid: string) => (/^\d{8}$/.test(grid) ? `${grid.slice(0, 4)} ${grid.slice(4)}` : grid)
// A place as the players are given it (squares.ts, which the page may not import): a 1 km square, a mortar hunt's 2 x 2
// block written "0317-0418", or an exact grid.
const gridWords = (grid: string) => (/^\d{4}$/.test(grid) ? `grid square ${grid}` : /^\d{4}-\d{4}$/.test(grid) ? `grid squares ${grid.replace('-', ' to ')}` : `grid ${spacedGrid(grid)}`)

// A paper note hanging from its push pin, as on the in-app map (the toc-note styles). It is drawn at screen size
// whatever the zoom: the wrapper sits at the grid and undoes the map's zoom.
function PaperNote({ at, zoom, size, paper, tilt, className, title, children, onClick, pin }: {
  at: { left: string; top: string }
  zoom: number
  size: number
  paper: string
  tilt: number
  // Who placed it, as the push pin's colour: an element, the TOC, or not said.
  pin?: MarkGroup
  className?: string
  title: string
  children: ReactNode
  onClick?: () => void
}) {
  const wrap = { position: 'absolute', ...at, width: 0, height: 0, transformOrigin: '0 0', transform: `scale(${1 / zoom})`, '--note': `${size}px` } as CSSProperties
  const style = { left: 0, top: 0, '--tilt': `${tilt}deg` } as CSSProperties
  return (
    <div style={wrap}>
      <button type="button" className={['toc-note', `paper-${paper}`, className].filter(Boolean).join(' ')} style={style} title={title} onClick={onClick}>
        <span className={`toc-pin${pin ? ` pin-${pin}` : ''}`} />
        {children}
      </button>
    </div>
  )
}

// A map symbol standing at its point, with its label beneath: drawn at screen size whatever the zoom, like a note.
function SymbolMarker({ at, zoom, size, symbol, label, className, title, onClick, pin }: {
  at: { left: string; top: string }
  zoom: number
  size: number
  symbol: MarkSymbol
  label: string
  className?: string
  title: string
  onClick?: () => void
  pin?: MarkGroup
}) {
  const wrap = { position: 'absolute', ...at, width: 0, height: 0, transformOrigin: '0 0', transform: `scale(${1 / zoom})` } as CSSProperties
  // The label is left off when it only repeats what the symbol shows.
  const own = label !== symbolLabel(symbol)
  return (
    <div style={wrap}>
      <button type="button" className={['map-symbol', className].filter(Boolean).join(' ')} style={{ position: 'absolute', left: -size / 2, top: -size / 2, width: size }} title={title} onClick={onClick}>
        <SymbolIcon symbol={symbol} size={size} />
        {pin && <span className="map-symbol-pin" style={{ background: groupColour(pin) }} />}
        {own && <span className="map-symbol-label">{label}</span>}
      </button>
    </div>
  )
}

// How far a point lies from a line, in the line's own units.
function offLine(points: MarkPoint[], [px, py]: MarkPoint): number {
  let best = Infinity
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!
    const [bx, by] = points[i]!
    const len = (bx - ax) ** 2 + (by - ay) ** 2
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len))
    best = Math.min(best, Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay))))
  }
  return best
}

const legsOf = (points: MarkPoint[]) => points.slice(1).map((to, i) => ({ from: points[i]!, to, distance: Math.hypot(to[0] - points[i]![0], to[1] - points[i]![1]), bearing: bearingOf(points[i]!, to) }))

// The board with the live marks drawn in (main.tsx reads them from the inbox): every mark not yet carried by the site
// this page holds. Notes and strings show on every board, as published ones do; lines only on an overlay this board
// shows. Live marks have no stored id, so they take negative ones and carry their inbox key; their key on the map is
// "live:<inbox key>:<index>", which a reply or link sent while they are live names them by. A live erase takes its
// mark off at once, whether that mark is on the board or still live itself. Replies and links show at once too, and
// a detail once its mark's maker wrote it.
export function withLive(board: TeamBoard, live: LiveMark[]): TeamBoard {
  const shown = live.filter((m) => m.settled === undefined || board.version < m.settled)
  if (shown.length === 0) return board
  const sheets = new Set(board.map.sheets.map((s) => s.id))
  const label = (map: string) => board.map.maps.find((m) => m.worldName === map)?.label ?? map
  const notes = [...board.map.notes]
  const strokes = [...board.map.strokes]
  const strings = [...board.map.strings]
  const replies: MapReply[] = [...(board.map.replies ?? [])]
  const links: MapLink[] = [...(board.map.links ?? [])]
  const details: { to: string; text: string; name: string }[] = []
  let id = -1
  const erased: Extract<MapMark, { op: 'erase' }>[] = []
  for (const { key, name, sentAt, mark } of shown) {
    if (mark.op === 'erase') {
      erased.push(mark)
      continue
    }
    const element = cleanElement((mark as Stamp).element)
    const stamp = { ...(element ? { element } : {}), gameTime: (mark as Stamp).gameTime ?? '' }
    if (mark.op === 'reply') {
      replies.push({ id: id--, target: mark.to, body: mark.text, author: name, by: 'player', ...stamp, createdAt: sentAt, live: { key } })
      continue
    }
    if (mark.op === 'link') {
      links.push({ id: id--, a: mark.a, b: mark.b, author: name, by: 'player', createdAt: sentAt, live: { key } })
      continue
    }
    if (mark.op === 'detail') {
      details.push({ to: mark.to, text: mark.text, name })
      continue
    }
    if (!board.map.maps.some((m) => m.worldName === mark.map)) continue
    if (mark.op === 'pin') {
      const grid = gridText(mark.pos).replace(' ', '')
      notes.push({
        key: `live:${key}:0`,
        source: 'pinned',
        map: mark.map,
        grid,
        pos: mark.pos,
        paper: mark.paper as TeamBoard['map']['notes'][number]['paper'],
        title: mark.title,
        ...(mark.symbol ? { symbol: mark.symbol } : {}),
        ...(element ? { element } : {}),
        ...(stamp.gameTime ? { gameTime: stamp.gameTime } : {}),
        old: false,
        who: name,
        what: mark.title,
        when: `Sent ${boardTime(sentAt)}`,
        where: `Grid ${spacedGrid(grid)}, ${label(mark.map)}`,
        ...(mark.body ? { text: mark.body } : {}),
        facts: []
      })
    } else if (mark.op === 'lines') {
      if (!sheets.has(mark.sheet)) continue
      mark.strokes.forEach((s, index) =>
        strokes.push({ id: id--, map: mark.map, sheet: mark.sheet, pen: s.pen as TeamBoard['map']['strokes'][number]['pen'], points: s.points, author: name, by: 'player', createdAt: sentAt, ...stamp, detail: '', live: { key, index } })
      )
    } else if (mark.op === 'string') {
      strings.push({ id: id--, map: mark.map, points: mark.points, author: name, by: 'player', createdAt: sentAt, ...stamp, detail: '', live: { key, index: 0 } })
    }
  }
  const hit = (e: (typeof erased)[number], stored: number | undefined, live: { key: string; index: number } | undefined) =>
    e.id !== undefined ? stored === e.id && live === undefined : live !== undefined && live.key === e.live && live.index === (e.index ?? 0)
  const gone = (what: ErasedKind, stored: number | undefined, live: { key: string; index: number } | undefined) => erased.some((e) => e.what === what && hit(e, stored, live))
  // A detail shows at once only on a mark its sender made.
  const detailFor = (key: string, author: string | undefined) => details.filter((d) => d.to === key && author !== undefined && d.name === author).at(-1)?.text
  const liveOf = (key: string) => (key.startsWith('live:') ? parseLiveRef(key) : undefined)
  return {
    ...board,
    map: {
      ...board.map,
      // Only a player's mark: an erase naming one of the TOC's is the app's to refuse, and never hides it meanwhile.
      notes: notes
        .filter((n) => !(pinErase(n) && gone('pin', n.pin?.id, liveOf(n.key))))
        .map((n) => {
          const text = n.source === 'pinned' ? detailFor(n.key, n.key.startsWith('live:') ? n.who : n.pin?.author) : undefined
          return text === undefined ? n : { ...n, text, ...(n.pin ? { pin: { ...n.pin, body: text } } : {}) }
        }),
      strokes: strokes
        .filter((s) => !(drawnErase('line', s) && gone('line', s.id, s.live)))
        .map((s) => {
          const text = s.by === 'player' ? detailFor(lineMarkKey(s), s.author) : undefined
          return text === undefined ? s : { ...s, detail: text }
        }),
      strings: strings
        .filter((s) => !(drawnErase('string', s) && gone('string', s.id, s.live)))
        .map((s) => {
          const text = s.by === 'player' ? detailFor(stringMarkKey(s), s.author) : undefined
          return text === undefined ? s : { ...s, detail: text }
        }),
      replies: replies.filter((r) => !(r.by === 'player' && gone('reply', r.id > 0 ? r.id : undefined, r.live ? { key: r.live.key, index: 0 } : undefined))),
      links: links.filter((l) => !(l.by === 'player' && gone('link', l.id > 0 ? l.id : undefined, l.live ? { key: l.live.key, index: 0 } : undefined)))
    }
  }
}

// What erasing a mark sends, or undefined when it may not be erased from the site: only a player's note, line or
// string, never the TOC's or a note the app pins itself. A board from before `by` was kept on lines counts them the
// TOC's until it is published again.
const pinErase = (n: TeamBoard['map']['notes'][number]): MapMark | undefined => {
  const live = n.key.startsWith('live:') ? parseLiveRef(n.key) : undefined
  return live ? { op: 'erase', what: 'pin', live: live.key } : n.pin && n.pin.by === 'player' ? { op: 'erase', what: 'pin', id: n.pin.id } : undefined
}
const drawnErase = (what: 'line' | 'string', s: { id: number; by?: string; live?: { key: string; index: number } }): MapMark | undefined =>
  s.live ? { op: 'erase', what, live: s.live.key, index: s.live.index } : s.by === 'player' && s.id > 0 ? { op: 'erase', what, id: s.id } : undefined

// The element this browser places as: Ground, Air or Boat, chosen on the page and kept in the browser (the user,
// 13 December 2026: never taken from Task Organization, since people change places right before a mission).
const ELEMENT_KEY = 'rwbm-element'
const readElement = (): MarkElement | undefined => {
  try {
    return cleanElement(localStorage.getItem(ELEMENT_KEY))
  } catch {
    return undefined
  }
}

function BoardMap({ board, onMark, liveOn, me }: { board: TeamBoard; onMark?: SendMark; liveOn: boolean; me?: string }) {
  const shows = liveOn ? 'What you send is on the map for everyone at once.' : 'What you send shows on the board once the Game Master’s app has taken it in and published.'
  // A map set the campaign has two or more maps of (mapSets.ts) is offered whole, joined into one sheet, first.
  const sets = setsIn(board.map.maps.map((m) => m.worldName))
  // What waits to be sent, and the sending of it, are this team's own, kept while the page is open (kept.ts).
  const mine = `map ${board.site ?? ''} ${board.team.id} `
  const [mapName, setMapName] = useKept<string | undefined>(`${mine}sheet`, sets[0] ? `set:${sets[0].set.id}` : board.map.maps[0]?.worldName)
  const [showOld, setShowOld] = useState(false)
  const [open, setOpen] = useState<string>()
  const [tool, setTool] = useState<Tool>('look')
  const [pinAt, setPinAt] = useState<MarkPoint>()
  const [pinText, setPinText] = useState({ title: '', body: '', paper: MARK_PAPERS[0] as string })
  const [draftNotes, setDraftNotes] = useKept<DraftNote[]>(`${mine}notes`, NO_NOTES)
  const [symbol, setSymbol] = useState<MarkSymbol>({ frame: 'enemy', unit: 'infantry', colour: FRAME_COLOURS.enemy })
  const [symbolText, setSymbolText] = useState('')
  const [lines, setLines] = useKept(`${mine}lines`, NO_LINES)
  const [strings, setStrings] = useKept(`${mine}strings`, NO_STRINGS)
  const [drawing, setDrawing] = useState<MarkPoint[]>()
  const [pen, setPen] = useState<string>(MARK_PENS[1])
  const liveSheets = board.map.sheets.filter((s) => !s.old)
  const [sheetId, setSheetId] = useState(liveSheets.filter((s) => s.id !== 'standing').at(-1)?.id ?? liveSheets[0]?.id ?? 'standing')
  const [pins, setPins] = useKept(`${mine}pins`, NO_PINS)
  const [markMessage, setMarkMessage] = useKept<{ ok: boolean; text: string } | undefined>(`${mine}message`, undefined)
  const [sending, setSending] = useKept(`${mine}sending`, false)
  // Zoom and pan: pinch with two fingers (or the mouse wheel, or the buttons); in Look one finger drags once zoomed.
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 })
  // The string whose tag is open, showing its legs.
  const [openTag, setOpenTag] = useState<string>()
  // Who drew the line last tapped in Look, shown where it was tapped (a phone has no hover).
  const [lineTag, setLineTag] = useState<{ at: MarkPoint; text: string; stroke: TeamBoard['map']['strokes'][number] }>()
  const [erasing, setErasing] = useState(false)
  const [element, setElementState] = useState<MarkElement | undefined>(readElement)
  // Set when a tool was chosen before the element: the element row is marked until one is chosen.
  const [gateWarn, setGateWarn] = useState(false)
  const chooseElement = (e: MarkElement) => {
    setElementState(e)
    setGateWarn(false)
    try {
      localStorage.setItem(ELEMENT_KEY, e)
    } catch {
      // Kept for this visit only.
    }
    setMarkMessage(undefined)
  }
  // The Map Log's choices, which the map follows too: whose marks, which day, and the days the game master archived.
  const [groups, setGroups] = useState<Set<MarkGroup>>(new Set(GROUPS.map((g) => g.id)))
  const [dayShown, setDayShown] = useState<number | 'all'>('all')
  const [showArchived, setShowArchived] = useState(false)
  const [logShown, setLogShown] = useState(true)
  // The mark a link is being made from: the next mark opened is linked to it.
  const [linking, setLinking] = useState<string>()
  const [seen, setSeen] = useState<Seen | undefined>(() => readSeen(board))
  const frameRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ pinch?: { dist: number; mx: number; my: number }; pinched: boolean; start?: { x: number; y: number }; last?: { x: number; y: number } }>({ pinched: false })
  const sizeOf = (): Box => {
    const box = frameRef.current?.getBoundingClientRect()
    return { w: box?.width ?? 1, h: box?.height ?? 1 }
  }
  useEffect(() => {
    // The wheel zooms the map, not the page: React's own wheel listener cannot stop the page scrolling.
    const el = frameRef.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const box = el.getBoundingClientRect()
      setView((v) => zoomAbout(v, e.deltaY < 0 ? 1.25 : 0.8, e.clientX - box.left, e.clientY - box.top, { w: box.width, h: box.height }))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [mapName])
  useEffect(() => {
    setView({ zoom: 1, x: 0, y: 0 })
    setLineTag(undefined)
    setProt(undefined)
  }, [mapName])
  // The protractor, on this screen only: never sent or saved (Protractor.tsx). It is drawn over the frame, so it
  // needs the frame's size.
  const [prot, setProt] = useState<ProtractorState>()
  const [frameBox, setFrameBox] = useState<Box>({ w: 0, h: 0 })
  useEffect(() => {
    const el = frameRef.current
    if (!el) return
    const measure = () => setFrameBox({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [mapName])
  // A board opened here for the first time counts as all seen.
  const counts = replyCounts(board.map.replies ?? [])
  const allEntries = markEntries(board.map)
  // "Seen" is kept by what each mark is (seenKeyOf), so one seen live is still seen once it is published.
  const seenKey = (key: string) => {
    const e = allEntries.find((x) => x.key === key)
    return e ? seenKeyOf(e) : key
  }
  const seenNow = (): Seen => ({ keys: allEntries.map(seenKeyOf), replies: Object.fromEntries(allEntries.map((e) => [seenKeyOf(e), counts[e.key] ?? 0])) })
  // Each team's board has its own; a board opened here for the first time counts as all seen.
  useEffect(() => {
    const kept = readSeen(board)
    if (kept) return setSeen(kept)
    const first = seenNow()
    writeSeen(board, first)
    setSeen(first)
  }, [board.team.id, board.site])
  const markSeen = (key: string) => {
    const base = seen ?? seenNow()
    const sk = seenKey(key)
    if (base.keys.includes(sk) && (base.replies[sk] ?? 0) >= (counts[key] ?? 0)) return
    const next = { keys: [...base.keys.filter((k) => k !== sk), sk], replies: { ...base.replies, [sk]: counts[key] ?? 0 } }
    writeSeen(board, next)
    setSeen(next)
  }
  // What is shown: one map, or a map set's maps joined into one sheet. Everything is drawn in the shown sheet's
  // metres (on a set, each map's own metres moved by where that map lies in it); what the player adds is kept on
  // the map it lies on, in that map's metres, as the app keeps it.
  const set = mapName?.startsWith('set:') ? sets.find((x) => x.set.id === mapName.slice(4))?.set : undefined
  const setMaps = set ? board.map.maps.filter((m) => set.tiles.some((t) => t.map.toLowerCase() === m.worldName.toLowerCase())) : []
  const tile = setMaps[0]?.worldSize ?? 8192
  const map = set ? undefined : board.map.maps.find((m) => m.worldName === mapName)
  if (!set && !map) return null
  const W = set ? tile * set.columns : map!.worldSize
  const H = set ? tile * set.rows : map!.worldSize
  const sheet = set ? setSheet(set.id) : mapSheet(map!.worldName)
  const label = set ? set.label : map!.label
  const onWall = (m: string) => (set ? setMaps.some((x) => x.worldName.toLowerCase() === m.toLowerCase()) : m === map!.worldName)
  const shift = (m: string, p: MarkPoint): MarkPoint => {
    if (!set) return p
    const [x, y] = tileOffset(m, tile)
    return [p[0] + x, p[1] + y]
  }
  // A point of the shown sheet as the map it lies on and that map's metres; undefined off every map of the campaign.
  const placeAt = (p: MarkPoint): { map: string; pos: MarkPoint } | undefined => {
    if (!set) return { map: map!.worldName, pos: p }
    const at = fromSet(set, p, tile)
    const on = at && setMaps.find((x) => x.worldName.toLowerCase() === at.map.toLowerCase())
    return at && on ? { map: on.worldName, pos: [at.pos[0], at.pos[1]] } : undefined
  }
  // A line or string is kept on the map its first point is on (running past that map's edge if it crosses one).
  const keptOn = (points: MarkPoint[]): { map: string; points: MarkPoint[] } | undefined => {
    const first = points[0] && placeAt(points[0])
    if (!first) return undefined
    const [x, y] = set ? tileOffset(first.map, tile) : [0, 0]
    return { map: first.map, points: points.map((p): MarkPoint => [Math.round(p[0] - x), Math.round(p[1] - y)]) }
  }
  // A grid read off the shown sheet; on a set, with the map it is on.
  const wallGrid = (p: MarkPoint) => {
    if (!set) return gridText(p)
    const at = placeAt(p)
    const name = at ? board.map.maps.find((m) => m.worldName === at.map)?.label.replace(/^.* - /, '') : undefined
    return at ? `${name ?? ''} ${gridText(at.pos)}`.trim() : 'off the map'
  }
  const frame = sheet?.frame ?? { left: 0, top: 0, right: 1, bottom: 1 }
  // Map metres to fractions of the sheet image, north up.
  const fx = (x: number) => frame.left + (x / W) * (frame.right - frame.left)
  const fy = (y: number) => frame.top + (1 - y / H) * (frame.bottom - frame.top)
  const line = (points: MarkPoint[]) => points.map(([x, y]) => `${fx(x)},${fy(y)}`).join(' ')
  // Where the pointer is, in the shown sheet's metres, kept inside it. The sheet's own box is measured as zoomed and
  // panned, so this holds at any zoom.
  const metresAt = (e: { clientX: number; clientY: number }): MarkPoint => {
    const box = sheetRef.current!.getBoundingClientRect()
    const u = (e.clientX - box.left) / box.width
    const v = (e.clientY - box.top) / box.height
    const clamp = (n: number, most: number) => Math.min(most, Math.max(0, n))
    return [clamp(((u - frame.left) / (frame.right - frame.left)) * W, W), clamp((1 - (v - frame.top) / (frame.bottom - frame.top)) * H, H)]
  }
  // The protractor's way between the shown sheet's metres and the frame's pixels, and its centre caught on the grid
  // lines of the map it lies on (on a map set each map has its own grid).
  const protPx = ([x, y]: MPoint): MPoint => [view.x + fx(x) * frameBox.w * view.zoom, view.y + fy(y) * frameBox.h * view.zoom]
  const protMetres = ([px, py]: MPoint): MPoint => {
    const u = (px - view.x) / (frameBox.w * view.zoom)
    const v = (py - view.y) / (frameBox.h * view.zoom)
    return [((u - frame.left) / (frame.right - frame.left)) * W, (1 - (v - frame.top) / (frame.bottom - frame.top)) * H]
  }
  const protSnap = (p: MPoint, reach: number): MPoint => {
    if (!set) return snapToGrid(p, reach)
    const here = placeAt(p)
    return here ? shift(here.map, snapToGrid(here.pos, reach)) : p
  }
  // What the choices let through: on this wall, not finished business unless asked, of the elements chosen, on the
  // day chosen, and not on a day archived unless asked.
  const dayOne = board.map.dayOne
  const archived = new Set(board.map.archivedDays ?? [])
  const entries = allEntries.filter((e) => {
    if (!onWall(e.map) || (e.old && !showOld) || !groups.has(e.group)) return false
    const d = dayOfEntry(e, dayOne)?.day
    if (dayShown !== 'all' && d !== dayShown) return false
    return d === undefined || !archived.has(d) || showArchived
  })
  const visible = new Set(entries.map((e) => e.key))
  const isNew = (key: string) => {
    if (!seen) return false
    const e = allEntries.find((x) => x.key === key)
    if (e && me !== undefined && e.author === me) return false
    const sk = seenKey(key)
    return !seen.keys.includes(sk) || (counts[key] ?? 0) > (seen.replies[sk] ?? 0)
  }
  const newCount = entries.filter((e) => isNew(e.key)).length
  const days = [...new Set(allEntries.filter((e) => onWall(e.map)).map((e) => dayOfEntry(e, dayOne)?.day).filter((d): d is number => d !== undefined))].sort((a, b) => b - a)
  const entry = allEntries.find((e) => e.key === open)
  const dayLabels = new Map(allEntries.map((e) => dayOfEntry(e, dayOne)).filter((d) => d !== undefined).map((d) => [d!.day, d!.label]))
  // What erasing a mark sends, when a player may erase it from the site.
  const eraseOf = (e: NonNullable<typeof entry>): MapMark | undefined => (e.note ? pinErase(e.note) : e.stroke ? drawnErase('line', e.stroke) : e.string ? drawnErase('string', e.string) : undefined)
  const notes = board.map.notes
    .filter((n) => visible.has(n.key))
    .map((n) => (set ? { ...n, pos: shift(n.map, n.pos as MarkPoint), ...(n.area ? { area: { sw: shift(n.map, n.area.sw as MarkPoint), ne: shift(n.map, n.area.ne as MarkPoint) } } : {}), ...(n.square ? { square: { sw: shift(n.map, n.square.sw as MarkPoint), ne: shift(n.map, n.square.ne as MarkPoint) } } : {}) } : n))
  const strokesShown = board.map.strokes.filter((s) => visible.has(lineMarkKey(s)))
  const stringsShown = board.map.strings.filter((s) => visible.has(stringMarkKey(s)))
  // Opening a mark, from the map or the Map Log. While a link is being made, the mark opened is linked to the first.
  const openMark = (key: string | undefined) => {
    if (key && linking && key !== linking && onMark) {
      void sendOne({ op: 'link', a: linking, b: key })
      setLinking(undefined)
    }
    setOpen(key)
    if (key) markSeen(key)
  }
  // Sends a mark that is not a drawing (a detail, a reply, a link, an erase of either), with this browser's element and
  // the board's clock on a reply.
  const sendOne = async (mark: MapMark, done?: () => void) => {
    if (!onMark || erasing) return
    setErasing(true)
    const result = await onMark(mark.op === 'reply' ? { ...mark, ...(element ? { element } : {}), gameTime: board.gameTime } : mark)
    setErasing(false)
    setMarkMessage(result.ok ? { ok: true, text: liveOn ? 'Sent. It shows for everyone now.' : 'Sent. It shows once the Game Master’s app has taken it in and published.' } : { ok: false, text: result.message })
    if (result.ok) done?.()
  }
  // Show on Map: zoomed in on the mark, centred in the frame.
  const showOnMap = (e: { map: string; pos: MarkPoint }) => {
    if (!onWall(e.map)) {
      const setOf = sets.find((x) => x.set.tiles.some((t) => t.map.toLowerCase() === e.map.toLowerCase()))
      setMapName(setOf ? `set:${setOf.set.id}` : e.map)
      return
    }
    const box = sizeOf()
    const [x, y] = shift(e.map, e.pos)
    const zoom = 3
    setView(clampView({ zoom, x: box.w / 2 - fx(x) * box.w * zoom, y: box.h / 2 - fy(y) * box.h * zoom }, box))
    frameRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const choose = (next: Tool) => {
    // Every mark says who placed it: the element comes first.
    if (next !== 'look' && !element) return setGateWarn(true)
    setTool(next)
    setMarkMessage(undefined)
  }
  // One handler for every finger, mouse and pen on the map. Two fingers always zoom and pan, and end any line being
  // drawn. One finger draws with the pencil; with a note or a string it places a pin when it lifts, if it barely
  // moved (so the first finger of a pinch never drops a pin); in Look it drags the zoomed map.
  const frameXY = (e: PointerEvent<HTMLDivElement>) => {
    const box = frameRef.current!.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesture.current
    if (fingers.current.size === 2) {
      const [a, b] = [...fingers.current.values()]
      const box = frameRef.current!.getBoundingClientRect()
      g.pinch = { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y), mx: (a!.x + b!.x) / 2 - box.left, my: (a!.y + b!.y) / 2 - box.top }
      g.pinched = true
      setDrawing(undefined)
      return
    }
    if (fingers.current.size > 2) return
    g.pinched = false
    g.start = { x: e.clientX, y: e.clientY }
    g.last = frameXY(e)
    if (onMark && tool === 'pencil' && lines.length < MARK_LIMITS.strokesAtOnce) {
      e.currentTarget.setPointerCapture(e.pointerId)
      setDrawing([metresAt(e)])
    }
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!fingers.current.has(e.pointerId)) return
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesture.current
    if (g.pinch && fingers.current.size >= 2) {
      const [a, b] = [...fingers.current.values()]
      const box = frameRef.current!.getBoundingClientRect()
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y)
      const mx = (a!.x + b!.x) / 2 - box.left
      const my = (a!.y + b!.y) / 2 - box.top
      const last = g.pinch
      setView((v) => zoomAbout({ ...v, x: v.x + mx - last.mx, y: v.y + my - last.my }, last.dist > 0 ? dist / last.dist : 1, mx, my, { w: box.width, h: box.height }))
      g.pinch = { dist, mx, my }
      return
    }
    if (drawing && drawing.length < MARK_LIMITS.strokePoints * 4) return setDrawing([...drawing, metresAt(e)])
    if ((!onMark || tool === 'look') && g.last && !g.pinched) {
      const at = frameXY(e)
      const dx = at.x - g.last.x
      const dy = at.y - g.last.y
      g.last = at
      setView((v) => (v.zoom > 1 ? clampView({ ...v, x: v.x + dx, y: v.y + dy }, sizeOf()) : v))
    }
  }
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!fingers.current.delete(e.pointerId)) return
    const g = gesture.current
    if (fingers.current.size >= 1) {
      // One finger of a pinch lifted: the other neither draws nor drops a pin.
      g.pinch = undefined
      g.last = undefined
      return
    }
    g.pinch = undefined
    const tapped = !g.pinched && g.start !== undefined && Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) < TAP
    g.start = undefined
    g.last = undefined
    if (drawing) {
      const thin = thinLine(drawing, (set ? tile : W) / (800 * view.zoom)).slice(0, MARK_LIMITS.strokePoints)
      const kept = keptOn(thin)
      if (kept && kept.points.length >= 2) setLines((now) => [...now, { map: kept.map, sheet: sheetId, pen, points: kept.points }])
      setDrawing(undefined)
      return
    }
    if (tapped && (!onMark || tool === 'look')) {
      // A tap on a note or a string opens that; a tap on a line says who drew it.
      if ((e.target as HTMLElement).closest('button, .toc-pin')) return setLineTag(undefined)
      const at = metresAt(e)
      const box = sheetRef.current!.getBoundingClientRect()
      const reach = (12 * W) / (box.width * (frame.right - frame.left))
      const hit = strokesShown.filter((s) => onWall(s.map)).find((s) => offLine((s.points as MarkPoint[]).map((p) => shift(s.map, p)), at) <= reach)
      if (hit) openMark(lineMarkKey(hit))
      return setLineTag(hit ? { at, text: madeBy('Drawn', hit.author ?? ''), stroke: hit } : undefined)
    }
    if (!onMark || !tapped) return
    const at = metresAt(e)
    if (!placeAt(at)) return
    if (tool === 'pin') setPinAt(at)
    else if (tool === 'symbol') {
      const place = placeAt(at)!
      setDraftNotes((now) => [...now, { map: place.map, pos: round(place.pos), paper: MARK_PAPERS[0], title: symbolText.trim() || symbolLabel(symbol), body: '', symbol }])
      setMarkMessage(undefined)
    } else if (tool === 'string' && pins.length < MARK_LIMITS.stringPins) setPins((now) => [...now, at])
  }
  // Erasing, from Look: asked first, since it goes for everyone. What the page sends is checked again by the app.
  const erase = async (mark: MapMark | undefined, noun: string, done: () => void) => {
    if (!onMark || !mark || erasing) return
    if (!window.confirm(`Erase this ${noun} from the map? It goes for everyone.`)) return
    setErasing(true)
    const result = await onMark(mark)
    setErasing(false)
    setMarkMessage(
      result.ok
        ? { ok: true, text: liveOn ? `Erased. The ${noun} is gone from the map for everyone.` : `Sent. The ${noun} goes from the map once the Game Master’s app has taken it in and published.` }
        : { ok: false, text: result.message }
    )
    if (result.ok) done()
  }
  const zoomBy = (factor: number) => {
    const box = sizeOf()
    setView((v) => zoomAbout(v, factor, box.w / 2, box.h / 2, box))
  }
  // Notes are small on the whole sheet and grow as the map is zoomed in, as on the in-app map.
  const noteSize = Math.round(42 + 50 * Math.min(1, Math.log(view.zoom) / Math.log(4)))
  const symbolSize = Math.round(30 + 22 * Math.min(1, Math.log(view.zoom) / Math.log(4)))
  const stacks = new Map<string, typeof notes>()
  // On a map set two maps may have a note at the same grid: the map is part of the place.
  for (const n of notes) if (!n.area && !n.symbol) stacks.set(`${n.map}:${n.grid}`, [...(stacks.get(`${n.map}:${n.grid}`) ?? []), n])
  // Where a point of the map sits on the sheet, as CSS.
  const at = ([x, y]: MarkPoint) => ({ left: `${fx(x) * 100}%`, top: `${fy(y) * 100}%` })
  // The strings on this map: those up on the board, those waiting to be sent, and the one being run now.
  const shownStrings: { key: string; points: MarkPoint[]; draft: boolean; by?: string }[] = [
    ...stringsShown.filter((str) => onWall(str.map)).map((str) => ({ key: stringMarkKey(str), points: (str.points as MarkPoint[]).map((p) => shift(str.map, p)), draft: false, by: madeBy('Run', str.author ?? ''), group: str.by === 'gm' ? ('toc' as const) : (str.element ?? ('unsaid' as const)) })),
    ...strings.flatMap((str, i) => (onWall(str.map) ? [{ key: `d${i}`, points: str.points.map((p) => shift(str.map, p)), draft: true }] : [])),
    ...(pins.length > 0 ? [{ key: 'hand', points: pins, draft: true }] : [])
  ]
  // The string being run now counts as waiting once it has two pins.
  const inHand = pins.length >= 2 ? keptOn(pins) : undefined
  const allStrings = [...strings, ...(inHand ? [inHand] : [])]
  const draftPapers = draftNotes.filter((n) => !n.symbol).length
  const draftSymbols = draftNotes.length - draftPapers
  const waiting = [draftPapers ? count(draftPapers, 'note') : '', draftSymbols ? count(draftSymbols, 'symbol') : '', lines.length ? count(lines.length, 'line') : '', allStrings.length ? count(allStrings.length, 'string') : '']
    .filter(Boolean)
    .join(', ')
  const keepNote = () => {
    const at = pinAt && placeAt(pinAt)
    if (!at) return
    if (pinText.title.trim() === '') return setMarkMessage({ ok: false, text: 'Give the note a title.' })
    setDraftNotes((now) => [...now, { map: at.map, pos: [Math.round(at.pos[0]), Math.round(at.pos[1])], paper: pinText.paper, title: pinText.title.trim(), body: pinText.body.trim() }])
    setPinAt(undefined)
    setPinText({ ...pinText, title: '', body: '' })
    setMarkMessage(undefined)
  }
  const newString = () => {
    if (pins.length < 2) return
    if (inHand) setStrings((now) => [...now, inHand])
    setPins([])
  }
  const discard = () => {
    if (!window.confirm('Throw away everything you have not sent?')) return
    setDraftNotes([])
    setLines([])
    setStrings([])
    setPins([])
    setPinAt(undefined)
    setMarkMessage(undefined)
  }
  // Sends everything waiting, one mark at a time. Each that went is taken off the map; what did not go stays to try
  // again, and so does anything drawn meanwhile.
  const submit = async () => {
    if (!onMark || sending) return
    // The string being run goes too, so it is put with the others first; one more pin starts the next.
    newString()
    const notesLeft = [...draftNotes]
    const stringsLeft = [...allStrings]
    const marks = marksOf(notesLeft, lines, stringsLeft, { ...(element ? { element } : {}), gameTime: board.gameTime })
    setSending(true)
    setMarkMessage(undefined)
    let sent = 0
    let failed: string | undefined
    for (const mark of marks) {
      const result = await onMark(mark)
      if (!result.ok) {
        failed = result.message
        break
      }
      sent++
      if (mark.op === 'pin') {
        const gone = notesLeft.shift()
        setDraftNotes((now) => now.filter((n) => n !== gone))
      } else if (mark.op === 'string') {
        const gone = stringsLeft.shift()
        setStrings((now) => now.filter((s) => s !== gone))
      } else if (mark.op === 'lines') {
        // The lines just sent, known by their own points.
        const gone = new Set(mark.strokes.map((stroke) => stroke.points))
        setLines((now) => now.filter((l) => !gone.has(l.points)))
      }
    }
    setSending(false)
    setMarkMessage(
      failed
        ? { ok: false, text: `${sent > 0 ? `Sent ${sent} of ${marks.length}; the rest is still on the map. ` : ''}${failed}` }
        : { ok: true, text: liveOn ? 'Sent. It is on the map for everyone now.' : 'Sent. It shows on the map once the Game Master’s app has taken it in and published.' }
    )
  }

  return (
    <section className="panel">
      <h2>Operations Map</h2>
      {onMark && (
        <div className={`button-row element-row${gateWarn ? ' warn' : ''}`}>
          <span>Placing as</span>
          {MARK_ELEMENTS.map((e) => (
            <button key={e} className={['element-choice', `element-${e}`, element === e ? 'chosen' : 'secondary'].join(' ')} aria-pressed={element === e} onClick={() => chooseElement(e)}>
              <span className="element-dot" /> {ELEMENT_LABELS[e]}
            </button>
          ))}
          {!element && <span className={gateWarn ? 'error-text' : 'muted'}>{gateWarn ? 'Choose Ground, Air or Boat first: every mark shows who placed it.' : 'Choose which you are with, today. It goes on every mark you place.'}</span>}
        </div>
      )}
      {onMark && (
        <div className="button-row">
          {TOOLS.map((t) => (
            <button key={t.id} className={tool === t.id ? '' : 'secondary'} onClick={() => choose(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      {onMark && tool !== 'look' && <p className="muted">{TOOLS.find((t) => t.id === tool)!.hint} {shows}</p>}
      <div className="button-row">
        <ProtractorControls
          state={prot}
          onPlace={() => frameBox.w > 0 && setProt(protractorAt(protMetres([frameBox.w / 2, frameBox.h / 2])))}
          onAway={() => setProt(undefined)}
          onArm={(arm) => prot && setProt({ ...prot, arm })}
        />
      </div>
      {prot && <p className="muted">{!onMark || tool === 'look' ? PROTRACTOR_HINT : 'Choose Look to shift the protractor or swing its arm.'}</p>}
      {/* The pencils above the map, as on the in-app map, so the colour is chosen before drawing. */}
      {onMark && tool === 'pencil' && (
        <div className="button-row">
          {MARK_PENS.map((p) => (
            <button key={p} aria-label={`${p} pencil`} onClick={() => setPen(p)} style={{ background: PEN_COLOURS[p], color: '#fff', outline: pen === p ? '2px solid #f2d649' : 'none' }}>
              {p}
            </button>
          ))}
          {liveSheets.length > 1 && (
            <label>
              Overlay{' '}
              <select value={sheetId} onChange={(e) => setSheetId(e.target.value)}>
                {liveSheets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="secondary" onClick={() => setLines((now) => now.slice(0, -1))} disabled={lines.length === 0}>
            Undo Last Line
          </button>
        </div>
      )}
      {/* The symbol to place, chosen above the map before tapping it on. */}
      {onMark && tool === 'symbol' && (
        <div className="symbol-picker">
          <div className="button-row">
            {MARK_FRAMES.map((f) => (
              <button key={f} className={symbol.frame === f ? '' : 'secondary'} onClick={() => setSymbol({ ...symbol, frame: f, colour: FRAME_COLOURS[f] })}>
                {FRAME_LABELS[f]}
              </button>
            ))}
          </div>
          <div className="symbol-choices">
            {MARK_UNITS.map((u) => (
              <button key={u} className={['symbol-choice', symbol.unit === u && 'chosen'].filter(Boolean).join(' ')} title={UNIT_LABELS[u]} onClick={() => setSymbol({ ...symbol, unit: u })}>
                <SymbolIcon symbol={{ ...symbol, unit: u }} size={34} />
                <span>{UNIT_LABELS[u]}</span>
              </button>
            ))}
          </div>
          <div className="button-row">
            {MARK_COLOURS.map((c) => (
              <button key={c} aria-label={`${c} fill`} onClick={() => setSymbol({ ...symbol, colour: c })} style={{ background: SYMBOL_FILLS[c], color: '#1d1d1b', outline: symbol.colour === c ? '2px solid #1d1d1b' : 'none' }}>
                {c}
              </button>
            ))}
          </div>
          <label className="field">
            Label (optional, such as 2 PLT or OP North)
            <input value={symbolText} maxLength={MARK_LIMITS.title} placeholder={symbolLabel(symbol)} onChange={(e) => setSymbolText(e.target.value)} />
          </label>
        </div>
      )}
      <div className="button-row">
        {sets.map(({ set: x }) => (
          <button key={x.id} className={mapName === `set:${x.id}` ? '' : 'secondary'} onClick={() => setMapName(`set:${x.id}`)}>
            {x.label}
          </button>
        ))}
        {board.map.maps.length > 1 &&
          board.map.maps.map((m) => (
            <button key={m.worldName} className={m.worldName === mapName ? '' : 'secondary'} onClick={() => setMapName(m.worldName)}>
              {m.label}
            </button>
          ))}
        <label>
          <input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Show finished business
        </label>
      </div>
      {/* Which marks: who placed them, which day, and the days the game master archived. The map and the Map Log follow. */}
      <div className="button-row map-filters">
        {GROUPS.map((g) => (
          <label key={g.id} className="map-filter">
            <input type="checkbox" checked={groups.has(g.id)} onChange={(e) => setGroups(new Set(e.target.checked ? [...groups, g.id] : [...groups].filter((x) => x !== g.id)))} />
            <span className="element-dot" style={{ background: groupColour(g.id) }} /> {g.label}
          </label>
        ))}
        <label>
          Day{' '}
          <select value={String(dayShown)} onChange={(e) => setDayShown(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
            <option value="all">Every day</option>
            {days.map((d) => (
              <option key={d} value={d}>
                {dayLabels.get(d) ?? `Day ${d}`}
                {archived.has(d) ? ' (archived)' : ''}
              </option>
            ))}
          </select>
        </label>
        {archived.size > 0 && (
          <label>
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived days
          </label>
        )}
        <button className="secondary" onClick={() => setLogShown(!logShown)}>
          {logShown ? 'Hide Map Log' : `Map Log${newCount > 0 ? ` (${newCount} new)` : ''}`}
        </button>
      </div>
      {/* The mark opened, above the map to be in reach on a phone: who, when, its detail, links and replies. */}
      {entry && (
        <MarkDetail
          key={entry.key}
          entry={entry}
          entries={allEntries}
          replies={(board.map.replies ?? []).filter((r) => r.target === entry.key)}
          links={(board.map.links ?? []).flatMap((l) => (l.a === entry.key ? [{ id: l.id, other: l.b, by: l.by, ...(l.live ? { live: l.live } : {}) }] : l.b === entry.key ? [{ id: l.id, other: l.a, by: l.by, ...(l.live ? { live: l.live } : {}) }] : []))}
          dayOne={dayOne}
          me={me}
          signedIn={!!onMark}
          element={element}
          busy={erasing}
          send={(mark, done) => void sendOne(mark, done)}
          onOpen={(key) => openMark(key)}
          onShow={() => showOnMap(entry)}
          {...(onMark && eraseOf(entry) ? { onErase: () => void erase(eraseOf(entry), entry.kind === 'line' ? 'line' : entry.kind === 'string' ? 'string' : entry.kind === 'symbol' ? 'symbol' : 'note', () => { setOpen(undefined); setLineTag(undefined); setOpenTag(undefined) }) } : {})}
          onLink={() => setLinking(linking ? undefined : entry.key)}
          linking={linking === entry.key}
          onClose={() => {
            setOpen(undefined)
            setLinking(undefined)
            setLineTag(undefined)
          }}
        />
      )}
      {linking && linking !== open && (
        <p className="muted">
          Linking: open the mark to tie it to.{' '}
          <button className="link" onClick={() => setLinking(undefined)}>
            Cancel
          </button>
        </p>
      )}
      <div className="board-map-row">
      <div
        ref={frameRef}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: 1000,
          aspectRatio: `${W} / ${H}`,
          background: '#efe9d8',
          overflow: 'hidden',
          // Unzoomed in Look, a finger on the map still scrolls the page; otherwise the map takes the gestures.
          touchAction: (!onMark || tool === 'look') && view.zoom === 1 && !prot ? 'pan-y' : 'none',
          cursor: onMark && tool !== 'look' ? 'crosshair' : view.zoom > 1 ? 'grab' : 'default'
        }}
      >
        <div ref={sheetRef} style={{ position: 'absolute', inset: 0, transformOrigin: '0 0', transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        {sheet && <img draggable={false} src={sheet.src} alt={`Map sheet of ${label}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />}
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
          {strokesShown
            .filter((s) => onWall(s.map))
            .map((s) => (
              <polyline key={lineMarkKey(s)} points={line((s.points as MarkPoint[]).map((p) => shift(s.map, p)))} fill="none" stroke={PEN_COLOURS[s.pen] ?? '#000'} strokeWidth={2} vectorEffect="non-scaling-stroke" />
            ))}
          {/* A wide invisible band along each line: resting the pointer on it says who drew it. */}
          {/* A dot at the start of each line in its maker's colour. */}
          {strokesShown
            .filter((s) => onWall(s.map) && s.points.length > 0)
            .map((s) => {
              const [x, y] = shift(s.map, s.points[0] as MarkPoint)
              return <circle key={`start${lineMarkKey(s)}`} cx={fx(x)} cy={fy(y)} r={0.0035 / view.zoom} fill={groupColour(s.by === 'gm' ? 'toc' : (s.element ?? 'unsaid'))} stroke="#fff" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            })}
          {strokesShown
            .filter((s) => onWall(s.map))
            .map((s) => (
              <polyline key={`hit${lineMarkKey(s)}`} points={line((s.points as MarkPoint[]).map((p) => shift(s.map, p)))} fill="none" stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke" pointerEvents="stroke">
                <title>{madeBy('Drawn', s.author ?? '')}</title>
              </polyline>
            ))}
          {/* What the player has drawn but not sent yet. */}
          {[...lines.filter((l) => onWall(l.map)).map((l) => ({ pen: l.pen, points: l.points.map((p) => shift(l.map, p)) })), ...(drawing ? [{ pen, points: drawing }] : [])].map((l, i) => (
            <polyline key={`new${i}`} points={line(l.points)} fill="none" stroke={PEN_COLOURS[l.pen] ?? '#000'} strokeWidth={2.5} strokeOpacity={0.75} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        {/* The 1 km squares the team is given places to: one box a square, its notes pinned at its south-west corner. */}
        {[...new Map(notes.filter((n) => n.square).map((n) => [`${n.map}:${n.grid}`, { key: `square-${n.map}:${n.grid}`, square: n.square!, old: notes.every((o) => o.map !== n.map || o.grid !== n.grid || o.old) }])).values()].map(({ key, square, old }) => (
          <div
            key={key}
            className={['toc-square', old && 'old'].filter(Boolean).join(' ')}
            style={{
              left: `${fx(square.sw[0]) * 100}%`,
              top: `${fy(square.ne[1]) * 100}%`,
              width: `${(fx(square.ne[0]) - fx(square.sw[0])) * 100}%`,
              height: `${(fy(square.sw[1]) - fy(square.ne[1])) * 100}%`,
              borderWidth: 1.5 / view.zoom
            }}
          />
        ))}
        {notes
          .filter((n) => n.area)
          .map((n) => (
            <div
              key={`area-${n.key}`}
              className={['toc-area', `paper-${n.paper}`, n.old && 'old'].filter(Boolean).join(' ')}
              style={{
                left: `${fx(n.area!.sw[0]) * 100}%`,
                top: `${fy(n.area!.ne[1]) * 100}%`,
                width: `${(fx(n.area!.ne[0]) - fx(n.area!.sw[0])) * 100}%`,
                height: `${(fy(n.area!.sw[1]) - fy(n.area!.ne[1])) * 100}%`,
                borderWidth: 2 / view.zoom
              }}
            />
          ))}
        {/* Strings as on the in-app map: twine with a twist, a steel push pin at every turn, a tag with the length. */}
        <svg className="toc-string" viewBox="0 0 1 1" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'visible', pointerEvents: 'none' }}>
          {shownStrings.map((str) =>
            str.points.length > 1 ? (
              <g key={str.key}>
                <polyline className="twine" points={line(str.points)} vectorEffect="non-scaling-stroke" />
                <polyline className="twist" points={line(str.points)} vectorEffect="non-scaling-stroke" />
              </g>
            ) : null
          )}
        </svg>
        {shownStrings.map((str) => {
          const legs = legsOf(str.points)
          const isOpen = openTag === str.key
          const end = str.points[str.points.length - 1]!
          const total = `${lengthText(legs.reduce((sum, leg) => sum + leg.distance, 0))}${legs.length === 1 ? ` at ${degrees(legs[0]!.bearing)}` : ''}`
          return (
            <div key={str.key}>
              {str.points.map((pt, i) => (
                <span
                  key={i}
                  className={`toc-pin string-pin${i === 0 && 'group' in str ? ` pin-${str.group}` : ''}`}
                  style={{ ...at(pt), transform: `scale(${1 / view.zoom})` }}
                  {...(str.by ? { title: str.by } : {})}
                  onClick={() => {
                    setOpenTag(isOpen ? undefined : str.key)
                    if (!str.draft) openMark(str.key)
                  }}
                />
              ))}
              {isOpen &&
                legs.length > 1 &&
                legs.map((leg, i) => (
                  <span key={i} className="toc-leg" style={{ ...at([(leg.from[0] + leg.to[0]) / 2, (leg.from[1] + leg.to[1]) / 2]), transformOrigin: '0 0', transform: `scale(${1 / view.zoom}) translate(-50%, -50%)` }}>
                    {lengthText(leg.distance)}
                  </span>
                ))}
              {legs.length > 0 && (
                <button
                  type="button"
                  className={`toc-ruler-tag${isOpen ? ' open' : ''}`}
                  style={{ ...at(end), transformOrigin: '-12px -10px', transform: `scale(${1 / view.zoom})`, ...(str.draft ? { opacity: 0.85, borderStyle: 'dashed' } : {}) }}
                  {...(str.by ? { title: str.by } : {})}
                  onClick={() => {
                    setOpenTag(isOpen ? undefined : str.key)
                    if (!str.draft) openMark(str.key)
                  }}
                >
                  {total}
                  {isOpen && (
                    <small>
                      {legs.length > 1 ? (
                        legs.map((leg, i) => (
                          <span key={i}>
                            Leg {i + 1}: {lengthText(leg.distance)} at {degrees(leg.bearing)}
                          </span>
                        ))
                      ) : (
                        <span>
                          from {wallGrid(legs[0]!.from)} to {wallGrid(legs[0]!.to)}
                        </span>
                      )}
                      {str.by && <span>{str.by}</span>}
                      {str.draft && <span>Not sent yet</span>}
                    </small>
                  )}
                </button>
              )}
            </div>
          )
        })}
        {lineTag && (
          <span className="toc-leg" style={{ ...at(lineTag.at), transformOrigin: '0 0', transform: `scale(${1 / view.zoom}) translate(-50%, -150%)` }}>
            {lineTag.text}
          </span>
        )}
        {pinAt && <span className="toc-pin ghost" style={{ ...at(pinAt), transform: `scale(${1 / view.zoom})` }} />}
        {/* The notes: paper hanging from a push pin, as on the in-app map. Notes at one grid share the pin and fan out. */}
        {notes
          .filter((n) => !n.area && !n.symbol)
          .map((n) => {
            const stack = stacks.get(`${n.map}:${n.grid}`) ?? [n]
            const fan = stack.length > 1 ? (stack.indexOf(n) - (stack.length - 1) / 2) * Math.min(26, 70 / (stack.length - 1)) : 0
            return (
              <PaperNote
                key={n.key}
                at={at(n.pos as MarkPoint)}
                zoom={view.zoom}
                size={noteSize}
                paper={n.paper}
                tilt={tiltOf(n.key) + fan}
                className={[n.old && 'old', n.key === open && 'selected', onMark && tool !== 'look' && 'in-the-way', isNew(n.key) && 'is-new'].filter(Boolean).join(' ')}
                title={`${n.title} · grid ${spacedGrid(n.grid)}${n.source === 'pinned' || n.source === 'toc' ? ` · pinned by ${n.who}` : ''}`}
                pin={n.source === 'pinned' ? (n.element ?? 'unsaid') : 'toc'}
                onClick={() => openMark(n.key)}
              >
                <span className="toc-note-text">{n.title}</span>
                <span className="toc-note-grid">
                  {spacedGrid(n.grid)}
                  {dayOfEntry(n, dayOne) && <span className="toc-note-day"> D{dayOfEntry(n, dayOne)!.day}</span>}
                </span>
                {n.stamp && <span className="toc-stamp">{n.stamp}</span>}
              </PaperNote>
            )
          })}
        {/* The symbols, each standing at its own point. */}
        {notes
          .filter((n) => n.symbol)
          .map((n) => (
            <SymbolMarker
              key={n.key}
              at={at(n.pos as MarkPoint)}
              zoom={view.zoom}
              size={symbolSize}
              symbol={n.symbol!}
              label={n.title}
              className={[n.old && 'old', n.key === open && 'selected', isNew(n.key) && 'is-new'].filter(Boolean).join(' ')}
              title={`${n.title} · grid ${spacedGrid(n.grid)} · placed by ${n.who}`}
              pin={n.source === 'pinned' ? (n.element ?? 'unsaid') : 'toc'}
              onClick={() => openMark(n.key)}
            />
          ))}
        {draftNotes
          .filter((n) => onWall(n.map) && n.symbol)
          .map((n, i) => (
            <SymbolMarker key={`dsym${i}`} at={at(shift(n.map, n.pos))} zoom={view.zoom} size={symbolSize} symbol={n.symbol!} label={n.title} className="draft" title={`${n.title} (not sent yet)`} />
          ))}
        {draftNotes
          .filter((n) => onWall(n.map) && !n.symbol)
          .map((n, i) => (
            <PaperNote key={`draft${i}`} at={at(shift(n.map, n.pos))} zoom={view.zoom} size={noteSize} paper={n.paper} tilt={tiltOf(`draft${i}${n.title}`)} className="draft" title={`${n.title} (not sent yet)`}>
              <span className="toc-note-text">{n.title}</span>
              <span className="toc-note-grid">{gridText(n.pos)}</span>
            </PaperNote>
          ))}
        {/* With a tool in hand, the notes on the map are not buttons: a tap on one places a pin there instead. */}
        {onMark && tool !== 'look' && <div style={{ position: 'absolute', inset: 0 }} />}
        </div>
        {prot && frameBox.w > 0 && (
          <Protractor
            state={prot}
            width={frameBox.w}
            height={frameBox.h}
            toPx={protPx}
            toMetres={protMetres}
            snap={protSnap}
            grabbable={!onMark || tool === 'look'}
            grid={gridLines(set ? setMaps.map((m) => ({ offset: tileOffset(m.worldName, tile) as MPoint, size: tile })) : [{ offset: [0, 0], size: W }])}
            onChange={setProt}
          />
        )}
        <div className="button-row" onPointerDown={(e) => e.stopPropagation()} style={{ position: 'absolute', top: 6, right: 6, margin: 0, gap: 4, zIndex: 9 }}>
          <button aria-label="Zoom in" onClick={() => zoomBy(1.6)} disabled={view.zoom >= MAX_ZOOM} style={{ minWidth: 36, padding: '4px 8px' }}>
            +
          </button>
          <button aria-label="Zoom out" onClick={() => zoomBy(1 / 1.6)} disabled={view.zoom <= 1} style={{ minWidth: 36, padding: '4px 8px' }}>
            −
          </button>
          {view.zoom > 1 && (
            <button className="secondary" onClick={() => setView({ zoom: 1, x: 0, y: 0 })} style={{ padding: '4px 8px' }}>
              Reset
            </button>
          )}
        </div>
      </div>
      {logShown && (
        <MapLog
          entries={entries}
          dayOne={dayOne}
          counts={counts}
          isNew={isNew}
          open={open}
          onOpen={(key) => {
            openMark(key)
            const e = allEntries.find((x) => x.key === key)
            if (e) showOnMap(e)
          }}
          total={allEntries.filter((e) => onWall(e.map)).length}
          newCount={newCount}
          onAllSeen={() => {
            const all = seenNow()
            writeSeen(board, all)
            setSeen(all)
          }}
        />
      )}
      </div>
      {onMark && tool === 'pin' && pinAt && (
        <div className="result">
          <label className="field">
            Note
            <input value={pinText.title} maxLength={MARK_LIMITS.title} onChange={(e) => setPinText({ ...pinText, title: e.target.value })} />
          </label>
          <label className="field">
            Detail
            <textarea value={pinText.body} maxLength={MARK_LIMITS.body} rows={3} onChange={(e) => setPinText({ ...pinText, body: e.target.value })} />
          </label>
          <div className="button-row">
            {MARK_PAPERS.map((p) => (
              <button key={p} title={p} aria-label={`${p} paper`} onClick={() => setPinText({ ...pinText, paper: p })} style={{ background: PAPER_COLOURS[p], color: '#1d1d1b', outline: pinText.paper === p ? '2px solid #1d1d1b' : 'none' }}>
                {p}
              </button>
            ))}
          </div>
          <div className="button-row">
            <button onClick={keepNote}>Keep Note</button>
            <button className="secondary" onClick={() => setPinAt(undefined)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {onMark && tool === 'string' && (
        <div className="button-row">
          <span>
            {pins.length} {pins.length === 1 ? 'pin' : 'pins'}
            {pins.length > 1 ? `, ${lengthText(markLength(pins))}` : ''}
          </span>
          <button className="secondary" onClick={newString} disabled={pins.length < 2}>
            New String
          </button>
          <button className="secondary" onClick={() => setPins((now) => now.slice(0, -1))} disabled={pins.length === 0}>
            Undo Last Pin
          </button>
        </div>
      )}
      {onMark && waiting && (
        <div className="button-row">
          <span className="muted">Not sent yet: {waiting}.</span>
          <button onClick={() => void submit()} disabled={sending}>
            {sending ? 'Sending…' : 'Submit Work'}
          </button>
          <button className="secondary" onClick={discard} disabled={sending}>
            Discard
          </button>
        </div>
      )}
      {markMessage && <p className={markMessage.ok ? 'ok' : 'issues error'}>{markMessage.ok ? '✓' : '✗'} {markMessage.text}</p>}
    </section>
  )
}

// The man a lead is about (a campaign character): his file photo when there is one, his name and role. Shared by
// the board, the S-3 Shop and the Briefing screen; it takes only what the board carries.
export function LeadMan({ who }: { who?: { name: string; role: string; caption: string; image?: string } }) {
  if (!who) return null
  return (
    <figure className="lead-man">
      {who.image && <img src={who.image} alt={`Photograph of ${who.name}`} />}
      <figcaption>
        <strong>{who.name}</strong>
        {who.role && <span>{who.role}</span>}
        {who.image && <em>{who.caption}</em>}
      </figcaption>
    </figure>
  )
}

// The order's photographs: a file photo of each man the team is sent for, with his name, role and where the photo
// came from. Shared by the S-3 Shop (screens/Brief.tsx) and the board; it takes only what the board carries.
export function OrderPhotos({ photos }: { photos: { name: string; role: string; caption: string; image: string }[] }) {
  if (photos.length === 0) return null
  return (
    <section className="order-photos">
      <h3>Photographs</h3>
      <div className="order-photos-row">
        {photos.map((p, i) => (
          <figure key={i}>
            <img src={p.image} alt={`Photograph of ${p.name}`} />
            <figcaption>
              <strong>{p.name}</strong>
              {p.role && <span>{p.role}</span>}
              <em>{p.caption}</em>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  )
}

// `me` is the signed-in player's name: the detail of a mark and a reply may be changed by whoever wrote it.
export function BoardView({ board: published, onMark, live, me }: { board: TeamBoard; onMark?: SendMark; live?: LiveMark[]; me?: string }) {
  const board = live ? withLive(published, live) : published
  return (
    <>
      <section className="panel">
        <h1>
          {board.team.patch && <img className="team-patch" src={board.team.patch} alt="" width={48} height={48} />}
          {board.team.name}: {board.campaign.name}
        </h1>
        <p className="muted">
          Board as of {boardTime(board.publishedAt)}. It does not change until the Game Master publishes again{live !== undefined ? ', save the marks players put on the map, which show at once' : ''}. Game time {board.gameTimeText}.
        </p>
      </section>

      {board.objective && (
        <section className="panel">
          <h2>Objective</h2>
          <p className="muted">What the campaign works toward, as higher gives it to the unit.</p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{board.objective}</p>
        </section>
      )}

      <BoardMap board={board} liveOn={live !== undefined} {...(onMark ? { onMark } : {})} {...(me ? { me } : {})} />


      {/* Where the board opens when its address ends #order (the "Read the Order" link in Discord, src/web/main.tsx). */}
      {board.order && <div id="order" />}
      {board.order?.fragos?.map((f) => (
        <section key={f.day} className="panel">
          <p className="muted">Sent to the team in the field for day {f.day}. The order still stands where this does not change it.</p>
          <h2>{f.title}</h2>
          {f.sections.map((s, i) => (
            <div key={i}>
              <h3>{s.heading}</h3>
              <p style={{ whiteSpace: 'pre-wrap' }}>{s.body}</p>
            </div>
          ))}
        </section>
      ))}

      {board.order && (
        <section className="panel">
          <h2>{board.order.title}</h2>
          {board.order.sections.map((s, i) => (
            <div key={i}>
              <h3>{s.heading}</h3>
              <p style={{ whiteSpace: 'pre-wrap' }}>{s.body}</p>
            </div>
          ))}
          <OrderPhotos photos={board.order.photos ?? []} />
        </section>
      )}

      <section className="panel">
        <h2>Leads and Taskings</h2>
        {board.items.length === 0 ? (
          <p className="muted">None.</p>
        ) : (
          board.items.map((item) => (
            <div key={item.id} className="result" style={{ opacity: item.active ? 1 : 0.7 }}>
              <h3>
                {item.callOut ? 'Call-out, ' : ''}
                {item.type}: {item.target}
              </h3>
              {item.about && <p>{item.about.charAt(0).toUpperCase() + item.about.slice(1)}</p>}
              <LeadMan who={item.who} />
              <p className="muted">
                {item.status}
                {item.grid ? `, ${gridWords(item.grid)}` : ''}
                {item.expiresCycle !== undefined ? `, good until cycle ${item.expiresCycle}` : ''}
              </p>
              <p style={{ whiteSpace: 'pre-wrap' }}>{item.summary}</p>
              {item.intel && item.intel.length > 0 && (
                <div className="muted">
                  Intel behind it:
                  <ul>
                    {item.intel.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}
              {item.response && <p className="muted">{item.response}</p>}
            </div>
          ))
        )}
      </section>

      <section className="panel">
        <h2>Intelligence</h2>
        {board.reports.length === 0 && board.spotReports.length === 0 && <p className="muted">None.</p>}
        {board.reports.map((r) => (
          <div key={`r${r.id}`} className="result">
            <h3>{r.subject}</h3>
            <p className="muted">
              {r.source}, graded {r.grade}, cycle {r.cycle}
              {r.grid ? `, ${gridWords(r.grid)}` : ''}
            </p>
            <p style={{ whiteSpace: 'pre-wrap' }}>{r.body}</p>
          </div>
        ))}
        {board.spotReports.length > 0 && (
          <>
            <h3>Spot reports held</h3>
            <ul>
              {board.spotReports.map((s) => (
                <li key={`s${s.id}`} style={{ opacity: s.old ? 0.6 : 1 }}>
                  {s.belief} ({s.status}
                  {s.grade ? `, ${s.grade}` : ''}
                  {s.grid ? `, grid ${s.grid}` : ''})
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {board.afterAction && (
        <section className="panel">
          <h2>
            {board.team.patch && <img className="team-patch" src={board.team.patch} alt="" width={40} height={40} />}
            After action report: {board.afterAction.title}
          </h2>
          <p className="muted">
            {board.afterAction.days} {board.afterAction.days === 1 ? 'day' : 'days'}. Went: {board.afterAction.party.map((p) => `${p.name} (${p.status})`).join(', ') || 'not recorded'}.
            {(board.afterAction.support ?? []).length > 0 && <> In support: {board.afterAction.support.map((p) => `${p.name}${p.role ? `, ${p.role}` : ''} (${p.status})`).join('; ')}.</>}
          </p>
          <ul>
            {board.afterAction.report.tasks.map((t, i) => (
              <li key={i}>
                {t.name || t.task}: {t.outcomeText}
                {t.details.length > 0 && <ul>{t.details.map((d, j) => <li key={j}>{d}</li>)}</ul>}
              </li>
            ))}
            {[...(board.afterAction.report.prisoners ?? []), ...(board.afterAction.report.air ?? []), ...(board.afterAction.report.planted ?? []), ...(board.afterAction.report.remainsHome ?? []), ...(board.afterAction.report.recon ?? []), ...(board.afterAction.report.feints ?? [])].map((line, i) => (
              <li key={`x${i}`}>{line}</li>
            ))}
          </ul>
        </section>
      )}

      {board.debrief && (
        <section className="panel">
          <h2>Debrief: {board.debrief.title}</h2>
          <p className="muted">The questions for when you are back.</p>
          <ol>
            {board.debrief.questions.map((q) => (
              <li key={q.id}>{q.question}</li>
            ))}
          </ol>
        </section>
      )}

      <section className="panel">
        <h2>Unit Journal</h2>
        {board.journal.background && (
          <div className="result">
            <h3>{board.journal.background.title}</h3>
            <p style={{ whiteSpace: 'pre-wrap' }}>{board.journal.background.text}</p>
          </div>
        )}
        {board.journal.entries.map((e, i) => (
          <div key={i} className="result">
            <h3>{e.title}</h3>
            <p style={{ whiteSpace: 'pre-wrap' }}>{e.text}</p>
          </div>
        ))}
        {!board.journal.background && board.journal.entries.length === 0 && <p className="muted">Nothing written yet.</p>}
      </section>
      <section className="panel" id="people">
        <h2>Roster</h2>
        <RosterTable team={board.team.name} roster={board.roster} {...(board.personnel ? { pages: board.personnel } : {})} {...(board.wall ? { wall: board.wall } : {})} />
      </section>
    </>
  )
}
