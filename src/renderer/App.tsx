import { useEffect, useState } from 'react'
import { GROUPS, SCREENS, type Mode } from './navigation'
import { MissionExchange } from './screens/MissionExchange'
import { Placeholder } from './screens/Placeholder'
import { loadTheme, saveTheme, THEMES, type Theme } from './theme'

export function App() {
  const [mode, setMode] = useState<Mode>('dev')
  const [theme, setTheme] = useState<Theme>(loadTheme)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    saveTheme(theme)
  }, [theme])
  const [screenId, setScreenId] = useState('exchange')
  const [version, setVersion] = useState('')

  useEffect(() => {
    void window.rwbm.appVersion().then(setVersion)
  }, [])

  const screen = SCREENS.find((s) => s.id === screenId) ?? SCREENS[0]!
  const locked = mode === 'player' && screen.devOnly

  const changeMode = (next: Mode) => {
    // Dev mode reveals the enemy's plans and the true world, so leaving Player mode is deliberate.
    if (next === 'dev' && mode === 'player' && !window.confirm('Dev mode shows OPFOR and Game Master information. Switch?')) return
    setMode(next)
  }

  return (
    <div className="shell">
      <header className="topbar">
        <strong>RW Backend Manager</strong>
        <span className="muted">No campaign loaded</span>
        <span className="muted">Cycle: —</span>
        <span className="spacer" />
        <label>
          Theme{' '}
          <select value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
            {THEMES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Mode{' '}
          <select value={mode} onChange={(e) => changeMode(e.target.value as Mode)}>
            <option value="dev">Dev mode</option>
            <option value="player">Player mode</option>
          </select>
        </label>
      </header>

      <nav className="sidebar" aria-label="Screens">
        {GROUPS.map((group) => (
          <section key={group}>
            <h2>{group}</h2>
            {SCREENS.filter((s) => s.group === group).map((s) => (
              <button
                key={s.id}
                className={s.id === screen.id ? 'nav active' : 'nav'}
                onClick={() => setScreenId(s.id)}
                aria-current={s.id === screen.id ? 'page' : undefined}
              >
                {s.label}
                {mode === 'player' && s.devOnly ? ' 🔒' : ''}
              </button>
            ))}
          </section>
        ))}
      </nav>

      <main className="workspace">
        {locked ? (
          <div className="panel">
            <h1>{screen.label}</h1>
            <div className="stamp">CLASSIFIED</div>
            <p>Locked in Player mode: this screen shows information your side would not have.</p>
          </div>
        ) : screen.id === 'exchange' ? (
          <MissionExchange />
        ) : (
          <Placeholder screen={screen} />
        )}
      </main>

      <footer className="statusbar">
        <span>Agents: White Cell — · S-3 Shop — · Aggressor — (not built)</span>
        <span className="spacer" />
        <span>{/^\d/.test(version) ? `v${version}` : version}</span>
      </footer>
    </div>
  )
}
