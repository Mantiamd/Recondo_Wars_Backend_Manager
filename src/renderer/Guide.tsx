import { useEffect, useState } from 'react'
import { costSummary } from '../shared/aiJobs'
import type { CampaignSummary } from '../shared/campaign'
import { getGuidance, isPatrol } from '../shared/guidance'
import { BUTTONS, guideSteps, nextStep, type GuideStep } from '../shared/guide'
import { dayOf } from '../shared/mission'
import type { CampaignProfile } from '../shared/profiles'
import { SCREENS, screenLabel } from './navigation'
import type { ConnectionLine } from '../shared/connections'
import type { EndingView } from '../shared/ending'

// The guide: every step of a campaign in order, which are done, and which is next. A bar under the top of every screen
// but Home shows the next step with a button that goes there; Home (screens/Home.tsx) lists the setup steps until they
// are done, and after that has its own four. The steps are the player's own and give nothing of the enemy away, so they
// are shown in Player mode too.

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
  // The worst line of the Connections card, for the badge on Player Access in the sidebar, and every line, for Home.
  connections?: 'ok' | 'warn' | 'bad'
  lines?: ConnectionLine[]
  // This campaign is on the players' site.
  publishes?: boolean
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
    void Promise.all([window.rwbm.mission(campaign.id), window.rwbm.aiView(campaign.id), window.rwbm.world(campaign.id), window.rwbm.boardsStatus(campaign.id), window.rwbm.connections()]).then(([mission, ai, world, boards, connections]) => {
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
      setGuide({ steps, ...(mission.ending ? { ending: mission.ending } : {}), ...(connections?.worst ? { connections: connections.worst } : {}), ...(connections ? { lines: connections.lines } : {}), ...(boards?.configured && boards.shown ? { publishes: true } : {}), teams: mission.teams, workingTeam: mission.workingTeam, time: mission.time, waiting: ai.proposals.filter((p) => p.status === 'pending').length, held: ai.held ?? 0, cost: (() => {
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

// The bar under the top of every screen but Home: the next step and a way to get to it.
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
    </div>
  )
}
