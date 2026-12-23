import { useMemo, useState } from 'react'
import { REGISTRY, type RegistrySetting, type RegistrySystem } from '../../shared/rw2/registry'
import { SelectableBody } from '../SelectableBody'

// Module Registry: everything RW_2 can be told to do in an import file, read from the mod's own source. This is
// reference only; nothing here is edited.

const GROUP_LABELS: Record<string, string> = {
  intelDropSettings: 'Intel drops',
  objectiveSmellSettings: 'Smell',
  objectiveGarrisonSettings: 'Garrison',
  bcSiteSettings: 'Bad civis',
  btSiteSettings: 'Booby traps'
}

function defaultText(setting: RegistrySetting): string {
  const value = setting.default
  if (Array.isArray(value)) return value.length === 0 ? 'empty list' : value.join(', ')
  if (value === '') return 'empty'
  return String(value)
}

const matches = (system: RegistrySystem, text: string): boolean =>
  text === '' ||
  [system.id, system.label, system.category, system.description, ...system.settings.flatMap((s) => [s.key, s.label])].some((part) =>
    part.toLowerCase().includes(text)
  )

export function Registry() {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string>()
  const text = search.trim().toLowerCase()
  const systems = useMemo(() => REGISTRY.systems.filter((s) => matches(s, text)), [text])
  const system = REGISTRY.systems.find((s) => `${s.kind}:${s.id}` === selected)
  const settings = system?.settings.filter((s) => text === '' || matches({ ...system, settings: [s], description: '' }, text) || system.id.toLowerCase().includes(text)) ?? []
  const shown = settings.length > 0 ? settings : (system?.settings ?? [])

  return (
    <div className="columns">
      <section className="panel">
        <h1>Module Registry</h1>
        <p className="muted">
          What RW_2 accepts in <code>rw_import.txt</code>, read from the mod&apos;s source: {REGISTRY.systems.filter((s) => s.kind === 'instruction').length}{' '}
          instruction types and {REGISTRY.systems.filter((s) => s.kind === 'section').length} mission-wide settings sections, format version{' '}
          {REGISTRY.formatVersion}.
        </p>
        <label className="field">
          Search systems and settings
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. patrol, classnames, smell" />
        </label>
        <table className="selectable">
          <thead>
            <tr>
              <th>System</th>
              <th>Import name</th>
              <th>Group</th>
              <th>Settings</th>
            </tr>
          </thead>
          <SelectableBody>
            {systems.map((s) => (
              <tr key={`${s.kind}:${s.id}`} className={selected === `${s.kind}:${s.id}` ? 'selected' : undefined} onClick={() => setSelected(`${s.kind}:${s.id}`)}>
                <td>
                  {s.label}
                  {s.kind === 'section' && <span className="tag">mission-wide</span>}
                </td>
                <td>
                  <code>{s.id}</code>
                </td>
                <td>{s.category}</td>
                <td>{s.settings.length}</td>
              </tr>
            ))}
          </SelectableBody>
        </table>
        {systems.length === 0 && <p className="muted">Nothing matches.</p>}
      </section>

      {system && (
        <section className="panel">
          <h1>{system.label}</h1>
          <p>{system.description}</p>
          <p className="muted">
            {system.kind === 'instruction' ? (
              <>
                An instruction of type <code>{system.id}</code>; a mission can have any number.
              </>
            ) : (
              <>
                The <code>{system.id}</code> settings section; one per mission.
              </>
            )}{' '}
            {system.importNotes}
          </p>
          {system.fields.length > 0 && (
            <p className="muted">
              Besides its settings it carries:{' '}
              {system.fields.map((f, i) => (
                <span key={f}>
                  {i > 0 && ', '}
                  <code>{f}</code>
                </span>
              ))}
              .
            </p>
          )}
          {system.settings.length === 0 ? (
            <p className="muted">This system does not list its settings in a form the registry reads.</p>
          ) : (
            <table className="registry-settings">
              <thead>
                <tr>
                  <th>Setting</th>
                  <th>Type</th>
                  <th>Default</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.key}>
                    <td>
                      <code>{s.key}</code>
                      {s.group && <span className="tag">{GROUP_LABELS[s.group] ?? s.group}</span>}
                      <div>{s.label}</div>
                      {s.help && <div className="muted">{s.help}</div>}
                    </td>
                    <td>{s.allowed ? s.allowed.join(' / ') : s.type}</td>
                    <td className="registry-default">{defaultText(s)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  )
}
