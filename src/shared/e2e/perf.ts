// Server performance in a test run (docs/E2E_TESTS.md, "Performance"): read from the RPT, tied to the system the
// run was visiting at the time, and ranked, to find the RW_2 systems that load the server most when they spawn and
// while they run. Two sources, both in the RPT:
// - RW_2's Performance Monitor module (placed in RW_Test), which logs "RW Perf: ..." lines every minute by default:
//   the server's FPS and lowest FPS since the last line, AI, groups, vehicles and active scripts;
// - "RWT PERF <phase> <id> <type> : key=value ..." lines, asked of RW_2's runner (docs/RW2_PERF_REQUEST.md):
//   samples before, during and after each visit and contact, so each one's cost can be read on its own.
// With only the module's lines, a sample falls in a visit now and then, so the figures are rough and the report
// says so. It is test tooling: nothing here is used by the app itself.

export interface PerfSample {
  // Seconds from the first timed line of the run (the RPT's clock, midnight allowed for).
  t: number
  source: 'module' | 'runner'
  // runner: baseline, before, sample, after, contact, settle, end. module: monitor.
  phase: string
  id?: string
  fps?: number
  // The lowest FPS since the previous sample.
  fpsMin?: number
  ai?: number
  groups?: number
  vehicles?: number
  dead?: number
  scripts?: number
  objects?: number
  players?: number
  // Units, groups and vehicles owned by the instruction being visited (runner only).
  own?: [units: number, groups: number, vehicles: number]
  // The module's count of each RW system's groups, units and vehicles.
  systems?: Record<string, [groups: number, units: number, vehicles: number]>
}

export interface PerfWindow {
  // An instruction id, or the grid of a contact.
  id: string
  type: string
  kind: 'visit' | 'contact'
  start: number
  end: number
}

export interface PerfTimeline {
  samples: PerfSample[]
  windows: PerfWindow[]
  // When the tour began (the first visit) and when the run ended.
  tourStart?: number
  done?: number
}

const CLOCK = /^\s*(\d{1,2}):(\d{2}):(\d{2})\s+(.*)$/

const num = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

// Reads the timeline from one run's RPT lines (already cut to the run, as rptSlice does on a server).
export function parsePerf(rpt: string): PerfTimeline {
  const samples: PerfSample[] = []
  const windows: PerfWindow[] = []
  let first: number | undefined
  let last = -1
  let days = 0
  let tourStart: number | undefined

  let done: number | undefined
  let open: PerfWindow | undefined
  const close = (t: number) => {
    if (open) {
      open.end = t
      windows.push(open)
      open = undefined
    }
  }
  for (const raw of rpt.split(/\r?\n/)) {
    const m = raw.match(CLOCK)
    if (!m) continue
    let clock = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
    // The RPT's clock is the time of day; a run over midnight starts again at 0.
    if (last >= 0 && clock + days * 86400 < last - 43200) days++
    clock += days * 86400
    last = clock
    if (first === undefined) first = clock
    const t = clock - first
    const text = m[4]!.trim().replace(/^"(.*)"$/, '$1')
    let x: RegExpMatchArray | null
    if ((x = text.match(/^RWT IMPORT BEGIN (\S+) (\S+)/))) {
      close(t)
      tourStart ??= t
      open = { id: x[1]!, type: x[2]!, kind: 'visit', start: t, end: t }
    } else if (/^RWT IMPORT summary:/.test(text) || /^RWT EXPORT begin/.test(text)) {
      close(t)
    } else if ((x = text.match(/^RWT DIRECTIVE (?:OK|FAIL) contact (\S+)/i))) {
      // Logged once the contact's wait is over. It began at the runner's "before" sample for it, or else about 30 s
      // earlier (the move and the 25 s wait), and never before the previous contact ended.
      const grid = x[1]!
      const marked = [...samples].reverse().find((s) => s.source === 'runner' && s.phase === 'before' && s.id === grid)
      const previous = windows.filter((w) => w.kind === 'contact').at(-1)?.end ?? 0
      const start = Math.max(marked?.t ?? t - 30, previous)
      close(Math.max(start, open?.start ?? start))
      windows.push({ id: grid, type: 'contact', kind: 'contact', start, end: t })
    } else if (/^RWT DIRECTIVE (?:OK|FAIL) /.test(text)) {
      // destroy, kill and complete run at the end of their visit, inside its window.
    } else if (/^RWT AUTO done\b/.test(text)) {
      close(t)
      done = t
    } else if ((x = text.match(/^RWT PERF (\S+) (\S+) (\S+) : ?(.*)$/))) {
      samples.push(runnerSample(t, x[1]!, x[2]!, x[4]!))
    } else if ((x = text.match(/^RW Perf: (?:Server|Host) (.*)$/))) {
      samples.push(moduleSample(t, x[1]!))
    } else if ((x = text.match(/^RW Perf: systems \(groups\/units\/vehicles\) (.*)$/))) {
      const s = samples.at(-1)
      if (s && s.source === 'module') s.systems = moduleSystems(x[1]!)
    }
  }
  if (open) close(done ?? last - (first ?? 0))
  return { samples, windows, tourStart, done }
}

// "fps 49 min 31 ai 20 groups 5 scripts 7 | players 1 ai 20 groups 6 (W/E/I/C 1/5/0/0) dynsim 5 | vehicles 1 dead 0 | ..."
// The first part is the server's own (its FPS, its local AI and scripts); the second the whole mission's.
function moduleSample(t: number, text: string): PerfSample {
  const [own = '', world = '', things = ''] = text.split('|')
  const pick = (part: string, key: string) => num(part.match(new RegExp(`\\b${key} (-?\\d+(?:\\.\\d+)?)`))?.[1])
  return {
    t,
    source: 'module',
    phase: 'monitor',
    fps: pick(own, 'fps'),
    fpsMin: pick(own, 'min'),
    scripts: pick(own, 'scripts'),
    players: pick(world, 'players'),
    ai: pick(world, 'ai') ?? pick(own, 'ai'),
    groups: pick(world, 'groups') ?? pick(own, 'groups'),
    vehicles: pick(things, 'vehicles'),
    dead: pick(things, 'dead')
  }
}

function moduleSystems(text: string): Record<string, [number, number, number]> {
  const out: Record<string, [number, number, number]> = {}
  for (const part of text.split(',')) {
    const m = part.trim().match(/^(.+?) (\d+)\/(\d+)\/(\d+)$/)
    if (m) out[m[1]!] = [Number(m[2]), Number(m[3]), Number(m[4])]
  }
  return out
}

// key=value pairs, in any order; keys the app does not know are ignored, so RW_2 can add more.
function runnerSample(t: number, phase: string, id: string, text: string): PerfSample {
  const kv = new Map<string, string>()
  for (const m of text.matchAll(/(\w+)=(\S+)/g)) kv.set(m[1]!, m[2]!)
  const own = kv.get('own')?.split('/').map(Number)
  return {
    t,
    source: 'runner',
    phase: phase.toLowerCase(),
    ...(id !== '-' ? { id } : {}),
    fps: num(kv.get('fps')),
    fpsMin: num(kv.get('fpsMin')),
    ai: num(kv.get('ai')),
    groups: num(kv.get('groups')),
    vehicles: num(kv.get('vehicles')),
    dead: num(kv.get('dead')),
    scripts: num(kv.get('scripts')),
    objects: num(kv.get('objects')),
    players: num(kv.get('players')),
    ...(own && own.length === 3 && own.every(Number.isFinite) ? { own: own as [number, number, number] } : {})
  }
}

// ---- What each visit and contact cost

export interface PerfRow {
  id: string
  type: string
  kind: 'visit' | 'contact'
  seconds: number
  samples: number
  // The server's FPS when it began, the lowest seen while it ran, and the average while it ran.
  fpsBefore?: number
  fpsMin?: number
  fpsAvg?: number
  // Added between the sample before and the sample after.
  addedAi?: number
  addedGroups?: number
  addedVehicles?: number
  addedObjects?: number
  addedScripts?: number
  own?: [number, number, number]
  // A contact: the instruction it was there to set off (the one at its grid).
  for?: { id: string; type: string }
  // runner: read from samples taken for this window; rough: from the module's minute samples near it; none: no sample.
  measure: 'runner' | 'rough' | 'none'
}

export interface PerfLimits {
  // Below this average FPS a window is a warning, below `fail` a failure; a lowest FPS below `fail` is a warning.
  warn: number
  fail: number
}
export const PERF_LIMITS: PerfLimits = { warn: 30, fail: 20 }

export interface PerfAnalysis {
  source: 'runner' | 'module' | 'none'
  baseline?: { fps?: number; ai?: number; groups?: number; samples: number }
  rows: PerfRow[]
  // The whole run, and the time after the last contact with everything spawned.
  run: { fpsAvg?: number; fpsMin?: number; peakAi?: number; peakGroups?: number; peakVehicles?: number; samples: number }
  settle?: { fpsAvg?: number; fpsMin?: number; samples: number }
  // The module's peak count for each RW system over the run.
  systemPeaks: Record<string, [number, number, number]>
}

const avg = (xs: (number | undefined)[]) => {
  const ok = xs.filter((x): x is number => x !== undefined)
  return ok.length ? Math.round((ok.reduce((a, b) => a + b, 0) / ok.length) * 10) / 10 : undefined
}
const min = (xs: (number | undefined)[]) => {
  const ok = xs.filter((x): x is number => x !== undefined)
  return ok.length ? Math.min(...ok) : undefined
}
const max = (xs: (number | undefined)[]) => {
  const ok = xs.filter((x): x is number => x !== undefined)
  return ok.length ? Math.max(...ok) : undefined
}
const diff = (a: number | undefined, b: number | undefined) => (a !== undefined && b !== undefined ? a - b : undefined)

// `contactFor` names the instruction each contact's grid was there to set off, for the report.
export function analysePerf(timeline: PerfTimeline, contactFor: Record<string, { id: string; type: string }> = {}): PerfAnalysis {
  const runner = timeline.samples.filter((s) => s.source === 'runner')
  const source = runner.length ? 'runner' : timeline.samples.length ? 'module' : 'none'
  const samples = runner.length ? runner : timeline.samples
  const tourStart = timeline.tourStart ?? Infinity
  const baseSamples = samples.filter((s) => (s.phase === 'baseline' || (source === 'module' && s.t < tourStart)) && s.phase !== 'before')
  const baseline = baseSamples.length ? { fps: avg(baseSamples.map((s) => s.fps)), ai: max(baseSamples.map((s) => s.ai)), groups: max(baseSamples.map((s) => s.groups)), samples: baseSamples.length } : undefined

  const rows = timeline.windows.map((w): PerfRow => ({ ...measure(w), ...(w.kind === 'contact' && contactFor[w.id] ? { for: contactFor[w.id] } : {}) }))
  function measure(w: PerfWindow): PerfRow {
    const seconds = w.end - w.start
    if (source === 'runner') {
      const mine = samples.filter((s) => s.id === w.id || (w.kind === 'contact' && s.phase === 'contact' && s.t >= w.start && s.t <= w.end + 1))
      const before = mine.find((s) => s.phase === 'before') ?? [...samples].reverse().find((s) => s.t <= w.start)
      const after = [...mine].reverse().find((s) => s.phase === 'after') ?? mine.at(-1)
      const during = mine.filter((s) => s.phase !== 'before')
      return {
        id: w.id,
        type: w.type,
        kind: w.kind,
        seconds,
        samples: during.length,
        fpsBefore: before?.fps,
        fpsMin: min(during.flatMap((s) => [s.fpsMin, s.fps])),
        fpsAvg: avg(during.map((s) => s.fps)),
        addedAi: diff(after?.ai, before?.ai),
        addedGroups: diff(after?.groups, before?.groups),
        addedVehicles: diff(after?.vehicles, before?.vehicles),
        addedObjects: diff(after?.objects, before?.objects),
        addedScripts: diff(after?.scripts, before?.scripts),
        ...(after?.own ? { own: after.own } : {}),
        measure: during.length ? 'runner' : 'none'
      }
    }
    // The module's minute samples: those inside the window (each one's lowest FPS covers the minute before it), against
    // the last sample before the window. A sample just after a visit falls in the next one, so it is not borrowed.
    const during = samples.filter((s) => s.t >= w.start && s.t <= w.end)
    const before = [...samples].reverse().find((s) => s.t < w.start)
    const after = during.at(-1)
    return {
      id: w.id,
      type: w.type,
      kind: w.kind,
      seconds,
      samples: during.length,
      fpsBefore: before?.fps,
      fpsMin: min(during.flatMap((s) => [s.fpsMin, s.fps])),
      fpsAvg: avg(during.map((s) => s.fps)),
      addedAi: diff(after?.ai, before?.ai),
      addedGroups: diff(after?.groups, before?.groups),
      addedVehicles: diff(after?.vehicles, before?.vehicles),
      addedScripts: diff(after?.scripts, before?.scripts),
      measure: during.length ? 'rough' : 'none'
    }
  }

  const lastWindow = timeline.windows.at(-1)?.end ?? Infinity
  const settleSamples = samples.filter((s) => s.phase === 'settle' || (source === 'module' && s.t > lastWindow))
  const systemPeaks: Record<string, [number, number, number]> = {}
  for (const s of timeline.samples)
    for (const [name, c] of Object.entries(s.systems ?? {})) {
      const p = systemPeaks[name] ?? [0, 0, 0]
      systemPeaks[name] = [Math.max(p[0], c[0]), Math.max(p[1], c[1]), Math.max(p[2], c[2])]
    }
  return {
    source,
    ...(baseline ? { baseline } : {}),
    rows,
    run: {
      fpsAvg: avg(samples.map((s) => s.fps)),
      fpsMin: min(samples.flatMap((s) => [s.fpsMin, s.fps])),
      peakAi: max(samples.map((s) => s.ai)),
      peakGroups: max(samples.map((s) => s.groups)),
      peakVehicles: max(samples.map((s) => s.vehicles)),
      samples: samples.length
    },
    ...(settleSamples.length ? { settle: { fpsAvg: avg(settleSamples.map((s) => s.fps)), fpsMin: min(settleSamples.flatMap((s) => [s.fpsMin, s.fps])), samples: settleSamples.length } } : {}),
    systemPeaks
  }
}

// How bad a window was: its FPS drop from where it began (or the baseline), then the units it added.
export function rankRows(rows: PerfRow[], baselineFps?: number): PerfRow[] {
  const drop = (r: PerfRow) => {
    const from = r.fpsBefore ?? baselineFps
    return from !== undefined && r.fpsMin !== undefined ? from - r.fpsMin : -1
  }
  return rows.filter((r) => r.measure !== 'none').sort((a, b) => drop(b) - drop(a) || (b.addedAi ?? 0) - (a.addedAi ?? 0) || (b.addedVehicles ?? 0) - (a.addedVehicles ?? 0))
}

export type PerfLevel = 'pass' | 'warn' | 'fail' | 'info'

export function judgeRow(r: PerfRow, limits: PerfLimits = PERF_LIMITS): PerfLevel {
  if (r.measure === 'none') return 'info'
  if (r.fpsAvg !== undefined && r.fpsAvg < limits.fail) return 'fail'
  if ((r.fpsAvg !== undefined && r.fpsAvg < limits.warn) || (r.fpsMin !== undefined && r.fpsMin < limits.fail)) return 'warn'
  return 'pass'
}

// Rows of the same system (several copies) added up: how a system does on the whole.
export interface PerfBySystem {
  type: string
  windows: number
  worstDrop?: number
  fpsMin?: number
  addedAi: number
  addedVehicles: number
  addedGroups: number
}

export function bySystem(rows: PerfRow[], baselineFps?: number): PerfBySystem[] {
  const out = new Map<string, PerfBySystem>()
  for (const r of rows) {
    if (r.measure === 'none') continue
    const key = r.kind === 'contact' ? (r.for ? `${r.for.type}, set off by contact` : `contact at ${r.id}`) : r.type
    const s = out.get(key) ?? { type: key, windows: 0, addedAi: 0, addedVehicles: 0, addedGroups: 0 }
    const from = r.fpsBefore ?? baselineFps
    const drop = from !== undefined && r.fpsMin !== undefined ? from - r.fpsMin : undefined
    s.windows++
    s.worstDrop = max([s.worstDrop, drop])
    s.fpsMin = min([s.fpsMin, r.fpsMin])
    s.addedAi += Math.max(0, r.addedAi ?? 0)
    s.addedVehicles += Math.max(0, r.addedVehicles ?? 0)
    s.addedGroups += Math.max(0, r.addedGroups ?? 0)
    out.set(key, s)
  }
  return [...out.values()].sort((a, b) => (b.worstDrop ?? -1) - (a.worstDrop ?? -1) || b.addedAi - a.addedAi)
}

export const perfRowName = (row: PerfRow): string => (row.kind === 'contact' ? `contact at ${row.id}${row.for ? `, setting off ${row.for.id} (${row.for.type})` : ''}` : `${row.id} (${row.type})`)

const cell = (v: number | undefined) => (v === undefined ? '-' : String(v))
const signed = (v: number | undefined) => (v === undefined ? '-' : v > 0 ? `+${v}` : String(v))

// The report's performance section, in markdown.
export function perfMarkdown(a: PerfAnalysis, title = 'Server performance', limits: PerfLimits = PERF_LIMITS): string[] {
  const lines = [`## ${title}`, '']
  if (a.source === 'none') {
    lines.push('No performance lines in the RPT: the Performance Monitor module was not running and the runner logged no `RWT PERF` lines.', '')
    return lines
  }
  lines.push(
    a.source === 'runner'
      ? 'Measured by the runner before, during and after each visit and contact (`RWT PERF`).'
      : "**Rough:** read from the Performance Monitor module's lines, about one a minute, so a visit of 25 s has a sample in or just after it only now and then. A dash means no sample. For figures per system, the runner's `RWT PERF` lines are needed (docs/RW2_PERF_REQUEST.md).",
    ''
  )
  const r = a.run
  lines.push(`- Whole run: FPS average ${cell(r.fpsAvg)}, lowest ${cell(r.fpsMin)}; at most ${cell(r.peakAi)} AI, ${cell(r.peakGroups)} groups, ${cell(r.peakVehicles)} vehicles (${r.samples} samples).`)
  if (a.baseline) lines.push(`- Before the tour (baseline): FPS ${cell(a.baseline.fps)}, ${cell(a.baseline.ai)} AI, ${cell(a.baseline.groups)} groups (${a.baseline.samples} samples).`)
  if (a.settle) lines.push(`- After the last visit and contact, with everything spawned: FPS average ${cell(a.settle.fpsAvg)}, lowest ${cell(a.settle.fpsMin)} (${a.settle.samples} samples).`)
  lines.push(`- Limits: average FPS under ${limits.warn} is a warning and under ${limits.fail} a failure; a lowest FPS under ${limits.fail} is a warning. A dedicated server runs at most about 50 FPS.`, '')

  const ranked = rankRows(a.rows, a.baseline?.fps)
  const systems = bySystem(a.rows, a.baseline?.fps)
  if (systems.length) {
    lines.push('### Heaviest systems first', '', '| System | Windows | Worst FPS drop | Lowest FPS | AI added | Vehicles added | Groups added |', '|---|---|---|---|---|---|---|')
    for (const s of systems) lines.push(`| ${s.type} | ${s.windows} | ${cell(s.worstDrop)} | ${cell(s.fpsMin)} | ${s.addedAi} | ${s.addedVehicles} | ${s.addedGroups} |`)
    lines.push('')
  }
  lines.push('### Each visit and contact, in order', '', '| | What | Seconds | Samples | FPS before | Lowest | Average | AI | Groups | Vehicles | Objects | Scripts | Its own units/groups/vehicles |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const row of a.rows) {
    const level = judgeRow(row, limits)
    lines.push(
      `| ${level === 'pass' ? '' : `**${level.toUpperCase()}**`} | ${perfRowName(row)} | ${row.seconds} | ${row.samples} | ${cell(row.fpsBefore)} | ${cell(row.fpsMin)} | ${cell(row.fpsAvg)} | ${signed(row.addedAi)} | ${signed(row.addedGroups)} | ${signed(row.addedVehicles)} | ${signed(row.addedObjects)} | ${signed(row.addedScripts)} | ${row.own ? row.own.join('/') : '-'} |`
    )
  }
  lines.push('')
  if (Object.keys(a.systemPeaks).length) {
    lines.push("Peak count of each system the Performance Monitor names (groups / units / vehicles): " + Object.entries(a.systemPeaks).map(([k, v]) => `${k} ${v.join('/')}`).join(', ') + '.', '')
  }
  if (ranked.length === 0) lines.push('No visit or contact had a sample to judge.', '')
  return lines
}
