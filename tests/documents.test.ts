import { describe, expect, it } from 'vitest'
import { checkExport, readExport, summarizeResults } from '../src/shared/rw2/exportDocument'
import { readImport, validateImport, writeImport, type ImportDocument } from '../src/shared/rw2/importDocument'
import { writeSqf, type SqfValue } from '../src/shared/sqf/codec'

const baseImport = (): ImportDocument => ({
  header: { campaignId: 'RW_TEST_1', map: 'Altis', cycle: 2 },
  state: [],
  instructions: [
    { type: 'camp', id: 'CP_A', params: new Map<string, SqfValue>([['grid', '03561310']]) },
    { type: 'pow', id: 'POW_A', params: new Map<string, SqfValue>([['grid', '0420 1250'], ['extractGrid', '04401270']]) }
  ],
  settings: new Map([['weather', new Map()]])
})

const messages = (issues: { message: string }[]): string => issues.map((i) => i.message).join(' | ')

describe('import documents', () => {
  it('writes what RW_2 expects in the header', () => {
    const { doc, issues } = readImport(writeImport(baseImport()))
    expect(issues).toEqual([])
    expect(doc?.header).toEqual({ campaignId: 'RW_TEST_1', map: 'Altis', cycle: 2 })
    expect(writeImport(baseImport())).toContain('["formatVersion", 1]')
  })

  it('refuses duplicate IDs', () => {
    const doc = baseImport()
    doc.instructions[1]!.id = 'CP_A'
    expect(messages(validateImport(doc))).toMatch(/used more than once/)
  })

  it('refuses a missing ID', () => {
    const doc = baseImport()
    doc.instructions[0]!.id = '  '
    expect(validateImport(doc).some((i) => i.level === 'error')).toBe(true)
  })

  it('checks the grid key', () => {
    const doc = baseImport()
    doc.instructions[0]!.params.set('grid', '0356131')
    doc.instructions[1]!.params.set('grid', 4201250)
    const issues = validateImport(doc)
    expect(issues.filter((i) => i.level === 'error')).toHaveLength(2)
  })

  it('leaves type-specific grid keys to the registry', () => {
    const doc = baseImport()
    doc.instructions[0]!.params.set('startGrid', 'edge')
    expect(validateImport(doc)).toEqual([])
  })

  it('checks grids against the map size when known', () => {
    const doc = baseImport()
    doc.instructions[0]!.params.set('grid', '99999999')
    expect(messages(validateImport(doc, { worldSize: 30720 }))).toMatch(/outside the map/)
  })

  it('warns about unsupported types and settings sections', () => {
    const doc = baseImport()
    doc.instructions[0]!.type = 'aoSelector'
    doc.settings.set('nonsense', new Map())
    const issues = validateImport(doc)
    expect(issues.every((i) => i.level === 'warning')).toBe(true)
    expect(issues).toHaveLength(2)
  })

  it('compares the header with the campaign', () => {
    const issues = validateImport(baseImport(), { campaignId: 'OTHER', map: 'Tanoa', cycle: 3 })
    expect(issues.filter((i) => i.level === 'error')).toHaveLength(3)
  })

  it('reports a file RW_2 would refuse', () => {
    expect(readImport('[["header", [["type", "export"]]]]').issues.some((i) => i.level === 'error')).toBe(true)
    expect(readImport('not sqf').issues[0]?.message).toMatch(/Not valid SQF/)
  })
})

// Built the way fn_exportRequest.sqf builds it, then written compactly like `str`.
const exportText = (header: Partial<Record<string, SqfValue>> = {}, results: SqfValue[] = []): string =>
  writeSqf([
    [
      'header',
      Object.entries({ type: 'export', campaignId: 'RW_TEST_1', map: 'Altis', cycle: 2, formatVersion: 1, ...header }).map(
        ([k, v]) => [k, v as SqfValue]
      )
    ],
    ['results', results]
  ]).replaceAll(', ', ',')

const campResult: SqfValue = ['CP_A', [['type', 'camp'], ['grid', '03561310'], ['kia', 3], ['enemyKilled', 1]]]
const powResult: SqfValue = ['POW_A', [['type', 'pow'], ['status', 'rescued'], ['kia', 5], ['enemyKilled', 0]]]
const expectation = { campaignId: 'RW_TEST_1', map: 'Altis', cycle: 2, instructionIds: ['CP_A', 'POW_A'] }

describe('export documents', () => {
  it('reads the results', () => {
    const { doc, issues } = readExport(exportText({}, [campResult, powResult]))
    expect(issues).toEqual([])
    expect(summarizeResults(doc!)).toEqual([
      { id: 'CP_A', type: 'camp', status: undefined, kia: 3, enemyKilled: 1 },
      { id: 'POW_A', type: 'pow', status: 'rescued', kia: 5, enemyKilled: 0 }
    ])
  })

  it('accepts surrounding whitespace from copy and paste', () => {
    expect(readExport(`\n  ${exportText()}  \n`).issues).toEqual([])
  })

  it('passes an export that matches the cycle in play', () => {
    const { doc } = readExport(exportText({}, [campResult, powResult, ['smarterAA', [['type', 'smarterAA']]]]))
    const check = checkExport(doc!, expectation)
    expect(check.issues).toEqual([])
    expect(check.matched).toEqual(['CP_A', 'POW_A', 'smarterAA'])
  })

  it('refuses another campaign, map or cycle', () => {
    const { doc } = readExport(exportText({ campaignId: 'X', map: 'Tanoa', cycle: 1 }, [campResult]))
    expect(checkExport(doc!, expectation).issues.filter((i) => i.level === 'error')).toHaveLength(3)
  })

  it('refuses a mission that loaded no import', () => {
    const { doc } = readExport(exportText({ cycle: -1 }))
    expect(messages(checkExport(doc!, expectation).issues)).toMatch(/no rw_import.txt/)
  })

  it('spots a different import with the same cycle number', () => {
    const { doc } = readExport(exportText({}, [['CP_OTHER', [['type', 'camp']]]]))
    expect(messages(checkExport(doc!, expectation).issues)).toMatch(/different file/)
  })

  it('warns about extra result IDs alongside matching ones', () => {
    const { doc } = readExport(exportText({}, [campResult, ['CP_EXTRA', [['type', 'camp']]]]))
    const check = checkExport(doc!, expectation)
    expect(check.issues.map((i) => i.level)).toEqual(['warning'])
    expect(check.unexpected).toEqual(['CP_EXTRA'])
  })

  it('explains text that is not an export', () => {
    expect(readExport('[["header",[["type","import"]]]]').issues[0]?.message).toMatch(/expected 'export'/)
    expect(readExport('[["header",[["type","export"]').issues[0]?.message).toMatch(/not complete/)
  })
})
