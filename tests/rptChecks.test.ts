import { describe, expect, it } from 'vitest'
import { recordHookScript, rptChecks } from '../src/shared/e2e/rptChecks'

const ID = 'E2E_TEST'
// As fn_exportRequest.sqf writes it.
const EXPORT = `[["header",[["type","export"],["campaignId","${ID}"],["map","rtbf_tien_giang"],["cycle",1],["formatVersion",1]]],["results",[]]]`
const block = (n: number, text: string) =>
  [` 1:00:00 RW EXPORT begin ${n} auto 1 1 ${Array.from(text).length} ${ID}`, ` 1:00:00 RW EXPORT line ${n} 1 ${text}`, ` 1:00:01 RW EXPORT end ${n} ${Array.from(text).length}`]

const rpt = [
  ...block(1, EXPORT),
  ` 1:00:02 RW Spawn "${ID}" 1 "A1" 2:10,2:11`,
  ` 1:00:03 RW Despawn "${ID}" 1 "A1" cache 2:10`,
  ` 1:00:04 RW Spawn "${ID}" 1 "Z9" 2:12`,
  ' 1:00:05 BAR1|7|[["entity",120,3,0,2,[65],[66],false]]',
  ' 1:00:05 BAR1|8|[[120,3,4,["O_Soldier_F","Nguyen","2:11"]]]',
  ' 1:00:05 BAR1|9|[[120,4,4,["B_Soldier_F","Player","3:1"]]]'
].join('\r\n')

const levels = (checks: { level: string; what: string }[]) => checks.map((c) => `${c.level}: ${c.what}`)

describe('the e2e RPT checks', () => {
  it('reads the export copy, the spawn lines and the recording', () => {
    const { checks } = rptChecks({ rpt, campaignId: ID, cycle: 1, sent: ['A1', 'B2'], runnerExport: EXPORT, recorded: true })
    const text = levels(checks)
    expect(text).toContainEqual(expect.stringMatching(/^pass: .*copy 1 \(auto.*same as the runner's own export/))
    expect(text).toContainEqual(expect.stringMatching(/^pass: RW_2's spawn lines: 3 men and vehicles from 2 instructions; 2 still there at the end; gone: cache 1/))
    expect(text).toContainEqual(expect.stringMatching(/^info: Sent instructions with no spawn line.*B2/))
    expect(text).toContainEqual(expect.stringMatching(/^warn: Spawn lines name instructions that were not sent: Z9/))
    expect(text).toContainEqual('pass: The recorder wrote 3 BAR1 lines.')
    expect(text).toContainEqual(expect.stringMatching(/^info: 1 of the 2 netIds the recorder named match/))
  })

  it('warns when the log is behind the runner, and fails a recording with no BAR1 lines', () => {
    const plain = rpt.split('\r\n').filter((l) => !l.includes('BAR1|')).join('\n')
    const text = levels(rptChecks({ rpt: plain, campaignId: ID, cycle: 1, sent: ['A1'], runnerExport: EXPORT.replace('[]', '[1]'), recorded: true }).checks)
    expect(text).toContainEqual(expect.stringMatching(/^warn: .*differs from the runner's own export/))
    expect(text).toContainEqual(expect.stringMatching(/^fail: The run was recorded, but the RPT has no BAR1 lines/))
  })

  it('passes a copy whose only difference is the game clock', () => {
    const timed = (t: string) => EXPORT.replace('["results",[]]', `["results",[["ron",[["type","ron"],["time","${t}"]]]]]`)
    const clockRpt = block(1, timed('06:01')).join('\n')
    const text = levels(rptChecks({ rpt: clockRpt, campaignId: ID, cycle: 1, sent: [], runnerExport: timed('06:03'), recorded: false }).checks)
    expect(text).toContainEqual(expect.stringMatching(/^pass: .*apart from the game clock/))
  })

  it('says so when the log has no export or spawn lines', () => {
    const text = levels(rptChecks({ rpt: ' 1:00:00 nothing', campaignId: ID, cycle: 1, sent: [], recorded: false }).checks)
    expect(text).toContainEqual(expect.stringMatching(/^warn: RW_2's export copies in the RPT: This log has no export/))
    expect(text).toContainEqual(expect.stringMatching(/^warn: No RW Spawn lines/))
  })

  it('writes a hook that installs the recorder and checks it is in', () => {
    const hook = recordHookScript("C:\Tools\O'Neil\recorder\Install-Recorder.ps1")
    expect(hook).toContain("-File 'C:\Tools\O''Neil\recorder\Install-Recorder.ps1' -MissionPath $MissionPath")
    expect(hook).toContain('-RequireInstalled')
    expect(hook).toMatch(/param\(\[Parameter\(Mandatory\)\]\[string\]\$MissionPath\)/)
  })
})
