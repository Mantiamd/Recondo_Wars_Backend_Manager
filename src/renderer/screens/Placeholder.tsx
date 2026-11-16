import { getAggressor } from '../../shared/aggressors'
import type { CampaignSummary } from '../../shared/campaign'
import { mapLabel } from '../../shared/maps'
import type { CampaignProfile } from '../../shared/profiles'
import { logoFor } from '../logos'
import type { ScreenDef } from '../navigation'

export function Placeholder({ screen, campaign, profile }: { screen: ScreenDef; campaign: CampaignSummary; profile: CampaignProfile }) {
  return (
    <div className="columns">
      <div className="panel">
        <h1>{screen.label}</h1>
        <p>{screen.purpose}</p>
        <p className="muted">Not built yet. See docs/UI_DESIGN.md for the wireframe.</p>
      </div>

      {screen.id === 'dashboard' && (
        <div className="panel">
          <div className="campaign-head">
            <img src={logoFor(profile.emblem).full} alt={logoFor(profile.emblem).alt} />
            <h1>{campaign.name}</h1>
          </div>
          <p>{profile.description}</p>
          <table>
            <tbody>
              <tr>
                <th>Profile</th>
                <td>{profile.label}</td>
              </tr>
              <tr>
                <th>Force</th>
                <td>{profile.terms.force}</td>
              </tr>
              <tr>
                <th>Player elements</th>
                <td>
                  {profile.terms.teamPlural} ({profile.terms.teamShort})
                </td>
              </tr>
              <tr>
                <th>Launch from</th>
                <td>{profile.terms.base}</td>
              </tr>
              <tr>
                <th>Aggressor</th>
                <td>{getAggressor(campaign.aggressorId).label}</td>
              </tr>
              <tr>
                <th>AO</th>
                <td>{campaign.maps.length > 0 ? campaign.maps.map(mapLabel).join(', ') : 'not set'}</td>
              </tr>
              <tr>
                <th>Campaign ID</th>
                <td>{campaign.id}</td>
              </tr>
            </tbody>
          </table>
          <p className="muted">Set the RW Core module's CampaignId in the mission to the ID above.</p>
        </div>
      )}
    </div>
  )
}
