// Reads RW_2's spawn and despawn lines from the host's RPT (RW_2 0.9.20, RW_fnc_tagFrom), which tie every man and
// vehicle RW_2 makes to the instruction that made it:
//
//   RW Spawn "<campaignId>" <cycle> "<instructionId>" <netId>,<netId>,...     (at most 40 a line; repeated heads)
//   RW Despawn "<campaignId>" <cycle> "<instructionId>" <reason> <netId>      (one a line)
//
// bare after the RPT's time prefix (" 1:23:45 RW Spawn ..."). Each ID is SQF str: outer quotes, any " inside doubled.
// An uncache or respawn makes new units and so new Spawn lines. Reasons (RW_2's docs/USER_GUIDE.md, "Spawn and
// despawn lines"): cache, leave, arrived, handoff, caDespawn, lrDespawn, despawn, done, stuckFar, deleted, corpse,
// acRelease, pack, unsprung, stash, leftover, guard; any later one is kept as written. Nothing is logged after mission end.
//
// This is the key a replay recording is read through (docs/RW2_REPLAY_RECORDER_IDEA.md): the recorder logs each
// unit's netId, so a recorded unit belongs to the instruction whose Spawn line named that netId. Units RW_2 does not
// tag (VR targets at [0,0,0], the Mobile Mortar's probe, animals, an uncrewed vehicle nobody sits in) have no line.

const QUOTED = String.raw`"((?:[^"]|"")*)"`
const SPAWN = new RegExp(String.raw`RW Spawn ${QUOTED} (-?\d+) ${QUOTED} (\S+)$`)
const DESPAWN = new RegExp(String.raw`RW Despawn ${QUOTED} (-?\d+) ${QUOTED} (\S+) (\S+)$`)
const TIME = /^\s*(\d+):(\d\d):(\d\d)\s/

const unquote = (s: string) => s.replace(/""/g, '"')

export type DespawnReason =
  | 'cache' | 'leave' | 'arrived' | 'handoff' | 'caDespawn' | 'lrDespawn' | 'despawn' | 'done' | 'stuckFar'
  | 'deleted' | 'corpse' | 'acRelease' | 'pack' | 'unsprung' | 'stash' | 'leftover' | 'guard' | string

// One unit's life as the lines tell it. Times are the RPT's own clock in seconds (it runs past 24 h as hours), or
// undefined when a line had no time prefix.
export interface SpawnedUnit {
  netId: string
  instructionId: string
  spawnedAt?: number
  despawnedAt?: number
  reason?: DespawnReason
}

export interface InstructionUnits {
  instructionId: string
  // Every unit ever spawned for it, in the order the lines came.
  units: SpawnedUnit[]
  spawnLines: number
}

export interface SpawnLog {
  campaignId: string
  cycle: number
  instructions: Map<string, InstructionUnits>
  // netId → unit, for reading a recording.
  byNetId: Map<string, SpawnedUnit>
  // Lines that began like ours but did not parse, kept short for a report.
  bad: string[]
  // Despawns of a netId never spawned, or spawned under another instruction.
  strayDespawns: number
}

function secondsOf(raw: string): number | undefined {
  const m = raw.match(TIME)
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : undefined
}

// Reads a log line by line, keeping the lines of one campaign and cycle. A netId is unique only while its unit lives,
// so a netId spawned again (Arma reuses them) starts a new unit.
export class SpawnLineReader {
  private readonly log: SpawnLog

  constructor(campaignId: string, cycle: number) {
    this.log = { campaignId, cycle, instructions: new Map(), byNetId: new Map(), bad: [], strayDespawns: 0 }
  }

  push(raw: string): void {
    const at = raw.indexOf('RW Spawn ') >= 0 ? raw.indexOf('RW Spawn ') : raw.indexOf('RW Despawn ')
    if (at < 0) return
    const line = raw.slice(at).replace(/\r$/, '').trimEnd()
    const time = secondsOf(raw)
    let m: RegExpMatchArray | null
    if ((m = line.match(SPAWN))) {
      if (unquote(m[1]!) !== this.log.campaignId || Number(m[2]) !== this.log.cycle) return
      const instructionId = unquote(m[3]!)
      const netIds = m[4]!.split(',').filter(Boolean)
      let entry = this.log.instructions.get(instructionId)
      if (!entry) this.log.instructions.set(instructionId, (entry = { instructionId, units: [], spawnLines: 0 }))
      entry.spawnLines++
      for (const netId of netIds) {
        const unit: SpawnedUnit = { netId, instructionId, spawnedAt: time }
        entry.units.push(unit)
        this.log.byNetId.set(netId, unit)
      }
    } else if ((m = line.match(DESPAWN))) {
      if (unquote(m[1]!) !== this.log.campaignId || Number(m[2]) !== this.log.cycle) return
      const unit = this.log.byNetId.get(m[5]!)
      if (!unit || unit.instructionId !== unquote(m[3]!) || unit.despawnedAt !== undefined || unit.reason !== undefined) {
        this.log.strayDespawns++
        return
      }
      unit.despawnedAt = time
      unit.reason = m[4]!
    } else if (this.log.bad.length < 20) {
      this.log.bad.push(line.slice(0, 160))
    }
  }

  result(): SpawnLog {
    return this.log
  }
}

export function readSpawnLines(rpt: string, campaignId: string, cycle: number): SpawnLog {
  const reader = new SpawnLineReader(campaignId, cycle)
  for (const line of rpt.split('\n')) reader.push(line)
  return reader.result()
}

// Per instruction: how many units it ever had, how many are still there at the end of the log, and why the rest went.
export interface InstructionSummary {
  instructionId: string
  spawned: number
  remaining: number
  reasons: Record<string, number>
}

export function summarizeSpawns(log: SpawnLog): InstructionSummary[] {
  return [...log.instructions.values()].map((entry) => {
    const reasons: Record<string, number> = {}
    let remaining = 0
    for (const unit of entry.units) {
      if (unit.reason === undefined) remaining++
      else reasons[unit.reason] = (reasons[unit.reason] ?? 0) + 1
    }
    return { instructionId: entry.instructionId, spawned: entry.units.length, remaining, reasons }
  })
}

// The instructions of a mission that never spawned anything in this log (after the import: these are matched by
// position and time, or were never reached).
export function silentInstructions(log: SpawnLog, instructionIds: string[]): string[] {
  return instructionIds.filter((id) => !log.instructions.has(id))
}

// Plain words for RW_2's despawn reasons, for the Game Master's screens.
export const DESPAWN_WORDS: Record<string, string> = {
  cache: 'cached (no players near)',
  leave: 'left the map',
  arrived: 'arrived',
  handoff: 'handed on',
  caDespawn: 'villagers sent home',
  lrDespawn: 'Logistics Route cleared',
  despawn: 'traffic removed',
  done: 'traffic done',
  stuckFar: 'stuck far from players',
  deleted: 'deleted alive',
  corpse: 'body removed',
  acRelease: 'gunners released',
  pack: 'mortar packed up',
  unsprung: 'ambush never sprung',
  stash: 'boat left at the stash',
  leftover: 'Logistics Route leftovers',
  guard: 'guard removed'
}

export const despawnWords = (reasons: Record<string, number>): string =>
  Object.entries(reasons)
    .sort((a, b) => b[1] - a[1])
    .map(([r, n]) => `${DESPAWN_WORDS[r] ?? r} ${n}`)
    .join(', ')
