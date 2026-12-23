import { useState, type ReactNode } from 'react'
import type { MissionView } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import { BUTTONS } from '../../shared/guide'
import { mapLabel } from '../../shared/maps'
import { buildWorld } from '../../shared/runThrough'
import { campaignChanged } from '../Guide'
import { CampaignEnding } from './CampaignEnding'
import { RosterInCampaign } from '../RosterInCampaign'
import { useWorld, WorldRecords } from '../WorldRecords'
import { MissingMapData } from './MapLibrary'
import { AiSettings, CampaignPasswords } from './Settings'
import { ShowOnSite } from './OpenBoards'
import { useRun } from '../runs'
import { type Props, type Mode, Message, usePlay, Working, MissionFolder, folderReady } from './playParts'

// One of the player's three screens (decision B19). The user plays in the missions, so it shows nothing of what the enemy
// has or does; the game master's work runs behind its buttons and its detail lives under Game Master, in Dev mode.

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h1>
          {n}. {title}
        </h1>
        {done && <span className="ok">✓ Done</span>}
      </div>
      {children}
    </section>
  )
}

// Campaign Setup: everything done once, on one page, top to bottom.
// mode: the campaign's passwords are set here, in Dev mode only.
export function CampaignSetup({ campaign, profile, mode, onGo }: Pick<Props, 'campaign' | 'profile' | 'onGo'> & { mode: Mode }) {
  const { mission, ai, reload } = usePlay(campaign)
  const [world, setWorld] = useWorld(campaign)
  const [map, setMap] = useState(campaign.maps[0] ?? '')
  const [guidance, setGuidance] = useState('')
  const { busy, note, run } = useRun(campaign.id, 'setup')
  if (!mission || !ai || !world) return <div className="panel">Loading…</div>

  const worldReady = world.state.entity.some((e) => e.values.side === 'opfor')
  const build = async () => {
    await run((say) => buildWorld(window.rwbm, campaign.id, map, guidance, say))
    const next = await window.rwbm.world(campaign.id)
    if (next) setWorld(next)
    await reload()
  }
  const buildControls = (
    <>
      <div className="field-row">
        {campaign.maps.length > 1 && (
          <select value={map} onChange={(e) => setMap(e.target.value)}>
            {campaign.maps.map((m) => (
              <option key={m} value={m}>
                {mapLabel(m)}
              </option>
            ))}
          </select>
        )}
        <input value={guidance} maxLength={2000} onChange={(e) => setGuidance(e.target.value)} placeholder="Anything the campaign should reflect (optional). Leave empty to be surprised." />
      </div>
      <div className="button-row">
        <button onClick={() => void build()} disabled={busy !== undefined || !ai.ready}>
          {BUTTONS.world}
        </button>
        {!ai.ready && <span className="warning-text">Connect the AI first (step 1).</span>}
      </div>
    </>
  )

  return (
    <>
      <section className="panel">
        <h1>Campaign Setup</h1>
        <p className="muted">Done once, top to bottom. After this you only need the Team Room and After Action.</p>
      </section>

      <Step n={1} title="Connect the AI" done={ai.ready}>
        {ai.ready ? (
          <p>
            The AI is connected ({ai.model}). It runs the campaign behind the scenes and is billed to your API key; every call and its cost is kept under Game
            Master → AI Decision History.
          </p>
        ) : (
          <p className="warning-text">{ai.notReady}</p>
        )}
        <p className="muted">The key and these settings are kept on this computer for every campaign; they are also on the main menu, under Settings.</p>
        {ai.ready ? (
          <details>
            <summary>AI settings</summary>
            <AiSettings onChanged={() => void reload()} />
          </details>
        ) : (
          <AiSettings onChanged={() => void reload()} />
        )}
        <MissingMapData campaign={campaign} />
      </Step>

      <Step n={2} title="Your team" done={world.state.person.length > 0}>
        <p className="muted">
          Who is playing. Bring them in from the roster (your group, kept on the main menu), or add them below. The order names them and the debrief records
          who came back. You can change it at any time under Team Room → Task Organization.
        </p>
      </Step>
      <RosterInCampaign campaign={campaign} world={world} onView={setWorld} />
      <WorldRecords campaign={campaign} view={world} onView={setWorld} table="team" title={profile.terms.teamPlural} />
      <WorldRecords campaign={campaign} view={world} onView={setWorld} table="person" title="People" />

      <Step n={3} title="The campaign world" done={worldReady}>
        <p className="muted">
          The game master reads the map and lays out the campaign: named areas and what the enemy has in them. You are not shown it. Finding out is the
          campaign. This takes a few minutes.
        </p>
        {worldReady ? (
          <>
            <p>The campaign world is laid out.</p>
            <details>
              <summary>Add more to it</summary>
              <p className="muted">Runs the game master again; it adds to what is there and removes nothing.</p>
              {buildControls}
            </details>
          </>
        ) : (
          buildControls
        )}
        <Working line={busy} />
        <Message note={note} />
      </Step>

      <Step n={4} title="Your Arma mission (optional)" done={folderReady(mission)}>
        <MissionFolder campaign={campaign} mission={mission} reload={reload} />
      </Step>

      {mode === 'dev' && !mission.ending?.ended && <CampaignEnd campaign={campaign} mission={mission} reload={reload} />}
      {mode === 'dev' && mission.ending && <CampaignEnding campaign={campaign} ending={mission.ending} onChanged={reload} onGo={onGo} />}
      {mode === 'player' && mission.ending && (mission.ending.ended || mission.ending.signs.length > 0) && (
        <section className="panel">
          <h1>{mission.ending.ended ? 'The campaign has ended' : 'The campaign could end here'}</h1>
          <p className="muted">The game master {mission.ending.ended ? 'can reopen it' : 'ends it or plays on'} here in Dev mode.</p>
        </section>
      )}
      {mode === 'dev' && <ShowOnSite campaignId={campaign.id} postOrders />}
      {mode === 'dev' && <CampaignPasswords campaign={campaign} />}
    </>
  )
}

// The campaign's end (the user, 2026-12-04): none by default, or a date. Past it no new mission is got. Dev mode.
function CampaignEnd({ campaign, mission, reload }: { campaign: CampaignSummary; mission: MissionView; reload: () => Promise<void> }) {
  const [date, setDate] = useState(mission.endDate ?? '')
  const [note, setNote] = useState<{ ok: boolean; text: string }>()
  const save = async (value: string) => {
    const result = await window.rwbm.setCampaignEnd(campaign.id, value)
    setNote(result.ok ? { ok: true, text: value ? `The campaign ends on ${value}.` : 'The campaign has no end.' } : { ok: false, text: result.message })
    if (result.ok) setDate(value)
    await reload()
    campaignChanged()
  }
  return (
    <section className="panel">
      <h1>End date</h1>
      <p className="muted">
        Optional. By default a campaign has no end. With an end date, the game master and the briefing staff are told it so the campaign builds toward it, and once the campaign&apos;s clock is past that day no new mission is given. A mission already under way can still be finished.
      </p>
      <div className="field-row">
        <input type="date" value={date} min={campaign.gameTime.slice(0, 10)} onChange={(e) => setDate(e.target.value)} />
        <button onClick={() => void save(date)} disabled={date === (mission.endDate ?? '')}>
          Save End Date
        </button>
        {mission.endDate && (
          <button className="secondary" onClick={() => void save('')}>
            No End
          </button>
        )}
      </div>
      {mission.tourOver && <p className="warning-text">{mission.tourOverText ?? 'The campaign’s clock is past the end date: no new missions are given.'}</p>}
      <Message note={note} />
    </section>
  )
}
