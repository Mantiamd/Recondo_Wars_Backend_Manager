import { useEffect, useMemo, useState } from 'react'
import { assetsFor } from '../../shared/assets'
import type { CampaignSummary } from '../../shared/campaign'
import { clearRadiusFor, COMPOSITIONS, GENERIC_COMPOSITION, usableBy, type Composition } from '../../shared/compositions'
import { getProfile } from '../../shared/profiles'
import { systemFor } from '../../shared/rw2/registry'
import { SelectableBody } from '../SelectableBody'

// Composition Library: every site the game master may put on the map, as the app holds it. Reference only: the
// files and their cards are kept in src/shared/compositions and are changed there. It shows the enemy's sites, so it
// is a Game Master screen.

const FACTION_LABELS: Record<string, string> = { any: 'Either enemy', civilian: 'Civilian', '80s': '1980s (not used)' }
const factionLabel = (faction: string): string => FACTION_LABELS[faction] ?? assetsFor(faction)?.label ?? faction
const systemLabel = (id: string): string => systemFor('instruction', id)?.label ?? id
const MOD_LABELS: Record<string, string> = { unsung: 'Unsung' }
const modLabel = (mod: string): string => MOD_LABELS[mod] ?? mod
const kindOf = (c: Composition): string => (c.id.split('/')[1] ?? '').replace(/_/g, ' ')

// What a composition may be: the systems its card names, and always a Generic Composition.
const usesOf = (c: Composition): string[] => [...c.fits.map(systemLabel), GENERIC_COMPOSITION.label]

const matches = (c: Composition, text: string): boolean =>
  text === '' || [c.id, c.name, c.description, c.follows ?? '', c.source, ...c.tags, ...usesOf(c), ...c.objects.map((o) => o[0])].some((part) => part.toLowerCase().includes(text))

// The composition from above, north up: one mark per object, the targets picked out, the ground the mod clears
// drawn as a ring.
function Plan({ composition }: { composition: Composition }) {
  const reach = clearRadiusFor(composition) + 2
  const size = 320
  const scale = size / 2 / reach
  const at = (metres: number) => size / 2 + metres * scale
  const targets = composition.targets ?? []
  // Rings every 10 m give the eye a scale.
  const rings = Array.from({ length: Math.floor(reach / 10) }, (_, i) => (i + 1) * 10)
  return (
    <svg className="composition-plan" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Plan of ${composition.name} from above, north up`}>
      {rings.map((r) => (
        <circle key={r} className="ring" cx={size / 2} cy={size / 2} r={r * scale} />
      ))}
      <circle className="cleared" cx={size / 2} cy={size / 2} r={clearRadiusFor(composition) * scale} />
      <line className="ring" x1={size / 2 - 5} y1={size / 2} x2={size / 2 + 5} y2={size / 2} />
      <line className="ring" x1={size / 2} y1={size / 2 - 5} x2={size / 2} y2={size / 2 + 5} />
      {composition.objects.map(([name, [x, y]], i) => (
        <circle key={i} className={targets.includes(name) ? 'target' : 'object'} cx={at(x)} cy={at(-y)} r={targets.includes(name) ? 5 : 2.5}>
          <title>{name}</title>
        </circle>
      ))}
      <text x={size / 2} y={12} textAnchor="middle">
        N
      </text>
      <text x={size - 4} y={size - 6} textAnchor="end">
        rings every 10 m
      </text>
    </svg>
  )
}

function Card({ composition, inUse, why }: { composition: Composition; inUse: boolean; why: string }) {
  const counts = useMemo(() => {
    const byClass = new Map<string, number>()
    for (const [name] of composition.objects) byClass.set(name, (byClass.get(name) ?? 0) + 1)
    return [...byClass].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [composition])
  const settings = Object.entries(composition.settings ?? {})
  return (
    <section className="panel">
      <h1>{composition.name}</h1>
      <p>
        <code>{composition.id}</code> {composition.state !== 'intact' && <span className="tag warn">{composition.state}</span>} {!inUse && <span className="tag">not in this campaign</span>}
      </p>
      <p>{composition.description}</p>
      {composition.follows && (
        <p>
          <strong>What it comes after:</strong> {composition.follows}
        </p>
      )}
      {!inUse && <p className="muted">{why}</p>}
      <Plan composition={composition} />
      <p className="muted">
        From above, north up. The outer line is the ground the mod clears ({clearRadiusFor(composition)} m).{' '}
        {(composition.targets ?? []).length > 0 ? 'The larger marks are the objects that may be the target. ' : ''}Hold the pointer over a mark for its classname.
      </p>
      <table>
        <tbody>
          <tr>
            <th>Whose</th>
            <td>
              {factionLabel(composition.faction)}
              {composition.profiles ? `, ${composition.profiles.map((p) => getProfile(p as CampaignSummary['profileId']).label).join(' and ')} campaigns only` : ''}
            </td>
          </tr>
          <tr>
            <th>May be the site of</th>
            <td>{usesOf(composition).join(', ')}</td>
          </tr>
          <tr>
            <th>Size</th>
            <td>
              {composition.radius} m radius, {composition.objects.length} objects
            </td>
          </tr>
          {(composition.targets ?? []).length > 0 && (
            <tr>
              <th>Targets, first choice first</th>
              <td>
                {composition.targets!.map((t) => (
                  <div key={t}>
                    <code>{t}</code>
                  </div>
                ))}
              </td>
            </tr>
          )}
          {(composition.replaces ?? []).length > 0 && (
            <tr>
              <th>What is left of</th>
              <td>
                {composition.replaces!.map((id) => (
                  <div key={id}>
                    <code>{id}</code>
                  </div>
                ))}
              </td>
            </tr>
          )}
          {settings.length > 0 && (
            <tr>
              <th>Settings sent with it</th>
              <td>
                {settings.map(([system, values]) => (
                  <div key={system}>
                    {systemLabel(system)}:{' '}
                    {Object.entries(values)
                      .map(([key, value]) => `${key} = ${String(value)}`)
                      .join(', ')}
                  </div>
                ))}
              </td>
            </tr>
          )}
          {(composition.requires ?? []).length > 0 && (
            <tr>
              <th>Needs these mods</th>
              <td>
                {composition.requires!.map(modLabel).join(', ')}. Without them the game leaves those objects out and spawns the rest.
              </td>
            </tr>
          )}
          <tr>
            <th>Tags</th>
            <td>{composition.tags.length > 0 ? composition.tags.join(', ') : 'none'}</td>
          </tr>
          <tr>
            <th>Your file</th>
            <td>
              <code>{composition.source}</code>
            </td>
          </tr>
        </tbody>
      </table>
      <details>
        <summary>
          Objects ({composition.objects.length}, {counts.length} kinds)
        </summary>
        <table>
          <tbody>
            {counts.map(([name, count]) => (
              <tr key={name}>
                <td>
                  <code>{name}</code>
                </td>
                <td>{count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  )
}

export function Compositions({ campaign }: { campaign: CampaignSummary }) {
  const profile = getProfile(campaign.profileId)
  // The campaign's enemy decides which compositions it may use.
  const [factions, setFactions] = useState<string[]>()
  useEffect(() => {
    void window.rwbm.campaignAssets(campaign.id).then((assets) => setFactions((assets ?? []).map((f) => f.faction)))
  }, [campaign.id])

  const [search, setSearch] = useState('')
  const [faction, setFaction] = useState('')
  const [use, setUse] = useState('')
  const [state, setState] = useState('')
  const [onlyMine, setOnlyMine] = useState(true)
  const [selected, setSelected] = useState<string>()

  const inUse = (c: Composition) => factions === undefined || usableBy(c, factions, campaign.profileId)
  const why = (c: Composition): string =>
    c.profiles && !c.profiles.includes(campaign.profileId)
      ? `It is kept to ${c.profiles.map((p) => getProfile(p as CampaignSummary['profileId']).label).join(' and ')} campaigns, and this one is ${profile.label}.`
      : `It belongs to ${factionLabel(c.faction)}, which this campaign's enemy does not include.`

  const text = search.trim().toLowerCase()
  const shown = COMPOSITIONS.filter(
    (c) => matches(c, text) && (faction === '' || c.faction === faction) && (use === '' || use === GENERIC_COMPOSITION.id || c.fits.includes(use)) && (state === '' || c.state === state) && (!onlyMine || inUse(c))
  )
  const allFactions = [...new Set(COMPOSITIONS.map((c) => c.faction))]
  const allUses = [...new Set(COMPOSITIONS.flatMap((c) => c.fits))].sort((a, b) => systemLabel(a).localeCompare(systemLabel(b)))
  const composition = COMPOSITIONS.find((c) => c.id === selected)
  const mine = COMPOSITIONS.filter(inUse).length

  return (
    <div className="columns">
      <section className="panel">
        <h1>Composition Library</h1>
        <p className="muted">
          The sites the Game Master may put on the map: {COMPOSITIONS.length} in the library, {mine} of them open to this campaign ({profile.label}
          {factions ? ` against ${factions.map(factionLabel).join(' and ')}` : ''}). The AI is shown each one&apos;s name, description, size, tags and targets,
          never its objects, and chooses by those. To add or change one, give Claude the file in the workspace; they are kept in{' '}
          <code>src/shared/compositions</code>.
        </p>
        <label className="field">
          Search names, descriptions, tags and classnames
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. bivouac, fortified, zpu4" />
        </label>
        <div className="field-row">
          <label className="field">
            Whose
            <select value={faction} onChange={(e) => setFaction(e.target.value)}>
              <option value="">Any</option>
              {allFactions.map((f) => (
                <option key={f} value={f}>
                  {factionLabel(f)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            May be the site of
            <select value={use} onChange={(e) => setUse(e.target.value)}>
              <option value="">Anything</option>
              {allUses.map((s) => (
                <option key={s} value={s}>
                  {systemLabel(s)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="field-row">
          <label className="field">
            State
            <select value={state} onChange={(e) => setState(e.target.value)}>
              <option value="">Any</option>
              <option value="intact">Intact</option>
              <option value="destroyed">Destroyed</option>
              <option value="abandoned">Abandoned</option>
            </select>
          </label>
          <label className="field">
            Show
            <span>
              <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} /> Only what this campaign may use
            </span>
          </label>
        </div>
        <table className="selectable">
          <thead>
            <tr>
              <th>Composition</th>
              <th>Whose</th>
              <th>Kind</th>
              <th>May be the site of</th>
              <th>Radius</th>
            </tr>
          </thead>
          <SelectableBody>
            {shown.map((c) => (
              <tr key={c.id} className={selected === c.id ? 'selected' : undefined} onClick={() => setSelected(c.id)}>
                <td>
                  {c.name} {c.state !== 'intact' && <span className="tag warn">{c.state}</span>} {!inUse(c) && <span className="tag">not in this campaign</span>}{' '}
                  {(c.requires ?? []).map((m) => (
                    <span key={m} className="tag">
                      {modLabel(m)}
                    </span>
                  ))}
                </td>
                <td>{factionLabel(c.faction)}</td>
                <td>{kindOf(c)}</td>
                <td>{c.fits.length > 0 ? c.fits.map(systemLabel).join(', ') : `${GENERIC_COMPOSITION.label} only`}</td>
                <td>{c.radius} m</td>
              </tr>
            ))}
          </SelectableBody>
        </table>
        {shown.length === 0 && <p className="muted">Nothing matches.</p>}
        <p className="muted">
          Any composition may also be placed as a {GENERIC_COMPOSITION.label}: on the map with no defenders, and not a task for the team.
        </p>
      </section>

      {composition ? (
        <Card composition={composition} inUse={inUse(composition)} why={why(composition)} />
      ) : (
        <section className="panel">
          <h1>No composition chosen</h1>
          <p className="muted">Choose one from the list to see what it is, what it may be used for and how it is laid out.</p>
        </section>
      )}
    </div>
  )
}
