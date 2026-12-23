import { useEffect, useState } from 'react'
import type { AiView } from '../../shared/aiJobs'
import type { MissionView } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import { BUTTONS } from '../../shared/guide'
import { mapLabel } from '../../shared/maps'
import type { CampaignProfile } from '../../shared/profiles'
import { campaignChanged } from '../Guide'
import { Busy } from '../Hourglass'
import { useRuns, type Note } from '../runs'

// What the player's three screens share (decision B19): Campaign Setup, the S-3 Shop (MissionRoom.tsx) where the mission is
// received and sent to the game, and After Action.

export interface Props {
  campaign: CampaignSummary
  profile: CampaignProfile
  onCampaign: (campaign: CampaignSummary) => void
  onGo: (screen: string) => void
}

export type Mode = 'dev' | 'player'

export const Message = ({ note }: { note: Note | undefined }) => (note ? <p className={note.ok ? 'ok' : 'issues error'}>{note.ok ? '✓' : '✗'} {note.text}</p> : null)

// The mission in hand and the AI's state, loaded together and again after anything changes.
export function usePlay(campaign: CampaignSummary): { mission?: MissionView; ai?: AiView; reload: () => Promise<void> } {
  const [mission, setMission] = useState<MissionView>()
  const [ai, setAi] = useState<AiView>()
  const reload = async () => {
    const [m, a] = await Promise.all([window.rwbm.mission(campaign.id), window.rwbm.aiView(campaign.id)])
    setMission(m)
    setAi(a)
  }
  // Loaded again when a chain ends: it may have been started on an earlier visit to this screen.
  const { ended } = useRuns(campaign.id)
  useEffect(() => setMission(undefined), [campaign.id])
  useEffect(() => void reload(), [campaign.id, ended])
  return { mission, ai, reload }
}

export const Working = ({ line }: { line: string | undefined }) =>
  line === undefined ? null : (
    <p className="working">
      <Busy>{line}</Busy>
    </p>
  )

// The mission folder and the Campaign ID check, shared by Campaign Setup and the S-3 Shop.
export function MissionFolder({ campaign, mission, reload }: { campaign: CampaignSummary; mission: MissionView; reload: () => Promise<void> }) {
  const [note, setNote] = useState<Note>()
  const map = mission.mission.map
  return (
    <>
      <p>
        {mission.teams.length > 1 && mission.workingTeam !== undefined ? `${mission.teams.find((t) => t.id === mission.workingTeam)?.name}’s mission folder` : 'Mission folder'} for {mapLabel(map)}:{' '}
        {mission.folder ? <code>{mission.folder}</code> : <span className="muted">none (optional)</span>}{' '}
        <button
          className="secondary"
          onClick={async () => {
            const result = await window.rwbm.chooseMissionFolder(campaign.id, map)
            setNote(result.ok ? undefined : { ok: false, text: result.message })
            await reload()
            campaignChanged()
          }}
        >
          {BUTTONS.folder}
        </button>
      </p>
      {mission.folderProblem && <p className="issues error">✗ {mission.folderProblem}</p>}
      <p>
        This campaign&apos;s ID: <code>{campaign.id}</code>{' '}
        <button
          className="secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(campaign.id)
            setNote({ ok: true, text: 'Campaign ID copied.' })
          }}
        >
          Copy
        </button>
      </p>
      {mission.campaignIdProblem ? (
        <p className="issues error">✗ {mission.campaignIdProblem}</p>
      ) : mission.folder && !mission.folderProblem ? (
        <p className="ok">✓ The mission&apos;s RW Core module is set to this campaign.</p>
      ) : (
        <p className="muted">
          In Eden, open the mission&apos;s RW Core module and type the ID above into its Campaign ID field; the game refuses the file if the two differ.
          Choosing the folder that holds <code>mission.sqm</code> is optional: the app then checks the ID for you and writes <code>rw_import.txt</code>{' '}
          straight into it{mission.teams.length > 1 ? ' (each team plays from its own copy of the mission, so each has its own folder here)' : ''}. Without
          it, you save the file wherever you like and put it into the mission folder yourself, or send it to whoever hosts the mission.
        </p>
      )}
      <Message note={note} />
    </>
  )
}

export const folderReady = (mission: MissionView): boolean => mission.folder !== undefined && !mission.folderProblem && !mission.campaignIdProblem
