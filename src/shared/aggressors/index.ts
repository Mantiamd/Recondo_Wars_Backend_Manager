import nva from './nva.json'
import nvaVc from './nva_vc.json'
import vc from './vc.json'
import type { EmblemId } from '../profiles'

// The Aggressor profile: which enemy the campaign fights. Like campaign profiles it is data, chosen in the
// Campaign Creation Wizard. More detail (order of battle templates, doctrine, RW_2 classnames) comes later.

export const AGGRESSOR_IDS = ['nva', 'vc', 'nva_vc'] as const
export type AggressorId = (typeof AGGRESSOR_IDS)[number]

export interface AggressorProfile {
  id: AggressorId
  label: string
  // Which logo represents this enemy. Shown in Player mode too: players know who they fight.
  emblem: EmblemId
  description: string
  // The enemy forces involved, for labels and later for force templates.
  forces: string[]
}

export const AGGRESSORS: readonly AggressorProfile[] = [nva, vc, nvaVc] as AggressorProfile[]

export function isAggressorId(value: unknown): value is AggressorId {
  return typeof value === 'string' && (AGGRESSOR_IDS as readonly string[]).includes(value)
}

export function getAggressor(id: AggressorId): AggressorProfile {
  const aggressor = AGGRESSORS.find((a) => a.id === id)
  if (!aggressor) throw new Error(`Unknown aggressor profile '${id}'`)
  return aggressor
}
