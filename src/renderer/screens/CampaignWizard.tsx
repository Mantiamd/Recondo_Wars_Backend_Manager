import { useEffect, useState } from 'react'
import { AGGRESSORS, getAggressor, type AggressorId } from '../../shared/aggressors'
import { assetsFor } from '../../shared/assets'
import { startingCampaignAssets, type CampaignAssets } from '../../shared/assets/campaign'
import { cleanCampaignName, MAX_CAMPAIGN_NAME, type CampaignSummary } from '../../shared/campaign'
import { getGuidance } from '../../shared/guidance'
import { isWorldName, mapLabel, MAPS, MAX_CAMPAIGN_MAPS } from '../../shared/maps'
import { MAP_SETS, type MapSet } from '../../shared/mapSets'
import { formatGameTime, isGameTime, MAX_GUIDANCE, startingGameTime } from '../../shared/mission'
import { membersFrom, setUpSingle, singleKind, singleKinds, singleSetupProblem, singleTypes, type SingleSetup } from '../../shared/single'
import { kindWords, targetKind as kindOfId } from '../../shared/recipes'
import type { RosterView } from '../../shared/roster'
import { getProfile, PROFILES, type ProfileId } from '../../shared/profiles'
import { AssetEditor, badClassnames } from '../AssetEditor'
import { logoFor } from '../logos'
import { Matchup } from '../Matchup'
import { HomeBaseStep, keepPastedBases, type PastedBases } from '../HomeBases'
import type { Mode } from '../navigation'
import { fieldedAt, ruleContext } from '../../shared/rules'

// Wireframe W2, first version: the Campaign Creation Wizard. It collects the campaign name, the BLUFOR profile,
// the Aggressor profile, the enemy's assets and the AO's maps. The AO will get more detail later; the remaining stages of
// the full design (objectives, forces, AI command, simulation rules) are added as they are built.

//
// With `single` it is the Single Mission Generator's wizard (shared/single.ts): the same steps with one map in
// place of the AO, and one more step for the mission itself: its type, the team and when it is set.

const CAMPAIGN_STEPS = ['Name', 'BLUFOR profile', 'Aggressor profile', 'Enemy assets', 'Area of operations', 'Home bases', 'Review'] as const
const SINGLE_STEPS = ['Name', 'BLUFOR profile', 'Aggressor profile', 'Enemy assets', 'Map', 'Home bases', 'Mission', 'Review'] as const

export function CampaignWizard({
  single = false,
  onCreated,
  onCancel
}: {
  single?: boolean
  onCreated: (campaign: CampaignSummary, mode: Mode) => void
  onCancel: () => void
}) {
  const STEPS: readonly string[] = single ? SINGLE_STEPS : CAMPAIGN_STEPS
  const what = single ? 'mission' : 'campaign'
  const [step, setStep] = useState(0)
  const [name, setName] = useState('')
  const [profileId, setProfileId] = useState<ProfileId>('sog')
  const [aggressorId, setAggressorId] = useState<AggressorId>('nva')
  const [assets, setAssets] = useState<CampaignAssets>(() => startingCampaignAssets('nva'))
  const [maps, setMaps] = useState<string[]>(() => (single ? getProfile('sog').maps.slice(0, 1) : [...getProfile('sog').maps]))
  // The single mission's own step.
  const [missionType, setMissionType] = useState('')
  const [chosenKind, setChosenKind] = useState('')
  const [notes, setNotes] = useState('')
  const [team, setTeam] = useState('')
  const [membersText, setMembersText] = useState('')
  // Who goes, from the roster: member ids.
  const [rosterMembers, setRosterMembers] = useState<string[]>([])
  const [roster, setRoster] = useState<RosterView>()
  useEffect(() => {
    if (single) void window.rwbm.roster().then(setRoster)
  }, [single])
  const [gameTime, setGameTime] = useState(() => startingGameTime(getProfile('sog').period.start))
  const [timeTouched, setTimeTouched] = useState(false)
  // What the mission is about: one of its type's target kinds the enemy can be given (shared/single.ts).
  // A type the enemy can no longer be given (its assets changed) falls back to the planner's choice.
  // What the author's rules forbid at the mission's date and on its map is not offered (an SR-71 before 1968).
  const fielded = fieldedAt(assets, profileId, ruleContext(gameTime, maps))
  const typeNow = singleTypes(profileId, fielded).some((t) => t.id === missionType) ? missionType : ''
  const kinds = typeNow ? singleKinds(profileId, typeNow, fielded) : []
  const kind = typeNow ? singleKind(profileId, typeNow, chosenKind, fielded) : undefined
  const setup: SingleSetup = { missionType: typeNow, ...(kind ? { targetKind: kind } : {}), notes, team, members: membersFrom(membersText), rosterMembers }
  // Once the user picks maps themselves, changing the BLUFOR profile no longer replaces their choice.
  const [mapsTouched, setMapsTouched] = useState(false)
  const [customMap, setCustomMap] = useState('')
  // The players' bases, read from the base mission's export; kept once the campaign exists.
  const [bases, setBases] = useState<PastedBases>({})
  const [mode, setMode] = useState<Mode>('dev')
  // The campaign chain (docs/CAMPAIGN_CHAIN_PROPOSAL.md): on for a new campaign unless switched off here.
  const [chain, setChain] = useState(true)
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  const stepValid: Record<string, boolean> = {
    Name: cleanCampaignName(name) !== undefined,
    'Enemy assets': badClassnames(assets).length === 0,
    'Area of operations': maps.length >= 1 && maps.length <= MAX_CAMPAIGN_MAPS && isGameTime(gameTime),
    Map: maps.length === 1,
    Mission: singleSetupProblem(setup) === undefined && isGameTime(gameTime)
  }
  const valid = STEPS.map((label) => stepValid[label] ?? true)
  const allValid = valid.every(Boolean)
  const profile = getProfile(profileId)
  const at = STEPS[step]

  const chooseProfile = (id: ProfileId) => {
    setProfileId(id)
    if (!mapsTouched) setMaps(single ? getProfile(id).maps.slice(0, 1) : [...getProfile(id).maps])
    // The mission types and the period are the profile's own.
    setMissionType('')
    if (!timeTouched) setGameTime(startingGameTime(getProfile(id).period.start))
  }

  // A different enemy means different assets, so anything edited for the previous one is dropped.
  const chooseAggressor = (id: AggressorId) => {
    if (id !== aggressorId) setAssets(startingCampaignAssets(id))
    setAggressorId(id)
  }

  const toggleMap = (worldName: string) => {
    setMapsTouched(true)
    if (single) return setMaps([worldName])
    setMaps((current) =>
      current.some((m) => m.toLowerCase() === worldName.toLowerCase())
        ? current.filter((m) => m.toLowerCase() !== worldName.toLowerCase())
        : [...current, worldName]
    )
  }

  // A map set (mapSets.ts) is chosen whole: every one of its maps, or none.
  const hasAll = (set: MapSet) => set.tiles.every((t) => maps.some((m) => m.toLowerCase() === t.map.toLowerCase()))
  const toggleSet = (set: MapSet) => {
    setMapsTouched(true)
    const inSet = (m: string) => set.tiles.some((t) => t.map.toLowerCase() === m.toLowerCase())
    setMaps((current) => (hasAll(set) ? current.filter((m) => !inSet(m)) : [...current.filter((m) => !inSet(m)), ...set.tiles.map((t) => t.map)]))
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
      setMaps(single ? [worldName] : [...maps, worldName])
    }
    setCustomMap('')
  }

  const create = async () => {
    setBusy(true)
    setMessage(undefined)
    const result = await window.rwbm.createCampaign({ name, profileId, aggressorId, maps, assets, gameTime, ...(single ? { kind: 'single' as const } : {}) })
    if (!result.ok) {
      setBusy(false)
      return setMessage(result.message)
    }
    // A single mission has no Player mode. Its team and what was asked for are put into it before it opens.
    const openAs: Mode = single ? 'dev' : mode
    const filled = single ? await setUpSingle(window.rwbm, result.campaign, setup) : { ok: true as const }
    const basesProblem = await keepPastedBases(result.campaign.id, bases, result.campaign.maps)
    const chainSet = single ? undefined : await window.rwbm.setCampaignObjective(result.campaign.id, { on: chain })
    // A new campaign has no passwords yet; this tells the app which mode it is open in.
    await window.rwbm.enterCampaign(result.campaign.id, openAs)
    setBusy(false)
    if (!filled.ok) window.alert(`The mission was created, but not everything you entered could be saved: ${filled.message}`)
    if (chainSet && !chainSet.ok) window.alert(`The campaign was created, but the objective switch could not be saved: ${chainSet.message} Set it on the Campaign Plan screen.`)
    if (basesProblem) window.alert(`The ${what} was created, but its home bases could not be saved: ${basesProblem}`)
    onCreated(result.campaign, openAs)
  }

  const customMaps = maps.filter((m) => !MAPS.some((known) => known.worldName.toLowerCase() === m.toLowerCase()))

  return (
    <div className="start">
      <header className="start-title">
        <h1>{single ? 'Single Mission Generator' : 'Campaign Creation Wizard'}</h1>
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
          {at === 'Name' && (
            <>
              <h1>{single ? 'Mission name' : 'Campaign name'}</h1>
              <label className="field">
                Name
                <input
                  autoFocus
                  value={name}
                  maxLength={MAX_CAMPAIGN_NAME}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={single ? 'e.g. Road watch on Route 92' : 'e.g. Operation Prairie Fire'}
                />
              </label>
              <p className="muted">The campaign ID used in the mission's RW Core module is made from this name.</p>
              {single && (
                <p className="muted">
                  A single mission is one mission and its order with no campaign around it. It is saved, so you can open it again from the main menu.
                </p>
              )}
            </>
          )}

          {at === 'BLUFOR profile' && (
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

          {at === 'Aggressor profile' && (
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

          {at === 'Enemy assets' && (
            <>
              <h1>Enemy assets</h1>
              <p className="muted">
                What {getAggressor(aggressorId).label} field in this {what}: the classnames missions are built from and the RW_2 systems the enemy uses.
                The lists start from the app&apos;s faction files. You can change them here or later on the Enemy {single ? 'assets' : 'Assets'} screen.
              </p>
              <AssetEditor assets={assets} profileId={profileId} onChange={setAssets} />
            </>
          )}

          {(at === 'Area of operations' || at === 'Map') && (
            <>
              <fieldset className="profiles">
                <legend>{single ? 'Map: where the mission is played' : 'Area of operations: maps to involve'}</legend>
                {!single &&
                  MAP_SETS.map((set) => (
                    <label key={set.id} className={hasAll(set) ? 'profile-card chosen' : 'profile-card'}>
                      <input type="checkbox" checked={hasAll(set)} onChange={() => toggleSet(set)} />
                      <strong>{set.label}</strong>
                      <span>{set.description}</span>
                      <span className="muted">
                        {set.tiles.length} maps, one world: the enemy and its sites may lie on any of them, and the Operations Map can show them joined. Or tick
                        just some of them below.
                      </span>
                    </label>
                  ))}
                {MAPS.map((m) => {
                  const chosen = maps.some((c) => c.toLowerCase() === m.worldName.toLowerCase())
                  return (
                    <label key={m.worldName} className={chosen ? 'profile-card chosen' : 'profile-card'}>
                      <input type={single ? 'radio' : 'checkbox'} name="map" checked={chosen} onChange={() => toggleMap(m.worldName)} />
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
                    <input type={single ? 'radio' : 'checkbox'} name="map" checked onChange={() => toggleMap(m)} />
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
                  {single ? 'Use This Map' : 'Add Map'}
                </button>
              </div>
              <p className="muted">
                {single ? 'Choose one.' : `Choose 1 to ${MAX_CAMPAIGN_MAPS}.`} The world name must match Arma's <code>worldName</code> for that terrain.
                {single ? ' The mission is planned from map data: a map other than the official ones must first be imported in the Map Library, on the main menu.' : ''}
              </p>
              {!single && (
                <>
                  <label className="field">
                    Campaign start date and time
                    <input
                      type="datetime-local"
                      value={gameTime}
                      onChange={(e) => {
                        setTimeTouched(true)
                        setGameTime(e.target.value)
                      }}
                    />
                  </label>
                  <p className="muted">
                    {profile.label} served {profile.period.start.slice(0, 4)}–{profile.period.end.slice(0, 4)}, but any date may be chosen. The campaign&apos;s clock starts
                    here; orders, reports and the weather all count from it.
                  </p>
                </>
              )}
            </>
          )}

          {at === 'Home bases' && <HomeBaseStep maps={maps} pasted={bases} onChange={setBases} single={single} />}

          {at === 'Mission' && (
            <>
              <h1>The mission</h1>
              <label className="field">
                Type of mission
                <select value={typeNow} onChange={(e) => setMissionType(e.target.value)}>
                  <option value="">Planner&apos;s choice</option>
                  {singleTypes(profileId, fielded).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              {kinds.length > 1 && (
                <label className="field">
                  About
                  <select value={kind} onChange={(e) => setChosenKind(e.target.value)}>
                    {kinds.map((k) => (
                      <option key={k.kind} value={k.kind}>
                        {kindOfId(k.kind)?.label ?? k.kind}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="field">
                Anything else you want in it (optional)
                <textarea rows={3} maxLength={MAX_GUIDANCE} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. A quiet one in the hills in the north-west, with a river to cross." />
              </label>
              <p className="muted">The type and your notes go to the planner. The order names the type of mission, never your notes.</p>
              {roster && roster.members.some((m) => m.inGroup) && (
                <fieldset className="field">
                  <legend>Who goes, from the roster</legend>
                  {[...new Set(roster.members.filter((m) => m.inGroup).map((m) => m.team))].map((teamId) => (
                    <div key={teamId ?? 'none'}>
                      <strong>{roster.teams.find((t) => t.id === teamId)?.name ?? 'No team'}</strong>
                      {roster.members
                        .filter((m) => m.inGroup && m.team === teamId)
                        .map((m) => (
                          <label key={m.id} style={{ display: 'block' }}>
                            <input
                              type="checkbox"
                              checked={rosterMembers.includes(m.id)}
                              onChange={(e) => setRosterMembers(e.target.checked ? [...rosterMembers, m.id] : rosterMembers.filter((r) => r !== m.id))}
                            />{' '}
                            {m.name}
                          </label>
                        ))}
                    </div>
                  ))}
                </fieldset>
              )}
              {rosterMembers.length === 0 && (
                <label className="field">
                  {profile.terms.team} going out
                  <input value={team} maxLength={60} onChange={(e) => setTeam(e.target.value)} placeholder={`e.g. ${profile.terms.teamShort} Python`} />
                </label>
              )}
              <label className="field">
                {rosterMembers.length > 0 ? 'Anyone else, one name to a line (optional; they join the roster)' : 'Who goes, one name to a line (optional)'}
                <textarea rows={4} value={membersText} onChange={(e) => setMembersText(e.target.value)} placeholder={'e.g.\nSFC Miller\nSSG Ortiz'} />
              </label>
              <label className="field">
                Date and time of the mission
                <input
                  type="datetime-local"
                  value={gameTime}
                  onChange={(e) => {
                    setTimeTouched(true)
                    setGameTime(e.target.value)
                  }}
                />
              </label>
              <p className="muted">
                {profile.label} served {profile.period.start.slice(0, 4)}–{profile.period.end.slice(0, 4)}, but any date may be chosen. The game starts at this date and time, and the weather is forecast for it.
              </p>
            </>
          )}

          {at === 'Review' && (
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
                    <th>{single ? 'Map' : 'AO'}</th>
                    <td>{maps.map(mapLabel).join(', ')}</td>
                  </tr>
                  <tr>
                    <th>Home bases</th>
                    <td>
                      {Object.entries(bases)
                        .filter(([m]) => maps.includes(m))
                        .map(([m, b]) => `${mapLabel(m)}: ${b.bases.length}`)
                        .join(', ') || 'None yet'}
                    </td>
                  </tr>
                  {!single && (
                    <tr>
                      <th>Starts</th>
                      <td>{isGameTime(gameTime) ? formatGameTime(gameTime) : ''}</td>
                    </tr>
                  )}
                  {single && (
                    <>
                      <tr>
                        <th>Mission</th>
                        <td>
                          {getGuidance(profileId).missionTypes.find((t) => t.id === typeNow)?.label ?? 'Planner’s choice'}
                          {kindWords(kind) ? ` (${kindWords(kind)})` : ''}
                          {notes.trim() ? ` · ${notes.trim()}` : ''}
                        </td>
                      </tr>
                      <tr>
                        <th>Going out</th>
                        <td>
                          {rosterMembers.length > 0
                            ? [...rosterMembers.map((id) => roster?.members.find((m) => m.id === id)?.name ?? ''), ...setup.members].filter(Boolean).join(', ')
                            : `${team.trim()}${setup.members.length > 0 ? `: ${setup.members.join(', ')}` : ''}`}
                        </td>
                      </tr>
                      <tr>
                        <th>Set at</th>
                        <td>{isGameTime(gameTime) ? formatGameTime(gameTime) : ''}</td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
              {single && <p className="muted">Nothing is billed yet. The mission is generated on the next screen, when you press its button.</p>}
              {!single && (
                <label className="check-line" title="The game master proposes one enemy person or site with the campaign's background; the missions then find it, fix where it is and finish it. Change or switch it off later on the Campaign Plan screen.">
                  <input type="checkbox" checked={chain} onChange={(e) => setChain(e.target.checked)} /> The campaign works toward one objective (find, fix, finish)
                </label>
              )}
              <label className="field" hidden={single}>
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
            Create {what === 'mission' ? 'Mission' : 'Campaign'}
          </button>
        )}
      </footer>
    </div>
  )
}
