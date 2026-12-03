import { faceOf, peopleOf } from './cast'
import data from './faces.json'
import type { Mission, MissionInstruction } from './mission'
import catalog from './missionCatalog.json'

// The intelligence photos that go with the order: a black and white file photo of each man the team is sent for (a
// POW camp's prisoners, a downed airman, an HVT), captioned by where it came from. A photo from his records, never
// one of him as he is now, so one portrait per face serves every use (the user's choice of 2 December 2026). Never
// an informant: the team is not sent for him. The images themselves are files the main process reads
// (src/main/portraits.ts) from resources/portraits, made by scripts/make-portraits.cjs.

const SOURCES = data.photoSources as Record<string, string>
const TASKS = catalog.playerTasks as Record<string, string>

// Whether the game is sent this face for the instruction: in its settings (an HVT, a Kit Carson informant, a Bright
// Light airman once RW_2 takes his face) or in its prisoner list. A man whose face is not sent is never described
// by his looks, since the team would not see them.
export const faceSent = (i: Pick<MissionInstruction, 'overrides' | 'extra'>, face: string): boolean =>
  Object.values(i.overrides).includes(face) || (i.extra.prisoners ?? '').includes(`"${face}"`)

export interface OrderPhoto {
  // The face, for finding its image; shown to nobody.
  face: string
  name: string
  role: string
  caption: string
}

// The photos for a mission's order, in the order of its tasks. None until the order is written.
export function orderPhotos(mission: Mission): OrderPhoto[] {
  if (!mission.brief) return []
  return mission.instructions
    .filter((i) => i.type in TASKS && !i.scenery)
    .flatMap((i) =>
      (i.people ?? []).flatMap((p) => {
        const face = faceOf(p.face)
        if (!face || p.as === 'informant' || !faceSent(i, p.face)) return []
        return [{ face: p.face, name: p.name, role: p.role, caption: SOURCES[`${peopleOf(face)}.${p.as}`] ?? 'From his file' }]
      })
    )
}

// A photo as the screens and the boards are given it: the image itself (a data URL), never the face.
export interface PhotoView {
  name: string
  role: string
  caption: string
  image: string
}

// The photos whose image is there; one with no image yet is left out.
export function photoViews(photos: OrderPhoto[], imageOf: (face: string) => string | undefined): PhotoView[] {
  return photos.flatMap((p) => {
    const image = imageOf(p.face)
    return image ? [{ name: p.name, role: p.role, caption: p.caption, image }] : []
  })
}
