import { useState } from 'react'
import { getGuidance } from '../../shared/guidance'
import { BUTTONS } from '../../shared/guide'
import { dayOf } from '../../shared/mission'
import { DebriefForm, DebriefLines } from '../DebriefForm'
import { LateDebriefs, TeamDebriefs, useTeamDebriefs } from '../TeamDebriefs'
import { usePatches } from '../TeamPatch'
import { CrewEditor } from './crew'
import { Casualties, EnablerReport, Fallen, ReportPanel, useDebrief } from './debriefParts'
import { abandonItem, StepPage, type Here } from './homeParts'
import { callsignOf } from './HomeReportIn'
import { useRepost } from './HomeLaunch'

// Step 4 of Home (docs/EASE_OF_USE_PROPOSAL.md section 7): who went, who was hurt, and whether the team stays out or
// comes home. Everything else is optional and folded. It closes the day through the same code as After Action.

export function Debrief({ here, onRedo }: { here: Here; onRedo: () => void }) {
  const { campaign, mission, world, setWorld, reload, onCampaign } = here
  const m = mission.mission
  const day = dayOf(m)
  const hasResults = m.status === 'results'
  const debrief = useDebrief({ campaign, mission, world, setWorld, reload, onCampaign, screen: 'home' })
  const { draft, setDraft, setAnswers, debriefs, checking, nightForm, people } = debrief
  const { changed, left, notes, hours, night, answers } = draft
  // Until the user says, as the debrief kept so far has it (it is read a moment after the page is drawn).
  const [said, setSaid] = useState<boolean>()
  const hit = said ?? (changed.length > 0 || Object.keys(left).length > 0)
  const [next, setNext] = useState<'stay' | 'home'>()
  const repost = useRepost(here)

  const names = (ids: number[] | undefined) =>
    (ids ?? [])
      .map((id) => world.state.person.find((p) => p.id === id))
      .filter((p) => p !== undefined)
      .map((p) => String(p.values.name ?? ''))
      .join(', ')
  // What the card above asks is not asked again in the full debrief.
  const asked = new Set((nightForm?.questions ?? []).map((q) => q.id))
  const rest = mission.debrief && { ...mission.debrief, questions: mission.debrief.questions.filter((q) => !asked.has(q.id)) }
  const listed = (nightForm?.questions ?? []).reduce((n, q) => n + (answers[q.id]?.rows?.length ?? 0), 0)
  const sent = debriefs.view?.players.length ?? 0
  const missing = mission.fallen && (mission.fallen.out.length > 0 || mission.fallen.leftBodies > 0 || mission.fallen.leftBags > 0)
  const long = next === 'stay' ? night : hours

  return (
    <StepPage
      here={here}
      title="Debrief"
      lead={hasResults ? <span className="ok">✓ Results received{mission.resultsPastedAt ? `, ${new Date(mission.resultsPastedAt).toLocaleString()}` : ''}.</span> : <span className="warning-text">No results were brought in: the campaign learns nothing of what happened in the game.</span>}
      say={
        next === 'stay' ? (
          hasResults ? (
            `The enemy acts tonight on what it learned, and day ${day + 1} is made ready.`
          ) : (
            <span className="warning-text">Bring the day’s results in first: the next day is built from them.</span>
          )
        ) : next === 'home' ? (
          'Ends the mission, works the results into the campaign and gives you the after action report.'
        ) : (
          <span className="warning-text">Say first whether the team stays out or comes home.</span>
        )
      }
      main={
        next === 'stay'
          ? { label: BUTTONS.ron, onPress: () => void debrief.ron(), disabled: !hasResults || !(night >= 1) }
          : { label: BUTTONS.close(m.cycle), onPress: () => void debrief.close(), disabled: next === undefined || checking || !(hours >= 1) }
      }
      wrong={[{ label: hasResults ? 'Wrong results: bring them in again' : 'Bring results in after all', onPress: onRedo }, ...repost, abandonItem((reason) => void debrief.abandon(reason))]}
    >
      <div className="home-grid">
        <section className="home-card">
          <h2>Who went?</h2>
          <p>
            <strong>{callsignOf(here)}</strong>: {names(m.party) || 'no one named'}
            {m.support?.length ? `. In support: ${names(m.support)}` : ''}.
          </p>
          <details open={(m.party ?? []).length === 0 || undefined}>
            <summary>Someone missed it or stood in</summary>
            <CrewEditor campaign={campaign} mission={mission} world={world} setWorld={setWorld} reload={reload} />
          </details>
        </section>

        <section className="home-card">
          <h2>Anyone hurt or lost?</h2>
          <div className="check-row">
            <label>
              <input
                type="radio"
                name="hit"
                checked={!hit}
                onChange={() => {
                  setSaid(false)
                  setDraft({ changed: [], left: {} })
                }}
              />{' '}
              Everyone is fine
            </label>
            <label>
              <input type="radio" name="hit" checked={hit} onChange={() => setSaid(true)} disabled={people.length === 0} /> Someone was hit
            </label>
          </div>
          {hit && <Casualties debrief={debrief} />}
          {(hit || missing) && <Fallen debrief={debrief} mission={mission} world={world} />}
        </section>

        <section className="home-card">
          <h2>What happens now?</h2>
          <div className="home-grid">
            {(
              [
                ['stay', 'Stay out', 'Another day in the field'],
                ['home', 'Come home', 'The mission is over']
              ] as const
            ).map(([id, title, text]) => (
              <label key={id} className="home-pick">
                <input type="radio" name="next" checked={next === id} onChange={() => setNext(id)} />
                <span>
                  <strong>{title}</strong>
                  <br />
                  {text}
                </span>
              </label>
            ))}
          </div>
          {next && (
            <label className="home-hours">
              <input type="number" className="short" min={1} value={long} onChange={(e) => setDraft(next === 'stay' ? { night: Number(e.target.value) } : { hours: Number(e.target.value) })} />{' '}
              {next === 'stay' ? 'hours from the start of this day to the start of the next (24: the same time tomorrow)' : 'hours until the next mission'}
            </label>
          )}
        </section>

        {nightForm && nightForm.questions.length > 0 && (
          <section className={listed > 0 ? 'home-card home-wide' : 'home-card'}>
            <h2>{debrief.callsStrikes ? 'Landings and air strikes' : 'Landings'}</h2>
            <p className="muted">The enemy acts on the landings it noticed{debrief.callsStrikes ? ', and the team is sent back to assess each strike, hit or not' : ''}.</p>
            <DebriefLines form={nightForm} value={answers} onChange={setAnswers} />
          </section>
        )}
      </div>

      {next !== 'stay' && (
        <details className="home-card">
          <summary>
            Add a full debrief (optional){sent > 0 ? ` · ${sent === 1 ? 'one' : sent} sent from the team boards` : ''}
          </summary>
          <p className="muted">What you saw becomes spot reports, what you destroyed stays destroyed, and the game master reads all of it with the results.</p>
          <TeamDebriefs debriefs={debriefs} questions={mission.debrief?.questions ?? []} value={answers} onChange={setAnswers} />
          {rest && <DebriefForm form={rest} value={answers} onChange={setAnswers} />}
          <label className="field">
            <span>Anything else, in your own words</span>
            <textarea rows={4} value={notes} onChange={(e) => setDraft({ notes: e.target.value })} placeholder="e.g. Inserted at first light, tapped the line, compromised on exfil by a patrol from the north." />
          </label>
        </details>
      )}
      {getGuidance(campaign.profileId).enablers.length > 0 && (
        <details className="home-card">
          <summary>File a report from someone in support (optional)</summary>
          <EnablerReport campaign={campaign} map={m.map} />
        </details>
      )}
    </StepPage>
  )
}

// The mission is over: its after action report, until the next one is asked for.
export function Report({ here }: { here: Here }) {
  const { campaign, mission, kept, setNote } = here
  const patches = usePatches(campaign.id, mission)
  const debriefs = useTeamDebriefs(campaign.id, mission.lastClosed)
  const report = mission.afterAction!
  return (
    <StepPage
      here={here}
      title="After Action Report"
      say="The mission is over. The next one starts at step 1."
      main={{
        label: BUTTONS.nextMission,
        onPress: () => {
          setNote(undefined)
          kept.readReport(report.cycle)
        }
      }}
    >
      <ReportPanel {...report} patch={report.teamId !== undefined ? patches[report.teamId] : undefined} />
      <LateDebriefs view={debriefs.view} />
    </StepPage>
  )
}
