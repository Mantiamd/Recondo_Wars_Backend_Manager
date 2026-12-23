import { useEffect, useState } from 'react'
import type { TransferResult } from '../../shared/access'
import type { CampaignSnapshot, SnapshotWhy } from '../../shared/campaign'
import { formatGameTime } from '../../shared/mission'

// Restore a Snapshot, on the campaign list: the copies the app has kept of a campaign, and putting it back as it was in
// one of them. It works for a campaign whose own save file is damaged too.

const WHY: Record<SnapshotWhy, string> = {
  issue: 'Before the mission was sent to the game',
  debrief: 'Before the debrief',
  ron: 'Before a night in the field',
  upgrade: 'Before a newer version of the app brought it up to date',
  restore: 'Before another snapshot was restored',
  end: 'Before the campaign was ended'
}

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function RestoreSnapshot({ id, name, onRestored, onClose }: { id: string; name: string; onRestored: (result: TransferResult) => void; onClose: () => void }) {
  const [snapshots, setSnapshots] = useState<CampaignSnapshot[]>()
  const [chosen, setChosen] = useState<CampaignSnapshot>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()

  useEffect(() => {
    void window.rwbm.campaignSnapshots(id).then(setSnapshots)
  }, [id])

  const restore = async (snapshot: CampaignSnapshot) => {
    setBusy(true)
    setProblem(undefined)
    const result = await window.rwbm.restoreSnapshot(id, snapshot.name)
    setBusy(false)
    if (result.ok) onRestored(result)
    else setProblem(result.message)
  }

  return (
    <div className="confirm-delete">
      <p>
        <strong>Snapshots of {name}</strong>
      </p>
      {snapshots === undefined ? (
        <p className="muted">Loading…</p>
      ) : snapshots.length === 0 ? (
        <p className="muted">There are none yet. The app makes one each time a mission is sent to the game, debriefed or held overnight.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Snapshot</th>
              <th>Cycle</th>
              <th>Game time</th>
              <th>Last changed</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {snapshots.map((s) => (
              <tr key={s.name}>
                <td>{WHY[s.why]}</td>
                <td>{s.cycle}</td>
                <td>{formatGameTime(s.gameTime)}</td>
                <td>{when(s.at)}</td>
                <td>
                  {chosen?.name === s.name ? (
                    <strong>✓ Chosen</strong>
                  ) : (
                    <button className="link" onClick={() => setChosen(s)} disabled={busy}>
                      Choose
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {chosen && (
        <p>
          Take <strong>{name}</strong> back to cycle {chosen.cycle}, as it was on {when(chosen.at)}? Everything done since is undone, what players sent in
          included, and if it is on the players&apos; site the next Publish shows it as it was. It is kept as it stands now as a snapshot, so you can undo this.
          Its passwords stay as they are.
        </p>
      )}
      {problem && <p className="issues error">✗ {problem}</p>}
      <div className="button-row">
        {chosen && (
          <button className="danger" onClick={() => void restore(chosen)} disabled={busy}>
            {busy ? 'Restoring…' : 'Restore This Snapshot'}
          </button>
        )}
        <button className="secondary" onClick={onClose} disabled={busy}>
          {chosen ? 'Cancel' : 'Close'}
        </button>
      </div>
    </div>
  )
}
