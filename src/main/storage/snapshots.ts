import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { SnapshotWhy } from '../../shared/campaign'

// A campaign's snapshots: whole copies of its save file, in a folder of its own (snapshots/<campaign id>). The app
// makes one before a mission is sent, debriefed or held overnight (`missionIo` in missions.ts), and the three kinds below:
// before it brings an older file up to date, before it puts a snapshot back, and before a campaign is ended. Only files named here are ever listed
// or dropped.

const NAMED = /^(?:cycle-\d+-before-(issue|debrief|ron)|before-(upgrade|restore|end)-\d{8}T\d{9}Z)\.sqlite$/

// How many copies from before an upgrade, from before a restore, and from before an ending, are kept for each campaign.
export const COPIES_KEPT = 3

export interface SnapshotFile {
  name: string
  why: SnapshotWhy
  // When the campaign was last changed before the copy was made: a copy keeps its file's own time.
  at: string
}

export function snapshotFiles(folder: string): SnapshotFile[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder).flatMap((name) => {
    const m = NAMED.exec(name)
    return m ? [{ name, why: (m[1] ?? m[2]) as SnapshotWhy, at: statSync(join(folder, name)).mtime.toISOString() }] : []
  })
}

// Copies a campaign's file aside. Throws when the copy could not be made whole: what was to follow must then not happen.
export function keepCopy(folder: string, file: string, why: 'upgrade' | 'restore' | 'end', now = new Date()): void {
  mkdirSync(folder, { recursive: true })
  const name = `before-${why}-${now.toISOString().replace(/[-:.]/g, '')}.sqlite`
  const part = join(folder, `${name}.part`)
  try {
    copyFileSync(file, part)
    renameSync(part, join(folder, name))
  } catch (e) {
    rmSync(part, { force: true })
    throw e
  }
  // Their names carry the time they were made, so they sort oldest first.
  const older = snapshotFiles(folder).filter((s) => s.why === why && s.name !== name).map((s) => s.name).sort()
  for (const old of older.slice(0, Math.max(0, older.length - (COPIES_KEPT - 1)))) {
    try {
      rmSync(join(folder, old))
    } catch {
      // One held open is left for next time.
    }
  }
}
