import { describe, expect, it } from 'vitest'
import { directivesFor, sortWarnings, expectedAfter, parseRpt, rolledAbsent, runFolderOf, simulateGame, writeDirectives } from '../src/shared/e2e/harness'
import { readExport } from '../src/shared/rw2/exportDocument'
import { emplacedFrom } from '../src/shared/mission'
import { parseSqf } from '../src/shared/sqf/codec'
import { remainsFrom } from '../src/shared/remains'

const importText = (ids: [string, string][]) =>
  `[["header",[["type","import"],["campaignId","RW_E2E_1"],["map","rtbf_tien_giang"],["cycle",3],["formatVersion",1]]],["state",[]],["instructions",[${ids
    .map(([type, id]) => `[["type","${type}"],["id","${id}"],["grid","04520873"]]`)
    .join(',')}]],["settings",[]]]`

describe('end-to-end harness', () => {
  it("reads RW_2's OK, WARN and FAIL directive lines, a WARN as not ok (the emplacecheck before the export)", () => {
    const run = parseRpt(
      [
        ' 7:41:30 RWT DIRECTIVE OK emplacecheck 04420420 : 2 of 2 placed munition(s) still in place before the export',
        ' 7:41:30 RWT DIRECTIVE WARN emplacecheck 04420420 : 1 of 2 placed munition(s) still in place before the export; gone: APERSMine_Range_Ammo at 04420424 at 312 s (10 s after placement)',
        ' 7:41:30 RWT DIRECTIVE FAIL kill footPatrol_1_1 : no such instruction'
      ].join('\n')
    )
    expect(run.directives).toEqual([
      { verb: 'emplacecheck', target: '04420420', ok: true, detail: '2 of 2 placed munition(s) still in place before the export' },
      { verb: 'emplacecheck', target: '04420420', ok: false, warn: true, detail: '1 of 2 placed munition(s) still in place before the export; gone: APERSMine_Range_Ammo at 04420424 at 312 s (10 s after placement)' },
      { verb: 'kill', target: 'footPatrol_1_1', ok: false, detail: 'no such instruction' }
    ])
  })

  it('reads a simulated run back: instructions, directives and the export', () => {
    const sim = simulateGame(importText([['destroy', 'destroy_3_1'], ['footPatrol', 'footPatrol_3_1']]), [['destroy', 'destroy_3_1'], ['kill', 'footPatrol_3_1']], 'r1')
    const run = parseRpt(sim.rpt)
    expect(run.started && run.done).toBe(true)
    expect(run.loaded).toEqual({ campaignId: 'RW_E2E_1', cycle: 3, count: 2 })
    expect(run.instructions.map((i) => [i.id, i.status])).toEqual([['destroy_3_1', 'PASS'], ['footPatrol_3_1', 'PASS']])
    expect(run.directives.every((d) => d.ok)).toBe(true)
    expect(run.exportProblems).toEqual([])
    expect(run.export).toBe(sim.export)
    const doc = readExport(run.export!).doc!
    expect(expectedAfter('destroy', 'destroy', doc.results.get('destroy_3_1'))!.ok).toBe(true)
    expect(expectedAfter('kill', 'footPatrol', doc.results.get('footPatrol_3_1'))!.ok).toBe(true)
    // RW_2 reports no "wiped" status for a patrol: kia reaches its groupSize.
    expect(doc.results.get('footPatrol_3_1')!.get('status')).toBeUndefined()
  })

  it('knows a near ambush RW_2 rolled absent, as in its export, from one that spawned', () => {
    const row = (status: string, spawnCount: number) => new Map<string, never>([['status', status as never], ['spawnCount', spawnCount as never]])
    expect(rolledAbsent('nearAmbush', row('inactive', 0))).toBe(true)
    expect(rolledAbsent('nearAmbush', row('active', 4))).toBe(false)
    expect(rolledAbsent('footPatrol', row('inactive', 0))).toBe(false)
    expect(rolledAbsent('nearAmbush', undefined)).toBe(false)
  })

  it('emplaces a claymore and a mine, reported under the result the next day takes back', () => {
    const sim = simulateGame(importText([['footPatrol', 'footPatrol_3_1']]), [['emplace', '04520873']], 'r2')
    const run = parseRpt(sim.rpt)
    // RW_2's runner looks again before the export at what it placed (`emplacecheck`).
    expect(run.directives).toEqual([expect.objectContaining({ verb: 'emplace', target: '04520873', ok: true }), expect.objectContaining({ verb: 'emplacecheck', target: '04520873', ok: true })])
    const rows = (parseSqf(emplacedFrom(readExport(run.export!).doc)!) as [string, unknown][][]).map((r) => new Map(r))
    expect(rows.map((r) => r.get('ammo'))).toEqual(['ClaymoreDirectionalMine_Remote_Ammo', 'APERSMine_Range_Ammo'])
    expect(rows[0]!.get('pos')).toEqual([4520, 8730, 0])
    expect(rows[0]!.get('owner')).not.toBe('')
  })

  it('kills the test player twice and bags the second body, reported as one body and one bag the app reads', () => {
    const sim = simulateGame(importText([['footPatrol', 'footPatrol_3_1']]), [['die', '04520873'], ['die', '04600880'], ['bag', '04600880']], 'r3')
    const run = parseRpt(sim.rpt)
    expect(run.directives.map((d) => [d.verb, d.target, d.ok])).toEqual([['die', '04520873', true], ['die', '04600880', true], ['bag', '04600880', true]])
    const report = remainsFrom(readExport(run.export!).doc)!
    expect(report.inField.map((r) => [r.id, r.kind])).toEqual([['RM3-1', 'body'], ['RM3-2', 'bag']])
    expect(report.inField[0]!.pos).toEqual([4523, 8730, 0])
    expect(report.removed).toEqual([])
    // The next day's import sends them back: the stand-in reports them again, and logs what it put back at load.
    const back = importText([['footPatrol', 'footPatrol_3_1']]).replace('["settings",[]]', `["settings",[["remains",[["remains",[[["id","RM3-1"],["kind","body"],["pos",[4523,8730,0]]]]]]]]]`)
    const next = simulateGame(back, [], 'r4')
    expect(next.rpt).toMatch(/RWT IMPORT REMAINS 1 body\/bag\(s\) in place at load/)
    expect(remainsFrom(readExport(parseRpt(next.rpt).export!).doc)!.inField.map((r) => r.id)).toEqual(['RM3-1'])
  })

  it('rebuilds an export split into parts and lines, keeping spaces', () => {
    const text = 'a'.repeat(950) + '\n  b c '
    const rpt = [
      ' 1:00:00 RWT AUTO start at 1 s',
      ` 1:00:01 RWT EXPORT begin 2 ${text.length}`,
      ` 1:00:01 RWT EXPORT line 1 2 ${'a'.repeat(50)}`,
      ` 1:00:01 RWT EXPORT line 1 1 ${'a'.repeat(900)}`,
      ' 1:00:01 RWT EXPORT line 2 1   b c ',
      ` 1:00:01 RWT EXPORT end ${text.length}`,
      ' 1:00:02 RWT AUTO done at 2 s'
    ].join('\r\n')
    const run = parseRpt(rpt)
    expect(run.exportProblems).toEqual([])
    expect(run.export).toBe(text)
  })

  it('flags an export cut short, warnings, import errors and script errors', () => {
    const rpt = [
      'RWT AUTO start at 1 s',
      'RWT IMPORT ERROR _import - : Campaign ID is X, module expects Y.',
      'RWT IMPORT WARN camp_3_1 camp : Camp: no flat ground || Core: grid off map',
      ' 1:00:00 Error in expression <foo>',
      'RWT EXPORT begin 1 10',
      'RWT EXPORT line 1 1 abc'
    ].join('\n')
    const run = parseRpt(rpt)
    expect(run.done).toBe(false)
    expect(run.importErrors).toEqual(['Campaign ID is X, module expects Y.'])
    expect(run.instructions[0]!.warnings).toEqual(['Camp: no flat ground', 'Core: grid off map'])
    expect(run.scriptErrors).toBe(1)
    expect(run.exportProblems.length).toBeGreaterThan(0)
  })

  it('finds the run folder on the last line', () => {
    expect(runFolderOf('Build done.\r\nRWT RUN FOLDER C:\\Temp\\RW_test_run\\x\r\n')).toBe('C:\\Temp\\RW_test_run\\x')
    expect(runFolderOf('nothing')).toBeUndefined()
  })

  it('scripts one objective and one group before a RON, and every task on the last day', () => {
    const ins = [
      { id: 'camp_1_1', type: 'camp' },
      { id: 'destroy_1_2', type: 'destroy' },
      { id: 'footPatrol_1_1', type: 'footPatrol' },
      { id: 'photograph_1_1', type: 'photograph' },
      { id: 'genericObjective_1_1', type: 'genericObjective', scenery: true }
    ]
    expect(directivesFor(ins, false)).toEqual([['destroy', 'destroy_1_2'], ['kill', 'footPatrol_1_1']])
    // A camp reports no status, so it is never scripted as destroyed; a site already destroyed is left alone.
    expect(directivesFor([...ins.slice(0, 1), { ...ins[1]!, status: 'destroyed' }, ...ins.slice(2)], true)).toEqual([['complete', 'photograph_1_1'], ['kill', 'footPatrol_1_1']])
    expect(writeDirectives([['destroy', 'camp_1_1']])).toBe('[["destroy", "camp_1_1"]]')
  })

  it('scripts the lead’s target first, and completes an HVT only when it is the target', () => {
    const ins = [
      { id: 'footPatrol_1_1', type: 'footPatrol' },
      { id: 'footPatrol_1_2', type: 'footPatrol', leadTarget: true },
      { id: 'hvt_1_1', type: 'hvt' }
    ]
    expect(directivesFor(ins, false)).toEqual([['kill', 'footPatrol_1_2']])
    expect(directivesFor(ins, true)).toEqual([['kill', 'footPatrol_1_2']])
    expect(directivesFor([{ ...ins[0]! }, { id: 'hvt_1_1', type: 'hvt', leadTarget: true }], true)).toEqual([['complete', 'hvt_1_1'], ['kill', 'footPatrol_1_1']])
  })

  it('reads an export the way RW_2 writes it: one str line, doubled quotes, nested arrays, negatives, booleans', () => {
    const line =
      '[["header",[["type","export"],["campaignId","RW_E2E_1"],["map","rtbf_tien_giang"],["cycle",3],["formatVersion",1]]],["results",[' +
      '["destroy_3_1",[["type","destroy"],["status","destroyed"],["progress",1],["grid","04520873"],["completedBy","B Alpha 1-1:1 (Point)"],["completedAt",1234.5],["detected",false],["kia",0],["enemyKilled",3],["contacts",[]],["targetClass","Land_vn_fuel_drum"],["deliveries",0]]],' +
      '["kitCarson_3_1",[["status","heard"],["grid","03760641"],["heard",[["He says ""the boats come at night"" and points north","One-Zero","7656119","B Alpha 1-1","","","03760641",-1]]]]],' +
      '["footPatrol_3_1",[["routeMode","loop"],["routeLength",812.4],["spawnCount",1],["detected",true],["kia",6],["enemyKilled",0],["contacts",[[1,"04520873",-12.5]]],["groupSize",6]]],' +
      '["weather",[["date",[1966,2,3]],["time",6.5],["weather","overcast"]]]' +
      ']]]'
    const run = parseRpt([`RWT EXPORT begin 1 ${line.length}`, `RWT EXPORT line 1 1 ${line.slice(0, 900)}`, `RWT EXPORT line 1 2 ${line.slice(900)}`, `RWT EXPORT end ${line.length}`].join('\r\n'))
    expect(run.exportProblems).toEqual([])
    const { doc, issues } = readExport(run.export!)
    expect(issues.filter((i) => i.level === 'error')).toEqual([])
    expect(expectedAfter('destroy', 'destroy', doc!.results.get('destroy_3_1'))!.ok).toBe(true)
    expect(expectedAfter('kill', 'footPatrol', doc!.results.get('footPatrol_3_1'))!.ok).toBe(true)
    const heard = doc!.results.get('kitCarson_3_1')!.get('heard') as unknown[][]
    expect(heard[0]![0]).toBe('He says "the boats come at night" and points north')
    expect(heard[0]![7]).toBe(-1)
    expect(doc!.results.get('weather')!.get('time')).toBe(6.5)
  })

  it('counts the stash warning as expected and every other warning as not', () => {
    const stash = "Logistics Route: Logistics Route 'logisticsRoute_1_1' stash stage 2 has no composition, so nothing marks it."
    const trail = "Logistics Route: Logistics Route 'logisticsRoute_1_1' stage 5 has no trail for part of its way, so the mules walk straight there."
    expect(sortWarnings([stash])).toEqual({ expected: [stash], other: [] })
    expect(sortWarnings([stash, trail])).toEqual({ expected: [stash], other: [trail] })
    expect(sortWarnings([])).toEqual({ expected: [], other: [] })
  })
})
