import { useState } from 'react'
import { AGGRESSORS, getAggressor, type AggressorId } from '../../shared/aggressors'
import { assetsFor } from '../../shared/assets'
import { startingCampaignAssets, type CampaignAssets } from '../../shared/assets/campaign'
import { cleanCampaignName, MAX_CAMPAIGN_NAME, type CampaignSummary } from '../../shared/campaign'
import { isWorldName, mapLabel, MAPS, MAX_CAMPAIGN_MAPS } from '../../shared/maps'
import { getProfile, PROFILES, type ProfileId } from '../../shared/profiles'
import { AssetEditor, badClassnames } from '../AssetEditor'
import { logoFor } from '../logos'
import { Matchup } from '../Matchup'
import type { Mode } from '../navigation'

// Wireframe W2, first version: the Campaign Creation Wizard. It collects the campaign name, the BLUFOR profile,
// the Aggressor profile, the enemy's assets and the AO's maps. The AO will get more detail later; the remaining stages of
// the full design (objectives, forces, AI command, simulation rules) are added as they are built.

const STEPS = ['Name', 'BLUFOR profile', 'Aggressor profile', 'Enemy assets', 'Area of operations', 'Review'] as const

export function CampaignWizard({
  onCreated,
  onCancel
}: {
  onCreated: (campaign: CampaignSummary, mode: Mode) => void
  onCancel: () => void
}) {
  const [step, setStep] = useState(0)
  const [name, setName] = useState('')
  const [profileId, setProfileId] = useState<ProfileId>('sog')
  const [aggressorId, setAggressorId] = useState<AggressorId>('nva')
  const [assets, setAssets] = useState<CampaignAssets>(() => startingCampaignAssets('nva'))
  const [maps, setMaps] = useState<string[]>(() => [...getProfile('sog').maps])
  // Once the user picks maps themselves, changing the BLUFOR profile no longer replaces their choice.
  const [mapsTouched, setMapsTouched] = useState(false)
  const [customMap, setCustomMap] = useState('')
  const [mode, setMode] = useState<Mode>('dev')
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  const valid = [
    cleanCampaignName(name) !== undefined,
    true,
    true,
    badClassnames(assets).length === 0,
    maps.length >= 1 && maps.length <= MAX_CAMPAIGN_MAPS,
    true
  ]
  const allValid = valid.every(Boolean)
  const profile = getProfile(profileId)

  const chooseProfile = (id: ProfileId) => {
    setProfileId(id)
    if (!mapsTouched) setMaps([...getProfile(id).maps])
  }

  // A different enemy means different assets, so anything edited for the previous one is dropped.
  const chooseAggressor = (id: AggressorId) => {
    if (id !== aggressorId) setAssets(startingCampaignAssets(id))
    setAggressorId(id)
  }

  const toggleMap = (worldName: string) => {
    setMapsTouched(true)
    setMaps((current) =>
      current.some((m) => m.toLowerCase() === worldName.toLowerCase())
        ? current.filter((m) => m.toLowerCase() !== worldName.toLowerCase())
        : [...current, worldName]
    )
  }

  const addCustomMap = () => {
    const worldName = customMap.trim()
    if (!isWorldName(worldName)) {
      setMessage('A world name uses only letters, digits and underscores, e.g. rtbf_tien_giang.')
      return
    }
    setMessage(undefined)
    if (!maps.some((m) => m.toLowerCase() === worldName.toLowerCase())) {
      setMapsTouched(true)
      setMaps([...maps, worldName])
    }
    setCustomMap('')
  }

  const create = async () => {
    setBusy(true)
    setMessage(undefined)
    const result = await window.rwbm.createCampaign({ name, profileId, aggressorId, maps, assets })
    // A new campaign has no passwords yet; this tells the app which mode it is open in.
    if (result.ok) await window.rwbm.enterCampaign(result.campaign.id, mode)
    setBusy(false)
    if (result.ok) onCreated(result.campaign, mode)
    else setMessage(result.message)
  }

  const customMaps = maps.filter((m) => !MAPS.some((known) => known.worldName.toLowerCase() === m.toLowerCase()))

  return (
    <div className="start">
      <header className="start-title">
        <h1>Campaign Creation Wizard</h1>
        <p className="muted">
          Step {step + 1} of {STEPS.length}: {STEPS[step]}
        </p>
      </header>

      <div className="wizard">
        <nav className="panel wizard-steps" aria-label="Wizard steps">
          {STEPS.map((label, i) => (
            <button
              key={label}
              className={i === step ? 'nav active' : 'nav'}
              // Steps can be revisited freely, but not skipped past one that isn't complete yet.
              disabled={i > step && !valid.slice(0, i).every(Boolean)}
              onClick={() => setStep(i)}
            >
              {i < step && valid[i] ? '✓ ' : `${i + 1}. `}
              {label}
            </button>
          ))}
        </nav>

        <section className="panel wizard-body">
          {step === 0 && (
            <>
              <h1>Campaign name</h1>
              <label className="field">
                Name
                <input
                  autoFocus
                  value={name}
                  maxLength={MAX_CAMPAIGN_NAME}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Operation Prairie Fire"
                />
              </label>
              <p className="muted">The campaign ID used in the mission's RW Core module is made from this name.</p>
            </>
          )}

          {step === 1 && (
            <fieldset className="profiles">
              <legend>BLUFOR profile: who the players portray</legend>
              {PROFILES.map((p) => (
                <label key={p.id} className={p.id === profileId ? 'profile-card has-emblem chosen' : 'profile-card has-emblem'}>
                  <input type="radio" name="profile" checked={p.id === profileId} onChange={() => chooseProfile(p.id)} />
                  <img className="emblem-card" src={logoFor(p.emblem).emblem} alt="" />
                  <strong>{p.label}</strong>
                  <span>{p.description}</span>
                  <span className="muted">
                    {p.terms.teamPlural} · {p.terms.base} · {p.period.start.slice(0, 4)}–{p.period.end.slice(0, 4)}
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          {step === 2 && (
            <fieldset className="profiles">
              <legend>Aggressor profile: who the players fight</legend>
              {AGGRESSORS.map((a) => (
                <label key={a.id} className={a.id === aggressorId ? 'profile-card has-emblem chosen' : 'profile-card has-emblem'}>
                  <input type="radio" name="aggressor" checked={a.id === aggressorId} onChange={() => chooseAggressor(a.id)} />
                  <img className="emblem-card" src={logoFor(a.emblem).emblem} alt="" />
                  <strong>{a.label}</strong>
                  <span>{a.description}</span>
                  <span className="muted">Forces: {a.forces.join(', ')}</span>
                </label>
              ))}
            </fieldset>
          )}

          {step === 3 && (
            <>
              <h1>Enemy assets</h1>
              <p className="muted">
                What {getAggressor(aggressorId).label} field in this campaign: the classnames missions are built from and the RW_2 systems the enemy uses.
                The lists start from the app&apos;s faction files. You can change them here or later on the Enemy Assets screen.
              </p>
              <AssetEditor assets={assets} onChange={setAssets} />
            </>
          )}

          {step === 4 && (
            <>
              <fieldset className="profiles">
                <legend>Area of operations: maps to involve</legend>
                {MAPS.map((m) => {
                  const chosen = maps.some((c) => c.toLowerCase() === m.worldName.toLowerCase())
                  return (
                    <label key={m.worldName} className={chosen ? 'profile-card chosen' : 'profile-card'}>
                      <input type="checkbox" checked={chosen} onChange={() => toggleMap(m.worldName)} />
                      <strong>
                        {m.label}
                        {profile.maps.includes(m.worldName) ? ` · suggested for ${profile.label}` : ''}
                      </strong>
                      <span>{m.description}</span>
                      <span className="muted">
                        <code>{m.worldName}</code>
                        {m.verified ? '' : ' · world name not yet confirmed in-game'}
                      </span>
                    </label>
                  )
                })}
                {customMaps.map((m) => (
                  <label key={m} className="profile-card chosen">
                    <input type="checkbox" checked onChange={() => toggleMap(m)} />
                    <strong>{m}</strong>
                    <span>Added by world name.</span>
                    <span />
                  </label>
                ))}
              </fieldset>
              <div className="inline-add">
                <input
                  value={customMap}
                  onChange={(e) => setCustomMap(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addCustomMap()}
                  placeholder="Other map's world name"
                />
                <button onClick={addCustomMap} disabled={customMap.trim() === ''}>
                  Add map
                </button>
              </div>
              <p className="muted">
                Choose 1 to {MAX_CAMPAIGN_MAPS}. The world name must match Arma's <code>worldName</code> for that terrain.
              </p>
            </>
          )}

          {step === 5 && (
            <>
              <h1>Review</h1>
              <Matchup blufor={profile.emblem} aggressor={getAggressor(aggressorId).emblem} />
              <table>
                <tbody>
                  <tr>
                    <th>Name</th>
                    <td>{cleanCampaignName(name)}</td>
                  </tr>
                  <tr>
                    <th>BLUFOR</th>
                    <td>
                      {profile.label} ({profile.terms.teamPlural})
                    </td>
                  </tr>
                  <tr>
                    <th>Aggressor</th>
                    <td>{getAggressor(aggressorId).label}</td>
                  </tr>
                  <tr>
                    <th>Enemy assets</th>
                    <td>
                      {assets.map((f) => {
                        const source = assetsFor(f.faction)
                        const variant = source?.tiers.find((t) => t.id === f.variant)
                        const count = new Set([...Object.values(f.roles), ...f.tiers.flatMap((t) => Object.values(t.roles))].flat()).size
                        return (
                          <div key={f.faction}>
                            {variant?.label ?? source?.label}: {count} classnames, {f.unusedSystems.length} systems switched off
                          </div>
                        )
                      })}
                    </td>
                  </tr>
                  <tr>
                    <th>AO</th>
                    <td>{maps.map(mapLabel).join(', ')}</td>
                  </tr>
                </tbody>
              </table>
              <label className="field">
                Open as
                <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                  <option value="dev">Dev mode (sees everything)</option>
                  <option value="player">Player mode (BLUFOR picture only)</option>
                </select>
              </label>
            </>
          )}
        </section>
      </div>

      <footer className="start-footer">
        <button className="secondary" onClick={onCancel}>
          Cancel
        </button>
        <span className="spacer" />
        {message && <span className="issues error">✗ {message}</span>}
        <button className="secondary" onClick={() => setStep(step - 1)} disabled={step === 0}>
          ◀ Back
        </button>
        {step < STEPS.length - 1 ? (
          <button onClick={() => setStep(step + 1)} disabled={!valid[step]}>
            Next ▶
          </button>
        ) : (
          <button onClick={() => void create()} disabled={busy || !allValid}>
            Create campaign
          </button>
        )}
      </footer>
    </div>
  )
}
