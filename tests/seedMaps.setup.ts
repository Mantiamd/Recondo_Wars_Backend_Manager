import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'
import { seedBundledMaps } from '../src/main/bundledMaps'
import { MapStore } from '../src/main/storage/mapStore'

declare module 'vitest' {
  export interface ProvidedContext {
    seededMaps: string
  }
}

// The app's own maps read into a map library once for the whole run; each test file takes a copy (seededMaps.ts).
export default async function setup(project: TestProject) {
  const dir = mkdtempSync(join(tmpdir(), 'rwbm-seeded-maps-'))
  await seedBundledMaps(new MapStore(dir), join(import.meta.dirname, '..', 'resources', 'maps'))
  project.provide('seededMaps', dir)
  return () => rmSync(dir, { recursive: true, force: true })
}
