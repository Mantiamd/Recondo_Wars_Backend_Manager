import { useEffect, useState, type ReactNode } from 'react'
import { formatCost } from '../../shared/aiJobs'
import type { CampaignSummary } from '../../shared/campaign'
import type { Health } from '../../shared/connections'
import { BUTTONS, nextStep, type GuideStep } from '../../shared/guide'
import { HOME_STEPS, homePhase, isUnplanned, STEP_OF, type HomeStep } from '../../shared/home'
import { dayOf, formatGameTime } from '../../shared/mission'
import type { CampaignProfile } from '../../shared/profiles'
import { ConnectionsCard } from '../Connections'
import type { Guide } from '../Guide'
import { useHomeKept } from '../homeKept'
import { SCREENS, screenLabel, type Mode } from '../navigation'
import { useRun } from '../runs'
import { useWorld } from '../WorldRecords'
import { CampaignEnding } from './CampaignEnding'
import { Debrief, Report } from './HomeDebrief'
import { IssueOrder, Launch, OrderPage, PackedLine, useLaunch } from './HomeLaunch'
import { PickLead, ReportIn, WhoIsGoing } from './HomeReportIn'
import { IssuedParts, StepPage, useSite, wordsOf, type Here } from './homeParts'
import { folderReady, usePlay } from './playParts'

// Home (docs/EASE_OF_USE_PROPOSAL.md; the user, 1 January 2027): a mission from start to finish on one page. Four steps
// along the top, only the current one in the middle, and one main button that is always in the same corner. Any step can
// be opened: one already done shows what was done, one still to come says what will happen. It opens with the campaign,
// in both modes, and shows nothing of what the enemy has or does.

// The steps along the top.
function Strip({ step, look, busy, onLook }: { step: HomeStep; look: HomeStep | undefined; busy: boolean; onLook: (step: HomeStep) => void }) {
  return (
    <ol className="home-strip">
      {HOME_STEPS.map(({ title, purpose }, i) => {
        const n = (i + 1) as HomeStep
        return (
          <li key={title}>
            <button
              className={[n < step ? 'done' : n === step ? 'now' : '', look === n ? 'seen' : ''].filter(Boolean).join(' ')}
              aria-current={n === step ? 'step' : undefined}
              disabled={busy}
              onClick={() => onLook(n)}
            >
              <strong>
                {n}. {title}
                {n < step && <span className="ok"> ✓</span>}
              </strong>
              <span>{purpose}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

// What the app is connected to. Anything wrong leads to where it is put right.
function Lights({ here, guide }: { here: Pick<Here, 'ai' | 'mission' | 'site' | 'mode' | 'onGo'>; guide: Guide }) {
  const { ai, mission, site, mode, onGo } = here
  const light = (label: string, health: Health, screen: string, devOnly = false): ReactNode =>
    health === 'bad' && (!devOnly || mode === 'dev') ? (
      <button key={label} onClick={() => onGo(screen)}>
        ✗ {label}: fix
      </button>
    ) : (
      <span key={label} className={health === 'ok' ? 'ok' : 'warning-text'} title={health === 'bad' ? 'Put right in Dev mode, under Player Access.' : undefined}>
        {health === 'ok' ? '✓' : health === 'bad' ? '✗' : '!'} {label}
      </span>
    )
  return (
    <span className="home-lights">
      {guide.held > 0 &&
        (mode === 'dev' ? (
          <button onClick={() => onGo('approvals')}>{guide.held === 1 ? 'One decision waits' : `${guide.held} decisions wait`}</button>
        ) : (
          <span className="warning-text">{guide.held === 1 ? 'One decision waits' : `${guide.held} decisions wait`} for the game master</span>
        ))}
      {light('AI', ai.ready ? 'ok' : 'bad', 'setup')}
      {folderReady(mission) ? light('Mission folder', 'ok', 'setup') : mission.folder !== undefined ? light('Mission folder', 'bad', 'setup') : <span className="muted">– No mission folder</span>}
      {site.site && light('Players’ site', site.site, 'players', true)}
      {site.discord && light('Discord', site.discord, 'players', true)}
    </span>
  )
}

// What the campaign needs beside the mission: folded, since none of it is part of getting through one.
function CampaignStatus({ campaign, guide, mode, onGo }: { campaign: CampaignSummary; guide: Guide; mode: Mode; onGo: (screen: string) => void }) {
  const [open, setOpen] = useState(false)
  const { cost, teams } = guide
  return (
    <details className="home-status" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Campaign Status: cycle {campaign.cycle}, the team boards, what the AI has cost</summary>
      {open && (
        <>
          <p>
            {campaign.name}: cycle {campaign.cycle}, {formatGameTime(campaign.gameTime)}.
          </p>
          {guide.held > 0 && (
            <p className="warning-text">
              {guide.held} {guide.held === 1 ? 'decision is' : 'decisions are'} waiting for the game master. The campaign goes on without {guide.held === 1 ? 'it' : 'them'} until{' '}
              {guide.held === 1 ? 'it is' : 'they are'} decided in Dev mode, under Game Master → Approvals.
            </p>
          )}
          {cost.calls > 0 && (
            <section className="panel">
              <h1>What the AI has cost</h1>
              <p>
                This cycle: <strong>{formatCost(cost.cycle)}</strong>
                {cost.limit !== null ? ` of a ${formatCost(cost.limit)} limit` : ''} · the campaign so far: <strong>{formatCost(cost.total)}</strong> · a usual cycle: about {formatCost(cost.perCycle)}
              </p>
              <p className="muted">Estimates from list prices; your Anthropic bill is the real figure. The breakdown and the limit are in Dev mode, under Game Master → AI Decision History.</p>
            </section>
          )}
          {teams.length > 1 && (
            <section className="panel">
              <h1>Teams</h1>
              <p className="muted">Each team has its own mission, its own days and its own clock. Choose the one you are working as at the top of the window.</p>
              <table>
                <tbody>
                  {teams.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <strong>{t.name}</strong>{' '}
                        {t.id === guide.workingTeam && <span className="tag">Working as</span>}
                      </td>
                      <td>{t.where}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          <ConnectionsCard mode={mode} onFix={() => onGo('players')} />
        </>
      )}
    </details>
  )
}

const MARK = { done: '✓', next: '▶', later: '·', skipped: '–' } as const

// Before the first mission: the setup steps, the next one first in line, each done on Campaign Setup.
function SettingUp({ here, steps, next, profile }: { here: Here; steps: GuideStep[]; next: GuideStep; profile: CampaignProfile }) {
  const screen = SCREENS.find((s) => s.id === next.screen)!
  return (
    <StepPage
      here={here}
      title="Set Up the Campaign"
      lead="Done once. After this every mission goes round the four steps above."
      say={
        <>
          There, press <strong className="press">{next.press}</strong>
        </>
      }
      main={{ label: `Go to ${screenLabel(screen, profile)}`, onPress: () => here.onGo(next.screen) }}
    >
      <ol className="guide-steps">
        {steps.map((step) => (
          <li key={step.id} className={`guide-step ${step.state}`}>
            <span className="guide-mark" aria-hidden>
              {MARK[step.state]}
            </span>
            <div>
              <strong>{step.title}</strong>
              {step.optional && <span className="muted"> · optional</span>}
              <div className={step.state === 'next' ? undefined : 'muted'}>{step.detail}</div>
            </div>
          </li>
        ))}
      </ol>
    </StepPage>
  )
}

// A step opened out of its turn: what was done there, or what will happen. `over`: the last mission is closed and the
// next one is empty still, so every step is ahead.
function LookAt({ here, look, step, over, onBack }: { here: Here; look: HomeStep; step: HomeStep; over: boolean; onBack: () => void }) {
  const { briefer, item, flow, order } = wordsOf(here)
  const [launch] = useLaunch(here)
  const title = HOME_STEPS[look - 1]!.title
  const back = { label: `Back to Step ${step}`, onPress: onBack }
  if (look > step || over) {
    const ahead: Record<HomeStep, string[]> = {
      1: ['You name the callsign going out and tick who is going.', flow === 'leads' ? `The ${briefer} offers leads, and the team picks the one to run.` : `The ${briefer} gives the team its ${item}.`, `The mission is planned and the ${order} is written.`],
      2: [`You read the ${order}.`, `One press writes rw_import.txt into the mission folder${flow === 'leads' ? '' : `, accepts the ${item}`} and updates the players’ site, if you have one.`, 'A tick box decides whether the order is posted to Discord.'],
      3: ['The app packs the mission into a PBO and puts it where you chose, such as your Desktop, or nothing is packed and you host from the mission folder.', 'You play.', 'You bring in the results.'],
      4: ['You say who went and whether anyone was hurt.', 'You say whether the team stays out or comes home.', 'You get the after action report, or the next day is made ready.']
    }
    return (
      <StepPage here={here} title={title} lead={over ? 'The last mission is over and the next one has not begun. This is what happens here.' : `Not yet: you are on step ${step}. This is what happens here.`} say="You are looking ahead. Nothing has changed." main={back}>
        <section className="home-card">
          <ul>
            {ahead[look].map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      </StepPage>
    )
  }
  return (
    <StepPage here={here} title={title} {...(look === 1 ? { lead: 'You can change who is going until the mission is closed. Each change is kept at once.' } : {})} say={`You are looking back. The mission is on step ${step}.`} main={back}>
      {look === 1 ? (
        <WhoIsGoing here={here} />
      ) : look === 2 ? (
        <OrderPage here={here} />
      ) : (
        <IssuedParts here={here}>
          <PackedLine here={here} launch={launch} />
        </IssuedParts>
      )}
    </StepPage>
  )
}

export function Home({ campaign, profile, guide, mode, ask, onCampaign, onGo }: { campaign: CampaignSummary; profile: CampaignProfile; guide: Guide | undefined; mode: Mode; ask?: { step: HomeStep }; onCampaign: (campaign: CampaignSummary) => void; onGo: (screen: string) => void }) {
  const { mission, ai, reload } = usePlay(campaign)
  const [world, setWorld] = useWorld(campaign)
  const chain = useRun(campaign.id, 'home')
  const kept = useHomeKept(campaign.id, mission?.mission)
  const site = useSite(campaign.id, guide)
  const [asked, setLook] = useState<HomeStep | undefined>(ask?.step)
  // Where do I…? may ask for a step while Home is open already.
  useEffect(() => {
    if (ask) setLook(ask.step)
  }, [ask])
  // The callsign or the crew is being changed after the leads came in.
  const [renaming, setRenaming] = useState(false)
  // The results are being brought in again.
  const [redo, setRedo] = useState(false)

  // A chain or a step may have changed the world too: a callsign made, a casualty recorded.
  useEffect(() => {
    if (mission) void window.rwbm.world(campaign.id).then((next) => next && setWorld(next))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mission])

  if (!mission || !ai || !world || !guide) return <div className="panel">Loading…</div>

  const phase = homePhase(mission, ai.ready, kept)
  const shown = phase === 'debrief' && redo ? 'play' : phase === 'leads' && renaming ? 'who' : phase
  const step = STEP_OF[shown]
  const running = chain.busy !== undefined
  // The step it is on is not looked at: it is the page itself.
  const look = asked === step ? undefined : asked

  const go = (next: HomeStep | undefined) => {
    chain.setNote(undefined)
    setLook(next === step || next === look ? undefined : next)
  }
  const ended = guide.ending?.ended !== undefined
  const offersEnd = mode === 'dev' && guide.ending && (ended || guide.ending.signs.length > 0)
  const foot = (
    <>
      {offersEnd && (ended || step === 1) && <CampaignEnding campaign={campaign} ending={guide.ending!} onChanged={reload} onGo={onGo} />}
      <CampaignStatus campaign={campaign} guide={guide} mode={mode} onGo={onGo} />
    </>
  )
  const here: Here = {
    campaign, profile, mode, mission, world, ai, site, kept, setWorld, reload, onCampaign, onGo, foot,
    busy: chain.busy, lines: chain.lines, note: chain.note, setNote: chain.setNote, run: chain.run,
    lights: <Lights here={{ ai, mission, site, mode, onGo }} guide={guide} />
  }
  const next = nextStep(guide.steps)
  const setup = guide.steps.filter((s) => s.phase === 'Set up the campaign')
  const settingUp = shown === 'who' && isUnplanned(mission) && next?.phase === 'Set up the campaign' ? next : undefined
  // A step keeps what is being typed on it while its mission is in hand, and starts afresh for the next.
  const key = `${shown}:${mission.mission.cycle}:${mission.mission.issuedAt ?? ''}:${dayOf(mission.mission)}`

  return (
    <div className="home">
      <Strip step={step} look={look} busy={running || ended || settingUp !== undefined} onLook={go} />
      {ended ? (
        <StepPage here={here} title="The Campaign Has Ended" lead="Everything in it can still be read. The game master can reopen it in Dev mode." say="How it came out, and the final chapter." main={{ label: BUTTONS.readEnding(profile.summaries.ended), onPress: () => onGo('ending') }} />
      ) : settingUp ? (
        <SettingUp here={here} steps={setup} next={settingUp} profile={profile} />
      ) : look !== undefined && !running ? (
        <LookAt key={look} here={here} look={look} step={step} over={shown === 'report'} onBack={() => go(undefined)} />
      ) : shown === 'who' ? (
        <ReportIn key={key} here={here} onReported={() => setRenaming(false)} />
      ) : shown === 'leads' ? (
        <PickLead key={key} here={here} onChangeCrew={() => setRenaming(true)} />
      ) : shown === 'order' ? (
        <IssueOrder key={key} here={here} />
      ) : shown === 'play' ? (
        <Launch key={key} here={here} redo={redo} onDone={() => setRedo(false)} />
      ) : shown === 'debrief' ? (
        <Debrief
          key={key}
          here={here}
          onRedo={() => {
            chain.setNote(undefined)
            if (mission.mission.status === 'issued') kept.setToday({ noResults: false })
            else setRedo(true)
          }}
        />
      ) : (
        <Report key={key} here={here} />
      )}
    </div>
  )
}
