import { getGuidance } from '../../shared/guidance'
import { dayOf } from '../../shared/mission'
import { LateDebriefs, useTeamDebriefs } from '../TeamDebriefs'
import { usePatches } from '../TeamPatch'
import { useWorld } from '../WorldRecords'
import { BriefBody, CopyButton, FragoList } from './Brief'
import { ReportPanel } from './debriefParts'
import { GoingOut } from './missionParts'
import { type Props, usePlay } from './playParts'

// S-3 Shop: the objective, the order of the mission in hand and the last after action report, to read. Everything that
// is done with a mission is done on Home, so no button is in two places (docs/EASE_OF_USE_PROPOSAL.md section 8). A
// player's screen (decision B19): it shows nothing of what the enemy has or does.
export function MissionRoom({ campaign, profile, onGo }: Pick<Props, 'campaign' | 'profile' | 'onGo'>) {
  const { mission } = usePlay(campaign)
  const [world] = useWorld(campaign)
  const patches = usePatches(campaign.id, mission)
  const debriefs = useTeamDebriefs(campaign.id, mission?.lastClosed)
  if (!mission || !world) return <div className="panel">Loading…</div>

  const order = getGuidance(campaign.profileId).order.document
  const m = mission.mission
  const { brief } = m
  const day = dayOf(m)
  const inPlay = m.status === 'issued' || m.status === 'results'
  const home = (
    <button className="link" onClick={() => onGo('dashboard')}>
      Home
    </button>
  )

  return (
    <>
      {mission.objective && (
        <section className="panel">
          <h2>Objective</h2>
          <p className="muted">What the campaign works toward, as higher gives it to the unit.</p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{mission.objective}</p>
        </section>
      )}
      <section className="panel">
        <div className="panel-head">
          <h1>
            S-3 Shop: {order}
            {day > 1 ? `, day ${day}` : ''}
          </h1>
          {brief && (
            <button className="secondary" onClick={() => onGo('tocmap')}>
              See It on the Map
            </button>
          )}
          {brief && <CopyButton brief={brief} />}
        </div>
        {mission.ending?.ended ? (
          <p className="muted">The campaign has ended, so there is no next mission.</p>
        ) : inPlay ? (
          <p className="muted">Cycle {m.cycle} is in play. Its results and debrief go in on {home}.</p>
        ) : day > 1 ? (
          <p className="muted">
            The team is still in the field and the order stands. Day {day} is issued on {home}.
          </p>
        ) : brief ? (
          <p className="muted">
            Cycle {m.cycle}, from the {profile.briefer.fullTitle}. It is issued on {home}.
          </p>
        ) : m.instructions.length > 0 ? (
          <p className="muted">
            A mission is in hand, but it has no {order}. Go on with it on {home}.
          </p>
        ) : (
          <p className="muted">
            No {order} has been issued for the next mission yet. Report in on {home} to get one.
          </p>
        )}
        {brief && <GoingOut mission={mission} world={world} />}
        {brief && <FragoList fragos={m.fragos} />}
        {brief && <BriefBody brief={brief} photos={mission.photos} />}
      </section>
      {mission.afterAction && <ReportPanel {...mission.afterAction} patch={mission.afterAction.teamId !== undefined ? patches[mission.afterAction.teamId] : undefined} />}
      <LateDebriefs view={debriefs.view} />
    </>
  )
}
