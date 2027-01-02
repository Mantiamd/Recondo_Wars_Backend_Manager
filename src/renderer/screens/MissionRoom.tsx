import { useState } from 'react'
import type { MissionView } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import { BUTTONS } from '../../shared/guide'
import { getGuidance, isPatrol, PATROL } from '../../shared/guidance'
import { acceptsTasking } from '../../shared/issueOrder'
import { dayOf } from '../../shared/mission'
import { prepareMission } from '../../shared/runThrough'
import { campaignChanged } from '../Guide'
import { useWorld } from '../WorldRecords'
import { BriefBody, CopyButton, FragoList } from './Brief'
import { PostOrderButton } from './OpenBoards'
import { clearNotes, SWITCH_WAIT, useRun } from '../runs'
import { mayLeave } from '../unsaved'
import { CallOutCard, GoingOut, LeadCard, MapChoice, useLeads } from './missionParts'
import { type Props, Message, usePlay, Working, MissionFolder, folderReady } from './playParts'
import { PartyPicker } from './PartyPicker'

// One of the player's three screens (decision B19). The user plays in the missions, so it shows nothing of what the enemy
// has or does; the game master's work runs behind its buttons and its detail lives under Game Master, in Dev mode.

// The unit's other teams and where each is, with a button to work as one of them: how the second group gets its own
// mission while the first is out.
function OtherTeams({ mission, campaign, busy, onSwitched }: { mission: MissionView; campaign: CampaignSummary; busy: boolean; onSwitched: () => Promise<void> }) {
  const me = mission.teams.find((t) => t.id === mission.workingTeam)
  const others = mission.teams.filter((t) => t.id !== mission.workingTeam)
  const [problem, setProblem] = useState<string>()
  return (
    <div className="brief-card">
      <strong>{me ? `Working as ${me.name}` : 'Which team are you working as?'}</strong>
      <p className="muted">Each team gets its own tasking, order and mission. Switch to another team to get theirs.</p>
      <div className="button-row">
        {others.map((t) => (
          <button
            key={t.id}
            className="secondary"
            disabled={busy}
            title={busy ? SWITCH_WAIT : undefined}
            onClick={async () => {
              if (!mayLeave()) return
              const result = await window.rwbm.setWorkingTeam(campaign.id, t.id)
              setProblem(result.ok ? undefined : result.message)
              if (result.ok) {
                clearNotes(campaign.id)
                await onSwitched()
                campaignChanged()
              }
            }}
          >
            Work as {t.name} ({t.where})
          </button>
        ))}
      </div>
      {problem && <p className="error-text">✗ {problem}</p>}
    </div>
  )
}

// Leads (SEAL Teams): the leads on offer for the team's next mission, with the intel behind each, to select the one to
// run before it is planned. Selecting can be undone until the mission is planned.
function LeadChoice({ campaign, mission, onChanged }: { campaign: CampaignSummary; mission: MissionView; onChanged: () => Promise<void> }) {
  const [problem, setProblem] = useState<string>()
  const { briefing, leads } = useLeads(campaign, mission)
  const m = mission.mission
  if (!briefing || leads.length === 0) return null
  const planned = m.instructions.length > 0
  const answer = async (id: number, status: 'accepted' | 'open') => {
    const r = await window.rwbm.respondToMission(campaign.id, id, status, status === 'accepted' ? 'Selected in the S-3 Shop.' : '')
    setProblem(r.ok ? undefined : r.message)
    await onChanged()
    campaignChanged()
  }
  return (
    <>
      <h2>Leads on offer</h2>
      <p className="muted">Weigh the intel behind each: who reported it, how sure they were and how long ago. Select the one to run; the others stay on offer until they go stale.</p>
      {leads.map((item) => (
        <LeadCard key={item.id} campaign={campaign} mission={mission} briefing={briefing} item={item} selected={item.status === 'accepted'}>
          {!planned && (
            <div className="button-row">
              {item.status === 'open' && !mission.choice?.selected && <button onClick={() => void answer(item.id, 'accepted')}>{BUTTONS.accept('leads')}</button>}
              {item.status === 'accepted' && (
                <button className="secondary" onClick={() => void answer(item.id, 'open')}>
                  Choose Another
                </button>
              )}
            </div>
          )}
        </LeadCard>
      ))}
      {problem && <p className="error-text">✗ {problem}</p>}
    </>
  )
}

// S-3 Shop: where the team gets its mission, reads the order and sends the mission to the game.
export function MissionRoom({ campaign, profile, onCampaign, onGo }: Props) {
  const { mission, ai, reload } = usePlay(campaign)
  const [world, setWorld] = useWorld(campaign)
  const { busy, note, setNote, run } = useRun(campaign.id, 'mission')
  if (!mission || !ai || !world) return <div className="panel">Loading…</div>

  const order = getGuidance(campaign.profileId).order.document
  const briefer = profile.briefer.title
  const m = mission.mission
  const brief = m.brief
  const inPlay = m.status === 'issued' || m.status === 'results'
  const errors = mission.issues.filter((i) => i.level === 'error').length
  const ready = m.instructions.length > 0 && errors === 0 && brief !== undefined
  const worldReady = world.state.entity.some((e) => e.values.side === 'opfor')
  // Only the team is needed to plan: who goes may be saved now or set on After Action once the session is played
  // (the user, 11 December 2026).
  const teamChosen = m.team !== undefined || mission.workingTeam !== undefined
  // Leads: enough leads are in and none is selected yet, so there is nothing to plan. With fewer than the guidance
  // wants, reporting in asks the briefing officer for more first.
  // A patrol (the user, 2026-12-04): the team goes out with no lead or tasking behind it, chosen here before planning.
  const unplanned = m.instructions.length === 0 && dayOf(m) === 1
  const patrol = isPatrol(m) && unplanned
  // A call-out waiting: the team answers it or leaves it to another unit before anything else is planned.
  const callOutWaiting = mission.callOut !== undefined && !mission.callOut.answered && unplanned
  const answering = mission.callOut?.answered === true && unplanned
  const choosing = !patrol && !answering && mission.choice !== undefined && mission.choice.live > 0 && mission.choice.wanted === 0 && !mission.choice.selected && unplanned
  const flow = profile.briefer.flow === 'leads' ? 'leads' : 'tasking'
  // Sending it out accepts the tasking it was planned to (MissionService.acceptOnIssue).
  const accepts = acceptsTasking(m, flow)
  const setPatrol = async (on: boolean) => {
    const { missionType: _type, ...rest } = m
    const result = await window.rwbm.saveMission(campaign.id, on ? { ...rest, missionType: PATROL } : rest)
    setNote(result.ok ? undefined : { ok: false, text: result.message })
    await reload()
    campaignChanged()
  }

  const callOutStep = async (take: boolean) => {
    const result = take ? await window.rwbm.takeCallOut(campaign.id) : await window.rwbm.notTonight(campaign.id)
    setNote(result.ok ? (take ? undefined : { ok: true, text: 'Another unit takes the call-out. Report in for your own mission as before.' }) : { ok: false, text: result.message })
    await reload()
    campaignChanged()
  }

  const report = async () => {
    await run((say) => prepareMission(window.rwbm, campaign.id, { briefer, order }, say))
    await reload()
  }
  const issue = async (saveAs: boolean) => {
    const result = await window.rwbm.issueMission(campaign.id, saveAs)
    if (!result.ok) return result.canceled ? undefined : setNote({ ok: false, text: result.message })
    onCampaign(result.campaign)
    await reload()
    campaignChanged()
    setNote({
      ok: true,
      text: `${
        saveAs ? 'rw_import.txt is saved. Put it into the mission folder under that name (or send it to whoever hosts the mission)' : 'rw_import.txt is written'
      }${accepts ? `, and the ${profile.briefer.item} is accepted` : ''}. Load the mission in Arma and play it.`
    })
  }
  const saveCopy = async () => {
    const result = await window.rwbm.saveImportCopy(campaign.id)
    if (result.ok || !result.canceled) setNote({ ok: result.ok, text: result.message ?? 'Saved.' })
  }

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
            {dayOf(m) > 1 ? `, day ${dayOf(m)}` : ''}
          </h1>
          {brief && (
            <button className="secondary" onClick={() => onGo('tocmap')}>
              See It on the Map
            </button>
          )}
          {brief && <CopyButton brief={brief} />}
          {brief && m.team !== undefined && <PostOrderButton campaignId={campaign.id} team={m.team} />}
        </div>
        {mission.teams.length > 1 && (
          <OtherTeams mission={mission} campaign={campaign} busy={busy !== undefined} onSwitched={reload} />
        )}
        {inPlay ? (
          <p>
            Cycle {m.cycle} is in play.{' '}
            When the session is over, go to{' '}
            <button className="link" onClick={() => onGo('after')}>
              After Action
            </button>
            .{' '}
            <button className="secondary" onClick={() => void saveCopy()}>
              {BUTTONS.saveCopy}
            </button>
          </p>
        ) : mission.ending?.ended ? (
          <p className="muted">The campaign has ended, so there is no next mission.</p>
        ) : ready ? (
          <p className="muted">
            {dayOf(m) > 1
              ? `Day ${dayOf(m)} of the mission. The team is still in the field and the order stands. Send the day to the game below.`
              : `Cycle ${m.cycle}, from the ${profile.briefer.fullTitle}. Read it, then send the mission to the game below.`}
          </p>
        ) : (
          <>
            <p className="muted">
              {profile.briefer.flow === 'leads'
                ? `No ${order} has been issued for the next mission yet. Report in and the ${briefer} will have leads for you: behind the scenes time moves on and the reports come in. Select the lead to run, and report in again to have it planned and the ${order} written. Each step takes a few minutes and is billed to your API key.`
                : `No ${order} has been issued for the next mission yet. Report in and the ${briefer} will have one for you: behind the scenes time moves on, the reports come in and the mission is planned. It takes a few minutes and is billed to your API key.`}
            </p>
            {!worldReady && (
              <p className="warning-text">
                The campaign world is not laid out yet. Do that first under{' '}
                <button className="link" onClick={() => onGo('setup')}>
                  Campaign Setup
                </button>
                .
              </p>
            )}
            {mission.tourOver && dayOf(m) === 1 && m.instructions.length === 0 && <p className="warning-text">{mission.tourOverText ?? `The campaign ended on ${mission.endDate}. No new missions are given.`}</p>}
            {mission.teams.length > 1 && mission.workingTeam === undefined && (
              <p className="warning-text">You have more than one team. Choose which one you are working as with “Working as” at the top of the window.</p>
            )}
            {mission.callOut && unplanned && (
              <CallOutCard campaign={campaign} mission={mission} busy={busy !== undefined} onAnswer={(take) => void callOutStep(take)} />
            )}
            {campaign.maps.length > 1 && m.instructions.length === 0 && dayOf(m) === 1 && !answering && !callOutWaiting && (
              <MapChoice
                campaign={campaign}
                mission={mission}
                world={world}
                onChoose={async (map) => {
                  const result = await window.rwbm.saveMission(campaign.id, { ...m, map })
                  setNote(result.ok ? undefined : { ok: false, text: result.message })
                  await reload()
                  campaignChanged()
                }}
              />
            )}
            <h2>Team going out</h2>
            <PartyPicker campaign={campaign} mission={mission} world={world} onSaved={reload} onWorld={setWorld} />
            {mission.choice && dayOf(m) === 1 && !patrol && !answering && !callOutWaiting && <LeadChoice campaign={campaign} mission={mission} onChanged={reload} />}
            {patrol && (
              <p>
                The team is going on patrol, with no {profile.briefer.item} behind it: out to look at an area and report what it sees. The {briefer} picks the area; your debrief is the report.
              </p>
            )}
            <div className="button-row">
              <button onClick={() => void report()} disabled={busy !== undefined || !ai.ready || !worldReady || !teamChosen || choosing || callOutWaiting}>
                {patrol ? BUTTONS.planPatrol : answering ? BUTTONS.planCallOut : mission.choice?.selected && m.instructions.length === 0 ? BUTTONS.plan : BUTTONS.mission(briefer)}
              </button>
              {unplanned && !patrol && !answering && !callOutWaiting && !mission.choice?.selected && (
                <button className="secondary" onClick={() => void setPatrol(true)} disabled={busy !== undefined} title={`Go out on a patrol with no ${profile.briefer.item} behind it: look at an area and report what you see.`}>
                  {BUTTONS.patrol}
                </button>
              )}
              {patrol && (
                <button className="secondary" onClick={() => void setPatrol(false)} disabled={busy !== undefined}>
                  {BUTTONS.noPatrol(flow)}
                </button>
              )}
              {!teamChosen && worldReady && <span className="warning-text">Choose the team going out first.</span>}
              {teamChosen && (m.party ?? []).length === 0 && <span className="muted">Who goes need not be known yet: save it here, or set it on After Action once the session is played.</span>}
              {teamChosen && choosing && <span className="warning-text">Select one of the leads above first.</span>}
              {callOutWaiting && <span className="warning-text">Answer the call-out or say not tonight first.</span>}
              {!ai.ready && <span className="warning-text">{ai.notReady}</span>}
            </div>
          </>
        )}
        <Working line={busy} />
        <Message note={note} />
        {brief && <GoingOut mission={mission} world={world} />}
        {brief && <FragoList fragos={m.fragos} />}
        {brief && <BriefBody brief={brief} photos={mission.photos} />}
      </section>

      {ready && !inPlay && !mission.ending?.ended && (
        <section className="panel">
          <h1>Send it to the game</h1>
          <MissionFolder campaign={campaign} mission={mission} reload={reload} />
          <div className="button-row">
            {folderReady(mission) && <button onClick={() => void issue(false)}>{BUTTONS.issue}</button>}
            <button className={folderReady(mission) ? 'secondary' : undefined} onClick={() => void issue(true)}>
              {BUTTONS.saveAs}
            </button>
          </div>
          <p className="muted">
            {folderReady(mission)
              ? `“${BUTTONS.issue}” writes the mission into the folder above as cycle ${m.cycle}, replacing any rw_import.txt already there. `
              : ''}
            “{BUTTONS.saveAs}” saves it wherever you choose, to put into the mission folder yourself or send to whoever hosts the mission; the game reads it
            only from the mission folder, named rw_import.txt. Either way the mission is then in play:{' '}
            load the mission in Arma and play it.
          </p>
        </section>
      )}
    </>
  )
}
