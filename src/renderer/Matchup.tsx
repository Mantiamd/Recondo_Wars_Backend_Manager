import type { EmblemId } from '../shared/profiles'
import { logoFor } from './logos'

// The campaign at a glance: the BLUFOR logo facing the Aggressor logo.
export function Matchup({ blufor, aggressor, size = 'large' }: { blufor: EmblemId; aggressor: EmblemId; size?: 'large' | 'medium' }) {
  const left = logoFor(blufor)
  const right = logoFor(aggressor)
  return (
    <div className={`matchup ${size}`}>
      <img src={left.full} alt={left.alt} />
      <span className="vs">vs</span>
      <img src={right.full} alt={right.alt} />
    </div>
  )
}
