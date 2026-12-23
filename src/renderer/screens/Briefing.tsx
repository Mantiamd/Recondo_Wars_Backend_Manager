import { useEffect, useState } from 'react'
import {
  allowedResponses,
  CREDIBILITY,
  defaultExpiry,
  grade,
  intelLines,
  issueBlocked,
  LIMITS,
  RELIABILITY,
  statusLabel,
  type BriefingView,
  type BriefingResult,
  type Credibility,
  type MissionItem,
  type MissionStatus,
  type Reliability,
  forTeam,
  followOnHeard
} from '../../shared/briefing'
import type { CampaignSummary } from '../../shared/campaign'
import type { Mission } from '../../shared/mission'
import { titleCase } from '../../shared/titleCase'
import { choiceLabel, getGuidance, type BriefingGuidance } from '../../shared/guidance'
import { kindWords, targetKind } from '../../shared/recipes'
import { blurGrids, gridWords, itemGrid, playersGrid, reportIsOwn } from '../../shared/squares'
import { mapLabel } from '../../shared/maps'
import type { CampaignProfile } from '../../shared/profiles'
import type { Mode } from '../navigation'
import { BUTTONS } from '../../shared/guide'
import { LeadMan } from '../BoardView'
import type { LeadPerson } from '../../shared/leadMan'
import { useUnsaved } from '../unsaved'

// The briefing officer's sub-sections (decision D17): reports under the S-2 Shop, leads or taskings under the S-3
// Shop. In Dev mode reports and missions are written by hand (later by the AI); in Player mode the team reads them
// and answers leads or taskings, but cannot write or delete them.

interface ScreenProps {
  campaign: CampaignSummary
  profile: CampaignProfile
  mode: Mode
  // Opens the operations map on the note for one report or item (its key in shared/tocMap.ts).
  onShowOnMap?: (noteKey: string) => void
}

// A link to the note on the operations map, for anything that names a grid.
function OnMap({ grid, noteKey, onShowOnMap }: { grid?: string; noteKey: string; onShowOnMap?: (noteKey: string) => void }) {
  if (!grid || !onShowOnMap) return null
  return (
    <>
      {' · '}
      <button className="link" onClick={() => onShowOnMap(noteKey)}>
        Show on Map
      </button>
    </>
  )
}

function useBriefing(campaignId: string) {
  const [briefing, setBriefing] = useState<BriefingView>({ reports: [], missions: [], leadCycle: 0 })
  const [message, setMessage] = useState<string>()
  const apply = (result: BriefingResult): boolean => {
    if (result.ok) {
      setBriefing(result.briefing)
      setMessage(undefined)
    } else setMessage(result.message)
    return result.ok
  }
  useEffect(() => {
    void window.rwbm.getBriefing(campaignId).then(apply)
  }, [campaignId])
  return { briefing, message, apply }
}

const place = (map?: string, grid?: string) =>
  [map && mapLabel(map), grid && gridWords(grid)].filter(Boolean).join(' · ')

// In Player mode a report, lead or tasking gives its place to the 1 km square only (squares.ts): finding it is the
// team's work. A sensor reading or an enabler's report is the unit's own and stays exact; Dev mode shows every grid.
const coarse = (mode: Mode) => mode !== 'dev'

function MapGridFields({ campaign, map, grid, onMap, onGrid }: { campaign: CampaignSummary; map: string; grid: string; onMap: (v: string) => void; onGrid: (v: string) => void }) {
  return (
    <div className="field-row">
      <label className="field">
        Map
        <select value={map} onChange={(e) => onMap(e.target.value)}>
          <option value="">(none)</option>
          {campaign.maps.map((m) => (
            <option key={m} value={m}>
              {mapLabel(m)}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Grid (8 digits)
        <input value={grid} onChange={(e) => onGrid(e.target.value)} placeholder="0345 1290" maxLength={9} />
      </label>
    </div>
  )
}

function GuidancePanel({ guidance, profile }: { guidance: BriefingGuidance; profile: CampaignProfile }) {
  const { rules } = guidance
  return (
    <section className="panel">
      <h1>Briefing guidance</h1>
      {guidance.status === 'placeholder' && <p className="warning-text">⚠ {guidance.summary}</p>}
      <p className="muted">
        The {profile.briefer.title} may hold {rules.maxActive} active {rules.maxActive === 1 ? profile.briefer.item : profile.briefer.itemPlural} at a time
        {rules.leadLifetimeCycles !== null ? `; an untaken ${profile.briefer.item} goes stale after ${rules.leadLifetimeCycles} cycles` : ''}.
      </p>
      {guidance.guidance.length > 0 ? (
        <ol>
          {guidance.guidance.map((rule, i) => (
            <li key={i}>{rule}</li>
          ))}
        </ol>
      ) : (
        <p className="muted">No narrative rules written yet.</p>
      )}
    </section>
  )
}

export function BriefingReports({ campaign, profile, mode, onShowOnMap }: ScreenProps) {
  const guidance = getGuidance(campaign.profileId)
  const { briefing, message, apply } = useBriefing(campaign.id)
  const [subject, setSubject] = useState('')
  const [source, setSource] = useState(guidance.intelSources[0]?.id ?? '')
  const [reliability, setReliability] = useState<Reliability>('C')
  const [credibility, setCredibility] = useState<Credibility>(3)
  const [map, setMap] = useState(campaign.maps[0] ?? '')
  const [grid, setGrid] = useState('')
  const [body, setBody] = useState('')
  useUnsaved('a report', [subject, grid, body].some((t) => t.trim() !== ''))

  const file = async () => {
    const ok = apply(await window.rwbm.addIntelReport(campaign.id, { subject, source, reliability, credibility, map, grid, body }))
    if (ok) {
      setSubject('')
      setGrid('')
      setBody('')
    }
  }
  const remove = async (id: number) => {
    if (window.confirm('Delete this report? This cannot be undone.')) apply(await window.rwbm.removeBriefingItem(campaign.id, 'report', id))
  }

  return (
    <div className="columns">
      <section className="panel">
        <h1>{profile.briefer.title} Reports</h1>
        <p className="muted">Intel from the {profile.briefer.fullTitle}, newest first.</p>
        {message && <p className="error-text">✗ {message}</p>}
        {briefing.reports.length === 0 && <p className="muted">No reports yet.</p>}
        {briefing.reports.map((r) => (
          <article key={r.id} className="brief-card">
            <header>
              <span className="grade" title={`${RELIABILITY.find((x) => x.id === r.reliability)?.label}; ${CREDIBILITY.find((x) => x.id === r.credibility)?.label}`}>
                {grade(r)}
              </span>
              <strong>{coarse(mode) && !reportIsOwn(r.source, guidance.enablers) ? blurGrids(r.subject) : r.subject}</strong>
              <span className="spacer" />
              <span className="muted">Cycle {r.cycle}</span>
            </header>
            <p className="muted">
              {choiceLabel(guidance.intelSources, r.source)}
              {place(r.map, coarse(mode) && !reportIsOwn(r.source, guidance.enablers) ? playersGrid(r.grid) : r.grid) && ` · ${place(r.map, coarse(mode) && !reportIsOwn(r.source, guidance.enablers) ? playersGrid(r.grid) : r.grid)}`}
              <OnMap grid={r.grid} noteKey={`report:${r.id}`} onShowOnMap={onShowOnMap} />
            </p>
            <p className="brief-body">{coarse(mode) && !reportIsOwn(r.source, guidance.enablers) ? blurGrids(r.body) : r.body}</p>
            {mode === 'dev' && (
              <button className="link" onClick={() => remove(r.id)}>
                Delete
              </button>
            )}
          </article>
        ))}
      </section>

      <div className="stack">
        {mode === 'dev' && (
          <section className="panel">
            <h1>New report</h1>
            <label className="field">
              Subject
              <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={LIMITS.subject} />
            </label>
            <label className="field">
              Source
              <select value={source} onChange={(e) => setSource(e.target.value)}>
                {guidance.intelSources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="field-row">
              <label className="field">
                Source reliability
                <select value={reliability} onChange={(e) => setReliability(e.target.value as Reliability)}>
                  {RELIABILITY.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id}: {r.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Information credibility
                <select value={credibility} onChange={(e) => setCredibility(Number(e.target.value) as Credibility)}>
                  {CREDIBILITY.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.id}: {c.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <MapGridFields campaign={campaign} map={map} grid={grid} onMap={setMap} onGrid={setGrid} />
            <label className="field">
              Report
              <textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} maxLength={LIMITS.body} />
            </label>
            <button onClick={file} disabled={!subject.trim() || !body.trim()}>
              File Report
            </button>
          </section>
        )}
        <GuidancePanel guidance={guidance} profile={profile} />
      </div>
    </div>
  )
}

const ACTION_LABELS: Record<'leads' | 'tasking', Partial<Record<MissionStatus, string>>> = {
  leads: { accepted: BUTTONS.accept('leads'), declined: 'Pass', complete: 'Mark Complete', cancelled: 'Withdraw', open: 'Reoffer' },
  tasking: { accepted: BUTTONS.accept('tasking'), declined: 'Push Back', complete: 'Mark Complete', cancelled: 'Cancel', open: 'Reissue' }
}
// The team answers; the briefer (Dev mode) reissues, closes or cancels.
const PLAYER_ACTIONS: MissionStatus[] = ['accepted', 'declined']

function MissionCard({ item, leadCycle, guidance, mode, teamName, mine, intel, who, canSelect, onRespond, onDelete, onShowOnMap }: {
  // The man it is about, when he is a campaign character (leadMan.ts).
  who?: LeadPerson
  onShowOnMap?: (noteKey: string) => void
  // The reports it rests on, one line each (intelLines).
  intel: string[]
  // Leads: whether the team may select it now (none is selected for its mission yet).
  canSelect: boolean
  // The cycle a lead is judged at (see isStale in briefing.ts).
  leadCycle: number
  // The team it is for, when there is more than one; and whether that is the team being worked as.
  teamName?: string
  mine: boolean
  item: MissionItem
  guidance: BriefingGuidance
  mode: Mode
  onRespond: (status: MissionStatus, note: string) => Promise<boolean>
  onDelete: () => void
}) {
  const [noteFor, setNoteFor] = useState<MissionStatus>()
  const [note, setNote] = useState('')
  useUnsaved('your answer to a ' + (item.kind === 'leads' ? 'lead' : 'tasking'), noteFor !== undefined && note.trim() !== '')
  // Only the team it is for answers it.
  const actions = mine ? allowedResponses(item, leadCycle).filter((s) => (mode === 'dev' || PLAYER_ACTIONS.includes(s)) && (s !== 'accepted' || item.kind !== 'leads' || canSelect)) : []
  const status = statusLabel(item, leadCycle)
  const closed = item.status === 'complete' || item.status === 'cancelled' || status === 'Stale'

  const act = async (s: MissionStatus) => {
    // Passing or pushing back needs a reason; the other actions can carry an optional note.
    if (s === 'declined' && noteFor !== s) {
      setNoteFor(s)
      return
    }
    if (await onRespond(s, note)) {
      setNoteFor(undefined)
      setNote('')
    }
  }

  return (
    <article className={closed ? 'brief-card closed' : 'brief-card'}>
      <header>
        <span className={`tag status-${status.toLowerCase()}`}>{status}</span>
        {teamName && <span className="tag">{teamName}</span>}
        <strong>{choiceLabel(guidance.missionTypes, item.missionType)}</strong>
        {kindWords(item.targetKind) && <span>: {kindWords(item.targetKind)}</span>}
        <span>· {coarse(mode) ? blurGrids(item.target) : item.target}</span>
        <span className="spacer" />
        <span className="muted">
          Cycle {item.cycle}
          {item.expiresCycle !== undefined && ` · open to cycle ${item.expiresCycle}`}
        </span>
      </header>
      {place(item.map, coarse(mode) ? itemGrid(item, guidance) : item.grid) && (
        <p className="muted">
          {place(item.map, coarse(mode) ? itemGrid(item, guidance) : item.grid)}
          <OnMap grid={item.grid} noteKey={`item:${item.id}`} onShowOnMap={onShowOnMap} />
        </p>
      )}
      <LeadMan who={who} />
      <p className="brief-body">{coarse(mode) ? blurGrids(item.summary) : item.summary}</p>
      <IntelBehind lines={coarse(mode) ? intel.map(blurGrids) : intel} />
      {item.response && <p className="brief-response">Team: {coarse(mode) ? blurGrids(item.response) : item.response}</p>}
      {noteFor && (
        <label className="field">
          {item.kind === 'leads' ? 'Why pass on this lead?' : 'Reason for pushback'}
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={LIMITS.response} autoFocus />
        </label>
      )}
      <div className="button-row">
        {actions.map((s) => (
          <button key={s} className={s === 'accepted' ? '' : 'secondary'} onClick={() => act(s)} disabled={noteFor === s && !note.trim()}>
            {ACTION_LABELS[item.kind][s]}
          </button>
        ))}
        {noteFor && (
          <button className="link" onClick={() => setNoteFor(undefined)}>
            Never Mind
          </button>
        )}
        <span className="spacer" />
        {mode === 'dev' && (
          <button className="link" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
    </article>
  )
}

// The reports a lead or tasking rests on, with their grade and age, so the team can weigh the intel behind it.
export function IntelBehind({ lines }: { lines: string[] }) {
  if (lines.length === 0) return <p className="muted">Intel behind it: none named.</p>
  return (
    <div className="muted">
      Intel behind it:
      <ul>
        {lines.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
    </div>
  )
}

export function BriefingMissions({ campaign, profile, mode, title, onShowOnMap }: ScreenProps & { title: string }) {
  const { briefer } = profile
  const guidance = getGuidance(campaign.profileId)
  const { briefing, message, apply } = useBriefing(campaign.id)
  const [missionType, setMissionType] = useState(guidance.missionTypes.filter((t) => !t.noLead)[0]?.id ?? '')
  // What it is about: one of the type's target kinds (recipes.ts), the first until another is chosen.
  const kindsOfType = guidance.missionTypes.find((t) => t.id === missionType)?.targets ?? []
  const [chosenKind, setChosenKind] = useState('')
  const targetKindChosen = kindsOfType.some((k) => k.kind === chosenKind) ? chosenKind : kindsOfType[0]?.kind
  const [target, setTarget] = useState('')
  const [map, setMap] = useState(campaign.maps[0] ?? '')
  const [grid, setGrid] = useState('')
  const [summary, setSummary] = useState('')
  const [expires, setExpires] = useState(String(defaultExpiry(guidance, campaign.cycle) ?? ''))
  const [teams, setTeams] = useState<{ id: number; name: string }[]>([])
  const [working, setWorking] = useState<number>()
  // The working team's mission: its clock (how old each report is) and whether a lead may still be selected for it.
  const [now, setNow] = useState<string>()
  const [choosing, setChoosing] = useState(false)
  // The working team's mission, to leave out a follow-on the team has not heard of yet (no FRAGO).
  const [inHand, setInHand] = useState<Mission>()
  useUnsaved(`a ${briefer.item}`, [target, grid, summary].some((t) => t.trim() !== ''))
  useEffect(() => {
    void window.rwbm.mission(campaign.id).then((view) => {
      setTeams(view?.teams ?? [])
      setWorking(view?.workingTeam)
      setNow(view?.time)
      setInHand(view?.mission)
      // One lead per mission. The player's flow has it selected before planning; one planned without (by the game
      // master, or with none on offer then) can still be marked as the one run.
      setChoosing(view?.choice !== undefined && !view.choice.selected)
    })
  }, [campaign.id, briefing])
  const blocked = issueBlocked(campaign, briefing.missions, working, briefing.leadCycle)
  const heard = briefing.missions.filter((item) => followOnHeard(item, inHand ? [inHand] : []))

  const issue = async () => {
    const expiresCycle = briefer.flow === 'leads' && expires !== '' ? Number(expires) : undefined
    if (apply(await window.rwbm.addMissionItem(campaign.id, { missionType, ...(targetKindChosen ? { targetKind: targetKindChosen } : {}), target, map, grid, summary, expiresCycle }))) {
      setTarget('')
      setGrid('')
      setSummary('')
    }
  }
  const respond = async (id: number, status: MissionStatus, note: string) => apply(await window.rwbm.respondToMission(campaign.id, id, status, note))
  const remove = async (id: number) => {
    if (window.confirm(`Delete this ${briefer.item}? This cannot be undone.`)) apply(await window.rwbm.removeBriefingItem(campaign.id, 'mission', id))
  }

  return (
    <div className="columns">
      <section className="panel">
        <h1>{title}</h1>
        <p className="muted">
          {briefer.flow === 'leads'
            ? `The ${briefer.title} brings leads, each with a ${briefer.packet} and the intel behind it. Select the one to run before the mission is planned, or pass with a reason; an untaken lead goes stale.`
            : `The ${briefer.title} assigns the target area and mission type in a ${briefer.packet}. Accept it, or push back with a reason.`}
        </p>
        {message && <p className="error-text">✗ {message}</p>}
        {heard.length === 0 && <p className="muted">No {briefer.itemPlural} yet.</p>}
        {heard.map((item) => (
          <MissionCard
            onShowOnMap={onShowOnMap}
            key={item.id}
            item={item}
            leadCycle={briefing.leadCycle}
            guidance={guidance}
            mode={mode}
            teamName={teams.length > 1 && item.team !== undefined ? teams.find((t) => t.id === item.team)?.name : undefined}
            mine={forTeam(item, working)}
            intel={intelLines(item, briefing.reports, { gameTime: now, cycle: briefing.leadCycle })}
            who={briefing.people?.[item.id]}
            canSelect={choosing}
            onRespond={(status, note) => respond(item.id, status, note)}
            onDelete={() => remove(item.id)}
          />
        ))}
      </section>

      <div className="stack">
        {mode === 'dev' && (
          <section className="panel">
            <h1>Issue {briefer.item}</h1>
            {blocked && <p className="warning-text">⚠ {blocked}</p>}
            <label className="field">
              Mission type
              <select value={missionType} onChange={(e) => setMissionType(e.target.value)}>
                {guidance.missionTypes.filter((t) => !t.noLead).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            {kindsOfType.length > 0 && (
              <label className="field">
                About
                <select value={targetKindChosen} onChange={(e) => setChosenKind(e.target.value)}>
                  {kindsOfType.map((k) => (
                    <option key={k.kind} value={k.kind}>
                      {targetKind(k.kind)?.label ?? k.kind}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field">
              Target area
              <input value={target} onChange={(e) => setTarget(e.target.value)} maxLength={LIMITS.target} placeholder="e.g. Target Juliet-9" />
            </label>
            <MapGridFields campaign={campaign} map={map} grid={grid} onMap={setMap} onGrid={setGrid} />
            <label className="field">
              {briefer.flow === 'leads' ? `What the ${briefer.title} knows` : 'Mission summary'}
              <textarea rows={6} value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={LIMITS.summary} />
            </label>
            {briefer.flow === 'leads' && (
              <label className="field">
                Open until cycle
                <input type="number" min={campaign.cycle} value={expires} onChange={(e) => setExpires(e.target.value)} />
              </label>
            )}
            <button onClick={issue} disabled={Boolean(blocked) || !target.trim() || !summary.trim()}>
              Issue {titleCase(briefer.item)}
            </button>
          </section>
        )}
        <GuidancePanel guidance={guidance} profile={profile} />
      </div>
    </div>
  )
}
