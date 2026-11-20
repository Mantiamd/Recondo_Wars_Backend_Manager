import { INSTRUCTION_SYSTEMS, REGISTRY, SECTION_SYSTEMS } from './registry'

// What RW_2 currently accepts and reports. The lists come from the registry, which is built from the mod's own
// source (see registry.ts), so they change when the registry is rebuilt and never by hand.

export const FORMAT_VERSION = REGISTRY.formatVersion

export const INSTRUCTION_TYPES: readonly string[] = INSTRUCTION_SYSTEMS.map((s) => s.id)

export const SETTINGS_SECTIONS: readonly string[] = SECTION_SYSTEMS.map((s) => s.id)

// Mission-wide systems report under these IDs instead of an instruction's ID.
export const FIXED_RESULT_IDS: readonly string[] = REGISTRY.fixedResultIds

export const SIDES = ['east', 'west', 'independent', 'civilian'] as const

export function isInstructionType(type: string): boolean {
  return INSTRUCTION_TYPES.includes(type)
}

// Same rule as RW_fnc_gridToPos: eight digits once spaces are removed. Whether the square is on the map needs the
// map's size, so that check is optional.
export function normalizeGrid(grid: string): string | undefined {
  const digits = grid.split(' ').join('')
  return /^[0-9]{8}$/.test(digits) ? digits : undefined
}

export function gridInMap(grid: string, worldSize: number): boolean {
  const digits = normalizeGrid(grid)
  if (!digits) return false
  const east = Number(digits.slice(0, 4)) * 10 + 5
  const north = Number(digits.slice(4)) * 10 + 5
  return east <= worldSize && north <= worldSize
}
