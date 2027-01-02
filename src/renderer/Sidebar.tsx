import { useEffect, useState } from 'react'
import type { CampaignProfile } from '../shared/profiles'
import type { Guide } from './Guide'
import { GROUPS, isListed, SCREENS, screenLabel, type Mode, type ScreenDef } from './navigation'
import { findTasks, needsDev, placeOf, TASKS, type Task } from './whereDoI'

// The menu of a campaign (docs/EASE_OF_USE_PROPOSAL.md section 8): Home and Campaign Setup stand alone, Where do I…?
// finds the rest, and Team Room and Game Master are closed until they are opened.

const STANDS_ALONE = 'Campaign'

// What waits on a screen, beside its name.
function badgeOf(screen: ScreenDef, mode: Mode, guide: Guide | undefined): string {
  if (mode !== 'dev') return ''
  if (screen.id === 'approvals' && guide && guide.waiting > 0) return ` (${guide.waiting})`
  if (screen.id === 'players') return guide?.connections === 'bad' ? ' ⚠' : guide?.connections === 'warn' ? ' •' : ''
  return ''
}

function WhereDoI({ profile, mode, screens, onTask }: { profile: CampaignProfile; mode: Mode; screens: ScreenDef[]; onTask: (task: Task) => void }) {
  const [typed, setTyped] = useState('')
  const [all, setAll] = useState(false)
  const found = all ? TASKS : findTasks(typed, profile, screens)
  const shut = () => {
    setTyped('')
    setAll(false)
  }
  const pick = (task: Task) => {
    shut()
    onTask(task)
  }
  return (
    <form
      className="where"
      role="search"
      onKeyDown={(e) => e.key === 'Escape' && shut()}
      onSubmit={(e) => {
        e.preventDefault()
        if (!all && found[0]) pick(found[0])
      }}
    >
      <label htmlFor="where">Where do I…?</label>
      <input
        id="where"
        autoComplete="off"
        value={typed}
        placeholder="add a player"
        onChange={(e) => {
          setTyped(e.target.value)
          setAll(false)
        }}
      />
      {(typed.trim() !== '' || all) && (
        <div className="where-hits" aria-live="polite">
          {found.length === 0 && <p className="muted">Nothing by those words.</p>}
          {found.map((task) => (
            <button type="button" key={`${task.ask}:${task.screen ?? ''}`} className="nav" onClick={() => pick(task)}>
              {task.ask}
              <small>
                {placeOf(task, profile)}
                {mode === 'player' && needsDev(task) ? ' 🔒 Dev mode' : ''}
              </small>
            </button>
          ))}
        </div>
      )}
      <button type="button" className="link" onClick={() => (all ? shut() : (setTyped(''), setAll(true)))}>
        {all ? 'Close the List' : 'See the Whole List'}
      </button>
    </form>
  )
}

export function Sidebar({ profile, mode, guide, current, onGo, onTask }: { profile: CampaignProfile; mode: Mode; guide: Guide | undefined; current: ScreenDef; onGo: (screen: string) => void; onTask: (task: Task) => void }) {
  const [open, setOpen] = useState<Record<string, boolean>>({})
  // Going to a screen from anywhere opens its group, so the menu always shows where the user is.
  useEffect(() => setOpen((now) => ({ ...now, [current.group]: true })), [current.id, current.group])

  const listed = SCREENS.filter((s) => isListed(s, mode, guide?.ending))
  const of = (group: string) => listed.filter((s) => s.group === group)
  const item = (s: ScreenDef) => (
    <button key={s.id} className={['nav', s.parent && 'sub', s.id === current.id && 'active'].filter(Boolean).join(' ')} onClick={() => onGo(s.id)} aria-current={s.id === current.id ? 'page' : undefined}>
      {screenLabel(s, profile)}
      {badgeOf(s, mode, guide)}
      {mode === 'player' && s.devOnly ? ' 🔒' : ''}
    </button>
  )
  const [home, ...rest] = of(STANDS_ALONE)
  return (
    <nav className="sidebar" aria-label="Screens">
      {item(home!)}
      {rest.map(item)}
      <WhereDoI profile={profile} mode={mode} screens={listed} onTask={onTask} />
      {GROUPS.filter((g) => g !== STANDS_ALONE).map((group) => (
        <details
          key={group}
          open={open[group] === true}
          onToggle={(e) => {
            const now = e.currentTarget.open
            setOpen((was) => (was[group] === now ? was : { ...was, [group]: now }))
          }}
        >
          <summary>
            {group}
            {!open[group] && of(group).map((s) => badgeOf(s, mode, guide)).join('')}
          </summary>
          {of(group).map(item)}
        </details>
      ))}
    </nav>
  )
}
