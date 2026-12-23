import { useEffect, useState } from 'react'
import { getAggressor } from '../../shared/aggressors'
import { MODE_LABEL } from '../../shared/access'
import { deleteConfirmed, isCampaignId, type CampaignSummary, type UnreadableSave } from '../../shared/campaign'
import { mapLabel } from '../../shared/maps'
import { getProfile } from '../../shared/profiles'
import { logoFor, MAIN_LOGO } from '../logos'
import type { Mode } from '../navigation'
import { RestoreSnapshot } from './RestoreSnapshot'
import { SelectableBody } from '../SelectableBody'

// Wireframe W1: the first screen. Pick a saved campaign or start the Campaign Creation Wizard.

const formatDate = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function CampaignSelection({
  onOpen,
  onNew,
  onNewSingle,
  onRoster,
  onPage
}: {
  onOpen: (campaign: CampaignSummary, mode: Mode) => void
  onNew: () => void
  onNewSingle: () => void
  onRoster: () => void
  // One of the app's own screens: the AI connection, the terrain data, what RW_2 can be told.
  onPage: (page: 'settings' | 'maps' | 'registry' | 'site') => void
}) {
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>()
  const [unreadable, setUnreadable] = useState<UnreadableSave[]>([])
  const [selectedId, setSelectedId] = useState<string>()
  const [mode, setMode] = useState<Mode>('dev')
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  // The ID of the campaign whose delete confirmation is showing, and the name typed into it.
  const [deletingId, setDeletingId] = useState<string>()
  const [typedName, setTypedName] = useState('')

  // The ID of the campaign whose snapshots are showing.
  const [restoringId, setRestoringId] = useState<string>()

  // Shown once the campaign turns out to have a password for the mode chosen.
  const [asking, setAsking] = useState(false)
  const [password, setPassword] = useState('')
  const [note, setNote] = useState<string>()

  const forgetPassword = () => {
    setAsking(false)
    setPassword('')
    setMessage(undefined)
  }

  const refresh = async (selectId?: string) => {
    const list = await window.rwbm.listCampaigns()
    setCampaigns(list)
    void window.rwbm.unreadableCampaigns().then(setUnreadable)
    setSelectedId(list.find((c) => c.id === selectId)?.id ?? list[0]?.id)
  }

  useEffect(() => {
    void refresh()
  }, [])

  const select = (id: string) => {
    setSelectedId(id)
    setDeletingId(undefined)
    setRestoringId(undefined)
    setTypedName('')
    forgetPassword()
  }

  const saveCopy = async (id: string) => {
    setBusy(true)
    const result = await window.rwbm.exportCampaign(id)
    setBusy(false)
    if (result.canceled) return
    setNote(result.ok ? result.message : undefined)
    setMessage(result.ok ? undefined : result.message)
  }

  const importCampaign = async () => {
    setBusy(true)
    const result = await window.rwbm.importCampaign()
    setBusy(false)
    if (result.canceled) return
    setNote(result.ok ? result.message : undefined)
    setMessage(result.ok ? undefined : result.message)
    if (result.ok) {
      forgetPassword()
      await refresh(result.campaignId)
    }
  }

  const restored = async (id: string, message: string) => {
    setRestoringId(undefined)
    forgetPassword()
    setNote(message)
    await refresh(id)
  }
  const snapshotsOf = (id: string, name: string) =>
    restoringId === id && <RestoreSnapshot id={id} name={name} onRestored={(result) => void restored(id, result.message)} onClose={() => setRestoringId(undefined)} />

  const confirmDelete = async (campaign: CampaignSummary) => {
    setBusy(true)
    const result = await window.rwbm.deleteCampaign(campaign.id, typedName)
    setBusy(false)
    if (!result.ok) {
      setMessage(result.message)
      return
    }
    setMessage(undefined)
    setDeletingId(undefined)
    setTypedName('')
    await refresh()
  }

  const open = async (id: string) => {
    setBusy(true)
    setNote(undefined)
    // A single mission has no Player mode: it opens whole, with the enemy's placements kept behind a button.
    const openMode: Mode = campaigns?.find((c) => c.id === id)?.kind === 'single' ? 'dev' : mode
    const entered = await window.rwbm.enterCampaign(id, openMode, password)
    if (!entered.ok) {
      setBusy(false)
      setSelectedId(id)
      setAsking(entered.needsPassword === true)
      setPassword('')
      setMessage(entered.message)
      return
    }
    const result = await window.rwbm.openCampaign(id)
    setBusy(false)
    if (result.ok) onOpen(result.campaign, openMode)
    else setMessage(result.message)
  }

  const selected = campaigns?.find((c) => c.id === selectedId)
  const single = selected?.kind === 'single'
  // Button labels are in title case.
  const What = single ? 'Mission' : 'Campaign'
  const saved = (campaigns ?? []).filter((c) => c.kind !== 'single')
  const singles = (campaigns ?? []).filter((c) => c.kind === 'single')

  const rows = (list: CampaignSummary[], last: 'cycle' | 'map') =>
    list.map((c) => (
      <tr key={c.id} className={c.id === selectedId ? 'selected' : undefined} onClick={() => select(c.id)} onDoubleClick={() => void open(c.id)}>
        <td>
          <span className="with-emblem">
            <img className="emblem-sm" src={logoFor(getProfile(c.profileId).emblem).emblem} alt="" />
            {c.name}
            {c.ended && <span className="tag">Ended</span>}
          </span>
        </td>
        <td>{getProfile(c.profileId).label}</td>
        <td>
          <span className="with-emblem">
            <img className="emblem-sm" src={logoFor(getAggressor(c.aggressorId).emblem).emblem} alt="" />
            {getAggressor(c.aggressorId).label}
          </span>
        </td>
        <td>{last === 'cycle' ? c.cycle : c.maps.map(mapLabel).join(', ')}</td>
        <td>{formatDate(c.lastOpenedAt)}</td>
      </tr>
    ))

  return (
    <div className="start">
      <header className="start-title start-hero">
        <img src={MAIN_LOGO.full} alt={MAIN_LOGO.alt} />
        <div>
          <h1>Backend Manager</h1>
          <p className="muted">Select a saved campaign, start a new one, or generate a single mission.</p>
        </div>
      </header>

      <div className="columns start-columns">
        <section className="panel">
          <h1>Saved campaigns</h1>
          {campaigns === undefined ? (
            <p className="muted">Loading…</p>
          ) : saved.length === 0 ? (
            <p className="muted">No campaigns yet. Start one with New Campaign.</p>
          ) : (
            <table className="selectable">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>BLUFOR</th>
                  <th>Aggressor</th>
                  <th>Cycle</th>
                  <th>Last opened</th>
                </tr>
              </thead>
              <SelectableBody>{rows(saved, 'cycle')}</SelectableBody>
            </table>
          )}

          {singles.length > 0 && (
            <>
              <h1>Single missions</h1>
              <table className="selectable">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>BLUFOR</th>
                    <th>Aggressor</th>
                    <th>Map</th>
                    <th>Last opened</th>
                  </tr>
                </thead>
                <SelectableBody>{rows(singles, 'map')}</SelectableBody>
              </table>
            </>
          )}

          {unreadable.length > 0 && (
            <div className="result">
              <p className="warning-text">
                {unreadable.length === 1 ? 'A save file here cannot be opened, so it is not listed:' : `${unreadable.length} save files here cannot be opened, so they are not listed:`}
              </p>
              <ul>
                {unreadable.map((u) => (
                  <li key={u.file}>
                    <code>{u.file}</code>
                    <br />
                    {u.reason}
                    {isCampaignId(u.id) && restoringId !== u.id && (
                      <>
                        {' '}
                        <button className="link" onClick={() => setRestoringId(u.id)} disabled={busy}>
                          Restore a Snapshot…
                        </button>
                      </>
                    )}
                    {snapshotsOf(u.id, u.id)}
                  </li>
                ))}
              </ul>
              <p className="muted">
                Nothing has been changed in {unreadable.length === 1 ? 'it' : 'them'}. The app keeps snapshots of each campaign from before its last missions: if the file is
                damaged, Restore a Snapshot puts one in its place.
              </p>
            </div>
          )}

          {selected && (
            <div className="result">
              <p>
                <strong>{selected.name}</strong> · {single ? 'Mission' : 'Campaign'} ID <code>{selected.id}</code>
                <br />
                AO: {selected.maps.length > 0 ? selected.maps.map(mapLabel).join(', ') : 'not set'}
                <br />
                <span className="muted">Created {formatDate(selected.createdAt)}</span>
              </p>
              {asking && (
                <label className="field">
                  {MODE_LABEL[single ? 'dev' : mode]} password
                  <input
                    type="password"
                    autoFocus
                    autoComplete="off"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && password !== '' && void open(selected.id)}
                  />
                </label>
              )}
              <div className="button-row">
                <button onClick={() => void open(selected.id)} disabled={busy || deletingId === selected.id || (asking && password === '')}>
                  Open {What}
                </button>
                <button className="secondary" onClick={() => void saveCopy(selected.id)} disabled={busy} title="Save a copy of this save file to send to someone else">
                  Save a Copy…
                </button>
                {restoringId !== selected.id && (
                  <button
                    className="secondary"
                    onClick={() => {
                      setDeletingId(undefined)
                      setRestoringId(selected.id)
                    }}
                    disabled={busy}
                    title="Put this save back as it was before one of its missions"
                  >
                    Restore a Snapshot…
                  </button>
                )}
                {deletingId !== selected.id && (
                  <button
                    className="danger"
                    onClick={() => {
                      setRestoringId(undefined)
                      setDeletingId(selected.id)
                    }}
                    disabled={busy}
                  >
                    Delete…
                  </button>
                )}
              </div>

              {snapshotsOf(selected.id, selected.name)}

              {deletingId === selected.id && (
                <div className="confirm-delete">
                  <p>
                    Delete <strong>{selected.name}</strong>? Its save file goes to the Windows Recycle Bin, where it can be
                    restored. Type its name to confirm.
                  </p>
                  <input
                    autoFocus
                    value={typedName}
                    onChange={(e) => setTypedName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && deleteConfirmed(selected.name, typedName) && void confirmDelete(selected)}
                    placeholder={selected.name}
                  />
                  <div className="button-row">
                    <button className="danger" onClick={() => void confirmDelete(selected)} disabled={busy || !deleteConfirmed(selected.name, typedName)}>
                      Delete {What}
                    </button>
                    <button
                      className="secondary"
                      onClick={() => {
                        setDeletingId(undefined)
                        setTypedName('')
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="panel">
          <h1>Roster</h1>
          <p>Your group&apos;s teams and players, entered once and used by every campaign and single mission.</p>
          <button className="secondary" onClick={onRoster}>
            Roster ▶
          </button>

          <h1>New campaign</h1>
          <p>The Campaign Creation Wizard walks through the name, BLUFOR profile, Aggressor profile and AO.</p>
          <button onClick={onNew}>New Campaign ▶</button>

          <h1>Single mission</h1>
          <p>
            One mission and its order, with no campaign around it: choose who you are, who you fight, the map and the type of mission, and the app plans the
            mission and writes the order.
          </p>
          <button onClick={onNewSingle}>Single Mission Generator ▶</button>

          <h1>This computer</h1>
          <p>What every campaign and single mission here shares: the AI connection, the map data, what RW_2 can be told to do, and the players' web site and Discord.</p>
          <div className="button-row menu-buttons">
            <button className="secondary" onClick={() => onPage('settings')}>
              Settings ▶
            </button>
            <button className="secondary" onClick={() => onPage('maps')}>
              Map Library ▶
            </button>
            <button className="secondary" onClick={() => onPage('registry')}>
              Module Registry ▶
            </button>
            <button className="secondary" onClick={() => onPage('site')}>
              Player Access ▶
            </button>
          </div>

          <h1>Import a campaign</h1>
          <p>
            Bring in a campaign save someone sent you (made with Save a Copy). It comes with its world, missions, history and
            passwords. The AI key and the map library stay on each computer.
          </p>
          <button className="secondary" onClick={() => void importCampaign()} disabled={busy}>
            Import Campaign…
          </button>
        </section>
      </div>

      <footer className="start-footer">
        <label>
          Open as{' '}
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as Mode)
              forgetPassword()
            }}
          >
            <option value="dev">Dev mode (sees everything)</option>
            <option value="player">Player mode (BLUFOR picture only)</option>
          </select>
        </label>
        {message && <span className="issues error">✗ {message}</span>}
        {note && !message && <span className="ok">✓ {note}</span>}
      </footer>
    </div>
  )
}
