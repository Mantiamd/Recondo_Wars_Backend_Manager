import { useEffect, useState } from 'react'
import { costSummary, formatCost } from '../shared/aiJobs'
import { forTeam, isStale } from '../shared/briefing'
import type { CampaignSummary } from '../shared/campaign'
import { getGuidance, isPatrol } from '../shared/guidance'
import { BUTTONS, guideSteps, nextStep, type GuideStep } from '../shared/guide'
import { dayOf, formatGameTime } from '../shared/mission'
import type { CampaignProfile } from '../shared/profiles'
import type { Mode } from './navigation'
import { SCREENS, screenLabel } from './navigation'
import { ConnectionsCard } from './Connections'
import type { EndingView } from '../shared/ending'
import { CampaignEnding } from './screens/CampaignEnding'

// The guide: every step of a campaign in order, which are done, and which is next. The Dashboard shows the whole
// list; a bar under the top of every screen shows the next step with a button that goes there. The steps are the
// player's own and give nothing of the enemy away, so both are shown in Player mode too.

export { campaignChanged } from './campaignChanged'

export interface Guide {
  steps: GuideStep[]
  // Where the campaign stands toward its end; undefined for one that has none.
  ending?: EndingView
  // Every active team with where it is, and the one the user is working as. Each team has its own mission.
  teams: { id: number; name: string; where: string }[]
  workingTeam?: number
  // The working team's own clock.
  time: string
  // Proposals waiting for a decision, in total. Only the game master's screens show it.
  waiting: number
  // The worst line of the Connections card, for the badge on Player Access in the sidebar.
  connections?: 'ok' | 'warn' | 'bad'
  // How many of those are held for the game master by the campaign's own settings. Only the number is shown to
  // a player, never what they are.
  held: number
  // What the AI has cost: this cycle, the limit if one is set, the campaign so far and a usual cycle.
  cost: { cycle: number; limit: number | null; total: number; perCycle: number; calls: number }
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
    void Promise.all([window.rwbm.mission(campaign.id), window.rwbm.aiView(campaign.id), window.rwbm.world(campaign.id), window.rwbm.getBriefing(campaign.id), window.rwbm.boardsStatus(campaign.id), window.rwbm.connections()]).then(([mission, ai, world, briefing, boards, connections]) => {
      if (!current || !mission || !ai || !world) return
      const m = mission.mission
      const steps = guideSteps({
        aiReady: ai.ready,
        people: world.state.person.length,
        worldReady: world.state.entity.some((e) => e.values.side === 'opfor'),
        mission: {
          status: m.status,
          cycle: m.cycle,
          instructions: m.instructions.length,
          errors: mission.issues.filter((i) => i.level === 'error').length,
          hasOrder: m.brief !== undefined,
          folderReady: mission.folder !== undefined && !mission.folderProblem && !mission.campaignIdProblem,
          results: mission.results.length
        },
        openItems: briefing.ok ? briefing.briefing.missions.filter((item) => !item.callOut && item.status === 'open' && !isStale(item, briefing.briefing.leadCycle) && forTeam(item, mission.workingTeam)).length : 0,
        briefer: profile.briefer.title,
        flow: profile.briefer.flow === 'leads' ? 'leads' : 'tasking',
        ...(mission.choice ? { choice: mission.choice } : {}),
        ...(isPatrol(m) && dayOf(m) === 1 ? { patrol: true } : {}),
        ...(mission.callOut && dayOf(m) === 1 ? { callOut: mission.callOut.answered ? ('answered' as const) : ('waiting' as const) } : {}),
        item: profile.briefer.item,
        order: getGuidance(campaign.profileId).order.document,
        ...(boards?.configured && boards.shown ? { boards: { configured: true, upToDate: boards.upToDate, auto: boards.auto } } : {}),
        ...(connections?.worst ? { connections: connections.worst } : {}),
        ...(mission.ending?.ended ? { ended: { summary: profile.summaries.ended } } : {}),
        ...(mission.ending && mission.ending.signs.length > 0 ? { couldEnd: { why: mission.ending.signs.map((s) => s.why), over: mission.tourOver === true } } : {})
      })
      setGuide({ steps, ...(mission.ending ? { ending: mission.ending } : {}), ...(connections?.worst ? { connections: connections.worst } : {}), teams: mission.teams, workingTeam: mission.workingTeam, time: mission.time, waiting: ai.proposals.filter((p) => p.status === 'pending').length, held: ai.held ?? 0, cost: (() => {
        const spent = costSummary(ai.runs)
        return { cycle: ai.cycleCost, limit: ai.cycleLimit, total: spent.total, perCycle: spent.perCycle, calls: spent.calls }
      })() })
    })
    return () => {
      current = false
    }
  }, [campaign?.id, campaign?.cycle, campaign?.gameTime, profile, screenId, tick])

  return guide
}

const screenName = (step: GuideStep, profile: CampaignProfile): string => {
  const screen = SCREENS.find((s) => s.id === step.screen)
  return screen ? screenLabel(screen, profile) : step.screen
}

const Press = ({ step }: { step: GuideStep }) => (
  <span>
    press <strong className="press">{step.press}</strong>
  </span>
)

// The bar under the top of every screen: the next step and a way to get to it.
export function NextStepBar({ guide, profile, screenId, onGo }: { guide: Guide | undefined; profile: CampaignProfile; screenId: string; onGo: (screen: string) => void }) {
  if (guide?.ending?.ended)
    return (
      <div className="next-step">
        <span className="tag">Ended</span>
        <strong>The campaign has ended.</strong>
        <span className="next-detail">It can still be read. The game master can reopen it in Dev mode, at the foot of Campaign Setup.</span>
        {screenId !== 'ending' && <button onClick={() => onGo('ending')}>{BUTTONS.readEnding(profile.summaries.ended)}</button>}
      </div>
    )
  const next = guide && nextStep(guide.steps)
  if (!next) return null
  const here = next.screen === screenId
  return (
    <div className="next-step">
      <span className="tag">Next</span>
      <strong>{next.title}</strong>
      <span className="next-detail">{next.detail}</span>
      {here ? (
        <span>
          On this screen: <Press step={next} />
        </span>
      ) : (
        <>
          <button onClick={() => onGo(next.screen)}>Go to {screenName(next, profile)}</button>
          <span>
            then <Press step={next} />
          </span>
        </>
      )}
      {screenId !== 'dashboard' && (
        <button className="link" onClick={() => onGo('dashboard')}>
          All Steps
        </button>
      )}
    </div>
  )
}

const MARK = { done: '✓', next: '▶', later: '·', skipped: '–' } as const
const STATE_WORD = { done: 'Done', next: 'Next', later: '', skipped: 'Skipped' } as const

// The Dashboard: the whole campaign loop as a list.
export function Dashboard({ campaign, profile, guide, mode, onGo }: { campaign: CampaignSummary; profile: CampaignProfile; guide: Guide | undefined; mode: Mode; onGo: (screen: string) => void }) {
  if (!guide) return <div className="panel">Loading…</div>
  const phases = [...new Set(guide.steps.map((s) => s.phase))]
  return (
    <>
      <section className="panel">
        <h1>{campaign.name}</h1>
        <p>
          Cycle {campaign.cycle}, {formatGameTime(campaign.gameTime)}.{' '}
          {guide.ending?.ended
            ? 'The campaign has ended.'
            : 'You play your side; the game master runs the rest behind the scenes. Set the campaign up once, then each cycle is the same: get a mission, play it, and report back. The step marked Next is where you are.'}
        </p>
      </section>

      {mode === 'dev' && guide.ending && (guide.ending.ended || guide.ending.signs.length > 0) && <CampaignEnding campaign={campaign} ending={guide.ending} onGo={onGo} />}

      <ConnectionsCard mode={mode} onFix={() => onGo('players')} />

      {guide.held > 0 && (
        <section className="panel">
          <p className="warning-text">
            {guide.held} {guide.held === 1 ? 'decision is' : 'decisions are'} waiting for the game master. The campaign goes on without {guide.held === 1 ? 'it' : 'them'} until{' '}
            {guide.held === 1 ? 'it is' : 'they are'} decided in Dev mode, under Game Master → Approvals.
          </p>
        </section>
      )}

      {guide.cost.calls > 0 && (
        <section className="panel">
          <h1>What the AI has cost</h1>
          <p>
            This cycle: <strong>{formatCost(guide.cost.cycle)}</strong>
            {guide.cost.limit !== null ? ` of a ${formatCost(guide.cost.limit)} limit` : ''} · the campaign so far: <strong>{formatCost(guide.cost.total)}</strong> · a usual cycle:
            about {formatCost(guide.cost.perCycle)}
          </p>
          <p className="muted">Estimates from list prices; your Anthropic bill is the real figure. The breakdown and the limit are in Dev mode, under Game Master → AI Decision History.</p>
        </section>
      )}

      {guide.teams.length > 1 && (
        <section className="panel">
          <h1>Teams</h1>
          <p className="muted">
            Each team has its own mission, its own days and its own clock. Choose the team you are working as at the top of the window; the steps below are
            that team&apos;s.
          </p>
          <table>
            <tbody>
              {guide.teams.map((t) => (
                <tr key={t.id}>
                  <td>
                    <strong>{t.name}</strong>
                    {t.id === guide.workingTeam && <span className="tag">Working as</span>}
                  </td>
                  <td>{t.where}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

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
                    {step.state === 'next' && (
                      <div>
                        On {screenName(step, profile)}, <Press step={step} />
                      </div>
                    )}
                  </div>
                  <button className={step.state === 'next' ? undefined : 'secondary'} onClick={() => onGo(step.screen)}>
                    Go to {screenName(step, profile)}
                  </button>
                </li>
              ))}
          </ol>
        </section>
      ))}
    </>
  )
}
