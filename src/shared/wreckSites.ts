import { countOf, expand, partlyDestroyed, radiusOf, recentre, remainsOf, roadsideWrecks, siteObjects, stageOf, thingOfClass, UNKNOWN, type How, type Loss, type Remains, type RoadsideWreck, type WreckStage } from './aftermath'
import { compositionById, GENERIC_COMPOSITION, type CompositionObject } from './compositions'
import { gridOf, type Point } from './mapSearch'
import { airKillsFrom } from './afterAction'
import { advanceGameTime, nextId, type Mission, type MissionInstruction } from './mission'
import { systemFor, type SettingValue } from './rw2/registry'
import { normalizeGrid } from './rw2/contract'
import type { ExportDocument } from './rw2/exportDocument'
import type { SqfValue } from './sqf/codec'
import { find, HOWS, theaterOfMap, type WorldRecord, type WorldState } from './world'

// Wreck sites (docs/AFTERMATH_AND_DEBRIEF.md, build step 2): what a day's results show was destroyed, kept as world
// entities of kind wreck, and the scenery a mission shows for them. Pure: the mission service writes the entities
// through the change service and puts the scenery into the mission.
//
// Wreck sites are the enemy's side: their objects never reach the players.

// An 8-digit grid's square centre (aiDraft has the same; kept here so the planner can use this module).
function gridToPoint(grid: string): Point | undefined {
  const digits = normalizeGrid(grid)
  return digits ? [Number(digits.slice(0, 4)) * 10 + 5, Number(digits.slice(4)) * 10 + 5] : undefined
}

// The fields an export row holds as a list of pairs ([["kind","loss"],["grid","0452 1873"]]), as a map.
function pairs(value: SqfValue | undefined): Map<string, SqfValue> {
  const out = new Map<string, SqfValue>()
  if (Array.isArray(value)) for (const p of value) if (Array.isArray(p) && typeof p[0] === 'string') out.set(p[0], p[1] as SqfValue)
  return out
}

const list = (value: SqfValue | undefined): SqfValue[] => (Array.isArray(value) ? value : [])
const count = (value: SqfValue | undefined): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0)

// A setting's value on an instruction: its own, or the mod's default.
function settingOf(ins: MissionInstruction, key: string): SettingValue | undefined {
  return ins.overrides[key] ?? systemFor('instruction', ins.type)?.settings.find((s) => s.key === key)?.default
}

const classnames = (ins: MissionInstruction, key: string): string[] => {
  const value = settingOf(ins, key)
  return (Array.isArray(value) ? value : typeof value === 'string' ? [value] : []).filter((c): c is string => typeof c === 'string' && c !== '')
}

// The grids where a system's units died, newest last ("loss" contacts; men and vehicles alike, the newest five).
function lossGrids(fields: Map<string, SqfValue>): string[] {
  return list(fields.get('contacts')).flatMap((c) => {
    const contact = pairs(c)
    const grid = contact.get('kind') === 'loss' && typeof contact.get('grid') === 'string' ? normalizeGrid(contact.get('grid') as string) : undefined
    return grid ? [grid] : []
  })
}

// Vehicle systems whose losses are left beside the road (or at the bank, for boats): the setting naming their
// vehicles, the result counting their losses, and the thing a vehicle the table does not know counts as.
const VEHICLE_SYSTEMS: Record<string, { setting: string; lost: string; fallback: string }> = {
  convoy: { setting: 'vehicleClassnames', lost: 'vehiclesLost', fallback: 'cargoTruck' },
  mountedQrf: { setting: 'vehicleClassnames', lost: 'vehiclesLost', fallback: 'gunTruck' },
  boatRoute: { setting: 'boatClassnames', lost: 'boatsLost', fallback: 'boat' }
}

// One wreck site to create: the entity's values.
export interface WreckSiteDraft {
  values: Record<string, unknown>
}

export interface WreckContext {
  state: WorldState
  // The game time the day started: wreckage ages from it.
  time: string
}

// Things lost at grids, gathered one site per grid.
function byGrid(lost: { what: string; grid: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const { what, grid } of lost) out.set(grid, [...(out.get(grid) ?? []), what])
  return out
}

// The wreck sites a day's results show: every objective destroyed (its whole composition, or the mod's own target),
// and the vehicles a convoy, mounted QRF, boat route or logistics route lost, beside the road where they were lost.
// Nothing for a campaign with no theater for the mission's map (a single mission has no world to keep them in), and
// nothing already kept: an objective destroyed on an earlier day of the mission stays one site.
export function wreckSitesFrom(mission: Mission, doc: ExportDocument | undefined, { state, time }: WreckContext): WreckSiteDraft[] {
  if (!doc) return []
  const theater = theaterOfMap(state, mission.map) ?? (state.theater.length === 1 ? state.theater[0] : undefined)
  if (!theater) return []
  const wrecks = state.entity.filter((e) => e.values.kind === 'wreck')
  const out: WreckSiteDraft[] = []
  const base = (ins: MissionInstruction, name: string, description: string) => {
    const from = find(state, 'entity', ins.entity)
    return {
      name: name.slice(0, 120),
      kind: 'wreck',
      side: 'opfor',
      theater: theater.id,
      area: from && from.values.theater === theater.id ? from.values.area : null,
      map: mission.map,
      status: 'destroyed',
      faction: ins.faction,
      instructionId: ins.id,
      destroyedAt: time,
      description: description.slice(0, 4000),
      from: from ? from.id : null
    }
  }
  const title = (ins: MissionInstruction) => ins.label || systemFor('instruction', ins.type)?.label || ins.type
  const day = `cycle ${mission.cycle}${mission.day && mission.day > 1 ? `, day ${mission.day} of the mission` : ''}`
  // What aircraft destroyed (RW_2's air result): those wrecks were made by an air strike.
  const fromAir = airKillsFrom(doc).destroyed

  for (const ins of mission.instructions) {
    if (ins.scenery) continue
    const fields = doc.results.get(ins.id)
    if (!fields) continue

    // An objective destroyed: its whole site.
    if (fields.get('status') === 'destroyed') {
      const grid = normalizeGrid(ins.grid)
      if (!grid || wrecks.some((w) => w.values.instructionId === ins.id && w.values.layout === 'site')) continue
      const composition = compositionById(ins.composition)
      const target = settingOf(ins, 'targetClass')
      const remains = composition ? [] : [(typeof target === 'string' && thingOfClass(target)) || UNKNOWN]
      const radius = composition ? composition.radius : Number(settingOf(ins, 'clearRadius')) || 15
      const byAir = fromAir.some((d) => d.from === ins.id)
      out.push({
        values: {
          ...base(ins, `Wreckage of ${title(ins)}`, `Destroyed ${byAir ? 'from the air' : 'by the team'} (${day}): ${title(ins)}${composition ? `, ${composition.name}` : ''}.`),
          grid,
          how: byAir ? 'airStrike' : 'demolition',
          layout: 'site',
          composition: composition?.id ?? '',
          destroyedObjects: [],
          remains,
          radius
        }
      })
      continue
    }

    // Vehicles lost on the move.
    const lost: { what: string; grid: string }[] = []
    const vehicles = VEHICLE_SYSTEMS[ins.type]
    if (vehicles) {
      const n = count(fields.get(vehicles.lost))
      const grids = lossGrids(fields)
      const where = grids.length > 0 ? grids : [normalizeGrid(ins.grid)].filter((g): g is string => g !== undefined)
      const kinds = classnames(ins, vehicles.setting)
      for (let i = 0; i < n && where.length > 0; i++) {
        const cls = kinds[i % Math.max(1, kinds.length)]
        lost.push({ what: (cls && thingOfClass(cls)) || vehicles.fallback, grid: where[i % where.length]! })
      }
    }
    if (ins.type === 'logisticsRoute') {
      for (const row of list(fields.get('losses'))) {
        const loss = pairs(row)
        const stage = loss.get('stageType')
        const grid = typeof loss.get('grid') === 'string' ? normalizeGrid(loss.get('grid') as string) : undefined
        if (!grid || (stage !== 'truck' && stage !== 'boat')) continue
        const kinds = classnames(ins, stage === 'truck' ? 'truckClassnames' : 'boatClassnames')
        const n = typeof loss.get('load') === 'number' ? (loss.get('load') as number) : 1
        const cls = kinds[(Math.max(1, n) - 1) % Math.max(1, kinds.length)]
        lost.push({ what: (cls && thingOfClass(cls)) || (stage === 'truck' ? 'cargoTruck' : 'boat'), grid })
      }
    }
    // A loss is the air's where aircraft destroyed something of this system at that grid, or destroyed as many of its
    // vehicles as it lost.
    const air = fromAir.filter((d) => d.from === ins.id)
    for (const [grid, remains] of byGrid(lost)) {
      const byAir = air.length > 0 && (air.length >= lost.length || air.some((d) => d.grid === grid))
      const what = [...new Set(remains)].map((r) => countOf(r, remains.filter((x) => x === r).length)).join(', ')
      out.push({
        values: {
          ...base(ins, `Wrecks beside the route: ${title(ins)}`, `Lost from ${title(ins)} (${day}): ${what}.`),
          grid,
          how: byAir ? 'airStrike' : 'unknown',
          layout: 'roadside',
          composition: '',
          destroyedObjects: [],
          remains,
          radius: null
        }
      })
    }
  }
  return out
}

// --- Scenery ------------------------------------------------------------------------------------------------------

// Lays wrecks beside the roads or at the banks of the mission's map (MapTools.roadside). Without one, each is left
// where it was lost.
export type RoadsidePlacer = (losses: Loss[], how: How, stage: WreckStage, seed: string) => RoadsideWreck[]

const howOf = (wreck: WorldRecord): How => ((HOWS as readonly string[]).includes(String(wreck.values.how)) ? (wreck.values.how as How) : 'unknown')
const words = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])

// What a wreck site leaves: from its composition (all of it, or the objects listed), or from its remains.
export function remainsOfWreck(wreck: WorldRecord): Remains[] {
  const composition = compositionById(String(wreck.values.composition ?? ''))
  if (composition) {
    const listed = words(wreck.values.destroyedObjects).map(Number).filter((n) => Number.isInteger(n) && n >= 0)
    return remainsOf(composition.objects, listed.length > 0 ? listed : undefined).remains
  }
  return expand(words(wreck.values.remains).map((what) => ({ what, count: 1 })))
}

// The Generic Composition instruction that puts objects on the map at a grid, with no one there and no task.
function sceneryInstruction(mission: Mission, wreck: WorldRecord, grid: string, objects: ReturnType<typeof siteObjects>, label: string): MissionInstruction {
  const type = GENERIC_COMPOSITION.builtAs
  const clears = systemFor('instruction', type)?.settings.some((s) => s.key === 'clearRadius')
  return {
    type,
    id: nextId(type, mission),
    label: label.slice(0, 120),
    entity: wreck.id,
    faction: '',
    tier: '',
    grid,
    overrides: { ...GENERIC_COMPOSITION.settings, ...(clears ? { clearRadius: radiusOf(objects) + 3 } : {}) },
    extra: { composition: JSON.stringify(objects) },
    scenery: true,
    note: `What is left: ${String(wreck.values.description ?? '')}`.slice(0, 500)
  }
}

// The scenery a mission shows for wreck sites at a game time: one Generic Composition per site, or per wreck beside
// a road. Each site is laid out by its own id, so it looks the same in every mission and only ages.
export function wreckScenery(wrecks: WorldRecord[], mission: Mission, now: string, place?: RoadsidePlacer): MissionInstruction[] {
  const out: MissionInstruction[] = []
  for (const wreck of wrecks) {
    const at = gridToPoint(String(wreck.values.grid ?? ''))
    const destroyedAt = String(wreck.values.destroyedAt ?? '')
    if (!at || destroyedAt === '') continue
    const stage = stageOf(destroyedAt, now)
    const how = howOf(wreck)
    const seed = `wreck-${wreck.id}`
    const remains = remainsOfWreck(wreck)
    if (remains.length === 0) continue
    const name = String(wreck.values.name ?? 'Wreckage')
    const withMission = () => ({ ...mission, instructions: [...mission.instructions, ...out] })
    if (wreck.values.layout === 'roadside') {
      const losses: Loss[] = remains.map((r) => ({ what: r.what, at }))
      const laid = place ? place(losses, how, stage, seed) : roadsideWrecks({ seed, losses, roads: [], how, stage })
      laid.forEach((w, i) => {
        if (w.objects.length === 0) return
        const centre = gridToPoint(w.grid)!
        out.push(sceneryInstruction(withMission(), wreck, w.grid, recentre(w.objects, w.pos, centre), laid.length > 1 ? `${name} (${i + 1})` : name))
      })
    } else {
      const radius = typeof wreck.values.radius === 'number' && wreck.values.radius > 0 ? wreck.values.radius : 15
      const objects = siteObjects({ seed, remains, radius, how, stage })
      if (objects.length > 0) out.push(sceneryInstruction(withMission(), wreck, gridOf(at), objects, name))
    }
  }
  return out
}

// Whether an instruction is the scenery of a wreck site, so a later day can lay it out again at its new stage.
export const isWreckScenery = (ins: MissionInstruction, state: WorldState): boolean => ins.scenery === true && find(state, 'entity', ins.entity)?.values.kind === 'wreck'
// --- For the mission planner --------------------------------------------------------------------------------------

const isPartial = (wreck: WorldRecord) => words(wreck.values.destroyedObjects).length > 0

// Things in plain words with counts: "2 trucks, 1 hut".
export function remainsText(remains: Remains[]): string {
  const kinds = remains.map((r) => r.what)
  return [...new Set(kinds)].map((k) => countOf(k, kinds.filter((x) => x === k).length)).join(', ')
}

const STAGE_WORDS: Record<string, string> = {
  fresh: 'destroyed within the last day: still smouldering',
  cold: 'destroyed the day before: burned out and cold',
  old: 'destroyed some days ago: old wreckage, growing over'
}

// Whether a wreck site is part of a site that still stands: shown with that site, never on its own.
export function partOfStandingSite(wreck: WorldRecord, state: WorldState): boolean {
  const from = find(state, 'entity', wreck.values.from)
  return isPartial(wreck) && from !== undefined && from.values.status !== 'destroyed' && from.values.kind !== 'wreck'
}

// What the planner is told of a wreck site, beside the entity's own fields.
export function wreckView(wreck: WorldRecord, state: WorldState, now: string) {
  const destroyedAt = String(wreck.values.destroyedAt ?? '')
  return {
    whatIsLeft: remainsText(remainsOfWreck(wreck)) || 'burned ground',
    ...(destroyedAt ? { age: STAGE_WORDS[stageOf(destroyedAt, now).id] } : {}),
    how: String(wreck.values.how || 'unknown'),
    ...(wreck.values.layout === 'roadside' ? { lies: 'beside the road or at the bank where each was lost' } : {}),
    ...(typeof wreck.values.from === 'number' ? { remainsOfEntityId: wreck.values.from } : {}),
    ...(partOfStandingSite(wreck, state) ? { partOfAStandingSite: true } : {})
  }
}

// The wreck sites that are part of a standing entity's site on this composition.
export const partialWrecksOf = (state: WorldState, entityId: number | null | undefined, compositionId: string): WorldRecord[] =>
  entityId === null || entityId === undefined
    ? []
    : state.entity.filter((w) => w.values.kind === 'wreck' && w.values.from === entityId && w.values.composition === compositionId && isPartial(w))

// What the planner is told of a standing entity part of whose site was destroyed.
export function partlyDestroyedView(state: WorldState, entityId: number): string | undefined {
  const wrecks = state.entity.filter((w) => w.values.kind === 'wreck' && w.values.from === entityId && isPartial(w))
  if (wrecks.length === 0) return undefined
  return `Part of it was destroyed (${remainsText(wrecks.flatMap(remainsOfWreck))}). Give it the composition it had: the app leaves those out and puts their wrecks where they stood.`
}

// A composition with the objects destroyed in earlier missions left out and their wrecks where they stood, aged to
// the time given. Targets that are gone are dropped from the card. Unchanged when nothing of it was destroyed.
export function withPartialWrecks<C extends { id: string; objects: CompositionObject[]; radius: number; targets?: string[] }>(site: C, wrecks: WorldRecord[], now: string): C {
  if (wrecks.length === 0) return site
  const indexes = [...new Set(wrecks.flatMap((w) => words(w.values.destroyedObjects).map(Number)).filter((n) => Number.isInteger(n) && n >= 0))]
  const latest = [...wrecks].sort((a, b) => String(b.values.destroyedAt).localeCompare(String(a.values.destroyedAt)))[0]!
  const objects = partlyDestroyed(site.objects, indexes, { seed: `wreck-${wrecks[0]!.id}`, how: howOf(latest), stage: stageOf(String(latest.values.destroyedAt ?? ''), now) })
  return { ...site, objects, radius: Math.max(site.radius, radiusOf(objects)), ...(site.targets ? { targets: site.targets.filter((t) => objects.some((o) => o[0] === t)) } : {}) }
}

// The wreckage to show for an entity the planner names: a wreck site itself, the wreck site a destroyed entity left,
// or, for a destroyed entity with none (destroyed before wreck sites were kept, or by the game master's ruling),
// one made up on the spot from the composition it last had, aged as cold. Undefined for anything standing.
export function wreckageFor(entity: WorldRecord | undefined, state: WorldState, now: string, sites: Record<number, string> = {}, grid = ''): WorldRecord | undefined {
  if (!entity) return undefined
  if (entity.values.kind === 'wreck') return entity
  if (entity.values.status !== 'destroyed' || entity.values.side === 'blufor') return undefined
  const left = state.entity.find((w) => w.values.kind === 'wreck' && w.values.from === entity.id && !isPartial(w))
  if (left) return left
  const composition = compositionById(sites[entity.id])
  const at = normalizeGrid(String(entity.values.grid || grid))
  if (!at) return undefined
  return {
    ...entity,
    values: {
      ...entity.values,
      kind: 'wreck',
      grid: at,
      destroyedAt: now ? advanceGameTime(now, -48) : '',
      how: 'unknown',
      layout: 'site',
      composition: composition?.id ?? '',
      destroyedObjects: [],
      remains: composition ? [] : [UNKNOWN],
      radius: composition?.radius ?? 15,
      from: entity.id
    }
  }
}
