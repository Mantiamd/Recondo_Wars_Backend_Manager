import { useEffect, useState } from 'react'
import { MAX_CAMPAIGN_NAME, type CampaignSummary } from '../../shared/campaign'
import { getProfile, PROFILES, type ProfileId } from '../../shared/profiles'
import type { Mode } from '../navigation'

// Wireframe W1: the first screen. Pick a saved campaign or start a new one. The full eight-stage setup wizard comes
// later; for now a new campaign needs only a name and its profile (the BLUFOR mode).

const formatDate = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function CampaignSelection({ onOpen }: { onOpen: (campaign: CampaignSummary, mode: Mode) => void }) {
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>()
  const [selectedId, setSelectedId] = useState<string>()
  const [mode, setMode] = useState<Mode>('dev')
  const [name, setName] = useState('')
  const [profileId, setProfileId] = useState<ProfileId>('sog')
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.rwbm.listCampaigns().then((list) => {
      setCampaigns(list)
      setSelectedId(list[0]?.id)
    })
  }, [])

  const open = async (id: string) => {
    setBusy(true)
    const result = await window.rwbm.openCampaign(id)
    setBusy(false)
    if (result.ok) onOpen(result.campaign, mode)
    else setMessage(result.message)
  }

  const create = async () => {
    setBusy(true)
    setMessage(undefined)
    const result = await window.rwbm.createCampaign(name, profileId)
    setBusy(false)
    if (result.ok) onOpen(result.campaign, mode)
    else setMessage(result.message)
  }

  const selected = campaigns?.find((c) => c.id === selectedId)

  return (
    <div className="start">
      <header className="start-title">
        <h1>Recondo Wars Backend Manager</h1>
        <p className="muted">Select a saved campaign or start a new one.</p>
      </header>

      <div className="columns">
        <section className="panel">
          <h1>Saved campaigns</h1>
          {campaigns === undefined ? (
            <p className="muted">Loading…</p>
          ) : campaigns.length === 0 ? (
            <p className="muted">No campaigns yet. Start one on the right.</p>
          ) : (
            <table className="selectable">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Profile</th>
                  <th>Cycle</th>
                  <th>Last opened</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => (
                  <tr
                    key={c.id}
                    className={c.id === selectedId ? 'selected' : undefined}
                    onClick={() => setSelectedId(c.id)}
                    onDoubleClick={() => void open(c.id)}
                  >
                    <td>{c.name}</td>
                    <td>{getProfile(c.profileId).label}</td>
                    <td>{c.cycle}</td>
                    <td>{formatDate(c.lastOpenedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {selected && (
            <div className="result">
              <p>
                Campaign ID <code>{selected.id}</code>
                <br />
                <span className="muted">Created {formatDate(selected.createdAt)}</span>
              </p>
              <button onClick={() => void open(selected.id)} disabled={busy}>
                Open campaign
              </button>
            </div>
          )}
        </section>

        <section className="panel">
          <h1>New campaign</h1>
          <label className="field">
            Name
            <input
              value={name}
              maxLength={MAX_CAMPAIGN_NAME}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Operation Prairie Fire"
            />
          </label>

          <fieldset className="profiles">
            <legend>Profile: who the players portray</legend>
            {PROFILES.map((p) => (
              <label key={p.id} className={p.id === profileId ? 'profile-card chosen' : 'profile-card'}>
                <input type="radio" name="profile" value={p.id} checked={p.id === profileId} onChange={() => setProfileId(p.id)} />
                <strong>{p.label}</strong>
                <span>{p.description}</span>
                <span className="muted">
                  {p.terms.teamPlural} · {p.terms.base} · {p.period.start.slice(0, 4)}–{p.period.end.slice(0, 4)}
                </span>
              </label>
            ))}
          </fieldset>

          <button onClick={() => void create()} disabled={busy || name.trim() === ''}>
            Start campaign
          </button>
        </section>
      </div>

      <footer className="start-footer">
        <label>
          Open as{' '}
          <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
            <option value="dev">Dev mode (sees everything)</option>
            <option value="player">Player mode (BLUFOR picture only)</option>
          </select>
        </label>
        {message && <span className="issues error">✗ {message}</span>}
      </footer>
    </div>
  )
}
