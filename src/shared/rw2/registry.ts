import stored from './registry.json'

// The registry: everything RW_2 can be told to do, as data. It is built from the mod's source by
// registrySource.ts and stored in registry.json, so the app works without the mod beside it.
// Rebuild it after the mod changes with `npm run registry`; `npm test` fails while the two differ.

export type SettingValue = boolean | number | string | string[]

export interface RegistrySetting {
  // The key in rw_import.txt.
  key: string
  // The matching attribute of the Eden module.
  eden: string
  // "list" is a list of text. "unknown" means the mod computes the default and the type could not be read.
  type: 'bool' | 'number' | 'text' | 'list' | 'unknown'
  // What the mod uses when the setting is left out.
  default: SettingValue
  allowed?: string[]
  // The shared group of settings this one comes from (intel drops, smell, garrison, ...), if any.
  group?: string
  // The mod's own name and explanation for the setting, from its Eden module. Empty when it has none.
  label: string
  help: string
}

export interface RegistrySystem {
  // The instruction type, or the name of the settings section.
  id: string
  // "instruction": created by an entry in the instructions list, any number per mission.
  // "section": mission-wide settings, one per mission.
  kind: 'instruction' | 'section'
  label: string
  category: string
  // The Eden module class that does the same thing, when there is one.
  module: string
  description: string
  // What the mod's code says about using this from an import file.
  importNotes: string
  // Keys an instruction carries besides its settings (id, grid, composition, ...).
  fields: string[]
  settings: RegistrySetting[]
}

export interface Registry {
  formatVersion: number
  systems: RegistrySystem[]
  // Mission-wide systems report under these IDs instead of an instruction's ID.
  fixedResultIds: string[]
}

export const REGISTRY = stored as Registry

export const INSTRUCTION_SYSTEMS = REGISTRY.systems.filter((s) => s.kind === 'instruction')
export const SECTION_SYSTEMS = REGISTRY.systems.filter((s) => s.kind === 'section')

export function systemFor(kind: RegistrySystem['kind'], id: string): RegistrySystem | undefined {
  return REGISTRY.systems.find((s) => s.kind === kind && s.id === id)
}
