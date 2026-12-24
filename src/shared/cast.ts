import data from './faces.json'
import catalog from './missionCatalog.json'
import type { Mission } from './mission'
import type { ProfileId } from './profiles'
import type { ExportDocument } from './rw2/exportDocument'
import type { SqfValue } from './sqf/codec'

// The campaign's cast: the people RW_2's character faces (faces.json) stand for. A face is one person for the whole
// campaign (the user's choice of 2 December 2026): once he has been a prisoner, a downed airman, an HVT or an
// informant he keeps his name, his face, his voice and the role the game master gave him, and he is never given to
// anyone else. What became of him comes from the missions themselves (castOf), the way a site keeps its look
// (variety.ts), so nothing is stored apart from the missions.
//
// Prisoners, HVTs and informants are the game master's side: the cast is given to the mission planner only. The
// order is told just the person the team is sent for (aiBrief.ts).

export type People = 'american' | 'vietnamese'
export type CastAs = 'prisoner' | 'pilot' | 'hvt' | 'informant'

export interface Face {
  face: string
  set: string
  name: string
  age: number
  looks: string
}

// One person in one instruction, as the mission keeps him (MissionInstruction.people). Never sent to the game: the
// name, face and voice go in the instruction's own settings.
export interface CastPerson {
  face: string
  name: string
  // What he is in this campaign, in the game master's words: "Captain, USAF, F-4 back-seater".
  role: string
  as: CastAs
  // The world character he is (an entity of kind character), when the mission's man is one the campaign has named:
  // he keeps that character's name and, once given one, this face for the whole campaign.
  entity?: number
}

// held: a prisoner still held. missing: a downed airman not brought out. atLarge: an HVT neither taken nor killed.
// source: an informant. The rest are done with.
export type Fate = 'held' | 'missing' | 'atLarge' | 'source' | 'rescued' | 'captured' | 'dead'

export interface CastEntry extends CastPerson {
  fate: Fate
  // The last cycle he was in a mission.
  cycle: number
  // In a mission that is not over (another team's, or a draft): not to be put in a second one.
  busy: boolean
}

interface Use {
  as: CastAs
  sets: string[]
  preferAge?: number[]
}

const SETS = data.sets as Record<string, { label: string; people: People }>
export const FACES = data.faces as Face[]
const USES = data.uses as Record<string, Use>
const VOICES = data.voices as Record<People, string[]>
const PRISONERS = catalog.powPrisoners as Record<string, { classname: string; who: string; people: People }[]>

export const faceOf = (face: string): Face | undefined => FACES.find((f) => f.face === face)
export const peopleOf = (face: Face): People => SETS[face.set]?.people ?? 'vietnamese'
export const usesFaces = (system: string): boolean => USES[system] !== undefined

// The prisoners a POW camp may hold, for the profile (or every profile's when none is given).
export function prisonerClasses(profileId?: ProfileId): { classname: string; who: string; people: People }[] {
  const lists = profileId && PRISONERS[profileId] ? [PRISONERS[profileId]!] : Object.values(PRISONERS)
  const seen = new Set<string>()
  return lists.flat().filter((p) => !seen.has(p.classname) && seen.add(p.classname))
}

// The voice a person always has: one of his people's, chosen by his face so it never changes. Empty keeps the unit's.
export function voiceOf(face: Face): string {
  const voices = VOICES[peopleOf(face)] ?? []
  if (voices.length === 0) return ''
  let hash = 0
  for (const ch of face.face) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return voices[hash % voices.length]!
}

// What a person who is not done with may come back as.
const RETURNS_AS: Partial<Record<Fate, CastAs[]>> = { held: ['prisoner'], missing: ['prisoner', 'pilot'], atLarge: ['hvt'], source: ['informant'] }
const UNTOLD: Record<CastAs, Fate> = { prisoner: 'held', pilot: 'missing', hvt: 'atLarge', informant: 'source' }
export const FATE_TEXT: Record<Fate, string> = {
  held: 'still held prisoner',
  missing: 'missing: not brought out',
  atLarge: 'at large',
  source: 'still a source',
  rescued: 'rescued',
  captured: 'captured',
  dead: 'dead'
}

// --- What became of each one ---------------------------------------------------------------------------------------

const record = (value: SqfValue | undefined): Map<string, SqfValue> => {
  const map = new Map<string, SqfValue>()
  if (Array.isArray(value)) for (const pair of value) if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string') map.set(pair[0], pair[1]!)
  return map
}
const text = (value: SqfValue | undefined): string => (typeof value === 'string' ? value.trim() : '')

// RW_2's person states (free, restrained, extracted, dead) as a fate.
const personFate = (state: string, as: CastAs): Fate | undefined =>
  state === 'dead' ? 'dead' : state === 'extracted' ? (as === 'hvt' ? 'captured' : 'rescued') : state ? UNTOLD[as] : undefined

// One person's fate from his instruction's result. prisoners are matched by name, then by their place in the list.
function fateFrom(person: CastPerson, index: number, fields: Map<string, SqfValue>): Fate | undefined {
  if (person.as === 'informant') return 'source'
  if (person.as === 'prisoner') {
    const rows = (Array.isArray(fields.get('prisoners')) ? (fields.get('prisoners') as SqfValue[]) : []).map(record)
    const row = rows.find((r) => text(r.get('name')) === person.name) ?? rows[index]
    return row ? personFate(text(row.get('state')), 'prisoner') : undefined
  }
  const status = text(fields.get('status'))
  const fromState = personFate(text(fields.get(person.as === 'hvt' ? 'hvtState' : 'pilotState')), person.as)
  if (fromState) return fromState
  if (status === 'rescued') return 'rescued'
  if (status === 'captured') return 'captured'
  return undefined
}

// Everyone the campaign's missions have given a face, with what became of him, by face. The mission in hand (all its
// days) is left out: its people are in its own draft. Void missions never happened.
export function castOf(all: Mission[], current: Mission | undefined, resultsOf: (cycle: number) => ExportDocument | undefined): Map<string, CastEntry> {
  const first = (m: Mission) => m.firstCycle ?? m.cycle
  const cast = new Map<string, CastEntry>()
  const missions = all.filter((m) => m.status !== 'void' && (!current || first(m) !== first(current))).sort((a, b) => a.cycle - b.cycle)
  for (const m of missions) {
    const doc = m.status === 'results' || m.status === 'closed' ? resultsOf(m.cycle) : undefined
    const busy = m.status !== 'closed' || m.ron === true
    for (const i of m.instructions) {
      const people = i.people ?? []
      const fields = doc?.results.get(i.id)
      for (const p of people) {
        const fate = (fields && fateFrom(p, people.filter((x) => x.as === p.as).indexOf(p), fields)) ?? cast.get(p.face)?.fate ?? UNTOLD[p.as]
        cast.set(p.face, { ...p, fate, cycle: m.cycle, busy })
      }
    }
  }
  return cast
}

// The cast with the people of the draft being revised, so a man the planner keeps keeps his role when it gives none.
// They count as not yet met: none of them is busy or done with.
export function withDraft(cast: Map<string, CastEntry>, instructions: { people?: CastPerson[] }[], cycle: number): Map<string, CastEntry> {
  const out = new Map(cast)
  for (const i of instructions) for (const p of i.people ?? []) if (!out.has(p.face)) out.set(p.face, { ...p, fate: UNTOLD[p.as], cycle, busy: false })
  return out
}

// --- Choosing who ------------------------------------------------------------------------------------------------

export interface Slot {
  // The system the person is in (faces.json uses).
  system: string
  // Only these people: a prisoner is American or Vietnamese by his class.
  people?: People
}

export interface Chosen {
  person?: CastPerson
  face?: Face
  speaker: string
  // Why the planner's choice was not taken, or why nobody could be.
  problem?: string
}

// The faces a slot may have, from the sets its system uses.
const facesFor = (slot: Slot): Face[] => {
  const use = USES[slot.system]
  return use ? FACES.filter((f) => use.sets.includes(f.set) && (!slot.people || peopleOf(f) === slot.people)) : []
}

// The longest role kept. A longer one is cut where a sentence or clause ends, or failing that at a word, never in
// the middle of one: the order is told the role, and half a word there reads as a fault.
export const ROLE_MAX = 240
export function shortRole(text: string): string {
  const role = text.replace(/\s+/g, ' ').trim()
  if (role.length <= ROLE_MAX) return role
  const head = role.slice(0, ROLE_MAX + 1)
  const clause = Math.max(head.lastIndexOf('. '), head.lastIndexOf('; '), head.lastIndexOf(', '))
  if (clause >= ROLE_MAX / 2) return head.slice(0, clause).trim()
  const word = head.lastIndexOf(' ')
  return (word > 0 ? head.slice(0, word) : role.slice(0, ROLE_MAX)).trim()
}

// A world character a mission's man stands for: his entity id and the name the campaign gave him.
export interface Character {
  id: number
  name: string
}

// "Tu Lanh, District Finance Cadre": the name is before the first comma, his role after it.
export const characterName = (name: string): string => name.split(',')[0]!.trim().slice(0, 60)
export const characterRole = (name: string): string => shortRole(name.split(',').slice(1).join(',').trim())

// Who fills a slot: the planner's person when he may be (a free face of the right sets, or one of the cast who may
// come back as this), otherwise a free face picked by the app, one of the preferred age when there is one. `taken`
// holds the faces already in this mission; the chosen one is added to it.
export function choosePerson(slot: Slot, asked: { person?: string | null; role?: string | null }, cast: Map<string, CastEntry>, taken: Set<string>, random: () => number, named?: Character): Chosen {
  // A face of the cast that is a character is that character whoever asks for it: his name comes with it.
  const returning = asked.person ? cast.get(asked.person.trim()) : undefined
  const character = named ?? (returning?.entity !== undefined ? { id: returning.entity, name: returning.name } : undefined)
  const use = USES[slot.system]
  if (!use) return { speaker: '' }
  const allowed = facesFor(slot)
  const role = shortRole(asked.role ?? '')
  const wanted = asked.person?.trim() ?? ''
  let problem: string | undefined
  const take = (face: Face, roleOf: string): Chosen => {
    taken.add(face.face)
    const named = character ? { name: characterName(character.name), entity: character.id } : { name: face.name }
    return { face, person: { face: face.face, ...named, role: roleOf || (character ? characterRole(character.name) : ''), as: use.as }, speaker: voiceOf(face), ...(problem ? { problem } : {}) }
  }
  // A character the campaign has named keeps his own name and, once he has one, his own face. The first time he is
  // needed he is given a free face: the planner's when it may be his, or one the app picks. The cast's other men are
  // never his.
  if (character) {
    const his = [...cast.values()].find((c) => c.entity === character.id)
    const face = his ? faceOf(his.face) : undefined
    if (face) {
      if (taken.has(face.face)) return { speaker: '', problem: `${characterName(character.name)} is already in this mission` }
      if (his!.busy) problem = `${characterName(character.name)} is in another mission that is not over`
      return take(face, role || his!.role)
    }
    const asFace = wanted ? faceOf(wanted) : undefined
    if (asFace && allowed.includes(asFace) && !cast.has(asFace.face) && !taken.has(asFace.face)) return take(asFace, role)
    if (wanted) problem = `'${wanted}' cannot be ${characterName(character.name)}'s face`
  }
  if (wanted && !character) {
    const face = faceOf(wanted)
    const known = cast.get(wanted)
    if (!face) problem = `'${wanted}' is not one of the people`
    else if (!allowed.includes(face)) problem = `${face.name} cannot be ${use.as === 'prisoner' && slot.people ? `an ${slot.people === 'american' ? 'American' : 'Vietnamese'} prisoner` : `the ${use.as}`} here`
    else if (taken.has(face.face)) problem = `${face.name} is already in this mission`
    else if (known && known.busy) problem = `${face.name} is in another mission that is not over`
    else if (known && !(RETURNS_AS[known.fate] ?? []).includes(use.as)) problem = `${face.name} is ${FATE_TEXT[known.fate]} and cannot come back as the ${use.as}`
    else return take(face, role || known?.role || '')
  }
  const free = allowed.filter((f) => !cast.has(f.face) && !taken.has(f.face))
  if (free.length === 0) return { speaker: '', problem: `${problem ? `${problem}, and ` : ''}no face is left for the ${use.as}, so the game's own is used` }
  const [min, max] = use.preferAge ?? []
  const ofAge = min !== undefined && max !== undefined ? free.filter((f) => f.age >= min && f.age <= max) : []
  const pool = ofAge.length > 0 ? ofAge : free
  const face = pool[Math.floor(random() * pool.length) % pool.length]!
  if (problem) problem = character ? `${problem}, so the app chose his face` : `${problem}, so ${face.name} is used`
  return take(face, role)
}

// --- What the planner is shown -------------------------------------------------------------------------------------

const faceView = (f: Face) => ({ person: f.face, name: f.name, age: f.age, looks: f.looks })

// How many new faces of each people (of each set, for the Vietnamese) the planner is offered when a `random` is given
// (castView).
export const FACES_OFFERED = 4

// A few of the faces, drawn at random: the planner left to choose from every face picks the same one each time (six
// Bright Light single missions of 7 December 2026 all gave the airman rtbf_cc_us_advisors_05). A face it names that
// is not offered is still taken (choosePerson), and the app fills any other place from all the free faces.
const offered = (faces: Face[], random?: () => number): Face[] => {
  if (!random) return faces
  const pool = [...faces]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1)) % (i + 1)
    ;[pool[i], pool[j]] = [pool[j]!, pool[i]!]
  }
  return pool.slice(0, FACES_OFFERED)
}

// The people the planner may use for the systems it may draft: those of the cast who may come back, and the faces
// still free, by people (with a `random`, a few of them drawn at random, in random order: `offered`). Undefined when
// none of its systems takes a person.
export function castView(cast: Map<string, CastEntry>, systems: string[], random?: () => number): Record<string, unknown> | undefined {
  const uses = systems.filter(usesFaces)
  if (uses.length === 0) return undefined
  const sets = new Set(uses.flatMap((s) => USES[s]!.sets))
  const returning = [...cast.values()]
    .filter((c) => !c.busy && (RETURNS_AS[c.fate] ?? []).some((as) => uses.some((s) => USES[s]!.as === as)))
    .flatMap((c) => {
      const face = faceOf(c.face)
      return face ? [{ ...faceView(face), wasLast: c.as, role: c.role, now: FATE_TEXT[c.fate], comesBackOnlyAs: RETURNS_AS[c.fate], lastInCycle: c.cycle }] : []
    })
  const free = FACES.filter((f) => sets.has(f.set) && !cast.has(f.face))
  return {
    whoMayBeUsed: uses.map((s) => ({ system: s, sets: USES[s]!.sets.map((id) => SETS[id]?.label ?? id), ...(USES[s]!.preferAge ? { mostlyAged: USES[s]!.preferAge } : {}) })),
    returning,
    newFaces: {
      american: offered(free.filter((f) => peopleOf(f) === 'american'), random).map(faceView),
      // Each Vietnamese set is drawn from on its own, since each system takes only some sets.
      vietnamese: [...new Set(free.filter((f) => peopleOf(f) === 'vietnamese').map((f) => f.set))]
        .flatMap((set) => offered(free.filter((f) => f.set === set), random))
        .map((f) => ({ ...faceView(f), set: SETS[f.set]?.label ?? f.set }))
    }
  }
}
