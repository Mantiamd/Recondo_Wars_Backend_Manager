import { cpSync } from 'node:fs'
import { inject } from 'vitest'
import type { MapStore } from '../src/main/storage/mapStore'

// Fills a test's empty map library with the app's own maps, as the app does at start (seedBundledMaps), from the copy
// made once for the run (seedMaps.setup.ts): reading all of them takes seconds in every file.
export const seedMaps = (maps: MapStore): void => cpSync(inject('seededMaps'), maps['dir'], { recursive: true })
