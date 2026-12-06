import { describe, expect, it } from 'vitest'
import { readRptExport, RptExportReader, rptExportLine } from '../src/shared/rw2/rptExport'

// A block as RW_2 0.9.20's fn_exportLog.sqf writes it: chunks of 900 characters (code points) after the RPT's time prefix.
function block(n: number, source: string, cycle: number, campaignId: string, text: string, opts: { cut?: boolean; dropLine?: number; chars?: number } = {}) {
  const codes = Array.from(text)
  const parts = Math.max(1, Math.ceil(codes.length / 900))
  const chars = opts.chars ?? codes.length
  const lines = [` 1:23:45 RW EXPORT begin ${n} ${source} ${cycle} ${parts} ${chars} ${campaignId}`]
  for (let p = 0; p < parts; p++) {
    if (opts.dropLine === p + 1) continue
    lines.push(` 1:23:46 RW EXPORT line ${n} ${p + 1} ${codes.slice(p * 900, (p + 1) * 900).join('')}`)
  }
  if (!opts.cut) lines.push(` 1:23:47 RW EXPORT end ${n} ${chars}`)
  return lines.join('\r\n')
}

const noise = ' 1:20:00 Some other mod: hello\r\n 1:20:01 RWT EXPORT begin 1 5\r\n 1:20:02 "quoted line"'
const CAMPAIGN = 'Recon Campaign 7'
const long = (tag: string) => `[["campaignId","${CAMPAIGN}"],["tag","${tag}"],["pad","${'x'.repeat(2000)}"]]`

describe('reading the export from the RPT', () => {
  it('joins the chunks of a long export verbatim, with the campaign ID holding spaces', () => {
    const text = long('a')
    const found = readRptExport([noise, block(1, 'auto', 3, CAMPAIGN, text), noise].join('\r\n'), CAMPAIGN, 3)
    expect(found.ok).toBe(true)
    if (found.ok) {
      expect(found.copy.text).toBe(text)
      expect(found.copy.source).toBe('auto')
    }
  })

  it('takes the newest complete copy in the file, whatever its source or number', () => {
    const rpt = [
      block(1, 'admin', 3, CAMPAIGN, long('admin')),
      block(2, 'auto', 3, CAMPAIGN, long('auto')),
      block(3, 'leave', 3, CAMPAIGN, long('leave')),
      // A second mission in the same log counts from 1 again: it is still the newer one.
      block(1, 'end', 3, CAMPAIGN, long('end'))
    ].join('\r\n')
    const found = readRptExport(rpt, CAMPAIGN, 3)
    expect(found.ok && found.copy.text).toBe(long('end'))
  })

  it('skips a copy cut short and falls back to the one before it', () => {
    for (const bad of [{ cut: true }, { dropLine: 2 }, { chars: 10 }]) {
      const rpt = [block(1, 'auto', 3, CAMPAIGN, long('good')), block(2, 'end', 3, CAMPAIGN, long('bad'), bad)].join('\r\n')
      const found = readRptExport(rpt, CAMPAIGN, 3)
      expect(found.ok && found.copy.text).toBe(long('good'))
      expect(found.ok && found.cutShort).toBe(1)
    }
  })

  it('keeps a chunk ending in a space and counts characters, not UTF-16 units', () => {
    const text = `["Nguyễn Văn 🙂",${' '.repeat(899)}]`
    const found = readRptExport(block(1, 'auto', 0, CAMPAIGN, text), CAMPAIGN, 0)
    expect(found.ok && found.copy.text).toBe(text)
  })

  it('reads an empty campaign ID', () => {
    const found = readRptExport(block(1, 'auto', 2, '', '[]'), '', 2)
    expect(found.ok && found.copy.text).toBe('[]')
  })

  it('picks the campaign and cycle asked for', () => {
    const rpt = [block(1, 'auto', 3, CAMPAIGN, '["mine"]'), block(1, 'auto', 3, 'Other', '["other"]'), block(2, 'auto', 4, CAMPAIGN, '["later"]')].join('\n')
    expect(readRptExport(rpt, CAMPAIGN, 3)).toMatchObject({ ok: true, copy: { text: '["mine"]' } })
    expect(readRptExport(rpt, CAMPAIGN, 4)).toMatchObject({ ok: true, copy: { text: '["later"]' } })
  })

  it('says what the log holds when nothing fits', () => {
    const none = readRptExport(noise, CAMPAIGN, 3)
    expect(!none.ok && none.message).toMatch(/no export from RW_2/)
    const cut = readRptExport(block(1, 'auto', 3, CAMPAIGN, '[]', { cut: true }), CAMPAIGN, 3)
    expect(!cut.ok && cut.message).toMatch(/cut short/)
    const other = readRptExport(block(1, 'auto', 3, 'Other', '[]'), CAMPAIGN, 3)
    expect(!other.ok && other.message).toMatch(/none for this campaign.*"Other"/)
    const cycle = readRptExport(block(1, 'auto', 2, CAMPAIGN, '[]'), CAMPAIGN, 3)
    expect(!cycle.ok && cycle.message).toMatch(/cycle 3.*cycle 2/)
  })

  it('leaves the test runner’s RWT EXPORT lines alone', () => {
    expect(rptExportLine(' 1:00:00 RWT EXPORT begin 1 5')).toBeUndefined()
    const reader = new RptExportReader()
    for (const line of noise.split('\r\n')) reader.push(line)
    expect(reader.seen().copies).toBe(0)
  })
})

describe('sources', () => {
  it('takes a copy written when a player left, and any source RW_2 may add later', () => {
    for (const source of ['leave', 'someday']) {
      const found = readRptExport(block(1, source, 3, CAMPAIGN, '["x"]'), CAMPAIGN, 3)
      expect(found.ok && found.copy.source).toBe(source)
    }
  })
})
