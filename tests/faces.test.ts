import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FACES, prisonerClasses, voiceOf } from '../src/shared/cast'
import data from '../src/shared/faces.json'

// The character faces (faces.json) against RW_2's own configs and catalogue. Read-only: this project never writes to
// RW_2. Point RW2_PATH elsewhere if the mod isn't next to this project.
const rw2 = process.env.RW2_PATH ?? fileURLToPath(new URL('../../RW_2/', import.meta.url))
const sets = data.sets as Record<string, { label: string; people: string; addon: string }>
const available = Object.values(sets).every((s) => existsSync(join(rw2, 'addons', s.addon, 'config.cpp')))

describe('the character faces', () => {
  it('are plain faces only, each once, in a known set', () => {
    expect(FACES.length).toBeGreaterThan(0)
    expect(FACES.filter((f) => f.face.endsWith('_camo'))).toEqual([])
    expect(new Set(FACES.map((f) => f.face)).size).toBe(FACES.length)
    for (const f of FACES) expect(Object.keys(sets), f.face).toContain(f.set)
  })

  it('each system uses known sets, and every prisoner is American or Vietnamese', () => {
    for (const [system, use] of Object.entries(data.uses)) for (const set of use.sets) expect(Object.keys(sets), system).toContain(set)
    expect(data.uses.pow.sets).toContain('usAdvisors')
    expect(data.uses.brightlight.sets).toEqual(['usAdvisors'])
    for (const system of ['hvt', 'kitCarson']) expect((data.uses as Record<string, { sets: string[] }>)[system]!.sets).not.toContain('usAdvisors')
    for (const p of prisonerClasses()) expect(['american', 'vietnamese'], p.classname).toContain(p.people)
    expect(prisonerClasses().some((p) => p.people === 'vietnamese')).toBe(true)
  })

  it('a Vietnamese face always has the same Chinese voice; an American keeps his own', () => {
    const vietnamese = FACES.find((f) => f.set === 'pru')!
    expect(voiceOf(vietnamese)).toMatch(/^Male0[123]CHI$/)
    expect(voiceOf(vietnamese)).toBe(voiceOf({ ...vietnamese }))
    expect(voiceOf(FACES.find((f) => f.set === 'usAdvisors')!)).toBe('')
  })
})

describe.skipIf(!available)(`the faces in RW_2 (${rw2})`, () => {
  it('every plain face in the mod is listed, in the set of its addon, and nothing else', () => {
    const inMod: { face: string; set: string }[] = []
    for (const [set, { addon }] of Object.entries(sets)) {
      const config = readFileSync(join(rw2, 'addons', addon, 'config.cpp'), 'utf8')
      for (const m of config.matchAll(/class (rtbf_cc_\w+)\s*:/g)) if (!m[1]!.endsWith('_camo')) inMod.push({ face: m[1]!, set })
    }
    expect(FACES.map((f) => ({ face: f.face, set: f.set })).sort((a, b) => a.face.localeCompare(b.face))).toEqual(inMod.sort((a, b) => a.face.localeCompare(b.face)))
  })

  it('each face has the name and age RW_2’s catalogue gives it', () => {
    const catalogue = readFileSync(join(rw2, 'docs', 'CHARACTERS.md'), 'utf8')
    for (const f of FACES) expect(catalogue, f.face).toContain(`| ${f.name} | ${f.age} | ${f.looks} | \`${f.face}\` |`)
  })
})
