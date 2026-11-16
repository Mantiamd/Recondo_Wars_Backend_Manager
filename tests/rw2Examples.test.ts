import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readImport, writeImport } from '../src/shared/rw2/importDocument'
import { parseSqf, writeSqf } from '../src/shared/sqf/codec'

// Reads the RW_2 mod's example files to prove the codec matches the real format. Read-only: this project never
// writes to RW_2. Point RW2_PATH elsewhere if the mod isn't next to this project.
const rw2 = process.env.RW2_PATH ?? fileURLToPath(new URL('../../RW_2/', import.meta.url))
const examplesDir = join(rw2, 'examples')
const available = existsSync(examplesDir)
const files = available ? readdirSync(examplesDir).filter((f) => f.endsWith('.txt')) : []
const importFiles = files.filter((f) => f.startsWith('rw_import'))

describe.skipIf(!available)(`RW_2 examples (${examplesDir})`, () => {
  it('finds example files', () => {
    expect(importFiles.length).toBeGreaterThan(0)
  })

  it.each(files)('%s parses and round-trips', (file) => {
    const value = parseSqf(readFileSync(join(examplesDir, file), 'utf8'))
    expect(parseSqf(writeSqf(value))).toEqual(value)
  })

  it.each(importFiles)('%s is an import RW_2 would load', (file) => {
    const { doc, issues } = readImport(readFileSync(join(examplesDir, file), 'utf8'))
    expect(issues.filter((i) => i.level === 'error')).toEqual([])
    expect(doc).toBeDefined()
  })

  it.each(importFiles)('%s survives write and read unchanged', (file) => {
    const first = readImport(readFileSync(join(examplesDir, file), 'utf8')).doc!
    const second = readImport(writeImport(first)).doc!
    expect(second).toEqual(first)
  })
})
