import { writeSqf, type SqfValue } from '../sqf/codec'
import { readImport } from '../rw2/importDocument'
import { isObjective } from '../rules'

// The end-to-end test harness shared with RW_2 (docs/E2E_TESTS.md). RW_2's runner (tools/test-run.ps1 -Mode import)
// plays an rw_import.txt in Arma with nobody at the keyboard and logs what happened to the RPT as "RWT ..." lines;
// the contract is RW_2's tools/TEST_HARNESS.md. This file reads those lines, rebuilds the export from them, writes
// the scripted outcomes ("directives") the run applies, and stands in for the game when Arma is not used.
// It is test tooling: nothing here is used by the app itself.

export type InstructionStatus = 'PASS' | 'WARN' | 'ERROR' | 'SKIP'

export interface InstructionOutcome {
  id: string
  type: string
  status: InstructionStatus
  detail: string
  warnings: string[]
}

export interface DirectiveOutcome {
  verb: string
  target: string
  ok: boolean
  // RW_2's runner marks a directive WARN when it worked but something it set up did not last (`emplacecheck`: a
  // munition gone before the export). A WARN is not ok.
  warn?: boolean
  detail: string
}

// What one run's RPT says, read from its RWT lines (the source of truth) and the script errors in it.
export interface RptRun {
  started: boolean
  done: boolean
  loaded?: { campaignId: string; cycle: number; count: number }
  // Errors about the whole file (id _import), e.g. a wrong Campaign ID or text the game could not parse.
  importErrors: string[]
  instructions: InstructionOutcome[]
  directives: DirectiveOutcome[]
  // Warnings raised outside any visit that name no instruction.
  globalWarnings: string[]
  summary?: string
  export?: string
  exportProblems: string[]
  scriptErrors: number
  // Script error lines, for the report (the first few).
  scriptErrorLines: string[]
  // Script errors matching KNOWN_ERRORS, by label, one per occurrence; not counted in scriptErrors.
  knownErrors: string[]
  // On a dedicated server: the connected player the run used ("<name> (<group>)"), from RWT IMPORT TESTPLAYER.
  testPlayer?: string
}

// results.json in the runner's run folder (TEST_HARNESS.md section 5).
export interface HarnessResults {
  runId: string
  exitCode: number
  outcome: string
  campaignId?: string
  cycle?: number
  loaded: boolean
  instructions: { id: string; type: string; status: InstructionStatus; warnings: string[] }[]
  globalWarnings?: string[]
  directives: { verb: string; id: string; ok: boolean; detail: string }[]
  scriptErrors: number
  exportChars?: number
  exportOk?: boolean
  rptPath?: string
  startedAt?: string
  durationSec?: number
}

// RW_2 warnings the runner expects, each with why. An instruction whose warnings are all on this list is reported as a
// warning, not a failure; any other warning still fails the run.
export const EXPECTED_WARNINGS: { pattern: RegExp; why: string }[] = [
  {
    // The planner may name a camp in place of one of the library's stash cards, and the app keeps the line.
    pattern: /stash stage \d+ has no composition, so nothing marks it/,
    why: "the planner chose no stash composition from the library, so RW_2 has nothing to mark the stash with (by design)",
  },
]

// Splits an instruction's warnings into those the runner expects and the rest.
export function sortWarnings(warnings: string[]): { expected: string[]; other: string[] } {
  const expected = warnings.filter((w) => EXPECTED_WARNINGS.some((e) => e.pattern.test(w)))
  return { expected, other: warnings.filter((w) => !expected.includes(w)) }
}

export const EXIT_CODES: Record<number, string> = {
  0: 'finished clean',
  1: 'finished with warnings or errors',
  2: 'the mission did not start',
  3: 'Arma exited early or the run timed out',
  4: 'runner setup error'
}

// The text of an RPT line from "RWT" on. diag_log text lines start with a time stamp.
function rwtPart(line: string): string | undefined {
  const at = line.indexOf('RWT ')
  return at < 0 ? undefined : line.slice(at)
}

// Script errors the user has chosen to live with: counted apart and reported, not failed.
export const KNOWN_ERRORS: { label: string; test: (block: string) => boolean }[] = [
  {
    // ACRE's filterUnitLoadout builds its default from acre_player, which a dedicated server lacks, even when RW_2
    // passes the loadout; the call still returns the right loadout. The user chose to leave it (November 2026).
    label: "ACRE filterUnitLoadout reads acre_player on a dedicated server (known, harmless; left by the user's choice)",
    test: (block) => /fnc_filterUnitLoadout\.sqf/.test(block) && /acre_player/.test(block)
  }
]

export function parseRpt(rpt: string): RptRun {
  const run: RptRun = { started: false, done: false, importErrors: [], instructions: [], directives: [], globalWarnings: [], exportProblems: [], scriptErrors: 0, scriptErrorLines: [], knownErrors: [] }
  let exportHead: { lines: number; chars: number } | undefined
  let exportEnd: number | undefined
  const parts = new Map<number, Map<number, string>>()

  const all = rpt.split(/\r?\n/)
  for (const [n, raw] of all.entries()) {
    if (raw.includes('Error in expression')) {
      // An error is reported over the next few lines (the expression, its position, the message, the file).
      // An error is up to 8 lines, and never runs into the next error.
      const next = all.slice(n + 1, n + 8).findIndex((l) => l.includes('Error in expression'))
      const block = all.slice(n, next < 0 ? n + 8 : n + 1 + next).join('\n')
      const known = KNOWN_ERRORS.find((k) => k.test(block))
      if (known) {
        run.knownErrors.push(known.label)
        continue
      }
      run.scriptErrors++
      if (run.scriptErrorLines.length < 10) run.scriptErrorLines.push(raw.trim())
    }
    const line = rwtPart(raw)
    if (line === undefined) continue
    let m: RegExpMatchArray | null
    if (/^RWT AUTO start\b/.test(line)) run.started = true
    else if (/^RWT AUTO done\b/.test(line)) run.done = true
    else if ((m = line.match(/^RWT IMPORT LOADED (\S+) (-?\d+) (\d+) instructions/))) run.loaded = { campaignId: m[1]!, cycle: Number(m[2]), count: Number(m[3]) }
    else if ((m = line.match(/^RWT IMPORT (PASS|WARN|SKIP|ERROR) (\S+) (\S+) : ?(.*)$/))) {
      const [, status, id, type, detail] = m as unknown as [string, InstructionStatus, string, string, string]
      if (id === '_import') {
        run.importErrors.push(detail)
        continue
      }
      const warnings = status === 'WARN' ? detail.split(' || ').map((w) => w.trim()).filter(Boolean) : []
      run.instructions.push({ id, type, status, detail, warnings })
    } else if ((m = line.match(/^RWT DIRECTIVE (OK|WARN|FAIL) (\S+) (\S+) : ?(.*)$/))) run.directives.push({ verb: m[2]!, target: m[3]!, ok: m[1] === 'OK', ...(m[1] === 'WARN' ? { warn: true } : {}), detail: m[4]! })
    else if ((m = line.match(/^RWT IMPORT GLOBALWARN : ?(.*)$/))) run.globalWarnings.push(m[1]!)
    else if ((m = line.match(/^RWT IMPORT TESTPLAYER (.+)$/))) run.testPlayer = m[1]!.trim()
    else if ((m = line.match(/^RWT IMPORT summary: (.*)$/))) run.summary = m[1]
    else if ((m = line.match(/^RWT EXPORT begin (\d+) (\d+)/))) {
      exportHead = { lines: Number(m[1]), chars: Number(m[2]) }
      parts.clear()
    } else if ((m = line.match(/^RWT EXPORT line (\d+) (\d+)(?: |$)/))) {
      const text = line.slice(m[0].length)
      const i = Number(m[1])
      if (!parts.has(i)) parts.set(i, new Map())
      parts.get(i)!.set(Number(m[2]), text)
    } else if ((m = line.match(/^RWT EXPORT end (\d+)/))) exportEnd = Number(m[1])
  }

  if (exportHead) {
    const lines: string[] = []
    for (let i = 1; i <= exportHead.lines; i++) {
      const p = parts.get(i)
      if (!p) {
        run.exportProblems.push(`Export line ${i} of ${exportHead.lines} is missing from the RPT.`)
        lines.push('')
        continue
      }
      const ordered = [...p.keys()].sort((a, b) => a - b)
      ordered.forEach((n, k) => {
        if (n !== k + 1) run.exportProblems.push(`Export line ${i} is missing part ${k + 1}.`)
      })
      lines.push(ordered.map((n) => p.get(n)!).join(''))
    }
    const text = lines.join('\n')
    if (exportEnd === undefined) run.exportProblems.push('The RPT has no "RWT EXPORT end" line: the export was cut short.')
    else if (exportEnd !== exportHead.chars) run.exportProblems.push(`The export's begin and end lines disagree on its length (${exportHead.chars} and ${exportEnd}).`)
    if (text.length !== exportHead.chars) run.exportProblems.push(`The rebuilt export has ${text.length} characters, the runner logged ${exportHead.chars}.`)
    run.export = text
  }
  return run
}

// One run's lines out of an RPT that holds many (a dedicated server's): from "RWT RUN ID <runId>" to the next
// "RWT RUN ID" line or the end. undefined while the run has not started.
export function rptSlice(rpt: string, runId: string): string | undefined {
  const lines = rpt.split(/\r?\n/)
  let start = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = rwtPart(lines[i]!)?.match(/^RWT RUN ID (\S+)/)
    if (m && m[1] === runId) {
      start = i
      break
    }
  }
  if (start < 0) return undefined
  // It ends at its "RWT AUTO done" line: after it the server ends the mission and loads the next, whose start-up
  // errors (server settings, other mods) are not the run's.
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    const rwt = rwtPart(lines[i]!) ?? ''
    if (/^RWT RUN ID /.test(rwt)) {
      end = i
      break
    }
    if (/^RWT AUTO done\b/.test(rwt)) {
      end = i + 1
      break
    }
  }
  return lines.slice(start, end).join('\n')
}

// What a run read from an RPT comes to, as the runner's results.json would put it (TEST_HARNESS.md section 5), for a
// run with no results.json of its own (the dedicated server).
export function resultsFromRpt(rpt: RptRun, runId: string, timedOut: boolean): HarnessResults {
  const clean =
    rpt.done && !!rpt.loaded && rpt.importErrors.length === 0 && rpt.scriptErrors === 0 && rpt.export !== undefined && rpt.exportProblems.length === 0 &&
    rpt.instructions.every((i) => i.status === 'PASS' || i.status === 'SKIP') && rpt.directives.every((d) => d.ok)
  const exitCode = !rpt.started ? (timedOut ? 2 : 3) : !rpt.done ? 3 : clean ? 0 : 1
  return {
    runId,
    exitCode,
    outcome: EXIT_CODES[exitCode]!,
    ...(rpt.loaded ? { campaignId: rpt.loaded.campaignId, cycle: rpt.loaded.cycle } : {}),
    loaded: !!rpt.loaded,
    instructions: rpt.instructions.map((i) => ({ id: i.id, type: i.type, status: i.status, warnings: i.warnings })),
    globalWarnings: rpt.globalWarnings,
    directives: rpt.directives.map((d) => ({ verb: d.verb, id: d.target, ok: d.ok, detail: d.detail })),
    scriptErrors: rpt.scriptErrors,
    exportChars: rpt.export?.length ?? 0,
    exportOk: rpt.export !== undefined && rpt.exportProblems.length === 0
  }
}

// The last stdout line of the runner names its run folder.
export function runFolderOf(stdout: string): string | undefined {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i]!.match(/^RWT RUN FOLDER (.+)$/)
    if (m) return m[1]!.trim()
  }
  return undefined
}

// ---- Directives: scripted outcomes for a run (TEST_HARNESS.md section 6).

// `emplace` (after the tour, at a grid): the test player places a claymore and an APERS mine there through ACE, so
// RW_2's Emplaced Munitions reports them under the result `emplaced` and the next day's import carries them back.
// `sensor` (after the tour, at a grid): the test player plants a MINISID, a relay MINISID and a second MINISID there
// with Glass's own events and recovers the second (RW_2's fn_sensor.sqf), so the export's `sensors` result lists two
// in place and one removed, and the next import on the map sends the two back.
// `die` (after the tour, at a grid; multiplayer only): the test player is killed there and respawns, so RW_2's Remains
// module tracks his body as a `body` row of the result `remains`. `bag` (the grid of an earlier `die`, or `-` for the
// last): his body there is put in an ACE body bag, and the same row becomes a `bag`. The next import on the map sends
// both back in the `remains` section, and the runner logs `RWT IMPORT REMAINS <n>` with what was put back.
export type Directive = [verb: 'destroy' | 'kill' | 'complete' | 'contact' | 'emplace' | 'sensor' | 'die' | 'bag' | 'ron' | 'ronmove', target: string]

// What RW_2's export reports, as its own code writes it (fn_objectiveResult.sqf and each system's report): every
// objective result starts with type, status, progress, grid, completedBy, completedAt, detected, kia, enemyKilled,
// contacts, and its status ends at the type's complete status. A group has no "wiped" status (only the two
// ambushes do): a group wiped out shows kia at its groupSize. A camp reports no status at all.
export const COMPLETE_STATUS: Record<string, string> = {
  destroy: 'destroyed',
  destroyComms: 'destroyed',
  pooSite: 'destroyed',
  hvt: 'captured',
  mobileMortar: 'eliminated',
  pow: 'rescued',
  brightlight: 'rescued',
  photograph: 'photographed',
  soilSample: 'sampled',
  sr71: 'recovered',
  wiretap: 'retrieved'
}
// Ambient systems write no result to the export (RW_2 confirmed, November 2026), so a missing result is expected.
export const NO_RESULT = ['landAnimals', 'ambientSound'] as const

// Objectives whose target objects RW_2's "destroy" directive knocks down and whose export then says destroyed.
export const DESTROYABLE = ['destroy', 'destroyComms', 'pooSite'] as const
// Systems whose task RW_2's "complete" directive finishes through the system's own path.
export const COMPLETABLE = ['photograph', 'soilSample', 'wiretap', 'pow', 'brightlight', 'sr71'] as const
// Groups the "kill" directive can wipe out, whose export reports groupSize, so the next day leaves them off. Not the
// Waterway Ambush: it springs only on players on the water in its kill zone (RW_2 fn_wySpring), and the runner
// stands the test player on dry ground, so it never has units to kill (2026-11-27, Tien Giang).
export const KILLABLE = ['footPatrol', 'areaPatrol', 'tracker', 'nearAmbush'] as const
const GROUP_SIZE = 8

// What the export should say of an instruction after a directive, for the report. undefined: nothing to check.
export function expectedAfter(verb: Directive[0], type: string, fields: Map<string, SqfValue> | undefined): { ok: boolean; saw: string; want: string } | undefined {
  // These target a grid (or nothing), not an instruction, so no instruction's result shows them.
  if (verb === 'contact' || verb === 'emplace' || verb === 'sensor' || verb === 'die' || verb === 'bag' || verb === 'ron' || verb === 'ronmove') return undefined
  if (!fields) return { ok: false, saw: 'no result', want: 'a result' }
  const status = fields.get('status')
  if (verb === 'destroy' || verb === 'complete') {
    const want = COMPLETE_STATUS[type]
    if (!want) return undefined
    return { ok: status === want, saw: `status ${String(status ?? '-')}`, want: `status ${want}` }
  }
  if (verb === 'kill') {
    const size = fields.get('groupSize')
    const kia = fields.get('kia')
    const wiped = status === 'wiped' || (typeof size === 'number' && size > 0 && typeof kia === 'number' && kia >= size)
    return { ok: wiped, saw: `status ${String(status ?? '-')}, kia ${String(kia ?? '-')} of groupSize ${String(size ?? '-')}`, want: 'kia at groupSize (or status wiped)' }
  }
  return undefined
}

// RW_2 gives a near ambush a chance of being there at all (its `chance` setting, 50 by default): one that rolled
// absent reports status inactive and spawns nobody, so a "kill" on it has nothing to kill and is no failure.
export function rolledAbsent(type: string, fields: Map<string, SqfValue> | undefined): boolean {
  return type === 'nearAmbush' && fields?.get('status') === 'inactive' && !fields?.get('spawnCount')
}

interface PlannedInstruction {
  id: string
  type: string
  scenery?: boolean
  // Settings carried from an earlier day, e.g. status destroyed.
  status?: string
  // The lead's target (MissionInstruction.leadTarget, mission recipes): scripted first, so the recipe can be judged.
  leadTarget?: boolean
}

// What the harness makes happen on a day of a mission:
// - a day that will be followed by another (a RON): one objective destroyed and one group killed, so the next day
//   can be checked for what it carried over (the objective sent as destroyed, the group left off);
// - the last day: every task that can be scripted done, so the tasking can be judged complete and the results
//   leave wreck sites behind, and one group killed.
export function directivesFor(instructions: PlannedInstruction[], lastDay: boolean): Directive[] {
  // The lead's target first in each list, so a day that scripts only one of a kind scripts the target.
  const live = instructions.filter((i) => !i.scenery && i.status !== 'destroyed').sort((a, b) => Number(Boolean(b.leadTarget)) - Number(Boolean(a.leadTarget)))
  const destroyable = live.filter((i) => (DESTROYABLE as readonly string[]).includes(i.type) && isObjective(i.type))
  // An HVT is completed (captured and brought back) only when it is the lead's target: RW_2's runner takes "complete"
  // on one (complete3_ded1, 7 December 2026).
  const completable = live.filter((i) => (COMPLETABLE as readonly string[]).includes(i.type) || (i.type === 'hvt' && i.leadTarget))
  const killable = live.filter((i) => (KILLABLE as readonly string[]).includes(i.type))
  if (!lastDay) {
    const out: Directive[] = []
    if (destroyable[0]) out.push(['destroy', destroyable[0].id])
    if (killable[0]) out.push(['kill', killable[0].id])
    return out
  }
  // A group killed on the last day too, so a mission with no task to script (an ambush) still brings kills home.
  return [...destroyable.map((i): Directive => ['destroy', i.id]), ...completable.map((i): Directive => ['complete', i.id]), ...killable.slice(0, 1).map((i): Directive => ['kill', i.id])]
}

export const writeDirectives = (directives: Directive[]): string => writeSqf(directives as unknown as SqfValue)

// ---- The simulated game: a stand-in for RW_2 that answers an import the way the contract says the runner will,
// so the driver can be run, and its checks tested, without Arma. Every instruction "spawns" without a warning;
// directives set the result fields RWBM reads (status destroyed, status wiped). It tests RWBM's side only.

const EXPORT_LINE_PART = 900

export interface SimulatedRun {
  rpt: string
  results: HarnessResults
  export: string
}

export function simulateGame(importText: string, directives: Directive[], runId: string): SimulatedRun {
  const { doc, issues } = readImport(importText)
  const out: string[] = []
  // The RPT's clock: each visit takes 25 s, as the runner's do, so the performance lines fall inside them.
  let clock = 0
  const two = (n: number) => String(n).padStart(2, '0')
  const t = (s: string) => out.push(` ${Math.floor(clock / 3600)}:${two(Math.floor(clock / 60) % 60)}:${two(clock % 60)} ${s}`)
  // The server's load as the runner's RWT PERF lines report it: each instruction adds 4 AI and costs 1 FPS, down to 40.
  let ai = 4
  let fps = 50
  const perf = (phase: string, id: string, type: string) => t(`RWT PERF ${phase} ${id} ${type} : fps=${fps} fpsMin=${fps - 2} ai=${ai} groups=${Math.ceil(ai / 4)} vehicles=0 scripts=5`)
  t('RWT AUTO start at 1 s')
  if (!doc) {
    const message = issues.map((i) => i.message).join(' ')
    t(`RWT IMPORT ERROR _import - : ${message}`)
    t('RWT IMPORT summary: 0 pass, 0 warn, 1 error, 0 skip')
    t('RWT AUTO done at 2 s')
    return {
      rpt: out.join('\n'),
      export: '',
      results: { runId, exitCode: 1, outcome: 'finished', loaded: false, instructions: [], directives: [], scriptErrors: 0, exportOk: false }
    }
  }
  const { header, instructions } = doc
  t(`RWT IMPORT LOADED ${header.campaignId} ${header.cycle} ${instructions.length} instructions`)
  {
    // Sensor System's own line at load, as the runner logs it (fn_importRun.sqf).
    const back = doc.settings.get('sensorSystem')?.get('sensors')
    const n = Array.isArray(back) ? back.length : 0
    t(`RWT IMPORT SENSORS ${n} sensor(s) in place at load: []; Glass loop off true`)
    // The Remains module's line at load: what it put back (fn_importRun.sqf).
    const remainsBack = doc.settings.get('remains')?.get('remains')
    t(`RWT IMPORT REMAINS ${Array.isArray(remainsBack) ? remainsBack.length : 0} body/bag(s) in place at load: []`)
  }
  perf('baseline', '-', '-')
  const byId = new Map(directives.map(([verb, target]) => [target, verb]))
  const results: SqfValue[] = []
  const dirOut: HarnessResults['directives'] = []
  instructions.forEach((ins, i) => {
    const grid = ins.params.get('grid')
    t(`RWT IMPORT BEGIN ${ins.id} ${ins.type} (${i + 1} of ${instructions.length}) at grid ${typeof grid === 'string' ? grid : '-'}`)
    perf('before', ins.id, ins.type)
    clock += 25
    ai += 4
    fps = Math.max(40, fps - 1)
    perf('after', ins.id, ins.type)
    const verb = byId.get(ins.id)
    const g = typeof grid === 'string' ? grid : ''
    const objective = isObjective(ins.type)
    // The shapes RW_2's export writes (see COMPLETE_STATUS): objectives with their status, groups with groupSize.
    const killed = verb === 'kill'
    const fields: [string, SqfValue][] = objective
      ? [
          ['type', ins.type],
          ['status', (verb === 'destroy' || verb === 'complete') && COMPLETE_STATUS[ins.type] ? COMPLETE_STATUS[ins.type]! : 'spawned'],
          ['progress', 0],
          ['grid', g],
          ['completedBy', ''],
          ['completedAt', -1],
          ['detected', false],
          ['kia', 0],
          ['enemyKilled', 0],
          ['contacts', []]
        ]
      : [
          ['type', ins.type],
          ['grid', g],
          ['spawned', true],
          ['detected', false],
          ['kia', killed ? GROUP_SIZE : 0],
          ['enemyKilled', 0],
          ['contacts', []],
          ...((KILLABLE as readonly string[]).includes(ins.type) ? [['groupSize', GROUP_SIZE] as [string, SqfValue]] : [])
        ]
    if (ins.type === 'wiretap' && verb === 'complete') fields.push(['tapped', true])
    // As RW_2's runner completes them (complete3_ded1, 7 December 2026): the man brought back alive.
    if (ins.type === 'hvt') fields.push(['hvtState', verb === 'complete' ? 'extracted' : 'held'])
    if (ins.type === 'brightlight') fields.push(['pilotState', verb === 'complete' ? 'extracted' : 'down'])
    if (verb) {
      t(`RWT DIRECTIVE OK ${verb} ${ins.id} : simulated`)
      dirOut.push({ verb, id: ins.id, ok: true, detail: 'simulated' })
    }
    t(`RWT IMPORT PASS ${ins.id} ${ins.type} : simulated, no warnings`)
    results.push([ins.id, fields])
  })
  // The test mission has RW_2's Sensor System, which reports on every export.
  // Sensors the import sent back are put in place again and reported as they were (fn_snRestore).
  const carried = doc.settings.get('sensorSystem')?.get('sensors')
  const sensorRows: SqfValue[] = Array.isArray(carried) ? [...carried] : []
  const sensorsRemoved: SqfValue[] = []
  // The test mission has RW_2's Remains module: what the import sent back is reported again as it was (fn_rmRestore),
  // and each `die` adds a body, which a `bag` turns into a bag under the same id (fn_rmBagged).
  const remainsBack = doc.settings.get('remains')?.get('remains')
  const remainsRows: SqfValue[] = Array.isArray(remainsBack) ? [...remainsBack] : []
  const died: { target: string; row: [string, SqfValue][] }[] = []
  for (const [verb, target] of directives) {
    if (verb === 'die') {
      const half = target.length / 2
      const at = [Number(target.slice(0, half)) * 10 ** (5 - half), Number(target.slice(half)) * 10 ** (5 - half)] as const
      const row: [string, SqfValue][] = [['id', `RM${header.cycle}-${died.length + 1}`], ['kind', 'body'], ['class', 'B_Soldier_F'], ['unitClass', 'B_Soldier_F'], ['loadout', []], ['face', 'WhiteHead_01'], ['pos', [at[0] + 3, at[1], 0]], ['dir', 0], ['diedDate', '1968-03-01'], ['diedTime', '10:05']]
      died.push({ target, row })
      remainsRows.push(row as unknown as SqfValue)
      t(`RWT DIRECTIVE OK die ${target} : simulated`)
      dirOut.push({ verb, id: target, ok: true, detail: 'simulated' })
      continue
    }
    if (verb === 'bag') {
      const body = target === '-' ? died[died.length - 1] : died.find((d) => d.target === target)
      if (body) {
        body.row[1] = ['kind', 'bag']
        body.row[2] = ['class', 'ACE_bodyBagObject']
      }
      t(`RWT DIRECTIVE ${body ? 'OK' : 'FAIL'} bag ${target} : ${body ? 'simulated' : 'no body from an earlier die'}`)
      dirOut.push({ verb, id: target, ok: body !== undefined, detail: body ? 'simulated' : 'no body from an earlier die' })
      continue
    }
    if (verb === 'sensor') {
      // Two left in the ground and the second MINISID recovered, as RW_2's tracker reports them (fn_snReport).
      const half = target.length / 2
      const at = [Number(target.slice(0, half)) * 10 ** (5 - half), Number(target.slice(half)) * 10 ** (5 - half)] as const
      const uid = '76561190000000000'
      const planted = (id: string, type: string, dx: number): SqfValue => [['id', id], ['type', type], ['pos', [at[0] + dx, at[1] + 0.7, 0.05]], ['plantedDate', '1968-03-01'], ['plantedTime', '10:00'], ['plantedBy', 'Test Player'], ['plantedByUid', uid]]
      sensorRows.push(planted(`S${header.cycle}-1`, 'gls_sensor_minisid', 0), planted(`S${header.cycle}-2`, 'gls_sensor_relay', 3))
      sensorsRemoved.push([['id', `S${header.cycle}-3`], ['type', 'gls_sensor_minisid'], ['pos', [at[0] + 6, at[1] + 0.7, 0.05]], ['how', 'recovered'], ['by', 'Test Player'], ['byUid', uid], ['date', '1968-03-01'], ['time', '10:01']])
      t(`RWT DIRECTIVE OK sensor ${target} : simulated`)
      dirOut.push({ verb, id: target, ok: true, detail: 'simulated' })
      continue
    }
    if (verb === 'emplace') {
      // A claymore and a mine left armed beside the grid, as RW_2's tracker reports them.
      const half = target.length / 2
      const at = [Number(target.slice(0, half)) * 10 ** (5 - half), Number(target.slice(half)) * 10 ** (5 - half)] as const
      // Each munition as RW_2's export writes it (fn_emReport): named fields, the claymore linked to the player's clacker.
      const row = (ammo: string, magazine: string, trigger: string, dx: number, owner: string): SqfValue => [
        ['ammo', ammo], ['magazine', magazine], ['trigger', trigger], ['pos', [at[0] + dx, at[1], 0]], ['vectorDirUp', [[0, 1, 0], [0, 0, 1]]], ['owner', owner], ['detonator', owner ? 'ACE_Clacker' : ''], ['side', 'west']
      ]
      results.push(['emplaced', [['type', 'emplacedMunitions'], ['munitions', [row('ClaymoreDirectionalMine_Remote_Ammo', 'ClaymoreDirectionalMine_Remote_Mag', 'Command', 0, '76561190000000000'), row('APERSMine_Range_Ammo', 'APERSMine_Range_Mag', 'PressurePlate', 3, '')]]]])
      t(`RWT DIRECTIVE OK emplace ${target} : simulated`)
      t(`RWT DIRECTIVE OK emplacecheck ${target} : 2 of 2 placed munition(s) still in place before the export`)
      dirOut.push({ verb, id: target, ok: true, detail: 'simulated' })
      continue
    }
    if (verb === 'ron' || verb === 'ronmove') {
      // The RON System (after the tour): a save at the grid, reported under the fixed result ID; the next day's move
      // uses it up. The stand-in reports a save for `ron` only.
      if (verb === 'ron') results.push(['ron', [['type', 'ron'], ['players', [[['uid', '76561190000000000'], ['name', 'Test Player'], ['side', 'west'], ['group', 'Alpha 1-1'], ['pos', [0, 0, 0]], ['dir', 0], ['loadout', []]]]]]])
      t(`RWT DIRECTIVE OK ${verb} ${target} : simulated`)
      dirOut.push({ verb, id: target, ok: true, detail: 'simulated' })
      continue
    }
    if (verb === 'contact') {
      // After the tour, as the runner does: the player revealed at the grid, and what answers comes in.
      perf('before', target, 'contact')
      clock += 25
      ai += 8
      perf('contact', target, 'contact')
      t(`RWT DIRECTIVE OK contact ${target} : simulated`)
      dirOut.push({ verb, id: target, ok: true, detail: 'simulated' })
      continue
    }
    if (!instructions.some((i) => i.id === target)) {
      t(`RWT DIRECTIVE FAIL ${verb} ${target} : no such instruction`)
      dirOut.push({ verb, id: target, ok: false, detail: 'no such instruction' })
    }
  }
  results.push(['sensors', [['type', 'sensorSystem'], ['sensors', sensorRows], ['removed', sensorsRemoved]]])
  results.push(['remains', [['type', 'remains'], ['remains', remainsRows], ['removed', []]]])
  t(`RWT IMPORT summary: ${instructions.length} pass, 0 warn, 0 error, 0 skip`)
  const exportText = writeSqf([
    ['header', [['type', 'export'], ['campaignId', header.campaignId], ['map', header.map], ['cycle', header.cycle], ['formatVersion', 1]]],
    ['results', results]
  ])
  const lines = exportText.split('\n')
  t(`RWT EXPORT begin ${lines.length} ${exportText.length}`)
  lines.forEach((line, i) => {
    const pieces = line.length === 0 ? [''] : Array.from({ length: Math.ceil(line.length / EXPORT_LINE_PART) }, (_, k) => line.slice(k * EXPORT_LINE_PART, (k + 1) * EXPORT_LINE_PART))
    pieces.forEach((p, k) => t(`RWT EXPORT line ${i + 1} ${k + 1} ${p}`))
  })
  t(`RWT EXPORT end ${exportText.length}`)
  t('RWT AUTO done at 3 s')
  const failed = dirOut.some((d) => !d.ok)
  return {
    rpt: out.join('\n'),
    export: exportText,
    results: {
      runId,
      exitCode: failed ? 1 : 0,
      outcome: 'finished',
      campaignId: header.campaignId,
      cycle: header.cycle,
      loaded: true,
      instructions: instructions.map((i) => ({ id: i.id, type: i.type, status: 'PASS', warnings: [] })),
      globalWarnings: [],
      directives: dirOut,
      scriptErrors: 0,
      exportChars: exportText.length,
      exportOk: true
    }
  }
}
