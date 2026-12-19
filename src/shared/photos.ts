import { faceOf, peopleOf, type CastPerson } from './cast'
import data from './faces.json'
import type { Mission, MissionInstruction } from './mission'
import { isPlayerTask } from './tasks'

// The intelligence photos that go with the order: a black and white file photo of each man the team is sent for (a
// POW camp's prisoners, a downed airman, an HVT), captioned by where it came from. A photo from his records, never
// one of him as he is now, so one portrait per face serves every use (the user's choice of 2 December 2026). Never
// an informant, unless meeting him is what the mission is for (a source meet's target, leadTarget.ts: decided G of
// docs/MISSION_RECIPES_PROPOSAL.md); one the planner adds beside the team's task is not the team's to know. A use named in faces.json `photoLooks` (an HVT) is shown in uniform
// where that photo exists (the user's choice of 3 December 2026), else in the plain one. The images themselves are files the main process reads
// (src/main/portraits.ts) from resources/portraits, made by scripts/make-portraits.cjs.

const SOURCES = data.photoSources as Record<string, string>
const LOOKS = data.photoLooks as Record<string, string>

// Whether the game is sent this face for the instruction: in its settings (an HVT, a Kit Carson informant, a Bright
// Light airman once RW_2 takes his face) or in its prisoner list. A man whose face is not sent is never described
// by his looks, since the team would not see them.
export const faceSent = (i: Pick<MissionInstruction, 'overrides' | 'extra'>, face: string): boolean =>
  Object.values(i.overrides).includes(face) || (i.extra.prisoners ?? '').includes(`"${face}"`)

export interface OrderPhoto {
  // The face; shown to nobody.
  face: string
  // The portraits to show, the one wanted first (`<face>_uniform`, then `<face>`); shown to nobody.
  portraits: string[]
  name: string
  role: string
  caption: string
}

// Whether an instruction's target mark still holds (leadTarget.ts markHolds): the caller knows the campaign's items.
// None given, no mark is believed.
export type MarkHolds = (i: MissionInstruction) => boolean
const noMarks: MarkHolds = () => false

// What the order is told of: the team's tasks, and the target the mission is built to (leadTarget.ts), task or not.
export const inTheOrder = (i: MissionInstruction, holds: MarkHolds = noMarks): boolean => isPlayerTask(i) || holds(i)

// Whether a man of an instruction is named in the order: anyone the team is sent for, and an informant only when
// meeting him is the mission's target.
export const namedInOrder = (i: MissionInstruction, p: { as?: string }, holds: MarkHolds = noMarks): boolean => p.as !== 'informant' || holds(i)

// The photos for a mission's order, in the order of its tasks. None until the order is written.
export function orderPhotos(mission: Mission, holds: MarkHolds = noMarks): OrderPhoto[] {
  if (!mission.brief) return []
  return mission.instructions
    .filter((i) => inTheOrder(i, holds))
    .flatMap((i) =>
      (i.people ?? []).flatMap((p) => {
        if (!namedInOrder(i, p, holds) || !faceSent(i, p.face)) return []
        const photo = personPhoto(p)
        return photo ? [photo] : []
      })
    )
}

// One man's file photo: the portraits to try, the one his use wants first, and the caption for his use.
export function personPhoto(p: Pick<CastPerson, 'face' | 'name' | 'role' | 'as'>): OrderPhoto | undefined {
  const face = faceOf(p.face)
  if (!face) return undefined
  const use = `${peopleOf(face)}.${p.as}`
  const portraits = LOOKS[use] ? [`${p.face}_${LOOKS[use]}`, p.face] : [p.face]
  return { face: p.face, portraits, name: p.name, role: p.role, caption: SOURCES[use] ?? 'From his file' }
}

// A photo as the screens and the boards are given it: the image itself (a data URL), never the face.
export interface PhotoView {
  name: string
  role: string
  caption: string
  image: string
}

// The photos whose image is there (the first of its portraits that is); one with no image yet is left out.
export function photoViews(photos: OrderPhoto[], imageOf: (portrait: string) => string | undefined): PhotoView[] {
  return photos.flatMap((p) => {
    const image = p.portraits.map(imageOf).find((i) => i !== undefined)
    return image ? [{ name: p.name, role: p.role, caption: p.caption, image }] : []
  })
}
