import { characterName, characterRole, choosePerson, type CastEntry, type Character } from './cast'
import type { MissionItem } from './briefing'
import type { CampaignObjective } from './objective'
import { personPhoto, photoViews } from './photos'
import { find, type WorldState } from './world'

// The man a lead is about, shown on the lead itself (the user, 19 December 2026: "show his name and photo on the
// lead"). Only a campaign character is a man with a name of his own before any mission is planned: the campaign
// objective's target when it is a character, on a lead of the chain's finish that is an HVT. His face is given once,
// the first time a lead about him is shown, and kept in the campaign file (CHARACTER_FACES), so the planner later
// gives him the same face (choosePerson finds it in the cast) and the lead, the order and the game all show one man.

export const HVT_KINDS: readonly string[] = ['namedManEither', 'namedManAlive']

// The setting holding the faces given to characters before any mission had them: { entity id: face }.
export const CHARACTER_FACES = 'cast:characterFaces'

export function readCharacterFaces(text: string | undefined): Record<number, string> {
  if (!text) return {}
  try {
    const value = JSON.parse(text) as unknown
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    const out: Record<number, string> = {}
    for (const [key, face] of Object.entries(value)) if (Number.isInteger(Number(key)) && typeof face === 'string' && face) out[Number(key)] = face
    return out
  } catch {
    return {}
  }
}

// The character a lead or tasking is about, if any.
export function leadCharacter(item: Pick<MissionItem, 'stage' | 'targetKind'>, objective: Pick<CampaignObjective, 'entity'> | undefined, state: WorldState): Character | undefined {
  if (!objective || objective.entity === null || item.stage !== 'finish' || !HVT_KINDS.includes(item.targetKind ?? '')) return undefined
  const e = find(state, 'entity', objective.entity)
  return e && e.values.kind === 'character' ? { id: e.id, name: String(e.values.name ?? '') } : undefined
}

// The cast with the faces given to characters before a mission had them. A face a mission has given someone wins,
// and so does a mission's entry for the character himself.
export function withCharacterFaces(cast: Map<string, CastEntry>, faces: Record<number, string>, characterOf: (id: number) => Character | undefined): Map<string, CastEntry> {
  const out = new Map(cast)
  const has = new Set([...cast.values()].flatMap((c) => (c.entity !== undefined ? [c.entity] : [])))
  for (const [key, face] of Object.entries(faces)) {
    const id = Number(key)
    const character = characterOf(id)
    if (!character || has.has(id) || out.has(face)) continue
    out.set(face, { face, name: characterName(character.name), entity: id, role: characterRole(character.name), as: 'hvt', fate: 'atLarge', cycle: 0, busy: false })
  }
  return out
}

// The character's face: the one the cast has for him, else a free HVT face (undefined when none is left).
export function faceForCharacter(character: Character, cast: Map<string, CastEntry>, random: () => number = Math.random): { face: string; known: boolean } | undefined {
  const his = [...cast.values()].find((c) => c.entity === character.id)
  if (his) return { face: his.face, known: true }
  const face = choosePerson({ system: 'hvt' }, {}, cast, new Set(), random, character).person?.face
  return face ? { face, known: false } : undefined
}

// What a lead shows of the man: his name, his role, and his file photo when its image is there. Never the face.
export interface LeadPerson {
  name: string
  role: string
  caption: string
  image?: string
}

export function leadPerson(character: Character, face: string, imageOf: (portrait: string) => string | undefined): LeadPerson {
  const name = characterName(character.name)
  const role = characterRole(character.name)
  const photo = personPhoto({ face, name, role, as: 'hvt' })
  const view = photo ? photoViews([photo], imageOf)[0] : undefined
  return { name, role, caption: photo?.caption ?? 'From his file', ...(view ? { image: view.image } : {}) }
}
