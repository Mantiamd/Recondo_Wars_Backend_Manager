import { useEffect, useState } from 'react'
import type { ChapterView } from '../../shared/aiEnding'
import { LIMITS, type StoryEntry } from '../../shared/aiStory'
import type { CampaignSummary } from '../../shared/campaign'
import { mapLabel } from '../../shared/maps'
import { formatGameTime } from '../../shared/mission'
import { VERDICT_MAX, type EnemyOutcome, type OutcomeView, type PlayersOutcome } from '../../shared/outcome'
import { campaignChanged } from '../campaignChanged'
import { Busy } from '../Hourglass'
import type { Mode } from '../navigation'
import { useUnsaved } from '../unsaved'
import { Entry } from './Journal'

// The Ending screen (docs/CAMPAIGN_ENDING_PROPOSAL.md section 5): how an ended campaign came out. The players read their
// own half and the final chapter (section 6). The enemy's half, the verdict and the game master's own account of the end
// are the game master's: the main process gives them in Dev mode only.
export function EndingScreen({ campaign, mode }: { campaign: CampaignSummary; mode: Mode }) {
  // null: the campaign is running, so nothing has come of it yet.
  const [view, setView] = useState<OutcomeView | null>()
  const [writing, setWriting] = useState(false)
  const load = async () => setView((await window.rwbm.outcome(campaign.id)) ?? null)
  useEffect(() => {
    let current = true
    setView(undefined)
    void window.rwbm.outcome(campaign.id).then((v) => current && setView(v ?? null))
    return () => {
      current = false
    }
  }, [campaign.id, mode])
  // The chapter may be written while this is open: ending the campaign starts it from another screen.
  useEffect(() => {
    const reload = () => void load()
    window.addEventListener('rwbm-changed', reload)
    return () => window.removeEventListener('rwbm-changed', reload)
  }, [campaign.id])

  if (view === undefined) return <section className="panel">Loading…</section>
  if (view === null)
    return (
      <section className="panel">
        <h1>Ending</h1>
        <p className="muted">The campaign is still running. How it came out is shown here once the game master ends it.</p>
      </section>
    )
  const gm = mode === 'dev' ? view.gm : undefined
  return (
    <>
      <section className="panel">
        <h1>{campaign.name}: how it came out</h1>
        <p>The campaign ended on {formatGameTime(campaign.gameTime)}.</p>
        {gm && <Verdict key={campaign.id} campaignId={campaign.id} verdict={gm.verdict} suggested={gm.suggested} />}
      </section>
      <PlayersHalf outcome={view.players} />
      <Chapter campaignId={campaign.id} view="blufor" entry={view.chapter} played={view.players.missions > 0} gm={gm !== undefined} writing={writing} setWriting={setWriting} onChanged={load} />
      {gm && <EnemyHalf enemy={gm.enemy} />}
      {gm && <Chapter campaignId={campaign.id} view="gm" entry={gm.chapter} played={view.players.missions > 0} gm writing={writing} setWriting={setWriting} onChanged={load} />}
    </>
  )
}

function Verdict({ campaignId, verdict, suggested }: { campaignId: string; verdict: string; suggested?: string }) {
  const [saved, setSaved] = useState(verdict)
  const [text, setText] = useState(verdict)
  const [note, setNote] = useState<{ ok: boolean; text: string }>()
  const changed = text.trim() !== saved
  useUnsaved('the verdict', changed)
  const save = async () => {
    const result = await window.rwbm.setVerdict(campaignId, text)
    if (result.ok) {
      setSaved(text.trim())
      setText(text.trim())
    }
    setNote(result.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: result.message })
  }
  return (
    <>
      <label className="field">
        <span>Your verdict, in one line (optional)</span>
        <input value={text} maxLength={VERDICT_MAX} onChange={(e) => setText(e.target.value)} placeholder={suggested} />
      </label>
      <div className="button-row">
        <button onClick={() => void save()} disabled={!changed}>
          Save Verdict
        </button>
        {suggested && text.trim() !== suggested && (
          <button className="secondary" onClick={() => setText(suggested)}>
            Use “{suggested}”
          </button>
        )}
      </div>
      <p className="muted">
        {suggested
          ? 'The suggestion weighs your objective against the enemy’s goals, so it gives the enemy’s half away. '
          : 'With no objective, or no enemy goal with a target, the app has nothing to weigh and suggests none. '}
        Players do not see the verdict. Reopening the campaign drops it.
      </p>
      {note && !changed && <p className={note.ok ? 'ok' : 'issues error'}>{note.ok ? '✓' : '✗'} {note.text}</p>}
      {note && changed && !note.ok && <p className="issues error">✗ {note.text}</p>}
    </>
  )
}

const CHAPTERS: Record<ChapterView, { heading: string; about: string; none: string }> = {
  blufor: {
    heading: 'The final chapter',
    about: 'The last entry of the Unit Journal, written from the players’ side only: what they never found out stays open.',
    none: 'The final chapter is not written yet.'
  },
  gm: {
    heading: 'How it really went',
    about: 'Your own account of the end, written from the truth and kept in the Campaign Record. Only you see it, in Dev mode.',
    none: 'It is not written yet.'
  }
}

// One view's final chapter. The game master may have it written, write it by hand or correct it; the players read theirs.
function Chapter({ campaignId, view, entry, played, gm, writing, setWriting, onChanged }: { campaignId: string; view: ChapterView; entry?: StoryEntry; played: boolean; gm: boolean; writing: boolean; setWriting: (on: boolean) => void; onChanged: () => Promise<void> }) {
  const [draft, setDraft] = useState<{ title: string; text: string }>()
  const [mine, setMine] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string }>()
  const words = CHAPTERS[view]
  useUnsaved(words.heading.toLowerCase(), draft !== undefined && (draft.title.trim() !== '' || draft.text.trim() !== ''))

  const write = async () => {
    setNote(undefined)
    setMine(true)
    setWriting(true)
    try {
      const result = await window.rwbm.writeEnding(campaignId, entry ? view : undefined)
      setNote({ ok: result.ok, text: result.message })
    } finally {
      setWriting(false)
      setMine(false)
    }
    // Read again by this screen, with everything else that shows it.
    campaignChanged()
  }
  const keep = async () => {
    if (!draft) return
    const result = await window.rwbm.keepChapter(campaignId, view, draft)
    if (!result.ok) return setNote({ ok: false, text: result.message })
    setDraft(undefined)
    setNote({ ok: true, text: 'Saved.' })
    await onChanged()
  }

  return (
    <section className="panel">
      <h1>{words.heading}</h1>
      {gm && <p className="muted">{words.about}</p>}
      {entry && <Entry key={`${entry.id} ${entry.createdAt}`} campaignId={campaignId} entry={entry} onSaved={gm ? onChanged : undefined} />}
      {!entry && !draft && <p className={gm ? undefined : 'muted'}>{words.none}</p>}
      {gm && draft && (
        <article className="journal-entry">
          <label className="field">
            <span>Heading</span>
            <input value={draft.title} maxLength={LIMITS.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </label>
          <label className="field">
            <span>Entry</span>
            <textarea rows={12} value={draft.text} maxLength={LIMITS.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
          </label>
          <div className="button-row">
            <button onClick={() => void keep()} disabled={draft.title.trim() === '' || draft.text.trim() === ''}>
              Save Entry
            </button>
            <button className="secondary" onClick={() => setDraft(undefined)}>
              Cancel
            </button>
          </div>
        </article>
      )}
      {gm && !draft && (
        <>
          <div className="button-row">
            {played && (
              <button className={entry ? 'secondary' : undefined} disabled={writing} onClick={() => void write()}>
                {entry ? 'Write It Again' : view === 'gm' ? 'Write Your Account' : 'Write the Final Chapter'}
              </button>
            )}
            {!entry && (
              <button className="secondary" disabled={writing} onClick={() => setDraft({ title: '', text: '' })}>
                Write It Yourself
              </button>
            )}
          </div>
          {played && <p className="muted">{entry ? 'Writing it again is billed to your API key and replaces it, with any changes made by hand.' : 'The AI writes whichever account of the end is still missing, the players’ and yours. It is billed to your API key.'}</p>}
        </>
      )}
      {mine && (
        <p>
          <Busy>It is being written, which can take a minute…</Busy>
        </p>
      )}
      {note && <p className={note.ok ? 'ok' : 'issues error'}>{note.ok ? '✓' : '✗'} {note.text}</p>}
    </section>
  )
}

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <tr>
    <th scope="row">{label}</th>
    <td>{children}</td>
  </tr>
)

function PlayersHalf({ outcome: o }: { outcome: PlayersOutcome }) {
  const brought = o.fallen.filter((f) => f.home).map((f) => f.name)
  const out = o.fallen.filter((f) => !f.home).map((f) => f.name)
  return (
    <section className="panel">
      <h1>{o.objective ? (o.objective.met ? 'Objective met' : 'Objective not met') : 'End of tour'}</h1>
      {o.objective && <p style={{ whiteSpace: 'pre-wrap' }}>{o.objective.words}</p>}
      <table>
        <tbody>
          <Line label="Missions run">{o.missions}</Line>
          <Line label="Tasks done">{o.tasks.given > 0 ? `${o.tasks.done} of ${o.tasks.given}` : 'none were given'}</Line>
          <Line label="Days in the field">{o.days}</Line>
          <Line label="Nights out">{o.nights}</Line>
          <Line label="Enemy killed">{o.enemyKilled}</Line>
          <Line label="Prisoners brought in">{o.prisoners}</Line>
          <Line label="Civilians killed">{o.civiliansKilled}</Line>
          <Line label="Times wounded">{o.wounded}</Line>
          <Line label="Times killed">{o.killed}</Line>
          {o.missing.length > 0 && <Line label="Missing">{o.missing.join(', ')}</Line>}
          {brought.length > 0 && <Line label="Left in the field, brought home since">{brought.join(', ')}</Line>}
          {out.length > 0 && <Line label="Still in the field">{out.join(', ')}</Line>}
        </tbody>
      </table>
      <p className="muted">Counted from the after action reports, the debriefs and the unit&apos;s own records. A result corrected later changes it.</p>
    </section>
  )
}

const STOOD_WORDS = { standing: 'Standing', withdrawn: 'Withdrawn', destroyed: 'Destroyed' } as const

function EnemyHalf({ enemy }: { enemy: EnemyOutcome }) {
  return (
    <section className="panel">
      <h1>The enemy&apos;s side</h1>
      <p className="muted">Only you see this, in Dev mode.</p>
      <h2>Its goals</h2>
      {enemy.goals.length === 0 ? (
        <p className="muted">The enemy was given no goals. They are written on the Aggressor screen, while a campaign runs.</p>
      ) : (
        <table>
          <tbody>
            {enemy.goals.map((g, i) => (
              <tr key={i}>
                <td>
                  {g.goal}
                  {g.by && <span className="muted"> · by {formatGameTime(g.by)}</span>}
                </td>
                <td>
                  {g.counting ? `${g.counting}: ` : ''}
                  {g.soFar}
                  {g.target !== null ? ` of ${g.target}` : ''}
                </td>
                <td>{g.reached === undefined ? <span className="muted">No target set</span> : g.reached ? <strong>Reached</strong> : 'Not reached'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>Where it stood on the last day</h2>
      <p>
        {enemy.counts.standing} standing, {enemy.counts.withdrawn} withdrawn, {enemy.counts.destroyed} destroyed.
      </p>
      {enemy.places.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Kind</th>
              <th>How it stood</th>
              <th>Strength</th>
              <th>Where</th>
            </tr>
          </thead>
          <tbody>
            {enemy.places.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.kind}</td>
                <td>
                  {STOOD_WORDS[p.stood]}
                  {p.damaged ? ', damaged' : ''}
                </td>
                <td>{p.strength}</td>
                <td>{[p.grid, p.map ? mapLabel(p.map) : ''].filter(Boolean).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
