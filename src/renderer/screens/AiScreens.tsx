import { useEffect, useState } from 'react'
import { costSummary, formatCost, JOB_LABELS, proposalFields, type AiRun, type AiView, type Proposal } from '../../shared/aiJobs'
import { AUTONOMY_MODES, DEFAULT_AUTONOMY, isHeld, RESPONSIBILITIES, responsibilityLabel, responsibilityOf, type AutonomyMode } from '../../shared/autonomy'
import type { AiResult } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import { titleCase } from '../../shared/titleCase'
import { mapLabel } from '../../shared/maps'
import { getProfile } from '../../shared/profiles'
import type { WorldState } from '../../shared/world'
import { campaignChanged } from '../Guide'
import { Busy } from '../Hourglass'
import { SelectableBody } from '../SelectableBody'

// Approvals and the AI Decision History. The AI never changes the campaign on its own: what it proposes waits
// here until the user approves or rejects it, and every call to the model is kept in full with what it cost.

function useAi(campaign: CampaignSummary): { view?: AiView; world?: WorldState; message?: { ok: boolean; text: string }; take: (result: AiResult) => boolean } {
  const [view, setView] = useState<AiView>()
  const [world, setWorld] = useState<WorldState>()
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const loadWorld = () => void window.rwbm.world(campaign.id).then((w) => setWorld(w?.state))
  useEffect(() => {
    setView(undefined)
    void window.rwbm.aiView(campaign.id).then(setView)
    loadWorld()
  }, [campaign.id])
  const take = (result: AiResult): boolean => {
    if (!result.ok) {
      setMessage({ ok: false, text: result.message })
      return false
    }
    setView(result)
    setMessage(result.message ? { ok: true, text: result.message } : undefined)
    loadWorld()
    campaignChanged()
    return true
  }
  return { view, world, message, take }
}

function ProposalCard({ proposal, world, tag, onDecide }: { proposal: Proposal; world?: WorldState; tag?: string; onDecide?: (approve: boolean, note: string) => void }) {
  const [note, setNote] = useState('')
  const fields = world ? proposalFields(proposal, world) : []
  return (
    <div className="brief-card">
      <strong>{proposal.summary}</strong>
      {tag && <span className="tag">{tag}</span>}
      <p>{proposal.reason}</p>
      {fields.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Field</th>
              {proposal.change.op === 'update' && <th>Now</th>}
              <th>{proposal.change.op === 'update' ? 'Would become' : 'Value'}</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f.label}>
                <td>{f.label}</td>
                {proposal.change.op === 'update' && <td>{f.before || '—'}</td>}
                <td>{f.after || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {proposal.problem && <p className="issues error">✗ The app will not apply this: {proposal.problem}</p>}
      {onDecide ? (
        <div className="button-row">
          <button onClick={() => onDecide(true, '')} disabled={proposal.problem !== ''}>
            Approve
          </button>
          <button className="secondary" onClick={() => onDecide(false, note)}>
            Reject
          </button>
          <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Why rejected (optional)" />
        </div>
      ) : (
        <p className="muted">
          {proposal.status === 'approved' ? `Approved; Duty Log event ${proposal.eventId}.` : `Rejected${proposal.note ? `: ${proposal.note}` : '.'}`}{' '}
          {proposal.decidedAt && new Date(proposal.decidedAt).toLocaleString()}
        </p>
      )}
    </div>
  )
}

export function Approvals({ campaign }: { campaign: CampaignSummary }) {
  const { view, world, message, take } = useAi(campaign)
  if (!view) return <div className="panel">Loading…</div>
  const pending = view.proposals.filter((p) => p.status === 'pending')
  const decided = view.proposals.filter((p) => p.status !== 'pending').reverse()
  const applicable = pending.filter((p) => !p.problem).length
  const autonomy = view.autonomy ?? DEFAULT_AUTONOMY

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h1>Approvals</h1>
          {applicable > 1 && <button onClick={async () => take(await window.rwbm.aiApproveAll(campaign.id))}>Approve All {applicable}</button>}
        </div>
        <p className="muted">
          Changes the AI has proposed. Nothing here has touched the campaign yet. Approving one applies it and records it in the Duty Log as made by the AI;
          from there it can be corrected like any other change.
        </p>
        <EvaluateCard campaign={campaign} view={view} message={message} take={take} />
        <StartingPicture campaign={campaign} view={view} take={take} />
        <BetweenMissions campaign={campaign} view={view} take={take} />
        <WhoDecides campaign={campaign} view={view} take={take} />
        {pending.length === 0 && <p className="muted">Nothing is waiting.</p>}
        {pending.map((p) => (
          <ProposalCard
            key={p.id}
            proposal={p}
            world={world}
            tag={world ? `${responsibilityLabel(responsibilityOf(p, world))}${!p.problem && isHeld(p, world, autonomy) ? ' · held for you' : ''}` : undefined}
            onDecide={async (approve, note) => take(await window.rwbm.aiDecide(campaign.id, p.id, approve, note))}
          />
        ))}
      </section>
      {decided.length > 0 && (
        <section className="panel">
          <h1>Decided</h1>
          {decided.map((p) => (
            <ProposalCard key={p.id} proposal={p} />
          ))}
        </section>
      )}
    </>
  )
}

export function AiHistory({ campaign }: { campaign: CampaignSummary }) {
  const { view, message, take } = useAi(campaign)
  const [selected, setSelected] = useState<number>()
  // What was sent and what came back, fetched for the run being read: the list does without.
  const [full, setFull] = useState<AiRun>()
  useEffect(() => {
    if (selected !== undefined) void window.rwbm.aiRun(campaign.id, selected).then(setFull)
  }, [campaign.id, selected])
  const [limit, setLimit] = useState<string>()
  if (!view) return <div className="panel">Loading…</div>
  const run = view.runs.find((r) => r.id === selected)
  const text = full?.id === selected ? full : undefined
  const limitText = limit ?? (view.cycleLimit === null ? '' : String(view.cycleLimit))
  const spent = costSummary(view.runs)
  const total = spent.total

  return (
    <div className="columns">
      <section className="panel">
        <h1>AI Decision History</h1>
        <p className="muted">
          Every call to the model, kept in full. Costs are estimates from list prices; your Anthropic bill is the real figure.
        </p>
        <p>
          This cycle ({view.cycle}): <strong>{formatCost(view.cycleCost)}</strong>
          {view.cycleLimit !== null ? ` of a ${formatCost(view.cycleLimit)} limit` : ', no limit set'} · campaign total {formatCost(total)}
        </p>
        <div className="button-row">
          <label>
            Limit per cycle, in dollars{' '}
            <input type="number" min={0} step={0.5} value={limitText} onChange={(e) => setLimit(e.target.value)} placeholder="no limit" style={{ width: 110 }} />
          </label>
          <button
            className="secondary"
            onClick={async () => {
              if (take(await window.rwbm.aiSetCycleLimit(campaign.id, limitText.trim() === '' ? null : Number(limitText)))) setLimit(undefined)
            }}
          >
            Save Limit
          </button>
        </div>
        <p className="muted">Once a cycle has spent its limit, the app refuses to call the model again until the next cycle or until you raise it.</p>
        {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
        {!view.ready && <p className="warning-text">{view.notReady}</p>}

        {spent.calls > 0 && (
          <details>
            <summary>
              Where it went: {spent.calls} calls, about {formatCost(spent.perCycle)} a cycle
            </summary>
            <div className="columns">
              <table>
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Calls</th>
                    <th>Cost</th>
                    <th>Each</th>
                  </tr>
                </thead>
                <tbody>
                  {spent.byJob.map((row) => (
                    <tr key={row.job}>
                      <td>{JOB_LABELS[row.job] ?? row.job}</td>
                      <td>{row.calls}</td>
                      <td>{formatCost(row.cost)}</td>
                      <td>{formatCost(row.cost / row.calls)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <table>
                <thead>
                  <tr>
                    <th>Cycle</th>
                    <th>Calls</th>
                    <th>Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {spent.byCycle.map((row) => (
                    <tr key={row.cycle}>
                      <td>{row.cycle}</td>
                      <td>{row.calls}</td>
                      <td>{formatCost(row.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}

        {view.runs.length === 0 ? (
          <p className="muted">The AI has not been asked anything yet.</p>
        ) : (
          <table className="selectable">
            <thead>
              <tr>
                <th>When</th>
                <th>Cycle</th>
                <th>Job</th>
                <th>Model</th>
                <th>Outcome</th>
                <th>Cost</th>
              </tr>
            </thead>
            <SelectableBody>
              {view.runs.map((r) => (
                <tr key={r.id} className={selected === r.id ? 'selected' : undefined} onClick={() => setSelected(r.id)}>
                  <td>{new Date(r.at).toLocaleString()}</td>
                  <td>{r.cycle}</td>
                  <td>{JOB_LABELS[r.job] ?? r.job}</td>
                  <td>{r.model}</td>
                  <td>{r.status === 'ok' ? 'answered' : r.status}</td>
                  <td>{formatCost(r.cost)}</td>
                </tr>
              ))}
            </SelectableBody>
          </table>
        )}
      </section>

      {run && (
        <section className="panel">
          <h1>Run {run.id}</h1>
          <p className="muted">
            {run.model} at {run.effort} effort · {(run.durationMs / 1000).toFixed(1)} s · {run.usage.inputTokens.toLocaleString()} tokens in,{' '}
            {run.usage.outputTokens.toLocaleString()} out
            {run.usage.cacheReadTokens > 0 ? `, ${run.usage.cacheReadTokens.toLocaleString()} read from cache` : ''} · about {formatCost(run.cost)}
          </p>
          {run.error && <p className="issues error">✗ {run.error}</p>}
          {run.summary && <p>{run.summary}</p>}
          <p className="muted">
            Proposed {view.proposals.filter((p) => p.runId === run.id).length} changes:{' '}
            {(['approved', 'rejected', 'pending'] as const).map((s) => `${view.proposals.filter((p) => p.runId === run.id && p.status === s).length} ${s}`).join(', ')}.
          </p>
          <details>
            <summary>What the model was sent</summary>
            <pre className="mono run-text">{text?.prompt ?? 'Loading…'}</pre>
          </details>
          <details>
            <summary>What it answered</summary>
            <pre className="mono run-text">{text?.reply ?? 'Loading…'}</pre>
          </details>
        </section>
      )}
    </div>
  )
}

// The button on the Operations screen that starts a results evaluation, with what it has cost so far.
export function EvaluateResults({ campaign }: { campaign: CampaignSummary }) {
  const { view, message, take } = useAi(campaign)
  return view ? <EvaluateCard campaign={campaign} view={view} message={message} take={take} /> : null
}

function EvaluateCard({ campaign, view, message, take }: { campaign: CampaignSummary; view: AiView; message?: { ok: boolean; text: string }; take: (result: AiResult) => boolean }) {
  const [busy, setBusy] = useState(false)
  const waiting = view.proposals.filter((p) => p.status === 'pending').length
  return (
    <div className="brief-card">
      <strong>Ask the AI what these results changed</strong>
      <p className="muted">
        The model reads the mission, the results and the campaign&apos;s world, and proposes changes to the enemy picture and to what each side believes.
        Nothing is applied until you approve it under Approvals. This is billed to your API key; this cycle has spent {formatCost(view.cycleCost)}
        {view.cycleLimit !== null ? ` of a ${formatCost(view.cycleLimit)} limit` : ''}.
      </p>
      <div className="button-row">
        <button
          disabled={busy || !view.ready}
          onClick={async () => {
            setBusy(true)
            take(await window.rwbm.aiEvaluateResults(campaign.id))
            setBusy(false)
          }}
        >
          {busy ? <Busy>The AI is working…</Busy> : 'Evaluate Results'}
        </button>
        {!view.ready && <span className="warning-text">{view.notReady}</span>}
        {waiting > 0 && <span className="muted">{waiting} proposals waiting under Approvals.</span>}
      </div>
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
    </div>
  )
}

// Which kinds of change apply on their own when the campaign runs straight through, and which wait here.
function WhoDecides({ campaign, view, take }: { campaign: CampaignSummary; view: AiView; take: (result: AiResult) => boolean }) {
  const autonomy = view.autonomy ?? DEFAULT_AUTONOMY
  const held = RESPONSIBILITIES.filter((r) => autonomy[r.id] === 'hold').length
  return (
    <details className="brief-card">
      <summary>
        <strong>Who decides what</strong> · {held === 0 ? 'everything applies on its own' : `${held} of ${RESPONSIBILITIES.length} kinds of change wait for you`}
      </summary>
      <p className="muted">
        When you play from the Team Room, the game master&apos;s work is applied behind the scenes without stopping. Set a kind of change to wait, and it is
        held here instead: the campaign goes on without it until you approve or reject it in Dev mode, and the Dashboard says how many are waiting without
        saying what they are. A held change that the world has since moved past may no longer apply; the app says so when you approve it. A job you start
        by hand on this screen always waits for you, whatever is set here.
      </p>
      <table>
        <tbody>
          {RESPONSIBILITIES.map((r) => (
            <tr key={r.id}>
              <td>
                <strong>{r.label}</strong>
                <div className="muted">{r.what}</div>
              </td>
              <td>
                <select
                  value={autonomy[r.id]}
                  aria-label={r.label}
                  onChange={async (e) => take(await window.rwbm.aiSetAutonomy(campaign.id, { ...autonomy, [r.id]: e.target.value as AutonomyMode }))}
                >
                  {AUTONOMY_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}

// The two steps that move the campaign on between missions. Each is started by the user, since each is billed.
function BetweenMissions({ campaign, view, take }: { campaign: CampaignSummary; view: AiView; take: (result: AiResult) => boolean }) {
  const [busy, setBusy] = useState<'world' | 'intel'>()
  const run = async (which: 'world' | 'intel') => {
    setBusy(which)
    take(await (which === 'world' ? window.rwbm.aiAdvanceWorld(campaign.id) : window.rwbm.aiFindOpportunities(campaign.id)))
    setBusy(undefined)
  }
  const item = getProfile(campaign.profileId).briefer.item
  // Before the first mission no time has passed, so there is no enemy turn to run.
  const firstCycle = campaign.cycle === 0
  return (
    <div className="brief-card">
      <strong>Before the mission</strong>
      <p className="muted">
        {firstCycle
          ? `Ask for the intel reports your side's sources would produce, and the ${item} that follows from them. The mission is then drafted to that ${item}.`
          : `Time has moved on since the last mission. First run the enemy's turn: the enemy commander, who sees only the enemy's own forces, decides what they do, and the game master proposes what changes. Decide those, then ask for the intel reports and the ${item} that follow.`}{' '}
        What comes back waits below for your decision.
      </p>
      <div className="button-row">
        {!firstCycle && (
          <button disabled={busy !== undefined || !view.ready} onClick={() => void run('world')}>
            {busy === 'world' ? <Busy>The enemy is taking its turn… this can take a few minutes</Busy> : 'Run the Enemy\u2019s Turn'}
          </button>
        )}
        <button disabled={busy !== undefined || !view.ready} onClick={() => void run('intel')}>
          {busy === 'intel' ? <Busy>Writing reports…</Busy> : `Get Intel Reports and a ${titleCase(item)}`}
        </button>
      </div>
    </div>
  )
}

// Setting up a campaign's world: the AI game master reads a map and proposes areas and the enemy's starting picture.
function StartingPicture({ campaign, view, take }: { campaign: CampaignSummary; view: AiView; take: (result: AiResult) => boolean }) {
  const [map, setMap] = useState(campaign.maps[0] ?? '')
  const [guidance, setGuidance] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="brief-card">
      <strong>Starting picture</strong>
      <p className="muted">
        For a new campaign, or a map nothing has been set up on yet. The game master reads the map and proposes named areas and what the enemy has in them:
        forces, camps, caches, routes. Approve the ones you want; they become the truth of your campaign&apos;s world, which your side then has to find out.
        Approve the areas before the entities, so each entity can be put in its area. You can run this again later to add more.
      </p>
      <div className="field-row">
        <select value={map} onChange={(e) => setMap(e.target.value)}>
          {campaign.maps.map((m) => (
            <option key={m} value={m}>
              {mapLabel(m)}
            </option>
          ))}
        </select>
        <input value={guidance} maxLength={2000} onChange={(e) => setGuidance(e.target.value)} placeholder="Anything it should reflect (optional), e.g. a supply route down the valley" />
      </div>
      <div className="button-row">
        <button
          disabled={busy || !view.ready}
          onClick={async () => {
            setBusy(true)
            take(await window.rwbm.aiSetupCampaign(campaign.id, map, guidance))
            setBusy(false)
          }}
        >
          {busy ? <Busy>The game master is reading the map… this can take a few minutes</Busy> : 'Ask the AI to Set Up the Enemy Picture'}
        </button>
      </div>
    </div>
  )
}
