// Reads RW_2's export from the server's RPT log (RW_2 0.9.20, fn_exportLog.sqf), so the results can be taken from
// the log file instead of pasted #rwexport text. RW_2 writes a fresh copy 15 s after results go quiet, every
// ten minutes once there are results, when a player leaves, on #rwexport and at mission end, each as one block:
//
//   RW EXPORT begin <n> <source> <cycle> <lines> <chars> <campaignId>
//   RW EXPORT line <n> <i> <up to 900 characters>
//   RW EXPORT end <n> <chars>
//
// after the RPT's time prefix. <n> counts the copies of one mission from 1, so a log holding several missions counts
// from 1 again: the newest copy is the last complete one in the file, never the highest <n>. The campaign ID is the
// rest of the begin line (it may hold spaces, or be empty). The lines joined in order are the #rwexport text, and
// <chars> counts its characters (code points, as SQF's toArray). A block with no end line, a missing line or the
// wrong length was cut off by a crash or a shutdown and is skipped. The source (admin, auto, leave, end, or any later one) is information
// only: every copy is built fresh, so the newest complete one wins.
//
// The test runner's own "RWT EXPORT" lines are not these and are left to src/shared/e2e/harness.ts.

const MARKER = 'RW EXPORT '

export type RptExportSource = 'admin' | 'auto' | 'leave' | 'end' | string

export interface RptExportCopy {
  n: number
  source: RptExportSource
  cycle: number
  campaignId: string
  text: string
}

interface OpenBlock {
  n: number
  source: string
  cycle: number
  campaignId: string
  lines: number
  chars: number
  parts: Map<number, string>
}

// What was seen in the log, for the message when nothing fits.
export interface RptExportSeen {
  copies: number
  cutShort: number
  // Campaign IDs and, per campaign, the cycles with a complete copy.
  campaigns: Map<string, Set<number>>
}

// The part of an RPT line from the marker on, or undefined when the line is not one of these. Cheap enough to run on
// every line of a large log.
export function rptExportLine(raw: string): string | undefined {
  const at = raw.indexOf(MARKER)
  if (at < 0) return undefined
  // Only a carriage return is taken off: a chunk may end in a space, and the length check needs it.
  return raw.slice(at).replace(/\r$/, '')
}

const codePoints = (text: string) => Array.from(text).length

// Reads a log line by line and keeps only the newest complete copy for each campaign and cycle, so a long log never
// has to be held whole.
export class RptExportReader {
  private open: OpenBlock | undefined
  private readonly newest = new Map<string, RptExportCopy>()
  private readonly seenCampaigns = new Map<string, Set<number>>()
  private copies = 0
  private cutShort = 0

  push(raw: string): void {
    const line = rptExportLine(raw)
    if (line === undefined) return
    let m: RegExpMatchArray | null
    if ((m = line.match(/^RW EXPORT begin (\d+) (\S+) (-?\d+) (\d+) (\d+)(?: (.*))?$/))) {
      if (this.open) this.cutShort++
      this.open = { n: Number(m[1]), source: m[2]!, cycle: Number(m[3]), lines: Number(m[4]), chars: Number(m[5]), campaignId: m[6] ?? '', parts: new Map() }
    } else if ((m = line.match(/^RW EXPORT line (\d+) (\d+)(?: |$)/))) {
      if (!this.open || Number(m[1]) !== this.open.n) return
      this.open.parts.set(Number(m[2]), line.slice(m[0].length))
    } else if ((m = line.match(/^RW EXPORT end (\d+) (\d+)/))) {
      const block = this.open
      if (!block || Number(m[1]) !== block.n) return
      this.open = undefined
      const text = this.joined(block, Number(m[2]))
      if (text === undefined) {
        this.cutShort++
        return
      }
      this.copies++
      const key = `${block.cycle}\u0000${block.campaignId}`
      this.newest.set(key, { n: block.n, source: block.source, cycle: block.cycle, campaignId: block.campaignId, text })
      if (!this.seenCampaigns.has(block.campaignId)) this.seenCampaigns.set(block.campaignId, new Set())
      this.seenCampaigns.get(block.campaignId)!.add(block.cycle)
    }
  }

  private joined(block: OpenBlock, endChars: number): string | undefined {
    if (endChars !== block.chars) return undefined
    const pieces: string[] = []
    for (let i = 1; i <= block.lines; i++) {
      const piece = block.parts.get(i)
      if (piece === undefined) return undefined
      pieces.push(piece)
    }
    const text = pieces.join('')
    return codePoints(text) === block.chars ? text : undefined
  }

  // The newest complete copy for a campaign and cycle.
  copyFor(campaignId: string, cycle: number): RptExportCopy | undefined {
    return this.newest.get(`${cycle}\u0000${campaignId}`)
  }

  seen(): RptExportSeen {
    // A block still open when the log ends was cut short too.
    return { copies: this.copies, cutShort: this.cutShort + (this.open ? 1 : 0), campaigns: this.seenCampaigns }
  }
}

export type RptExportPick = { ok: true; copy: RptExportCopy; cutShort: number } | { ok: false; message: string }

// The copy for the mission in play, or a message saying what the log holds instead.
export function pickRptExport(reader: RptExportReader, campaignId: string, cycle: number): RptExportPick {
  const seen = reader.seen()
  const copy = reader.copyFor(campaignId, cycle)
  if (copy) return { ok: true, copy, cutShort: seen.cutShort }
  if (seen.copies === 0) {
    return {
      ok: false,
      message:
        seen.cutShort > 0
          ? 'The log has an export from RW_2, but it was cut short (the game or server stopped while writing it). Paste the #rwexport text instead.'
          : 'This log has no export from RW_2 in it. Choose the RPT of the machine that hosted the mission (a dedicated server writes it in its profiles folder), from a session with RW_2 0.9.20 or later.'
    }
  }
  const cycles = seen.campaigns.get(campaignId)
  if (!cycles) {
    const others = [...seen.campaigns.keys()].map((c) => (c === '' ? '(no campaign ID)' : `"${c}"`)).join(', ')
    return { ok: false, message: `This log has exports, but none for this campaign. It holds exports for ${others}. Was this the right log, and did the mission use this campaign's rw_import.txt?` }
  }
  const list = [...cycles].sort((a, b) => a - b).join(', ')
  return { ok: false, message: `This log has exports for this campaign, but not for the mission in play (cycle ${cycle}); it holds cycle ${list}. Choose the log from this mission's session.` }
}

// The whole of a log given as text (tests, small logs).
export function readRptExport(rpt: string, campaignId: string, cycle: number): RptExportPick {
  const reader = new RptExportReader()
  for (const line of rpt.split('\n')) reader.push(line)
  return pickRptExport(reader, campaignId, cycle)
}
