import { useEffect, useState } from 'react'
import type { AiJob } from '../shared/aiJobs'
import { isActive } from '../shared/briefing'
import type { CampaignSummary } from '../shared/campaign'
import { getGuidance } from '../shared/guidance'
import { guideSteps, nextStep, type GuideStep } from '../shared/guide'
import { formatGameTime } from '../shared/mission'
import type { CampaignProfile } from '../shared/profiles'
import { SCREENS, screenLabel, type Mode } from './navigation'

// The guide: every step of a campaign in order, which are done, and which is next. The Dashboard shows the whole
// list; a bar under the top of every screen shows the next step with a button that goes there.

// Screens call this after anything that moves the campaign on, so the guide is worked out again.
export const campaignChanged = (): void => void window.dispatchEvent(new Event('rwbm-changed'))

export interface Guide {
  steps: GuideStep[]
  // Proposals waiting for a decision, in total.
  waiting: number
}

// Works the guide out from the campaign's own state: when the campaign opens, when the screen changes, when a
// screen reports a change, and when the window comes back into focus.
export function useGuide(campaign: CampaignSummary | undefined, profile: CampaignProfile | undefined, screenId: string): Guide | undefined {
  const [guide, setGuide] = useState<Guide>()
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const again = () => setTick((n) => n + 1)
    window.addEventListener('rwbm-changed', again)
    window.addEventListener('focus', again)
    return () => {
      window.removeEventListener('rwbm-changed', again)
      window.removeEventListener('focus', again)
    }
  }, [])

  useEffect(() => {
    if (!campaign || !profile) return setGuide(undefined)
    let current = true
    void Promise.all([window.rwbm.mission(campaign.id), window.rwbm.aiView(campaign.id), window.rwbm.world(campaign.id), window.rwbm.getBriefing(campaign.id)]).then(([mission, ai, world, briefing]) => {
      if (!current || !mission || !ai || !world) return
      const pending: Partial<Record<AiJob, number>> = {}
      for (const p of ai.proposals) if (p.status === 'pending') pending[p.job] = (pending[p.job] ?? 0) + 1
      // Jobs done for the mission in hand: those before it is issued are filed under the cycle before it.
      const ranIn = (job: AiJob, cycle: number) => ai.runs.some((r) => r.job === job && r.status === 'ok' && r.cycle === cycle)
      const m = mission.mission
      const steps = guideSteps({
        cycle: m.cycle - 1,
        aiReady: ai.ready,
        people: world.state.person.length,
        enemyEntities: world.state.entity.filter((e) => e.values.side === 'opfor').length,
        pending,
        ran: { advanceWorld: ranIn('advanceWorld', m.cycle - 1), findOpportunities: ranIn('findOpportunities', m.cycle - 1), evaluateResults: ranIn('evaluateResults', m.cycle) },
        mission: {
          status: m.status,
          cycle: m.cycle,
          instructions: m.instructions.length,
          errors: mission.issues.filter((i) => i.level === 'error').length,
          hasOrder: m.brief !== undefined,
          folderReady: mission.folder !== undefined && !mission.folderProblem && !mission.campaignIdProblem,
          results: mission.results.length
        },
        openItems: briefing.ok ? briefing.briefing.missions.filter((item) => isActive(item, campaign.cycle)).length : 0,
        item: profile.briefer.item,
        order: getGuidance(campaign.profileId).order.document
      })
      setGuide({ steps, waiting: Object.values(pending).reduce((a, b) => a + (b ?? 0), 0) })
    })
    return () => {
      current = false
    }
  }, [campaign?.id, campaign?.cycle, campaign?.gameTime, profile, screenId, tick])

  return guide
}

const buttonFor = (step: GuideStep, profile: CampaignProfile): string => {
  const screen = SCREENS.find((s) => s.id === step.screen)
  return screen ? screenLabel(screen, profile) : step.button
}

// The bar under the top of every screen: the next step and a way to get to it.
export function NextStepBar({ guide, profile, screenId, onGo }: { guide: Guide | undefined; profile: CampaignProfile; screenId: string; onGo: (screen: string) => void }) {
  const next = guide && nextStep(guide.steps)
  if (!next) return null
  const here = next.screen === screenId
  return (
    <div className="next-step">
      <span className="tag">Next</span>
      <strong>{next.title}</strong>
      <span className="next-detail">{next.detail}</span>
      {next.optional && <span className="muted">Optional.</span>}
      <span className="spacer" />
      {here ? (
        <span className="muted">
          On this screen{next.button !== buttonFor(next, profile) ? `: ${next.button}` : ''}
        </span>
      ) : (
        <button onClick={() => onGo(next.screen)}>Go to {buttonFor(next, profile)}</button>
      )}
      {screenId !== 'dashboard' && (
        <button className="link" onClick={() => onGo('dashboard')}>
          All steps
        </button>
      )}
    </div>
  )
}

const MARK = { done: '✓', next: '▶', later: '·', skipped: '–' } as const
const STATE_WORD = { done: 'Done', next: 'Next', later: '', skipped: 'Skipped' } as const

// The Dashboard: the whole campaign loop as a list.
// What a player may open, and what each is for. The steps of the loop are the director's and are not shown here.
const PLAYER_SCREENS: [string, string][] = [
  ['blufor', 'The order for the coming mission.'],
  ['blufor-briefer', 'What the briefing officer has for the team.'],
  ['intel-briefer', 'The intelligence reports your side holds.'],
  ['intel', 'What your side believes about the enemy.'],
  ['forces', 'The team and its people.']
]

export function Dashboard({ campaign, profile, guide, mode, onGo }: { campaign: CampaignSummary; profile: CampaignProfile; guide: Guide | undefined; mode: Mode; onGo: (screen: string) => void }) {
  if (mode === 'player') {
    return (
      <section className="panel">
        <h1>{campaign.name}</h1>
        <p>
          Cycle {campaign.cycle}, {formatGameTime(campaign.gameTime)}. Player mode shows only what your side knows.
        </p>
        <ol className="guide-steps">
          {PLAYER_SCREENS.map(([id, what]) => {
            const screen = SCREENS.find((s) => s.id === id)!
            return (
              <li key={id} className="guide-step">
                <span />
                <div>
                  <strong>{screenLabel(screen, profile)}</strong>
                  <div className="muted">{what}</div>
                </div>
                <button className="secondary" onClick={() => onGo(id)}>
                  Open
                </button>
              </li>
            )
          })}
        </ol>
      </section>
    )
  }
  if (!guide) return <div className="panel">Loading…</div>
  const phases = [...new Set(guide.steps.map((s) => s.phase))]
  return (
    <>
      <section className="panel">
        <h1>{campaign.name}</h1>
        <p>
          Cycle {campaign.cycle}, {formatGameTime(campaign.gameTime)}. A campaign runs in cycles: the enemy moves, your side gathers intelligence, a mission is
          drafted and played, and its results change the world. The steps below are that loop in order. The one marked Next is where you are; the bar at the top
          of every screen shows the same step.
        </p>
        {guide.waiting > 0 && (
          <p className="warning-text">
            {guide.waiting} {guide.waiting === 1 ? 'proposal is' : 'proposals are'} waiting for your decision.{' '}
            <button className="secondary" onClick={() => onGo('approvals')}>
              Go to Approvals
            </button>
          </p>
        )}
      </section>

      {phases.map((phase) => (
        <section key={phase} className="panel">
          <h1>{phase}</h1>
          <ol className="guide-steps">
            {guide.steps
              .filter((s) => s.phase === phase)
              .map((step) => (
                <li key={step.id} className={`guide-step ${step.state}`}>
                  <span className="guide-mark" aria-hidden>
                    {MARK[step.state]}
                  </span>
                  <div>
                    <strong>{step.title}</strong>
                    {step.optional && <span className="muted"> · optional</span>}
                    {STATE_WORD[step.state] && <span className="tag">{STATE_WORD[step.state]}</span>}
                    <div className={step.state === 'next' ? undefined : 'muted'}>{step.detail}</div>
                  </div>
                  <button className={step.state === 'next' ? undefined : 'secondary'} onClick={() => onGo(step.screen)}>
                    {buttonFor(step, profile)}
                  </button>
                </li>
              ))}
          </ol>
        </section>
      ))}
    </>
  )
}
