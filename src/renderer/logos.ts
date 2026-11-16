import type { EmblemId } from '../shared/profiles'
import nvaEmblem from './assets/logos/nva-emblem.webp'
import nvaVcEmblem from './assets/logos/nva-vc-emblem.webp'
import nvaVc from './assets/logos/nva-vc.webp'
import nva from './assets/logos/nva.webp'
import recondoWarsEmblem from './assets/logos/recondo-wars-emblem.webp'
import recondoWars from './assets/logos/recondo-wars.webp'
import sealEmblem from './assets/logos/seal-emblem.webp'
import seal from './assets/logos/seal.webp'
import vcEmblem from './assets/logos/vc-emblem.webp'
import vc from './assets/logos/vc.webp'

// Logo artwork, resized and cropped from the originals in art/logos (which already have transparent backgrounds).
// "full" includes the lettering (use at 150 px wide or more); "emblem" is the artwork alone, for small places such
// as the top bar and list rows. Logos are shown as images, never as backgrounds behind content.
interface Logo {
  full: string
  emblem: string
  alt: string
}

const LOGOS: Record<EmblemId, Logo> = {
  'recondo-wars': { full: recondoWars, emblem: recondoWarsEmblem, alt: 'Recondo Wars' },
  seal: { full: seal, emblem: sealEmblem, alt: 'Recondo Wars SEAL Teams' },
  nva: { full: nva, emblem: nvaEmblem, alt: 'NVA' },
  vc: { full: vc, emblem: vcEmblem, alt: 'Viet Cong' },
  'nva-vc': { full: nvaVc, emblem: nvaVcEmblem, alt: 'NVA and Viet Cong' }
}

export const MAIN_LOGO = LOGOS['recondo-wars']

export function logoFor(emblem: EmblemId): Logo {
  return LOGOS[emblem]
}