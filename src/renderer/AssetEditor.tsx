import { useEffect, useState } from 'react'
import { ASSET_ROLES, assetsFor, type AssetRole, type FactionAssets } from '../shared/assets'
import { FACTION_SYSTEMS, roleNeeded, startingAssets, type CampaignAssets, type CampaignFactionAssets } from '../shared/assets/campaign'
import { getProfile, type ProfileId } from '../shared/profiles'
import { forbiddenSystems } from '../shared/rules'

// Edits a campaign's enemy assets: which variant of a faction it fights, which RW_2 systems that faction uses, and
// the classnames for each role. Used as a step of the Campaign Creation Wizard and as the Enemy Assets screen.
// Nothing here is checked against Arma: a classname the game doesn't know is reported by RW_2 when the mission runs.

const KIND_LABELS = { unit: 'Troops', weapon: 'Weapons', vehicle: 'Vehicles and boats', item: 'Equipment' } as const

const toText = (names: string[]) => names.join('\n')
const fromText = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((n) => n.trim())
    .filter((n) => n !== '')

// Classnames that could not be real: Arma classnames use only letters, digits and underscores.
export function badClassnames(assets: CampaignAssets): string[] {
  const all = assets.flatMap((f) => [...Object.values(f.roles), ...f.tiers.flatMap((t) => Object.values(t.roles))].flat())
  return [...new Set(all.filter((n) => !/^[A-Za-z0-9_]{1,80}$/.test(n)))]
}

function RoleBox({ role, names, onChange, note }: { role: AssetRole; names: string[]; onChange: (names: string[]) => void; note?: string }) {
  // The box keeps the text as typed (blank lines and all) and only follows the list when it changes from outside,
  // for example when another variant is chosen.
  const [text, setText] = useState(() => toText(names))
  useEffect(() => {
    setText((current) => (fromText(current).join('\n') === names.join('\n') ? current : toText(names)))
  }, [names])
  return (
    <label className="asset-role">
      <span>
        <strong>{role.label}</strong> <span className="muted">· {names.length === 0 ? 'none' : names.length}</span>
      </span>
      <span className="muted">
        {role.description}
        {note ? ` ${note}` : ''}
      </span>
      <textarea
        rows={Math.min(Math.max(names.length, 1), 8)}
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          onChange(fromText(e.target.value))
        }}
        placeholder="One classname per line. Leave empty if this enemy has none."
      />
    </label>
  )
}

// The systems the author's rules (rules.json) forbid in a campaign of this profile. They are not offered here at all:
// no mission of this kind uses them, whatever the faction. A system that only waits for the team to be detected is
// still offered.
const ruledOut = (profileId: ProfileId): string[] => forbiddenSystems(profileId, { playersDetected: true })

function FactionEditor({ source, assets, profileId, onChange }: { source: FactionAssets; assets: CampaignFactionAssets; profileId: ProfileId; onChange: (assets: CampaignFactionAssets) => void }) {
  const tierRoleIds = new Set(source.tierChoice === 'mission' ? source.tiers.flatMap((t) => Object.keys(t.roles)) : [])
  const forbidden = ruledOut(profileId)
  const systems = FACTION_SYSTEMS.filter((s) => !forbidden.includes(s.id))
  const hidden = FACTION_SYSTEMS.filter((s) => forbidden.includes(s.id))
  const needed = ASSET_ROLES.filter((role) => roleNeeded(role, [...assets.unusedSystems, ...forbidden]))
  const notNeeded = ASSET_ROLES.filter((role) => !needed.includes(role))
  const variant = source.tiers.find((t) => t.id === assets.variant)

  const toggleSystem = (id: string, used: boolean) =>
    onChange({ ...assets, unusedSystems: used ? assets.unusedSystems.filter((s) => s !== id) : [...assets.unusedSystems, id] })

  const setRole = (role: string, names: string[]) => onChange({ ...assets, roles: { ...assets.roles, [role]: names } })
  const setTierRole = (tier: string, role: string, names: string[]) =>
    onChange({ ...assets, tiers: assets.tiers.map((t) => (t.id === tier ? { ...t, roles: { ...t.roles, [role]: names } } : t)) })

  return (
    <section className="asset-faction">
      <h2>{source.label}</h2>

      {source.tierChoice === 'campaign' && (
        <fieldset className="asset-variants">
          <legend>Which {source.label} does this campaign fight?</legend>
          {source.tiers.map((tier) => (
            <label key={tier.id}>
              <input
                type="radio"
                name={`variant-${source.faction}`}
                checked={assets.variant === tier.id}
                // Choosing a variant loads that variant's classnames, and keeps the systems already switched off.
                onChange={() => onChange({ ...startingAssets(source, tier.id), unusedSystems: assets.unusedSystems })}
              />{' '}
              <strong>{tier.label}</strong> <span className="muted">{tier.use}</span>
            </label>
          ))}
          <p className="muted">Changing this replaces the troop classnames below with that variant&apos;s.</p>
        </fieldset>
      )}

      <fieldset className="asset-systems">
        <legend>RW_2 systems {source.label} use</legend>
        {systems.map((system) => (
          <label key={system.id} title={system.description}>
            <input type="checkbox" checked={!assets.unusedSystems.includes(system.id)} onChange={(e) => toggleSystem(system.id, e.target.checked)} /> {system.label}
          </label>
        ))}
        <p className="muted">A system switched off here is never used for {source.label} in this campaign.</p>
        {hidden.length > 0 && (
          <p className="muted">
            Not used in a {getProfile(profileId).label} campaign, by the Rules of Play: {hidden.map((s) => s.label).join(', ')}.
          </p>
        )}
      </fieldset>

      {source.tierChoice === 'mission' &&
        source.tiers.map((tier) => {
          const mine = assets.tiers.find((t) => t.id === tier.id)
          return (
            <fieldset key={tier.id} className="asset-roles">
              <legend>
                {tier.label} <span className="muted">· {tier.use}</span>
              </legend>
              {needed
                .filter((role) => tier.roles[role.id] !== undefined)
                .map((role) => (
                  <RoleBox key={role.id} role={role} names={mine?.roles[role.id] ?? []} onChange={(names) => setTierRole(tier.id, role.id, names)} />
                ))}
            </fieldset>
          )
        })}

      {(Object.keys(KIND_LABELS) as (keyof typeof KIND_LABELS)[]).map((kind) => {
        const roles = needed.filter((role) => role.kind === kind)
        if (roles.length === 0) return null
        return (
          <fieldset key={kind} className="asset-roles">
            <legend>
              {KIND_LABELS[kind]}
              {variant ? ` · ${variant.label}` : tierRoleIds.size > 0 ? ' · any tier' : ''}
            </legend>
            {roles.map((role) => (
              <RoleBox
                key={role.id}
                role={role}
                names={assets.roles[role.id] ?? []}
                onChange={(names) => setRole(role.id, names)}
                note={tierRoleIds.has(role.id) ? 'Used when no tier is chosen, or when a tier above leaves this empty.' : undefined}
              />
            ))}
          </fieldset>
        )
      })}

      {notNeeded.length > 0 && (
        <p className="muted">Not needed, because every system that asks for them is switched off: {notNeeded.map((r) => r.label.toLowerCase()).join('; ')}.</p>
      )}
    </section>
  )
}

export function AssetEditor({ assets, profileId, onChange }: { assets: CampaignAssets; profileId: ProfileId; onChange: (assets: CampaignAssets) => void }) {
  const bad = badClassnames(assets)
  return (
    <div className="asset-editor">
      {assets.map((faction) => {
        const source = assetsFor(faction.faction)
        if (!source) return null
        return (
          <FactionEditor
            key={faction.faction}
            source={source}
            assets={faction}
            profileId={profileId}
            onChange={(changed) => onChange(assets.map((f) => (f.faction === changed.faction ? changed : f)))}
          />
        )
      })}
      {bad.length > 0 && (
        <p className="issues error">
          ✗ Not classnames (letters, digits and underscores only): {bad.slice(0, 5).join(', ')}
          {bad.length > 5 ? ` and ${bad.length - 5} more` : ''}
        </p>
      )}
    </div>
  )
}
