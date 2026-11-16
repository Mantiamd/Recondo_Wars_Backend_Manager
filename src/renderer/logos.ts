import type { EmblemId } from '../shared/profiles'
import recondoWarsEmblem from './assets/logos/recondo-wars-emblem.webp'
import recondoWars from './assets/logos/recondo-wars.webp'
import sealEmblem from './assets/logos/seal-emblem.webp'
import seal from './assets/logos/seal.webp'

// Logo artwork, cut out from the originals in art/logos onto transparent backgrounds.
// "full" includes the RECONDO WARS lettering (use at 150 px wide or more); "emblem" is the figure alone, for small
// places such as the top bar and list rows.
const LOGOS: Record<EmblemId, { full: string; emblem: string; alt: string }> = {
  'recondo-wars': { full: recondoWars, emblem: recondoWarsEmblem, alt: 'Recondo Wars' },
  seal: { full: seal, emblem: sealEmblem, alt: 'Recondo Wars SEAL Teams' }
}

export const MAIN_LOGO = LOGOS['recondo-wars']

export function logoFor(emblem: EmblemId): { full: string; emblem: string; alt: string } {
  return LOGOS[emblem]
}
