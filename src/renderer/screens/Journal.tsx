import { useEffect, useState } from 'react'
import { ENEMY_ORDERS_LIMIT, journalText, LIMITS, type CampaignRecord, type Journal, type StoryEntry } from '../../shared/aiStory'
import { formatCost } from '../../shared/aiJobs'
import type { AiResult } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import { formatGameTime, isGameTime } from '../../shared/mission'
import type { CampaignProfile } from '../../shared/profiles'
import { campaignChanged } from '../Guide'
import { Busy } from '../Hourglass'
import type { Mode } from '../navigation'
import { useUnsaved } from '../unsaved'

// The campaign's story, on two screens that must not be confused.
//
// UnitJournal is a Team Room screen: the unit's own record, written from the players' picture only, so it is safe
// in Player mode. CampaignRecordScreen is the game master's: its background, the campaign so far, each mission
// as it really went, and the enemy commander's own record. It shows the truth about the enemy and is locked in
// Player mode. Both are written by the AI behind the player's buttons (world built, cycle closed); the game
// master's screen can also ask for them by hand. Any entry can be corrected by hand in Dev mode.

const when = (entry: StoryEntry) => (isGameTime(entry.gameTime) ? formatGameTime(entry.gameTime) : '')

// One entry. With onSaved it can be changed by hand: the heading and the words.
export function Entry({ campaignId, entry, label, onSaved }: { campaignId: string; entry: StoryEntry; label?: string; onSaved?: () => Promise<void> }) {
  const [editing, setEditing] = useState<{ title: string; text: string }>()
  const [problem, setProblem] = useState<string>()
  useUnsaved(`the entry “${entry.title}”`, editing !== undefined && (editing.title !== entry.title || editing.text !== entry.text))

  const save = async () => {
    if (!editing) return
    const result = await window.rwbm.editStoryEntry(campaignId, entry.id, editing)
    if (!result.ok) return setProblem(result.message)
    setEditing(undefined)
    setProblem(undefined)
    await onSaved?.()
  }

  if (editing) {
    return (
      <article className="journal-entry">
        <label className="field">
          <span>Heading</span>
          <input value={editing.title} maxLength={LIMITS.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
        </label>
        <label className="field">
          <span>Entry</span>
          <textarea rows={Math.min(18, Math.max(5, Math.ceil(editing.text.length / 100)))} value={editing.text} maxLength={LIMITS.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
        </label>
        {problem && <p className="issues error">✗ {problem}</p>}
        <div className="button-row">
          <button onClick={() => void save()} disabled={editing.title.trim() === '' || editing.text.trim() === ''}>
            Save Entry
          </button>
          <button className="secondary" onClick={() => setEditing(undefined)}>
            Cancel
          </button>
        </div>
      </article>
    )
  }
  return (
    <article className="journal-entry">
      <header>
        <strong>{entry.title}</strong>
        <span className="spacer" />
        <span className="muted">{label ?? when(entry)}</span>
        {onSaved && (
          <button className="link" onClick={() => setEditing({ title: entry.title, text: entry.text })}>
            Edit
          </button>
        )}
      </header>
      {entry.text.split(/\n\s*\n|\n/).filter((p) => p.trim() !== '').map((paragraph, i) => (
        <p key={i}>{paragraph}</p>
      ))}
    </article>
  )
}

// The enemy commander's orders from higher: optional, written by the game master, given to the commander on every
// turn. Empty means none, which is how every campaign starts.
function EnemyOrders({ campaignId, orders, onSaved }: { campaignId: string; orders: string | undefined; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState<string>()
  const [problem, setProblem] = useState<string>()
  useUnsaved('the enemy’s orders from higher', editing !== undefined && editing !== (orders ?? ''))

  const save = async (text: string) => {
    const result = await window.rwbm.setEnemyOrders(campaignId, text)
    if (!result.ok) return setProblem(result.message)
    setEditing(undefined)
    setProblem(undefined)
    await onSaved()
  }

  if (editing !== undefined) {
    return (
      <article className="journal-entry">
        <label className="field">
          <span>Orders from higher</span>
          <textarea rows={6} value={editing} maxLength={ENEMY_ORDERS_LIMIT} onChange={(e) => setEditing(e.target.value)} placeholder="For example: keep the supply route through the valley open until the rains, and lose no more than one way station doing it." />
        </label>
        {problem && <p className="issues error">✗ {problem}</p>}
        <div className="button-row">
          <button onClick={() => void save(editing)}>Save Orders</button>
          <button className="secondary" onClick={() => setEditing(undefined)}>
            Cancel
          </button>
        </div>
      </article>
    )
  }
  return (
    <article className="journal-entry">
      <header>
        <strong>Orders from higher</strong>
        <span className="spacer" />
        <button className="link" onClick={() => setEditing(orders ?? '')}>
          {orders ? 'Edit' : 'Write Orders'}
        </button>
        {orders && (
          <button className="link" onClick={() => void save('')}>
            Remove
          </button>
        )}
      </header>
      {orders ? (
        orders.split(/\n\s*\n|\n/).filter((p) => p.trim() !== '').map((paragraph, i) => <p key={i}>{paragraph}</p>)
      ) : (
        <p className="muted">None. Optional: what the enemy commander&apos;s superiors want of it in this campaign, in your own words. It is given to the commander on every turn, and stays until you change or remove it. Write nothing of the players&apos; side here.</p>
      )}
      {problem && <p className="issues error">✗ {problem}</p>}
    </article>
  )
}

export function UnitJournal({ campaign, profile, mode }: { campaign: CampaignSummary; profile: CampaignProfile; mode: Mode }) {
  const [journal, setJournal] = useState<Journal>()
  const [copied, setCopied] = useState(false)

  const load = async () => setJournal((await window.rwbm.journal(campaign.id)) ?? { entries: [] })
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.id, campaign.cycle])

  if (!journal) return <div className="panel">Loading…</div>
  const empty = !journal.background && journal.entries.length === 0
  // Correcting the record is the game master's doing, like editing the order.
  const onSaved = mode === 'dev' ? load : undefined
  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h1>Unit Journal</h1>
          {!empty && (
            <button
              className="secondary"
              onClick={async () => {
                await navigator.clipboard.writeText(journalText(journal))
                setCopied(true)
              }}
            >
              {copied ? 'Copied' : 'Copy the Journal'}
            </button>
          )}
        </div>
        <p className="muted">
          The record {profile.terms.force} keeps of itself: the background you were briefed on, an entry for each mission once the team is back at {profile.terms.base}, and a final chapter when the campaign ends.
          It is written from your own side&apos;s picture only: the order, who went, what was confirmed and your debrief.
          {mode === 'dev' ? ' In Dev mode any entry can be corrected with Edit.' : ''}
        </p>
        {empty && <p>Nothing is written yet. The background is written when the campaign world is built, and the first entry when your first mission is closed.</p>}
      </section>

      {journal.entries.length > 0 && (
        <section className="panel">
          <h1>Entries</h1>
          {journal.entries.map((entry) => (
            <Entry key={entry.id} campaignId={campaign.id} entry={entry} onSaved={onSaved} />
          ))}
        </section>
      )}

      {journal.background && (
        <section className="panel">
          <h1>Background</h1>
          <Entry campaignId={campaign.id} entry={journal.background} onSaved={onSaved} />
        </section>
      )}
    </>
  )
}

export function CampaignRecordScreen({ campaign }: { campaign: CampaignSummary }) {
  const [record, setRecord] = useState<CampaignRecord>()
  const [busy, setBusy] = useState<string>()
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [guidance, setGuidance] = useState('')

  const load = async () => setRecord((await window.rwbm.campaignRecord(campaign.id)) ?? { missions: [], endings: [], enemyTurns: [] })
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign.id, campaign.cycle])

  const run = async (line: string, call: () => Promise<AiResult>) => {
    setMessage(undefined)
    setBusy(line)
    const result = await call()
    setBusy(undefined)
    setMessage({ ok: result.ok, text: result.message ?? (result.ok ? 'Done.' : 'It could not be written.') })
    if (result.ok) {
      const waiting = result.proposals.filter((p) => p.status === 'pending').length
      if (waiting > 0) setMessage({ ok: true, text: `${result.message ?? 'Done.'} ${waiting} ${waiting === 1 ? 'proposal is' : 'proposals are'} waiting under Approvals. This cycle has cost about ${formatCost(result.cycleCost)}.` })
    }
    await load()
    campaignChanged()
  }

  if (!record) return <div className="panel">Loading…</div>
  const entry = (e: StoryEntry, label?: string) => <Entry key={e.id} campaignId={campaign.id} entry={e} label={label} onSaved={load} />
  return (
    <>
      <section className="panel">
        <h1>Campaign Record</h1>
        <p className="muted">
          The game master&apos;s own account of the campaign. It is the truth, and it is what the AI is given as its memory of the campaign in place of the whole
          history. The team never sees it: what they read is the Unit Journal, written separately from their own side&apos;s picture. Both are written for you when
          the world is built and each time a mission is closed; the buttons here write them by hand. Each is billed to your API key. Any entry can be corrected
          with Edit, and the AI is given it as corrected.
        </p>
        <label className="field">
          <span>Anything the background should reflect (optional)</span>
          <textarea rows={2} value={guidance} maxLength={2000} onChange={(e) => setGuidance(e.target.value)} placeholder="For example: the enemy is building up for an offensive in the spring." />
        </label>
        <div className="button-row">
          <button className={record.background ? 'secondary' : undefined} disabled={busy !== undefined} onClick={() => void run('The background is being written…', () => window.rwbm.aiWriteBackstory(campaign.id, guidance, record.background !== undefined))}>
            {record.background ? 'Write the Background Again' : 'Write the Background'}
          </button>
          <button className="secondary" disabled={busy !== undefined} onClick={() => void run('The last mission is being written up…', () => window.rwbm.aiWriteStory(campaign.id, false))}>
            Write Up the Last Mission
          </button>
          <button className="secondary" disabled={busy !== undefined || record.missions.length === 0} onClick={() => void run('The last mission is being written up again…', () => window.rwbm.aiWriteStory(campaign.id, true))}>
            Write It Up Again
          </button>
        </div>
        {busy && (
          <p>
            <Busy>{busy}</Busy>
          </p>
        )}
        {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
      </section>

      {record.endings.length > 0 && (
        <section className="panel">
          <h1>How it ended</h1>
          {record.endings.map((e) => entry(e))}
        </section>
      )}

      <section className="panel">
        <h1>The campaign so far</h1>
        {record.campaignSoFar ? entry(record.campaignSoFar) : <p className="muted">Written when the first mission is closed.</p>}
      </section>

      <section className="panel">
        <h1>Background</h1>
        {record.background ? entry(record.background) : <p className="muted">Not written yet. It is written from the campaign world, so lay that out first.</p>}
      </section>

      {record.missions.length > 0 && (
        <section className="panel">
          <h1>Missions</h1>
          {record.missions.map((e) => entry(e, `Cycle ${e.cycle} · ${when(e)}`))}
        </section>
      )}

      <section className="panel">
        <h1>The enemy commander&apos;s own record</h1>
        <p className="muted">
          What the enemy commander wrote on its own turns, from what the enemy knows and nothing else: its standing plan, and what it made of the situation each
          time. It is handed back to it on its next turn, so it follows through on what it set in motion. It is not the truth, only the enemy&apos;s reading of it.
        </p>
        <EnemyOrders campaignId={campaign.id} orders={record.enemyOrders} onSaved={load} />
        {record.enemyPlan ? entry(record.enemyPlan) : <p className="muted">Written on the enemy&apos;s next turn.</p>}
        {record.enemyTurns.map((e) => entry(e, `Cycle ${e.cycle} · ${when(e)}`))}
      </section>
    </>
  )
}
