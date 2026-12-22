import { useEffect, useState, type ReactNode } from 'react'
import type { AfterActionReport } from '../../shared/afterAction'
import { isEmptyReport } from '../../shared/afterAction'
import type { AiView } from '../../shared/aiJobs'
import { CREDIBILITY, forTeam, intelLines, isLiveItem, LIMITS, onMap, RELIABILITY, type BriefingView, type Credibility, type Reliability } from '../../shared/briefing'
import type { MissionView, WorldView } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import { BUTTONS } from '../../shared/guide'
import { choiceLabel, getGuidance, isPatrol, PATROL } from '../../shared/guidance'
import { kindWords } from '../../shared/recipes'
import { blurGrids, gridWords, itemGrid, playersGrid } from '../../shared/squares'
import { mapLabel } from '../../shared/maps'
import { dayOf, DEFAULT_HOURS, firstCycleOf, formatGameTime, partyOf, RON_HOURS, supportOf, WEATHER_LABELS, weatherOn } from '../../shared/mission'
import { getProfile, type CampaignProfile } from '../../shared/profiles'
import { buildWorld, closeCycle, prepareMission, remainOvernight, type RunResult } from '../../shared/runThrough'
import { isPatrolTeam, isSupportTeam, nameOf, theaterOfMap, WORLD } from '../../shared/world'
import { campaignChanged } from '../Guide'
import { LANDING_QUESTIONS } from '../../shared/habits'
import { DebriefForm } from '../DebriefForm'
import { RosterInCampaign } from '../RosterInCampaign'
import { TeamPatch, usePatches } from '../TeamPatch'
import type { RosterView } from '../../shared/roster'
import { TeamDebriefs } from '../TeamDebriefs'
import type { DebriefAnswers } from '../../shared/debrief'
import { useWorld, WorldRecords } from '../WorldRecords'
import { BriefBody, CopyButton, FragoList } from './Brief'
import { IntelBehind } from './Briefing'
import { MissingMapData } from './MapLibrary'
import { AiSettings, CampaignPasswords } from './Settings'
import { PostOrderButton, ShowOnSite } from './OpenBoards'
import { Busy } from '../Hourglass'
import { SCREENS, screenLabel } from '../navigation'
import { LeadMan } from '../BoardView'

// The player's three screens (decision B19): Campaign Setup, the S-3 Shop where the mission is received and sent
// to the game, and After Action. The user plays in the missions, so none of these shows what the enemy has or
// does; the game master's work runs behind their buttons and its detail lives under Game Master, in Dev mode.

interface Props {
  campaign: CampaignSummary
  profile: CampaignProfile
  onCampaign: (campaign: CampaignSummary) => void
  onGo: (screen: string) => void
}

type Mode = 'dev' | 'player'

type Note = { ok: boolean; text: string }

export const Message = ({ note }: { note: Note | undefined }) => (note ? <p className={note.ok ? 'ok' : 'issues error'}>{note.ok ? '✓' : '✗'} {note.text}</p> : null)

const withCost = (result: RunResult): Note => ({ ok: result.ok, text: result.cost > 0 ? `${result.message} (about $${result.cost.toFixed(2)})` : result.message })

// The mission in hand and the AI's state, loaded together and again after anything changes.
export function usePlay(campaign: CampaignSummary): { mission?: MissionView; ai?: AiView; reload: () => Promise<void> } {
  const [mission, setMission] = useState<MissionView>()
  const [ai, setAi] = useState<AiView>()
  const reload = async () => {
    const [m, a] = await Promise.all([window.rwbm.mission(campaign.id), window.rwbm.aiView(campaign.id)])
    setMission(m)
    setAi(a)
  }
  useEffect(() => {
    setMission(undefined)
    void reload()
  }, [campaign.id])
  return { mission, ai, reload }
}

// A long-running chain: one at a time, with the line it is on shown while it works.
export function useRun(): { busy: string | undefined; note: Note | undefined; setNote: (note: Note | undefined) => void; run: (work: (say: (line: string) => void) => Promise<RunResult>) => Promise<RunResult | undefined> } {
  const [busy, setBusy] = useState<string>()
  const [note, setNote] = useState<Note>()
  const run = async (work: (say: (line: string) => void) => Promise<RunResult>) => {
    if (busy !== undefined) return undefined
    setNote(undefined)
    setBusy('Starting…')
    try {
      const result = await work(setBusy)
      setNote(withCost(result))
      return result
    } catch (e) {
      setNote({ ok: false, text: (e as Error).message })
      return undefined
    } finally {
      setBusy(undefined)
      campaignChanged()
    }
  }
  return { busy, note, setNote, run }
}

export const Working = ({ line }: { line: string | undefined }) =>
  line === undefined ? null : (
    <p className="working">
      <Busy>{line}</Busy>
    </p>
  )

// The mission folder and the Campaign ID check, shared by Campaign Setup and the S-3 Shop.
export function MissionFolder({ campaign, mission, reload }: { campaign: CampaignSummary; mission: MissionView; reload: () => Promise<void> }) {
  const [note, setNote] = useState<Note>()
  const map = mission.mission.map
  return (
    <>
      <p>
        {mission.teams.length > 1 && mission.workingTeam !== undefined ? `${mission.teams.find((t) => t.id === mission.workingTeam)?.name}’s mission folder` : 'Mission folder'} for {mapLabel(map)}:{' '}
        {mission.folder ? <code>{mission.folder}</code> : <span className="muted">none (optional)</span>}{' '}
        <button
          className="secondary"
          onClick={async () => {
            const result = await window.rwbm.chooseMissionFolder(campaign.id, map)
            setNote(result.ok ? undefined : { ok: false, text: result.message })
            await reload()
            campaignChanged()
          }}
        >
          {BUTTONS.folder}
        </button>
      </p>
      {mission.folderProblem && <p className="issues error">✗ {mission.folderProblem}</p>}
      <p>
        This campaign&apos;s ID: <code>{campaign.id}</code>{' '}
        <button
          className="secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(campaign.id)
            setNote({ ok: true, text: 'Campaign ID copied.' })
          }}
        >
          Copy
        </button>
      </p>
      {mission.campaignIdProblem ? (
        <p className="issues error">✗ {mission.campaignIdProblem}</p>
      ) : mission.folder && !mission.folderProblem ? (
        <p className="ok">✓ The mission&apos;s RW Core module is set to this campaign.</p>
      ) : (
        <p className="muted">
          In Eden, open the mission&apos;s RW Core module and type the ID above into its Campaign ID field; the game refuses the file if the two differ.
          Choosing the folder that holds <code>mission.sqm</code> is optional: the app then checks the ID for you and writes <code>rw_import.txt</code>{' '}
          straight into it{mission.teams.length > 1 ? ' (each team plays from its own copy of the mission, so each has its own folder here)' : ''}. Without
          it, you save the file wherever you like and put it into the mission folder yourself, or send it to whoever hosts the mission.
        </p>
      )}
      <Message note={note} />
    </>
  )
}

export const folderReady = (mission: MissionView): boolean => mission.folder !== undefined && !mission.folderProblem && !mission.campaignIdProblem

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
export function CampaignSetup({ campaign, profile, mode }: Props & { mode: Mode }) {
  const { mission, ai, reload } = usePlay(campaign)
  const [world, setWorld] = useWorld(campaign)
  const [map, setMap] = useState(campaign.maps[0] ?? '')
  const [guidance, setGuidance] = useState('')
  const { busy, note, run } = useRun()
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

      {mode === 'dev' && <CampaignEnd campaign={campaign} mission={mission} reload={reload} />}
      {mode === 'dev' && <ShowOnSite campaignId={campaign.id} postOrders />}
      {mode === 'dev' && <CampaignPasswords campaign={campaign} mode={mode} />}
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
      <h1>Campaign end</h1>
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

// Who goes out: one team, and a tick for each person who goes. A team's own people are listed first and ticked
// when the team is chosen; anyone else active can go with them as a straphanger, from another team or from the
// roster (docs/ROSTER_PROPOSAL.md section 4; brought into the campaign first). The people of a support team (pilots,
// boat crews) are ticked apart, as in support: they do not go on the ground. Used before the mission on the S-3
// Shop and after it on After Action, for someone who did not make the session.
function PartyPicker({
  campaign,
  mission,
  world: given,
  onSaved,
  onWorld,
  locked
}: {
  campaign: CampaignSummary
  mission: MissionView
  world: WorldView
  onSaved: () => Promise<void>
  // The screen's own world, given the person brought in here so it lists them too (casualties, the next picker).
  onWorld?: (world: WorldView) => void
  locked?: string
}) {
  // The world as given, or as it is after someone was brought in from the roster here.
  const [broughtIn, setBroughtIn] = useState<WorldView>()
  const world = broughtIn ?? given
  const [roster, setRoster] = useState<RosterView>()
  useEffect(() => {
    void window.rwbm.roster().then(setRoster)
  }, [])
  const patches = usePatches(campaign.id)
  const teams = world.state.team.filter(isPatrolTeam)
  const supportTeams = new Set(world.state.team.filter((t) => t.values.status === 'active' && isSupportTeam(t)).map((t) => t.id))
  const fit = world.state.person.filter((p) => p.values.status === 'active' || p.values.status === 'wounded')
  const m = mission.mission
  const [team, setTeam] = useState<number | undefined>(mission.workingTeam ?? m.team ?? (teams.length === 1 ? teams[0]!.id : undefined))
  const membersOf = (id: number | undefined) => fit.filter((p) => p.values.team === id).map((p) => p.id)
  const [party, setParty] = useState<number[]>(m.party ?? membersOf(team))
  const [support, setSupport] = useState<number[]>(m.support ?? [])
  const [note, setNote] = useState<Note>()
  const same = (a: number[], b: number[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
  const saved = m.team === team && same(m.party ?? [], party) && same(m.support ?? [], support)

  if (teams.length === 0) {
    return <p className="warning-text">No active team in the task organization. Add one under Team Room → Task Organization.</p>
  }
  const own = fit.filter((p) => p.values.team === team)
  const flyers = fit.filter((p) => supportTeams.has(p.values.team as number))
  const others = fit.filter((p) => p.values.team !== team && !flyers.includes(p))
  const tick = (id: number, on: boolean) => setParty(on ? [...party, id] : party.filter((p) => p !== id))
  const tickSupport = (id: number, on: boolean) => setSupport(on ? [...support, id] : support.filter((p) => p !== id))
  const row = (p: (typeof fit)[number], inSupport = false) => (
    <label key={p.id}>
      <input
        type="checkbox"
        checked={(inSupport ? support : party).includes(p.id)}
        disabled={locked !== undefined}
        onChange={(e) => (inSupport ? tickSupport : tick)(p.id, e.target.checked)}
      />{' '}
      {[p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' ')}
      {p.values.role ? <span className="muted"> · {String(p.values.role)}</span> : null}
      {p.values.status === 'wounded' ? <span className="warning-text"> · wounded</span> : null}
    </label>
  )
  // Roster members in the group who are not in this campaign yet.
  const outside = (roster?.members ?? []).filter((r) => r.inGroup && !r.campaigns.some((c) => c.id === campaign.id))
  const bringIn = async (memberId: string) => {
    // A straphanger goes with the team without joining it, or any team.
    const result = await window.rwbm.addFromRoster(campaign.id, [memberId], 'none')
    if (!result.ok) return setNote({ ok: false, text: result.message })
    const fresh = await window.rwbm.world(campaign.id)
    if (fresh) {
      setBroughtIn(fresh)
      onWorld?.(fresh)
    }
    const person = fresh?.state.person.find((p) => p.values.member === memberId)
    if (person) setParty([...party, person.id])
    void window.rwbm.roster().then(setRoster)
    campaignChanged()
  }
  const save = async () => {
    if (team === undefined) return
    const result = await window.rwbm.setMissionParty(campaign.id, team, party, support)
    if (!result.ok) return setNote({ ok: false, text: result.message })
    setNote({ ok: true, text: 'Saved.' })
    await onSaved()
    campaignChanged()
  }

  return (
    <div className="party">
      <label className="field">
        <span>
          <TeamPatch src={team !== undefined ? patches[team] : undefined} />
          Team
        </span>
        <select
          value={team ?? ''}
          disabled={locked !== undefined || mission.workingTeam !== undefined}
          title={mission.workingTeam !== undefined && teams.length > 1 ? 'Switch teams with “Working as” at the top of the window.' : undefined}
          onChange={(e) => {
            const id = Number(e.target.value)
            setTeam(id)
            setParty(membersOf(id))
          }}
        >
          {team === undefined && <option value="">Choose…</option>}
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {nameOf('team', t.values)}
            </option>
          ))}
        </select>
      </label>
      {team !== undefined && (
        <div className="check-column">
          {own.length > 0 ? own.map((p) => row(p)) : <p className="muted">No one is listed in this team. Tick who goes below, or add people under Task Organization.</p>}
          {others.length > 0 && (
            <details open={party.some((id) => others.some((p) => p.id === id))}>
              <summary>Straphangers from another team</summary>
              {others.map((p) => row(p))}
            </details>
          )}
          {flyers.length > 0 && (
            <details open={support.length > 0}>
              <summary>In support: pilots and boat crews{support.length > 0 ? ` (${support.length})` : ''}</summary>
              {flyers.map((p) => row(p, true))}
            </details>
          )}
          {outside.length > 0 && !locked && (
            <details>
              <summary>Straphangers from the roster, not in this campaign</summary>
              {outside.map((r) => (
                <div key={r.id}>
                  {r.name}{' '}
                  <button className="link" onClick={() => void bringIn(r.id)}>
                    Bring In and Tick
                  </button>
                </div>
              ))}
            </details>
          )}
        </div>
      )}
      {locked ? (
        <p className="muted">{locked}</p>
      ) : (
        <div className="button-row">
          <button className={saved ? 'secondary' : undefined} onClick={() => void save()} disabled={team === undefined || party.length === 0 || saved}>
            {saved ? 'Saved' : 'Save Who Is Going'}
          </button>
        </div>
      )}
      <Message note={note} />
    </div>
  )
}

// The unit's other teams and where each is, with a button to work as one of them: how the second group gets its own
// mission while the first is out.
function OtherTeams({ mission, campaign, onSwitched }: { mission: MissionView; campaign: CampaignSummary; onSwitched: () => Promise<void> }) {
  const me = mission.teams.find((t) => t.id === mission.workingTeam)
  const others = mission.teams.filter((t) => t.id !== mission.workingTeam)
  return (
    <div className="brief-card">
      <strong>{me ? `Working as ${me.name}` : 'Which team are you working as?'}</strong>
      <p className="muted">Each team gets its own tasking, order and mission. Switch to another team to get theirs.</p>
      <div className="button-row">
        {others.map((t) => (
          <button
            key={t.id}
            className="secondary"
            onClick={async () => {
              const result = await window.rwbm.setWorkingTeam(campaign.id, t.id)
              if (result.ok) {
                await onSwitched()
                campaignChanged()
              }
            }}
          >
            Work as {t.name} ({t.where})
          </button>
        ))}
      </div>
    </div>
  )
}

// Leads (SEAL Teams): the leads on offer for the team's next mission, with the intel behind each, to select the one to
// run before it is planned. Selecting can be undone until the mission is planned.
function LeadChoice({ campaign, mission, onChanged }: { campaign: CampaignSummary; mission: MissionView; onChanged: () => Promise<void> }) {
  const [briefing, setBriefing] = useState<BriefingView>()
  const [problem, setProblem] = useState<string>()
  const guidance = getGuidance(campaign.profileId)
  const m = mission.mission
  useEffect(() => {
    void window.rwbm.getBriefing(campaign.id).then((r) => setBriefing(r.ok ? r.briefing : undefined))
  }, [campaign.id, mission])
  if (!briefing) return null
  const leads = briefing.missions.filter((i) => i.kind === 'leads' && (i.status === 'open' || i.status === 'accepted') && isLiveItem(i, briefing.leadCycle) && forTeam(i, mission.workingTeam) && onMap(i, m.map))
  if (leads.length === 0) return null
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
        <article key={item.id} className="brief-card">
          <header>
            {item.status === 'accepted' && <span className="tag status-selected">Selected</span>}
            <strong>{choiceLabel(guidance.missionTypes, item.missionType)}</strong>
            {kindWords(item.targetKind) && <span>: {kindWords(item.targetKind)}</span>}
            <span>· {blurGrids(item.target)}</span>
            {playersGrid(item.grid) && <span className="muted">· grid square {playersGrid(item.grid)}</span>}
          </header>
          <LeadMan who={briefing.people?.[item.id]} />
          <p className="brief-body">{blurGrids(item.summary)}</p>
          <IntelBehind lines={intelLines(item, briefing.reports, { gameTime: mission.time, cycle: briefing.leadCycle }).map(blurGrids)} />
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
        </article>
      ))}
      {problem && <p className="error-text">✗ {problem}</p>}
    </>
  )
}

// S-3 Shop: where the team gets its mission, reads the order and sends the mission to the game.
export function MissionRoom({ campaign, profile, onCampaign, onGo }: Props) {
  const { mission, ai, reload } = usePlay(campaign)
  const [world, setWorld] = useWorld(campaign)
  const { busy, note, setNote, run } = useRun()
  if (!mission || !ai || !world) return <div className="panel">Loading…</div>

  const order = getGuidance(campaign.profileId).order.document
  const briefer = profile.briefer.title
  const briefingTitle = screenLabel(SCREENS.find((s) => s.id === 'blufor-briefer')!, profile)
  const m = mission.mission
  const brief = m.brief
  const inPlay = m.status === 'issued' || m.status === 'results'
  const errors = mission.issues.filter((i) => i.level === 'error').length
  const ready = m.instructions.length > 0 && errors === 0 && brief !== undefined
  const worldReady = world.state.entity.some((e) => e.values.side === 'opfor')
  // Only the team is needed to plan: who goes may be saved now or set on After Action once the session is played
  // (the user, 11 December 2026).
  const teamChosen = m.team !== undefined || mission.workingTeam !== undefined
  const going = world.state.team.find((t) => t.id === m.team)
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
      text:
        profile.briefer.flow === 'leads' || m.callOut !== undefined
          ? saveAs
            ? 'rw_import.txt is saved. Put it into the mission folder under that name (or send it to whoever hosts the mission), then load the mission in Arma and play it.'
            : 'rw_import.txt is written. Load the mission in Arma and play it.'
          : saveAs
            ? `rw_import.txt is saved. Put it into the mission folder under that name (or send it to whoever hosts the mission), accept the ${profile.briefer.item} under ${briefingTitle}, then load the mission in Arma and play it.`
            : `rw_import.txt is written. Next, accept the ${profile.briefer.item} under ${briefingTitle}; then load the mission in Arma and play it.`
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
          <OtherTeams mission={mission} campaign={campaign} onSwitched={reload} />
        )}
        {inPlay ? (
          <p>
            Cycle {m.cycle} is in play.{' '}
            {profile.briefer.flow === 'tasking' && m.callOut === undefined && (
              <>
                Before you play,{' '}
                <button className="link" onClick={() => onGo('blufor-briefer')}>
                  accept the {profile.briefer.item} under {briefingTitle}
                </button>
                .{' '}
              </>
            )}
            When the session is over, go to{' '}
            <button className="link" onClick={() => onGo('after')}>
              After Action
            </button>
            .{' '}
            <button className="secondary" onClick={() => void saveCopy()}>
              {BUTTONS.saveCopy}
            </button>
          </p>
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
              <div className="callout-card">
                <h2>{mission.callOut.answered ? 'Answering a call-out' : 'Call-out'}</h2>
                <p>
                  <strong>{choiceLabel(getGuidance(campaign.profileId).missionTypes, mission.callOut.missionType)}: {blurGrids(mission.callOut.target)}</strong>
                  {itemGrid({ ...mission.callOut, callOut: true }, getGuidance(campaign.profileId)) ? ` in ${gridWords(itemGrid({ ...mission.callOut, callOut: true }, getGuidance(campaign.profileId)))}` : ''}
                  {mission.callOut.map && campaign.maps.length > 1 ? `, ${mapLabel(mission.callOut.map)}` : ''}
                </p>
                <p>{blurGrids(mission.callOut.summary)}</p>
                {callOutWaiting ? (
                  <>
                    <p className="muted">It takes the place of the mission you were going to get. Answer it, or say not tonight and another unit goes; either way the campaign will show what came of it.</p>
                    <div className="button-row">
                      <button onClick={() => void callOutStep(true)} disabled={busy !== undefined}>
                        {BUTTONS.answerCallOut}
                      </button>
                      <button className="secondary" onClick={() => void callOutStep(false)} disabled={busy !== undefined}>
                        {BUTTONS.notTonight}
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="muted">Plan it; who goes can be said now or on After Action. The {order} is written for this call-out alone.</p>
                )}
              </div>
            )}
            {campaign.maps.length > 1 && m.instructions.length === 0 && dayOf(m) === 1 && !answering && !callOutWaiting && (
              <label className="field">
                <span>Area of operations for the next mission</span>
                <select
                  value={m.map}
                  onChange={async (e) => {
                    const result = await window.rwbm.saveMission(campaign.id, { ...m, map: e.target.value })
                    setNote(result.ok ? undefined : { ok: false, text: result.message })
                    await reload()
                    campaignChanged()
                  }}
                >
                  {campaign.maps.map((map) => {
                    const theater = world.state.theater.length > 1 ? theaterOfMap(world.state, map) : undefined
                    return (
                      <option key={map} value={map}>
                        {mapLabel(map)}
                        {theater ? ` (${nameOf('theater', theater.values)})` : ''}
                      </option>
                    )
                  })}
                </select>
                <span className="muted">
                  The mission is planned on this map{world.state.theater.length > 1 ? ', from that theater’s own situation' : ''}. Each map has its own Arma mission folder.
                </span>
              </label>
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
        {brief && going && (
          <p>
            {formatGameTime(mission.time)} · Going out: <strong>{nameOf('team', going.values)}</strong>
            {' · '}
            {world.state.person
              .filter((p) => m.party?.includes(p.id))
              .map((p) => [p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' '))
              .join(', ')}
            {(m.support ?? []).length > 0 &&
              ` · In support: ${supportOf(m, world.state.person)
                .map((p) => [p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' '))
                .join(', ')}`}
          </p>
        )}
        {brief && m.forecast && (
          <p>
            Weather for day {dayOf(m)}: <strong>{WEATHER_LABELS[weatherOn(m.forecast, dayOf(m))!.weather]}</strong>
            {weatherOn(m.forecast, dayOf(m))!.note ? `. ${weatherOn(m.forecast, dayOf(m))!.note}` : ''}
          </p>
        )}
        {brief && <FragoList fragos={m.fragos} />}
        {brief && <BriefBody brief={brief} photos={mission.photos} />}
      </section>

      {ready && !inPlay && (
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
            only from the mission folder, named rw_import.txt. Either way the mission is then in play: accept the {profile.briefer.item} under {briefingTitle},
            load the mission in Arma and play it.
          </p>
        </section>
      )}
    </>
  )
}

const OUTCOME_CLASS = { done: 'ok', partly: 'warning-text', notDone: 'muted', failed: 'issues error' } as const

// What the game confirmed the team did and brought back. Only the team's own doing is in it.
function ReportPanel({
  cycle,
  days,
  report,
  team,
  party = [],
  support = [],
  patch
}: {
  cycle: number
  days: number
  report: AfterActionReport
  team?: string
  party?: { name: string; status: string }[]
  support?: { name: string; status: string; role: string }[]
  patch?: string
}) {
  return (
    <section className="panel">
      <h1>
        After action report, cycle {cycle}
        {days > 1 ? ` (${days} days)` : ''}
      </h1>
      {team && (
        <p>
          <TeamPatch src={patch} size={40} name={team} />
          <strong>{team}</strong>
          {party.length > 0 && (
            <>
              {': '}
              {party.map((p, i) => (
                <span key={p.name}>
                  {i > 0 ? ', ' : ''}
                  {p.name}
                  {p.status !== 'active' && <span className={p.status === 'wounded' ? 'warning-text' : 'issues error'}> ({p.status})</span>}
                </span>
              ))}
            </>
          )}
        </p>
      )}
      {support.length > 0 && (
        <p>
          In support:{' '}
          {support.map((p, i) => (
            <span key={p.name}>
              {i > 0 ? '; ' : ''}
              {p.name}
              {p.role ? <span className="muted">, {p.role}</span> : null}
              {p.status !== 'active' && <span className={p.status === 'wounded' ? 'warning-text' : 'issues error'}> ({p.status})</span>}
            </span>
          ))}
        </p>
      )}
      <p className="muted">What the game confirmed of your own doing. What it recorded about the enemy stays with the game master.</p>
      {isEmptyReport(report) && <p>The game confirmed nothing done or brought back.</p>}
      {report.tasks.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Task</th>
              <th>Grid</th>
              <th>Result</th>
              <th>Confirmed</th>
            </tr>
          </thead>
          <tbody>
            {report.tasks.map((t, i) => (
              <tr key={i}>
                <td>
                  {t.task}
                  {t.name && <div className="muted">{t.name}</div>}
                </td>
                <td className="mono">{t.grid}</td>
                <td>
                  <span className={OUTCOME_CLASS[t.outcome]}>{t.outcomeText}</span>
                </td>
                <td>
                  {t.details.map((d) => (
                    <div key={d}>{d}</div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {report.broughtBack.length > 0 && (
        <>
          <h3>Brought back</h3>
          {report.broughtBack.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.prisoners ?? []).length > 0 && (
        <>
          <h3>Prisoners brought back</h3>
          {report.prisoners!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.remainsHome ?? []).length > 0 && (
        <>
          <h3>Our fallen brought home</h3>
          {report.remainsHome!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.recon ?? []).length > 0 && (
        <>
          <h3>Recon photos</h3>
          {report.recon!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.planted ?? []).length > 0 && (
        <>
          <h3>Rigged rounds</h3>
          {report.planted!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.feints ?? []).length > 0 && (
        <>
          <h3>Feint landings</h3>
          {report.feints!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.air ?? []).length > 0 && (
        <>
          <h3>Air support</h3>
          {report.air!.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {report.told.length > 0 && (
        <>
          <h3>Told by residents</h3>
          {report.told.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </>
      )}
      {(report.enemyKilled > 0 || report.civiliansKilled > 0) && (
        <>
          <h3>Losses inflicted</h3>
          {report.enemyKilled > 0 && <div>Enemy killed: {report.enemyKilled}</div>}
          {report.civiliansKilled > 0 && <div className="warning-text">Civilians killed: {report.civiliansKilled}</div>}
        </>
      )}
    </section>
  )
}

// A report from someone supporting the team from outside it: a Covey FAC, a relay site. A person writes it. It
// goes into the intelligence shop's reports, and the game master reads it with the day's results.
function EnablerReport({ campaign, map }: { campaign: CampaignSummary; map: string }) {
  const guidance = getGuidance(campaign.profileId)
  const sources = guidance.intelSources.filter((s) => guidance.enablers.includes(s.id))
  const [source, setSource] = useState(sources[0]?.id ?? '')
  const [subject, setSubject] = useState('')
  const [grid, setGrid] = useState('')
  const [body, setBody] = useState('')
  const [reliability, setReliability] = useState<Reliability>('B')
  const [credibility, setCredibility] = useState<Credibility>(2)
  const [note, setNote] = useState<Note>()
  if (sources.length === 0) return null

  const send = async () => {
    const result = await window.rwbm.addIntelReport(campaign.id, { source, subject, body, grid, map, reliability, credibility })
    if (!result.ok) return setNote({ ok: false, text: result.message })
    setSubject('')
    setGrid('')
    setBody('')
    setNote({ ok: true, text: `Report filed. It is in the ${getProfile(campaign.profileId).terms.intelShop} reports, and the game master will read it with the day’s results.` })
  }

  return (
    <section className="panel">
      <h1>Reports from enablers</h1>
      <p className="muted">
        For anyone supporting the team who is not out with it, such as a Covey FAC relaying that the team is in contact or has finished a task. Write what they
        reported to base. File as many as you need, at any time while the mission is in play.
      </p>
      <div className="record-fields">
        <label className="field">
          <span>From</span>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Grid (optional)</span>
          <input value={grid} maxLength={12} onChange={(e) => setGrid(e.target.value)} placeholder="1251 0461" />
        </label>
        <label className="field">
          <span>Source reliability</span>
          <select value={reliability} onChange={(e) => setReliability(e.target.value as Reliability)}>
            {RELIABILITY.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id}: {r.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Information credibility</span>
          <select value={credibility} onChange={(e) => setCredibility(Number(e.target.value) as Credibility)}>
            {CREDIBILITY.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id}: {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field wide">
          <span>Subject</span>
          <input value={subject} maxLength={LIMITS.subject} onChange={(e) => setSubject(e.target.value)} placeholder="RT in contact, breaking east" />
        </label>
        <label className="field wide">
          <span>What they reported</span>
          <textarea rows={3} value={body} maxLength={LIMITS.body} onChange={(e) => setBody(e.target.value)} />
        </label>
      </div>
      <div className="button-row">
        <button onClick={() => void send()} disabled={subject.trim() === '' || body.trim() === ''}>
          File Report
        </button>
      </div>
      <Message note={note} />
    </section>
  )
}

// The statuses a body can be left behind in (remains.ts).
const LOST = ['KIA', 'MIA']
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// After Action: paste the day's results, then either remain overnight or return to base and debrief. The game
// master does the rest.
export function AfterAction({ campaign, onCampaign, onGo }: Props) {
  const { mission, reload } = usePlay(campaign)
  const patches = usePatches(campaign.id, mission)
  const [world, setWorld] = useWorld(campaign)
  const [paste, setPaste] = useState('')
  const [pasteNote, setPasteNote] = useState<Note>()
  // Who came back in what state: shared by the overnight report and the debrief.
  const [changed, setChanged] = useState<{ id: number; status: string }[]>([])
  // Who the team left in the field, with the grid it gives (remains.ts), and whose remains it brought home (undefined
  // until the team changes it: then what the app ticked from the game's count).
  const [left, setLeft] = useState<Record<number, string>>({})
  const [home, setHome] = useState<number[]>()
  const [notes, setNotes] = useState('')
  const [hours, setHours] = useState(DEFAULT_HOURS)
  const [night, setNight] = useState(RON_HOURS)
  const [reason, setReason] = useState('')
  // The debrief's answers, started from what the game confirmed of the team's own tasks once the results are in.
  const [answers, setAnswers] = useState<DebriefAnswers>({})
  const [prefilled, setPrefilled] = useState<string>()
  const { busy, note, setNote, run } = useRun()
  const prefillKey = mission ? `${mission.mission.cycle}@${mission.resultsPastedAt ?? ''}` : undefined
  useEffect(() => {
    if (!mission?.debrief || prefillKey === prefilled) return
    setAnswers((now) => ({ ...mission.debrief!.prefill, ...now }))
    setPrefilled(prefillKey)
  }, [prefillKey])
  if (!mission || !world) return <div className="panel">Loading…</div>

  const m = mission.mission
  const day = dayOf(m)
  const inPlay = m.status === 'issued' || m.status === 'results'
  const hasResults = mission.results.length > 0
  // The team and anyone in support: a pilot can be shot down too.
  const people = [...new Set([...partyOf(m, world.state.person), ...supportOf(m, world.state.person)])].filter((p) => p.values.status === 'active' || p.values.status === 'wounded')
  const statusOf = (id: number, now: string) => changed.find((p) => p.id === id)?.status ?? now
  const setPerson = (id: number, status: string, now: string) => {
    setChanged([...changed.filter((p) => p.id !== id), ...(status === now ? [] : [{ id, status }])])
    if (!LOST.includes(status) && id in left) setLeft(Object.fromEntries(Object.entries(left).filter(([k]) => Number(k) !== id)))
  }
  // The people as they go to the overnight report and the debrief: each one left in the field with the grid given.
  const reported = () => [
    ...changed.map((p) => (p.id in left ? { ...p, left: { grid: left[p.id]! } } : p)),
    ...Object.entries(left)
      .filter(([id]) => !changed.some((p) => p.id === Number(id)))
      .map(([id, grid]) => ({ id: Number(id), status: String(world.state.person.find((p) => p.id === Number(id))?.values.status ?? 'KIA'), left: { grid } }))
  ]
  const fallen = mission.fallen
  const broughtHome = home ?? fallen?.guess ?? []

  const save = async () => {
    const result = await window.rwbm.pasteExport(campaign.id, paste)
    if (!result.ok) return setPasteNote({ ok: false, text: result.message })
    setPaste('')
    setPasteNote(result.message ? { ok: true, text: result.message } : undefined)
    await reload()
    campaignChanged()
  }
  // The same results from the host's RPT log (RW_2 0.9.20 or later writes them there).
  const fromLog = async () => {
    const result = await window.rwbm.exportFromRpt(campaign.id)
    if (!result.ok) return setPasteNote(result.canceled ? undefined : { ok: false, text: result.message })
    setPasteNote(result.message ? { ok: true, text: result.message } : undefined)
    await reload()
    campaignChanged()
  }
  const after = async (result: RunResult | undefined) => {
    if (result?.campaign) onCampaign(result.campaign)
    if (result?.ok) {
      setChanged([])
      setLeft({})
      setHome(undefined)
      setNotes('')
      setAnswers({})
    }
    const next = await window.rwbm.world(campaign.id)
    if (next) setWorld(next)
    await reload()
  }
  // The landing questions a night's report asks too, since the enemy acts tonight on what it saw today. The team is still
  // out, so where it came out is not asked; any row given for it goes along.
  const landingForm = mission.debrief && { ...mission.debrief, questions: mission.debrief.questions.filter((q) => ['in', 'feint'].includes(LANDING_QUESTIONS[q.id] ?? '')) }
  const landings = Object.fromEntries(Object.keys(LANDING_QUESTIONS).flatMap((id) => (answers[id] ? [[id, answers[id]]] : [])))
  const ron = async () => after(await run((say) => remainOvernight(window.rwbm, campaign.id, { people: reported(), hours: night, landings }, say)))
  const close = async () => after(await run((say) => closeCycle(window.rwbm, campaign.id, { notes, people: reported(), entities: [], hours, answers, ...(broughtHome.length > 0 ? { broughtHome } : {}) }, say)))

  if (!inPlay) {
    return (
      <>
        <section className="panel">
          <h1>After Action</h1>
          <Working line={busy} />
          <Message note={note} />
          {day > 1 ? (
            <p>
              The team is in the field. Day {day} of the mission is ready: send it to the game from the{' '}
              <button className="link" onClick={() => onGo('blufor')}>
                S-3 Shop
              </button>
              , play it, then come back here with its results.
            </p>
          ) : (
            <p className="muted">
              No mission is in play. When you have played one, come back here to paste its results. To get the next mission, go to the{' '}
              <button className="link" onClick={() => onGo('blufor')}>
                S-3 Shop
              </button>
              .
            </p>
          )}
        </section>
        {mission.afterAction && <ReportPanel {...mission.afterAction} patch={mission.afterAction.teamId !== undefined ? patches[mission.afterAction.teamId] : undefined} />}
      </>
    )
  }

  const casualties =
    people.length > 0 ? (
      <table>
        <thead>
          <tr>
            <th>Person</th>
            <th>Was</th>
            <th>Now</th>
            <th>Left in the field</th>
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.id}>
              <td>
                {String(p.values.rank ?? '')} {nameOf('person', p.values)}
              </td>
              <td>{String(p.values.status)}</td>
              <td>
                <select value={statusOf(p.id, String(p.values.status))} onChange={(e) => setPerson(p.id, e.target.value, String(p.values.status))}>
                  {WORLD.person.fields.find((f) => f.key === 'status')!.choices!.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </td>
              <td>
                {LOST.includes(statusOf(p.id, String(p.values.status))) && (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={p.id in left}
                        onChange={(e) => setLeft(e.target.checked ? { ...left, [p.id]: '' } : Object.fromEntries(Object.entries(left).filter(([k]) => Number(k) !== p.id)))}
                      />{' '}
                      Body left behind
                    </label>
                    {p.id in left && (
                      <input className="mono" size={11} value={left[p.id]} onChange={(e) => setLeft({ ...left, [p.id]: e.target.value })} placeholder="Grid, e.g. 0452 0873" />
                    )}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    ) : (
      <p className="muted">No one is in the task organization. Add people under Team Room → Task Organization.</p>
    )

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h1>
            1. Results from the game{day > 1 ? `, day ${day}` : ''}
          </h1>
          {hasResults && <span className="ok">✓ Received</span>}
        </div>
        <p className="muted">
          When the session is over, an admin types <code>#rwexport</code> in Arma&apos;s chat. Copy all of the text from the window that opens and paste it here.
          Do this after every session, whether the team comes home or stays out. Pasting again replaces what was pasted before.
        </p>
        <p className="muted">
          Or choose the RPT log of the machine that hosted the mission (a dedicated server writes it in its profiles folder; on your own PC it is in{' '}
          <code>%LOCALAPPDATA%\Arma 3</code>). With RW_2 0.9.20 or later the results are written there as the mission goes, so nobody has to remember{' '}
          <code>#rwexport</code>; the app takes the newest. RW_2 writes a copy 15 seconds after the last result and whenever a player leaves, so if the server is shut
          down at once, wait a little or have an admin type <code>#rwexport</code> first, or the very last results may not be in the log.
        </p>
        {hasResults && <p>Results received {new Date(mission.resultsPastedAt!).toLocaleString()}.</p>}
        <textarea rows={4} className="mono" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste the #rwexport text here" />
        <div className="button-row">
          <button onClick={() => void save()} disabled={paste.trim() === ''}>
            {BUTTONS.results}
          </button>
          <button onClick={() => void fromLog()}>{BUTTONS.resultsFromLog}</button>
        </div>
        <Message note={pasteNote} />
      </section>

      <EnablerReport campaign={campaign} map={m.map} />

      <section className="panel">
        <h1>2. Who went, and casualties</h1>
        <p className="muted">
          Untick anyone who did not make the session, and tick anyone who stood in. Save it, then say below who was lost or hurt. The game reports nothing
          about your own people; this is recorded whichever way the day ends.
        </p>
        <PartyPicker key={`${m.cycle}-${(m.party ?? []).join(',')}-${(m.support ?? []).join(',')}`} campaign={campaign} mission={mission} world={world} onSaved={reload} onWorld={setWorld} />
        <h2>Casualties</h2>
        {casualties}
        {Object.keys(left).length > 0 && (
          <p className="muted">
            Anyone whose body was left behind is listed as MIA until a team brings the remains home. The grid you give is where the Operations Map shows them.
          </p>
        )}
        {fallen && (fallen.leftBodies > 0 || fallen.leftBags > 0) && (
          <p className="muted">
            The game reports {[fallen.leftBodies > 0 ? plural(fallen.leftBodies, 'body', 'bodies') : '', fallen.leftBags > 0 ? plural(fallen.leftBags, 'body bag') : ''].filter(Boolean).join(' and ')} left
            outside the base on this mission. If they are your people, tick Body left behind beside each of them.
          </p>
        )}
        {fallen && fallen.out.length > 0 && (
          <>
            <h2>Brought home</h2>
            <p className="muted">
              Your fallen still in the field on this map. Tick each one whose remains this mission carried into the base.
              {fallen.recovered > 0 ? ` The game reports ${fallen.recovered} brought into the base on this mission.` : ''}
            </p>
            {fallen.out.map((f) => {
              const person = world.state.person.find((p) => p.id === f.person)
              return (
                <div key={f.person}>
                  <label>
                    <input
                      type="checkbox"
                      checked={broughtHome.includes(f.person)}
                      onChange={(e) => setHome(e.target.checked ? [...broughtHome, f.person] : broughtHome.filter((id) => id !== f.person))}
                    />{' '}
                    {person ? `${String(person.values.rank ?? '')} ${nameOf('person', person.values)}`.trim() : `Person ${f.person}`}
                    {f.grid ? `, left at ${f.grid.slice(0, 4)} ${f.grid.slice(4)}` : ''}
                  </label>
                </div>
              )
            })}
          </>
        )}
      </section>

      {mission.debrief && (
        <section className="panel">
          <h1>3. Debrief</h1>
          <p className="muted">
            Fill this in when the team comes home; if it remains overnight, leave it for the last day, except where aircraft landed (asked again under How the
            day ends). Every question is optional. What you saw becomes spot
            reports on the S-2 Shop, and what you destroyed is remembered: its wreckage is there when anyone passes that way again. The game master reads all of
            it with the results.{mission.results.length > 0 ? ' What the game confirmed of your own tasks is filled in already; change it if it is wrong.' : ''}
          </p>
          <TeamDebriefs campaignId={campaign.id} mission={firstCycleOf(m)} questions={mission.debrief.questions} value={answers} onChange={setAnswers} />
          <DebriefForm form={mission.debrief} value={answers} onChange={setAnswers} />
        </section>
      )}

      <section className="panel">
        <h1>{mission.debrief ? '4' : '3'}. How the day ends</h1>
        <Working line={busy} />
        <Message note={note} />
        <div className="columns">
          <div className="brief-card">
            <strong>The team remains overnight (RON)</strong>
            <p className="muted">
              The mission is not over. No debrief and no after action report: the team is still out. Overnight the enemy acts on what it learned today, and day{' '}
              {day + 1} is made ready with what you finished kept finished, in that day&apos;s forecast weather, at the date and time the team&apos;s own clock has reached.
            </p>
            <label className="field">
              <span>Hours from the start of this day to the start of the next (24 is the same time tomorrow)</span>
              <input type="number" min={1} value={night} onChange={(e) => setNight(Number(e.target.value))} />
            </label>
            {landingForm && landingForm.questions.length > 0 && (
              <>
                <p className="muted">
                  Where aircraft landed so far, real and feint. Tonight the enemy acts on the landings it noticed. What you give here is already filled in when you debrief.
                </p>
                <DebriefForm form={landingForm} value={answers} onChange={setAnswers} />
              </>
            )}
            <div className="button-row">
              <button onClick={() => void ron()} disabled={busy !== undefined || !hasResults || !(night >= 1)}>
                {BUTTONS.ron}
              </button>
              {!hasResults && <span className="warning-text">Paste the day&apos;s results first.</span>}
            </div>
          </div>

          <div className="brief-card">
            <strong>The team returns to base</strong>
            <p className="muted">
              The mission is over. Debrief in your own words; the game master reads it with the results. You then get the after action report for the whole
              mission{day > 1 ? `, all ${day} days` : ''}, and the cycle closes.
            </p>
            <label className="field">
              <span>Anything else, in your own words</span>
              <textarea
                rows={4}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Inserted at first light, tapped the line, compromised on exfil by a patrol from the north. Left two claymores on the trail."
              />
            </label>
            <label className="field">
              <span>Hours until the next mission</span>
              <input type="number" min={1} value={hours} onChange={(e) => setHours(Number(e.target.value))} />
            </label>
            <div className="button-row">
              <button onClick={() => void close()} disabled={busy !== undefined || !(hours >= 1)}>
                {BUTTONS.close(m.cycle)}
              </button>
              {!hasResults && <span className="warning-text">No results pasted yet: the campaign will learn nothing from this session.</span>}
            </div>
          </div>
        </div>

        <details>
          <summary>Abandon this session instead</summary>
          <p className="muted">For a crash or a session that never happened. Nothing in the campaign changes and the clock does not move.</p>
          <div className="button-row">
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Why" />
            <button
              className="danger"
              onClick={async () => {
                const result = await window.rwbm.voidMission(campaign.id, reason)
                if (!result.ok) return setNote({ ok: false, text: result.message })
                onCampaign(result.campaign)
                await reload()
                campaignChanged()
                setNote({ ok: true, text: 'Session abandoned.' })
              }}
            >
              Abandon
            </button>
          </div>
        </details>
      </section>
    </>
  )
}
