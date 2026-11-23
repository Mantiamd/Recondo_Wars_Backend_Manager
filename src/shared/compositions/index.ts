/// <reference types="vite/client" />
import missionCatalog from '../missionCatalog.json'
import { systemFor, type SettingValue } from '../rw2/registry'
import catalog from './catalog.json'

// The composition library: the sites the game master may put on the map. Each composition is one file under
// library/ (faction/kind/name.json) holding the object list exactly as RW_2 takes it, and one card in catalog.json
// saying what it is and when it fits. The game master chooses by card; the app puts the object list into the
// instruction. The model never writes or changes an object list.
//
// Compositions are the enemy's side: never show one to the players.

// One object: classname, offset from the centre in metres with the composition facing north, direction, and an
// optional true marking the objective's target.
export type CompositionObject = [string, [number, number, number], number] | [string, [number, number, number], number, boolean]

// intact: a site in use. destroyed / abandoned: what is left where something was.
export type CompositionState = 'intact' | 'destroyed' | 'abandoned'

export interface CompositionCard {
  name: string
  // "nva", "vc", "any" (either enemy), "civilian", or a faction no campaign has ("80s": kept, never used).
  faction: string
  // The only campaign profiles it may appear in; any when not given.
  profiles?: string[]
  // The RW_2 systems it may be the site of. Any composition may also be a Generic Composition, so this may be empty.
  fits: string[]
  state: CompositionState
  description: string
  // For a destroyed or abandoned one: what it comes after.
  follows?: string
  // The intact compositions it is the remains of.
  replaces?: string[]
  // Objects the team may be sent to destroy or photograph: the major asset first, the fallback last.
  targets?: string[]
  // Other mods its objects come from ("unsung"). Without the mod the mod drops those objects and spawns the rest.
  requires?: string[]
  // Mod settings the composition needs, per system (a helicopter wreck needs a helicopter's crash type).
  settings?: Record<string, Record<string, SettingValue>>
  tags: string[]
  // Metres off the nearest road or trail the app sets it when drafting (trucks hidden under the trees beside a road).
  offRoad?: number
  // The file it came from in the author's own folder.
  source: string
}

export interface Composition extends CompositionCard {
  // The file's path under library/, without .json: "nva/bivouac/bivouac_01".
  id: string
  objects: CompositionObject[]
  // How far its furthest object lies from the centre, in whole metres.
  radius: number
}

const FILES = import.meta.glob<CompositionObject[]>('./library/**/*.json', { eager: true, import: 'default' })
const CARDS = catalog.compositions as Record<string, CompositionCard>

// No composition stands on a road, a trail or a waterway: the edge of its radius is kept at least this many metres
// from the edge of each when the AI drafts it.
export const SITE_GAP: number = catalog.siteGapMetres

// The ids of the files in the library and of the cards in the catalogue. A test fails while the two differ.
export const COMPOSITION_FILES: string[] = Object.keys(FILES).map((path) => path.replace(/^\.\/library\//, '').replace(/\.json$/, ''))
export const COMPOSITION_CARDS: string[] = Object.keys(CARDS)

export const COMPOSITIONS: Composition[] = COMPOSITION_FILES.filter((id) => CARDS[id]).map((id) => {
  const objects = FILES[`./library/${id}.json`]!
  return { ...CARDS[id]!, id, objects, radius: Math.ceil(Math.max(0, ...objects.map(([, [x, y]]) => Math.hypot(x, y)))) }
})

export const compositionById = (id: string | null | undefined): Composition | undefined => COMPOSITIONS.find((c) => c.id === id)

// The Generic Composition: any composition placed with no defenders and no task. The draft names it as a system of
// its own; it is sent to the game as the system in `builtAs` with `settings`.
export const GENERIC_COMPOSITION = missionCatalog.genericComposition as { id: string; label: string; builtAs: string; what: string; placement: string; settings: Record<string, SettingValue> }

// Whether a campaign whose enemy is these factions, of this profile, may use a composition: its own factions' and
// those of no side, less any kept to other profiles.
const NO_SIDE = ['any', 'civilian']
export const usableBy = (c: Composition, factions: string[], profileId?: string): boolean =>
  (NO_SIDE.includes(c.faction) || factions.includes(c.faction)) && (!c.profiles || !profileId || c.profiles.includes(profileId))

// Whether a composition may be the site of a system: one its card names, or the Generic Composition, which takes any.
export const fitsSystem = (c: Composition, system: string): boolean => system === GENERIC_COMPOSITION.id || c.fits.includes(system)

// Every composition a campaign may use, and those that may be the site of one system in it.
export const compositionsIn = (factions: string[], profileId?: string): Composition[] => COMPOSITIONS.filter((c) => usableBy(c, factions, profileId))
export const compositionsFor = (system: string, factions: string[], profileId?: string): Composition[] => compositionsIn(factions, profileId).filter((c) => fitsSystem(c, system))

const hasSetting = (system: string, key: string): boolean => systemFor('instruction', system)?.settings.some((s) => s.key === key) ?? false
// The setting that names a system's target object, for the systems that have one.
const TARGET_SETTING = 'targetClass'
export const takesTarget = (system: string): boolean => hasSetting(system, TARGET_SETTING)

// What a card looks like to the game master. `systems` are the ones it may draft: a card names only those.
export const cardView = (c: Composition, systems: string[]) => {
  const forSystems = c.fits.filter((s) => systems.includes(s))
  return {
    id: c.id,
    name: c.name,
    whatIsThere: c.description,
    radiusMetres: c.radius,
    tags: c.tags,
    forSystems,
    ...(c.faction === 'any' ? {} : { faction: c.faction }),
    ...(c.state === 'intact' ? {} : { state: c.state, follows: c.follows ?? '', ...(c.replaces ? { replaces: c.replaces } : {}) }),
    ...(forSystems.some(takesTarget) && (c.targets ?? []).length > 0 ? { targets: c.targets } : {}),
    ...(c.offRoad ? { placement: `Beside a road or trail: give a grid on or next to one. The app sets it ${c.offRoad} m off the nearest stretch of road or trail, on the side your grid lies.` } : {})
  }
}

// The mod clears the ground to this radius around a site: the composition's own, and a little for the size of the
// objects at its edge.
const CLEAR_MARGIN = 3
export const clearRadiusFor = (c: Composition): number => c.radius + CLEAR_MARGIN

// What an instruction of this system carries when the composition is its site: the object list as the `composition`
// field, the ground cleared to its size, any settings the card asks for, and the target's classname where the
// system has a target. `target` is the model's choice and is used only when the card lists it; otherwise the card's
// first stands. Where the composition holds several of the target's class, the first is marked as the one.
export function compositionFields(c: Composition, system: string, target?: string | null): { extra: Record<string, string>; overrides: Record<string, SettingValue> } {
  const chosen = takesTarget(system) ? ((c.targets ?? []).find((t) => t === target) ?? c.targets?.[0]) : undefined
  const several = chosen !== undefined && c.objects.filter((o) => o[0] === chosen).length > 1
  const marked = several ? c.objects.findIndex((o) => o[0] === chosen) : -1
  const objects = c.objects.map((o, i): CompositionObject => (i === marked ? [o[0], o[1], o[2], true] : o))
  return {
    extra: { composition: JSON.stringify(objects) },
    overrides: {
      ...(hasSetting(system, 'clearRadius') ? { clearRadius: clearRadiusFor(c) } : {}),
      ...(c.settings?.[system] ?? {}),
      ...(chosen ? { [TARGET_SETTING]: chosen } : {})
    }
  }
}
