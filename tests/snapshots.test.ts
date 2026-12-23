import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { missionIo, SNAPSHOTS_KEPT } from '../src/main/missions'

vi.mock('electron', () => ({ app: {}, BrowserWindow: {}, dialog: {}, ipcMain: {} }))

describe('campaign snapshots', () => {
  let base: string
  beforeEach(() => (base = mkdtempSync(join(tmpdir(), 'rwbm-snap-'))))
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  it('keeps the newest of a campaign, and nothing of another is touched', () => {
    const file = join(base, 'CAMPAIGN.sqlite')
    writeFileSync(file, 'campaign')
    const snapshots = join(base, 'snapshots')
    mkdirSync(join(snapshots, 'OTHER'), { recursive: true })
    writeFileSync(join(snapshots, 'OTHER', 'cycle-1-before-issue.sqlite'), 'other')
    const io = missionIo(snapshots)
    const total = SNAPSHOTS_KEPT + 3
    for (let n = 1; n <= total; n++) {
      utimesSync(file, 1_000_000 + n, 1_000_000 + n)
      io.snapshot(file, `cycle-${n}-before-issue`)
      if (n === 1) writeFileSync(join(snapshots, 'CAMPAIGN', 'my own copy.sqlite'), 'mine')
    }
    const kept = readdirSync(join(snapshots, 'CAMPAIGN'))
    // A file the app did not name is left alone.
    expect(kept).toContain('my own copy.sqlite')
    expect(kept.filter((n) => n.startsWith('cycle-'))).toHaveLength(SNAPSHOTS_KEPT)
    for (const n of [1, 2, 3]) expect(kept).not.toContain(`cycle-${n}-before-issue.sqlite`)
    expect(kept).toContain(`cycle-${total}-before-issue.sqlite`)
    expect(readdirSync(join(snapshots, 'OTHER'))).toEqual(['cycle-1-before-issue.sqlite'])
  })

  it('never drops the one just made, though its campaign file carries an older time', () => {
    const file = join(base, 'CAMPAIGN.sqlite')
    writeFileSync(file, 'campaign')
    const io = missionIo(join(base, 'snapshots'))
    for (let n = 1; n <= SNAPSHOTS_KEPT; n++) {
      utimesSync(file, 1_000_000 + n, 1_000_000 + n)
      io.snapshot(file, `cycle-${n}-before-issue`)
    }
    utimesSync(file, 1, 1)
    io.snapshot(file, 'cycle-99-before-debrief')
    const kept = readdirSync(join(base, 'snapshots', 'CAMPAIGN'))
    expect(kept).toHaveLength(SNAPSHOTS_KEPT)
    expect(kept).toContain('cycle-99-before-debrief.sqlite')
  })
})
