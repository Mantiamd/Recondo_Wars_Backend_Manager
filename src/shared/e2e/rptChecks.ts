// Checks an e2e run makes on the host's RPT beyond the runner's own RWT lines (docs/RW2_REPLAY_RECORDER_IDEA.md):
// RW_2 0.9.20's export copies (RW EXPORT, read as Home's Debrief reads them), its spawn and despawn lines (RW Spawn /
// RW Despawn), and, on a recorded run, how much the Drewski recorder wrote (BAR1 lines). Pure, so tests can run it.

import { readExport } from '../rw2/exportDocument'
import { RptExportReader, pickRptExport } from '../rw2/rptExport'
import { SpawnLineReader, summarizeSpawns, type SpawnLog } from '../rw2/spawnLines'

export interface RptCheck {
  level: 'pass' | 'fail' | 'warn' | 'info'
  what: string
  detail?: string
}

export interface RecorderCounts {
  lines: number
  // netIds the recorder named (quoted "2:188" in its rows), matched to RW_2's spawn lines. Its rows are batched and
  // may be encoded, so this is only a first look: the real reader is written against the trial recording.
  netIds: Set<string>
}

// The recorder's lines: "BAR1|" and its wire envelope (Drewski recorder, bellum\init.sqf).
export function recorderCounts(rpt: string): RecorderCounts {
  let lines = 0
  const netIds = new Set<string>()
  for (const raw of rpt.split('\n')) {
    const at = raw.indexOf('BAR1|')
    if (at < 0) continue
    lines++
    for (const m of raw.slice(at).matchAll(/"(\d+:\d+)"/g)) netIds.add(m[1]!)
  }
  return { lines, netIds }
}

export interface RptCheckInput {
  rpt: string
  campaignId: string
  cycle: number
  // The instruction IDs sent in the import.
  sent: string[]
  // The runner's own rw_export.txt, when it wrote one (local runs), to compare with the newest copy in the log.
  runnerExport?: string
  recorded: boolean
}

// The export with its game clock (["time","hh:mm"]) left out: RW_2 writes a copy when a result changes, not when the
// clock moves, so the newest copy's clock is usually a minute or two behind the export at the end.
const withoutClock = (text: string) => text.trim().replace(/\["time","\d{1,2}:\d{2}"\],?/g, '')

export interface RptCheckResult {
  checks: RptCheck[]
  spawns: SpawnLog
  recorder?: RecorderCounts
}

export function rptChecks(input: RptCheckInput): RptCheckResult {
  const checks: RptCheck[] = []
  const exports = new RptExportReader()
  const spawns = new SpawnLineReader(input.campaignId, input.cycle)
  for (const line of input.rpt.split('\n')) {
    exports.push(line)
    spawns.push(line)
  }

  // The export as Home's Debrief would read it from this log.
  const pick = pickRptExport(exports, input.campaignId, input.cycle)
  if (!pick.ok) checks.push({ level: 'warn', what: `RW_2's export copies in the RPT: ${pick.message}` })
  else {
    const copy = pick.copy
    const parsed = readExport(copy.text)
    const base = `RW_2's newest export copy in the RPT is copy ${copy.n} (${copy.source}, ${Array.from(copy.text).length} characters)`
    if (!parsed.doc) checks.push({ level: 'fail', what: `${base}, but it does not read as an export.`, detail: parsed.issues.map((i) => i.message).join('\n') })
    else if (input.runnerExport === undefined) checks.push({ level: 'pass', what: `${base}; it reads as an export.` })
    else if (input.runnerExport.trim() === copy.text.trim()) checks.push({ level: 'pass', what: `${base}; it is the same as the runner's own export.` })
    else if (withoutClock(input.runnerExport) === withoutClock(copy.text))
      checks.push({ level: 'pass', what: `${base}; it is the same as the runner's own export apart from the game clock (RW_2 does not write a copy for a clock tick).` })
    else
      checks.push({
        level: 'warn',
        what: `${base}; it differs from the runner's own export (${Array.from(input.runnerExport.trim()).length} characters). Results that changed after the last copy are missing from the log.`
      })
    if (pick.cutShort) checks.push({ level: 'info', what: `${pick.cutShort} export copy(ies) in the RPT were cut short and skipped.` })
  }

  // Spawn and despawn lines.
  const log = spawns.result()
  const summary = summarizeSpawns(log)
  const units = summary.reduce((n, s) => n + s.spawned, 0)
  if (units === 0) checks.push({ level: 'warn', what: 'No RW Spawn lines for this campaign and cycle in the RPT (RW_2 0.9.20 or later writes them).' })
  else {
    const reasons: Record<string, number> = {}
    for (const s of summary) for (const [r, n] of Object.entries(s.reasons)) reasons[r] = (reasons[r] ?? 0) + n
    const gone = Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(', ')
    checks.push({
      level: 'pass',
      what: `RW_2's spawn lines: ${units} men and vehicles from ${summary.length} instructions; ${summary.reduce((n, s) => n + s.remaining, 0)} still there at the end${gone ? `; gone: ${gone}` : ''}.`
    })
    const silent = input.sent.filter((i) => !log.instructions.has(i))
    if (silent.length) checks.push({ level: 'info', what: `Sent instructions with no spawn line (nothing spawned, never reached, or a system that makes no men or vehicles): ${silent.join(', ')}.` })
    const unknown = [...log.instructions.keys()].filter((i) => !input.sent.includes(i))
    if (unknown.length) checks.push({ level: 'warn', what: `Spawn lines name instructions that were not sent: ${unknown.join(', ')}.` })
    if (log.strayDespawns) checks.push({ level: 'warn', what: `${log.strayDespawns} despawn line(s) name a unit not spawned under that instruction.` })
    if (log.bad.length) checks.push({ level: 'warn', what: `${log.bad.length} spawn or despawn line(s) did not read.`, detail: log.bad.join('\n') })
  }

  // The recorder.
  let recorder: RecorderCounts | undefined
  if (input.recorded) {
    recorder = recorderCounts(input.rpt)
    const total = recorder.lines
    if (total === 0) checks.push({ level: 'fail', what: 'The run was recorded, but the RPT has no BAR1 lines: the recorder did not run.' })
    else {
      const tied = [...recorder.netIds].filter((n) => log.byNetId.has(n)).length
      checks.push({ level: 'pass', what: `The recorder wrote ${total} BAR1 lines.` })
      checks.push({
        level: recorder.netIds.size === 0 ? 'warn' : 'info',
        what:
          recorder.netIds.size === 0
            ? "No netIds found in the recorder's rows as plain text: its format has to be looked at before units can be tied to instructions."
            : `${tied} of the ${recorder.netIds.size} netIds the recorder named match an RW_2 spawn line (the rest are players and untagged helpers).`
      })
    }
  }
  return { checks, spawns: log, recorder }
}

// The hook RW_2's runner runs on the mission copy (test-run.ps1 -MissionHook, with the copy's folder as its only
// argument): it installs the Drewski recorder there with the user's own toolkit. Nothing of the toolkit is bundled.
export function recordHookScript(installer: string): string {
  const quoted = installer.replace(/'/g, "''")
  return [
    '# Written by the e2e runner (--record): installs the Drewski Replay recorder into the test mission copy.',
    'param([Parameter(Mandatory)][string]$MissionPath)',
    "$ErrorActionPreference = 'Stop'",
    `& powershell.exe -NoProfile -ExecutionPolicy Bypass -File '${quoted}' -MissionPath $MissionPath`,
    'if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
    `& powershell.exe -NoProfile -ExecutionPolicy Bypass -File '${quoted}' -MissionPath $MissionPath -RequireInstalled`,
    'exit $LASTEXITCODE',
    ''
  ].join('\r\n')
}
