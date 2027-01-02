import { useEffect, useState } from 'react'
import { BUTTONS } from '../../shared/guide'
import { isPatrol, PATROL } from '../../shared/guidance'
import { isUnplanned } from '../../shared/home'
import { prepareMission } from '../../shared/runThrough'
import { nameOf } from '../../shared/world'
import { campaignChanged } from '../campaignChanged'
import { useUnsaved } from '../unsaved'
import { CrewEditor, crewOf, CrewTable, muster, noCrew, type Crew } from './crew'
import { StepPage, wordsOf, type Here } from './homeParts'
import { CallOutCard, LeadCard, MapChoice, useLeads } from './missionParts'

// Step 1 of Home: the callsign going out and who goes with it, then the next mission (docs/EASE_OF_USE_PROPOSAL.md
// section 4). A callsign is named here, never picked from the roster's groups: whoever plays that night goes out under it.

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const counted = (crew: Crew) => `Who is going: ${crew.ground.length} on the ground, ${crew.support.length} in support`

// The callsign the mission in hand is for.
export const callsignOf = ({ mission, world }: Pick<Here, 'mission' | 'world'>): string => {
  const team = world.state.team.find((t) => t.id === (mission.mission.team ?? mission.workingTeam))
  return team ? nameOf('team', team.values) : mission.teams.find((t) => t.id === (mission.mission.team ?? mission.workingTeam))?.name ?? ''
}

// Who is going on a mission already planned: the callsign stays, the people can change until it is closed.
export function WhoIsGoing({ here }: { here: Here }) {
  const m = here.mission.mission
  return (
    <>
      <p className="home-call">
        <strong>Callsign</strong> <span className="home-callsign">{callsignOf(here) || 'none'}</span>{' '}
        <span className="muted">The order is written for this callsign, so it stays until the mission is over.</span>
      </p>
      <section className="home-card">
        <h2>{counted({ ground: m.party ?? [], support: m.support ?? [] })}</h2>
        <CrewEditor campaign={here.campaign} mission={here.mission} world={here.world} setWorld={here.setWorld} reload={here.reload} />
      </section>
    </>
  )
}

// A mission that cannot go out as it was planned. What is wrong shows the enemy, so it is never said here.
export const NeedsGameMaster = ({ here: { mode, onGo } }: { here: Here }) => (
  <span className="warning-text">
    Something in this mission has to be put right in Dev mode before it can go out: Game Master → Mission Builder, which shows the enemy’s placements.{' '}
    {mode === 'dev' && (
      <button className="link" onClick={() => onGo('operations')}>
        Open the Mission Builder
      </button>
    )}
  </span>
)

export function ReportIn({ here, onReported }: { here: Here; onReported: () => void }) {
  const { campaign, mission, world, ai, setNote, reload, run, setWorld } = here
  const { briefer, item, flow, order } = wordsOf(here)
  const m = mission.mission
  const unplanned = isUnplanned(mission)
  const calls = mission.callsigns ?? []
  const free = calls.filter((c) => !c.out)
  const crewFor = (c: (typeof calls)[number]) => crewOf(world, c.party, c.support)
  // Starts from the callsign the mission in hand is for, unless that is only a group from the roster: then it is named.
  const current = free.find((c) => c.id === mission.workingTeam)
  const [name, setName] = useState(current?.name ?? '')
  const [crew, setCrew] = useState<Crew>(m.party?.length ? crewOf(world, m.party, m.support ?? []) : current ? crewFor(current) : noCrew)
  const [touched, setTouched] = useState(false)
  useUnsaved('who is going', touched)

  const known = calls.find((c) => same(c.name, name))
  const patrol = unplanned && isPatrol(m)
  const callOut = unplanned ? mission.callOut : undefined
  const waiting = callOut !== undefined && !callOut.answered
  const answering = callOut?.answered === true

  const call = (next: string) => {
    setName(next)
    const c = free.find((x) => same(x.name, next))
    // A callsign used before starts with who went the last time, unless the ticks are already the user's own.
    if (c && !touched) setCrew(crewFor(c))
  }

  const change = async (next: typeof m) => {
    const result = await window.rwbm.saveMission(campaign.id, next)
    setNote(result.ok ? undefined : { ok: false, text: result.message })
    await reload()
    campaignChanged()
  }
  const answer = async (take: boolean) => {
    const result = take ? await window.rwbm.takeCallOut(campaign.id) : await window.rwbm.notTonight(campaign.id)
    setNote(result.ok ? (take ? undefined : { ok: true, text: 'Another unit takes the call-out. Report in for your own mission as before.' }) : { ok: false, text: result.message })
    await reload()
    campaignChanged()
  }

  const report = async (onPatrol: boolean) => {
    await run(async (say) => {
      if (unplanned) {
        say('The team reports in…')
        const ready = await muster(campaign.id, crew)
        if (!ready.ok) return { ok: false, message: ready.message, cost: 0 }
        if (ready.world) setWorld(ready.world)
        setCrew({ ground: ready.ground, support: ready.support })
        const reported = await window.rwbm.reportIn(campaign.id, name, ready.ground, ready.support)
        if (!reported.ok) return { ok: false, message: reported.message, cost: 0 }
        setTouched(false)
        // A callsign that has a mission planned already goes on with it as it is.
        if (isUnplanned(reported) && onPatrol !== isPatrol(reported.mission) && reported.mission.callOut === undefined) {
          const { missionType: _type, ...rest } = reported.mission
          const set = await window.rwbm.saveMission(campaign.id, onPatrol ? { ...rest, missionType: PATROL } : rest)
          if (!set.ok) return { ok: false, message: set.message, cost: 0 }
        }
        onReported()
      }
      const result = await prepareMission(window.rwbm, campaign.id, { briefer, order }, say)
      // The leads, a call-out and the order speak for themselves on the page they bring up.
      return result.ok && result.cost === 0 ? { ...result, message: '' } : result
    })
  }

  // Planned, but something in it has to be put right by the game master first; planning it again would change nothing.
  const broken = !unplanned && (mission.issues.some((i) => i.level === 'error') || (mission.targetsMissing ?? 0) > 0)
  const stopped = mission.tourOver && unplanned ? (mission.tourOverText ?? `The campaign ended on ${mission.endDate}. No new missions are given.`) : undefined
  const why = stopped
    ? stopped
    : !ai.ready
      ? (ai.notReady ?? 'The AI is not connected.')
      : waiting
        ? 'Answer the call-out or say not tonight first.'
        : !unplanned
          ? broken
            ? 'Something in the mission has to be put right first.'
            : undefined
          : name.trim() === ''
            ? 'Give the team a callsign first.'
            : known?.out
              ? `${known.name} is in the field. Choose it beside “Working as” at the top of the window to go on with its mission.`
              : crew.ground.length === 0
                ? 'Tick who is going on the ground first.'
                : undefined

  return (
    <StepPage
      here={here}
      title="Report In"
      lead={
        unplanned
          ? 'Name the callsign going out and who is going with it.'
          : broken
            ? <NeedsGameMaster here={here} />
            : `The mission is planned, but its ${order} is not written yet.`
      }
      say={
        why ? (
          <span className="warning-text">{why}</span>
        ) : !unplanned ? (
          'Picks up where the planning broke off. Nothing already done is paid for again.'
        ) : flow === 'leads' && !patrol && !answering ? (
          `Time moves on, the reports come in and the ${briefer} offers you leads. It is billed to your API key.`
        ) : (
          `The reports come in, the mission is planned and the ${order} is written. It is billed to your API key.`
        )
      }
      main={{
        label: !unplanned ? 'Finish the Planning' : answering ? BUTTONS.planCallOut : patrol ? BUTTONS.planPatrol : BUTTONS.mission(briefer),
        onPress: () => void report(patrol),
        disabled: why !== undefined
      }}
      {...(unplanned && !callOut
        ? {
            second: patrol
              ? { label: BUTTONS.noPatrol(flow), onPress: () => void (({ missionType: _type, ...rest }) => change(rest))(m) }
              : { label: BUTTONS.patrol, onPress: () => void report(true), disabled: why !== undefined }
          }
        : {})}
    >
      {callOut && <CallOutCard campaign={campaign} mission={mission} busy={here.busy !== undefined} onAnswer={(take) => void answer(take)} />}
      {patrol && <p>The team is going on patrol, with no {item} behind it: out to look at an area and report what it sees.</p>}
      {unplanned ? (
        <>
          <div className="home-call">
            <label htmlFor="callsign">
              <strong>Callsign</strong>
            </label>
            <input id="callsign" className="home-callsign" autoComplete="off" maxLength={40} value={name} placeholder="Name the team" onChange={(e) => call(e.target.value)} />
            {free
              .filter((c) => !same(c.name, name))
              .slice(0, 4)
              .map((c) => (
                <button key={c.id} className="secondary" onClick={() => call(c.name)}>
                  {c.name}
                </button>
              ))}
            <span className="muted">
              {name.trim() === '' ? 'Every mission goes out under a callsign.' : known && !known.out ? 'Used before: it starts with who went last time.' : known ? 'In the field now.' : 'A new callsign for this campaign.'}
            </span>
          </div>
          {campaign.maps.length > 1 && !callOut && <MapChoice campaign={campaign} mission={mission} world={world} onChoose={(map) => void change({ ...m, map })} />}
          <section className="home-card">
            <h2>{counted(crew)}</h2>
            <p className="muted">Tick anyone, from any group. You can correct it at the debrief.</p>
            <CrewTable
              campaign={campaign}
              world={world}
              value={crew}
              onChange={(next) => {
                setTouched(true)
                setCrew(next)
              }}
            />
          </section>
        </>
      ) : (
        <WhoIsGoing here={here} />
      )}
    </StepPage>
  )
}

// SEAL Teams: the leads are in, and the team picks the one to run.
export function PickLead({ here, onChangeCrew }: { here: Here; onChangeCrew: () => void }) {
  const { campaign, mission, ai, run } = here
  const { briefer, order } = wordsOf(here)
  const { briefing, leads } = useLeads(campaign, mission)
  const taken = leads.find((l) => l.status === 'accepted')?.id
  const [picked, setPicked] = useState<number>()
  useEffect(() => setPicked(undefined), [taken])
  const pick = picked ?? taken
  const few = (mission.choice?.wanted ?? 0) > 0

  const plan = () =>
    run(async (say) => {
      if (pick !== undefined && pick !== taken) {
        say('The team takes the lead…')
        if (taken !== undefined) {
          const back = await window.rwbm.respondToMission(campaign.id, taken, 'open', '')
          if (!back.ok) return { ok: false, message: back.message, cost: 0 }
        }
        const taking = await window.rwbm.respondToMission(campaign.id, pick, 'accepted', 'Selected on Home.')
        if (!taking.ok) return { ok: false, message: taking.message, cost: 0 }
      }
      return prepareMission(window.rwbm, campaign.id, { briefer, order }, say)
    })
  const more = () => run((say) => prepareMission(window.rwbm, campaign.id, { briefer, order }, say))

  return (
    <StepPage
      here={here}
      title="Pick a Lead"
      lead={briefing && `The ${briefer} has ${leads.length === 1 ? 'one lead' : `${leads.length} leads`} for ${callsignOf(here)}. Weigh who reported each, how sure they were and how long ago. The others stay on offer until they go stale.`}
      say={!ai.ready ? <span className="warning-text">{ai.notReady}</span> : pick === undefined ? <span className="warning-text">Pick a lead first.</span> : `Plans the mission and writes the ${order}. It is billed to your API key.`}
      extra={
        <span>
          <button className="link" onClick={onChangeCrew}>
            {campaign.maps.length > 1 ? 'Change the Map, the Callsign or Who Is Going' : 'Change the Callsign or Who Is Going'}
          </button>
        </span>
      }
      main={{ label: BUTTONS.plan, onPress: () => void plan(), disabled: !ai.ready || pick === undefined }}
      {...(few && taken === undefined ? { second: { label: 'Ask for More Leads', onPress: () => void more(), disabled: !ai.ready } } : {})}
    >
      {briefing && (
        <div className="home-grid">
          {leads.map((lead) => (
            <label key={lead.id} className="home-pick">
              <input type="radio" name="lead" checked={pick === lead.id} onChange={() => setPicked(lead.id)} />
              <LeadCard campaign={campaign} mission={mission} briefing={briefing} item={lead} selected={lead.id === taken} />
            </label>
          ))}
        </div>
      )}
    </StepPage>
  )
}
