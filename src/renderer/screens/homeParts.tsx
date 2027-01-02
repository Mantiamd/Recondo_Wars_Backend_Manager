import { useEffect, useState, type ReactNode } from 'react'
import type { AiView } from '../../shared/aiJobs'
import type { MissionView, WorldView } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import type { Health } from '../../shared/connections'
import { getGuidance } from '../../shared/guidance'
import { BUTTONS } from '../../shared/guide'
import { canPost, postTheOrder, updateSite, type IssuePart } from '../../shared/issueOrder'
import type { CampaignProfile } from '../../shared/profiles'
import { campaignChanged } from '../campaignChanged'
import type { Guide } from '../Guide'
import type { HomeKept } from '../homeKept'
import type { Mode } from '../navigation'
import type { Note, Work } from '../runs'
import type { RunResult } from '../../shared/runThrough'

// What the steps of Home share (Home.tsx). Like every player screen they show nothing of what the enemy has or does.

// Whether the players' site and Discord can be used for this campaign, and how they are doing (from the guide, which
// asks anyway).
export interface Site {
  // The campaign is on the players' site, so issuing an order publishes it.
  publishes: boolean
  // The order can be posted to Discord.
  posts: boolean
  site?: Health
  discord?: Health
}

export function useSite(campaignId: string, guide: Guide | undefined): Site {
  const [posts, setPosts] = useState(false)
  useEffect(() => {
    let current = true
    void canPost(window.rwbm, campaignId).then((can) => current && setPosts(can))
    return () => {
      current = false
    }
  }, [campaignId, guide])
  const lines = guide?.lines ?? []
  const worst = (of: typeof lines): Health | undefined => (['bad', 'warn', 'ok'] as const).find((h) => of.some((l) => l.health === h))
  const site = worst(lines.filter((l) => l.id !== 'discord' && l.id !== 'commands'))
  const discord = worst(lines.filter((l) => l.id === 'discord'))
  return { publishes: guide?.publishes === true, posts, ...(site ? { site } : {}), ...(discord ? { discord } : {}) }
}

// Everything a step is given: the campaign as it stands, and the one chain of work the page runs at a time.
export interface Here {
  campaign: CampaignSummary
  profile: CampaignProfile
  mode: Mode
  mission: MissionView
  world: WorldView
  ai: AiView
  site: Site
  kept: HomeKept
  setWorld: (world: WorldView) => void
  reload: () => Promise<void>
  onCampaign: (campaign: CampaignSummary) => void
  onGo: (screen: string) => void
  busy: string | undefined
  lines: string[]
  note: Note | undefined
  setNote: (note: Note | undefined) => void
  run: (work: Work) => Promise<RunResult | undefined>
  // At the foot of every step, folded: what the campaign needs beside the mission.
  foot: ReactNode
  // At the head of every step: what the app is connected to.
  lights: ReactNode
}

// The campaign's own words for the briefing officer, what they issue and the order.
export function wordsOf({ campaign, profile }: Pick<Here, 'campaign' | 'profile'>) {
  return { briefer: profile.briefer.title, item: profile.briefer.item, flow: profile.briefer.flow === 'leads' ? ('leads' as const) : ('tasking' as const), order: getGuidance(campaign.profileId).order.document }
}

export interface BarButton {
  label: string
  onPress: () => void
  disabled?: boolean
}

// One step: what it is about in the middle, and under it the bar with the main button, which is always in the same
// corner whatever the step. While a chain runs its progress takes the middle and the button waits.
export function StepPage({
  here,
  title,
  lead,
  say,
  extra,
  main,
  second,
  wrong,
  children
}: {
  here: Here
  title: string
  lead?: ReactNode
  // What the main button does, in plain words, or why it cannot be pressed yet.
  say: ReactNode
  // Under it: the box that goes with the button.
  extra?: ReactNode
  main: BarButton
  second?: BarButton
  wrong?: WrongItem[]
  children?: ReactNode
}) {
  const { busy, lines, note } = here
  const working = busy !== undefined
  return (
    <>
      <div className="home-body">
        <div className="home-head">
          <h1>{working ? 'Stand By' : title}</h1>
          {here.lights}
        </div>
        {working ? (
          <>
            <ul className="home-lines" aria-live="polite">
              {lines.map((line, i) => (
                <li key={i} className={i < lines.length - 1 ? 'ok' : undefined}>
                  {i < lines.length - 1 ? '✓' : '▸'} {line}
                </li>
              ))}
            </ul>
            <p className="muted">You can leave this page; the work carries on.</p>
          </>
        ) : (
          <>
            {note && note.text !== '' && (
              <p className={note.ok ? 'ok home-note' : 'issues error home-note'} role="status">
                {note.ok ? '✓' : '✗'} {note.text}
              </p>
            )}
            {lead && <p className="home-lead">{lead}</p>}
            {children}
            {here.foot}
          </>
        )}
      </div>
      <footer className="home-bar">
        <div className="home-say">
          <span className="muted">{working ? 'This can take a few minutes.' : say}</span>
          {!working && extra}
        </div>
        {!working && wrong && wrong.length > 0 && <SomethingWrong items={wrong} />}
        {!working && second && (
          <button className="secondary" onClick={second.onPress} disabled={second.disabled}>
            {second.label}
          </button>
        )}
        <button className="home-go" onClick={main.onPress} disabled={working || main.disabled}>
          {working ? 'Working…' : main.label}
        </button>
      </footer>
    </>
  )
}

export interface WrongItem {
  label: string
  // Given why, when it asks for a reason.
  onPress: (reason: string) => void
  // Asked first, with the words for yes. `reason` also asks why.
  ask?: { question: string; yes: string; reason?: boolean }
}

// Putting a mistake right, from where it is noticed.
function SomethingWrong({ items }: { items: WrongItem[] }) {
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState<WrongItem>()
  const [reason, setReason] = useState('')
  const shut = () => {
    setOpen(false)
    setAsking(undefined)
    setReason('')
  }
  const go = (item: WrongItem) => {
    shut()
    item.onPress(reason)
  }
  return (
    <div className="home-wrong" onKeyDown={(e) => e.key === 'Escape' && shut()}>
      <button className="link" aria-expanded={open} onClick={() => (open ? shut() : setOpen(true))}>
        {BUTTONS.wrong}
      </button>
      {open && (
        <div>
          {asking?.ask ? (
            <>
              <p>{asking.ask.question}</p>
              {asking.ask.reason && <input value={reason} maxLength={500} aria-label="Why" placeholder="Why (optional)" onChange={(e) => setReason(e.target.value)} />}
              <button onClick={() => go(asking)}>{asking.ask.yes}</button>
              <button onClick={shut}>Leave It as It Is</button>
            </>
          ) : (
            items.map((item) => (
              <button key={item.label} onClick={() => (item.ask ? setAsking(item) : go(item))}>
                {item.label}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

export const abandonItem = (onPress: (reason: string) => void): WrongItem => ({
  label: 'Abandon this session (a crash, or never played)',
  onPress,
  ask: { question: 'Abandon this session? Nothing in the campaign changes and the clock does not move.', yes: 'Abandon It', reason: true }
})

const MARK = { done: '✓', failed: '✗', left: '–' } as const
const CLASS = { done: 'ok', failed: 'issues error', left: 'muted' } as const

// Tries a part of Issue the Order again, and keeps how it went. Posting the order publishes the site first when it is
// behind, so a post that went through puts the site right too.
export function useRetry(here: Here) {
  const { campaign, mission, kept } = here
  const [trying, setTrying] = useState<IssuePart['id']>()
  const keep = (next: IssuePart) => {
    const parts = kept.parts.some((p) => p.id === next.id) ? kept.parts.map((p) => (p.id === next.id ? next : p)) : [...kept.parts, next]
    kept.keepParts(
      mission.mission,
      next.id === 'discord' && next.state === 'done' ? parts.map((p) => (p.id === 'site' && p.state === 'failed' ? { id: 'site', state: 'done', text: 'The players’ site is updated; they see it within about ten minutes' } : p)) : parts
    )
    campaignChanged()
  }
  const again = async (id: IssuePart['id'], overwrite = false): Promise<IssuePart> => {
    setTrying(id)
    try {
      const next = id === 'site' ? await updateSite(window.rwbm, campaign.id, overwrite) : await postTheOrder(window.rwbm, campaign.id, mission.mission.team ?? mission.workingTeam)
      keep(next)
      return next
    } finally {
      setTrying(undefined)
    }
  }
  return { trying, again }
}

// What issuing the order did, part by part, each with a way to try again what did not work.
export function IssuedParts({ here, children }: { here: Here; children?: ReactNode }) {
  const { trying, again } = useRetry(here)
  const { kept, mode, onGo } = here
  // Issued from another screen or by the agent: the mission is out, and that is all Home knows.
  const parts: IssuePart[] = kept.parts.length > 0 ? kept.parts : [{ id: 'file', state: 'done', text: 'The mission is in play' }]
  return (
    <ul className="home-did">
      {parts.map((part) => (
        <li key={part.id}>
          <span className={CLASS[part.state]}>
            {MARK[part.state]} {part.text}
          </span>
          {part.state === 'failed' && (
            <button
              className="secondary"
              disabled={trying !== undefined}
              onClick={() => {
                if (part.overwrite && !window.confirm('The web site already holds something this app did not publish. Publish over it?')) return
                void again(part.id, part.overwrite === true)
              }}
            >
              {trying === part.id ? 'Trying…' : 'Try Again'}
            </button>
          )}
          {part.state === 'failed' && mode === 'dev' && (
            <button className="link" onClick={() => onGo('players')}>
              Player Access
            </button>
          )}
          {part.id === 'discord' && part.state === 'left' && here.site.posts && (
            <button className="secondary" disabled={trying !== undefined} onClick={() => void again('discord')}>
              {trying === 'discord' ? 'Posting…' : 'Post It Now'}
            </button>
          )}
        </li>
      ))}
      {children}
    </ul>
  )
}
