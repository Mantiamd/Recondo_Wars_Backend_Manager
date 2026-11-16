// What RW_2 currently accepts and reports, read from the mod's source (never changed by this app).
// Re-check against ..\RW_2\addons\rw_core\functions when the mod changes:
//   instruction types: fn_init*.sqf (RW_fnc_registerInstruction)
//   settings sections: calls to RW_fnc_getSettings
//   fixed result IDs: RW_fnc_claimId calls with a literal ID

export const FORMAT_VERSION = 1

export const INSTRUCTION_TYPES = [
  'areaArsenal',
  'areaPatrol',
  'camp',
  'convoy',
  'destroy',
  'disableRations',
  'footPatrol',
  'generic',
  'homeBase',
  'hvt',
  'intelTurnIn',
  'jip',
  'photograph',
  'poo',
  'pow',
  'reinforcements',
  'soilSample',
  'spectator',
  'staticDefense',
  'tracker',
  'waterwayAmbience',
  'wiretap'
] as const

export type InstructionType = (typeof INSTRUCTION_TYPES)[number]

export const SETTINGS_SECTIONS = ['aiTweaks', 'playerOptions', 'radio', 'smarterAA', 'weather'] as const

// Mission-wide systems report under these IDs instead of an instruction's ID.
export const FIXED_RESULT_IDS = ['radio', 'smarterAA'] as const

export const SIDES = ['east', 'west', 'independent', 'civilian'] as const

export function isInstructionType(type: string): type is InstructionType {
  return (INSTRUCTION_TYPES as readonly string[]).includes(type)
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
