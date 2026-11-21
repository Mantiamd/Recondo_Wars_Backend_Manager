import { formatGameTime } from '../shared/mission'
import { useEffect, useState } from 'react'
import { getAggressor } from '../shared/aggressors'
import type { CampaignSummary } from '../shared/campaign'
import { getProfile } from '../shared/profiles'
import { Dashboard, NextStepBar, useGuide } from './Guide'
import { logoFor, MAIN_LOGO } from './logos'
import { GROUPS, SCREENS, screenLabel, type Mode } from './navigation'
import { BriefingMissions, BriefingReports } from './screens/Briefing'
import { CampaignSelection } from './screens/CampaignSelection'
import { CampaignWizard } from './screens/CampaignWizard'
import { MapLibrary } from './screens/MapLibrary'
import { MissionExchange } from './screens/MissionExchange'
import { EnemyAssets } from './screens/EnemyAssets'
import { AiHistory, Approvals } from './screens/AiScreens'
import { S3Shop } from './screens/Brief'
import { Operations } from './screens/Operations'
import { Placeholder } from './screens/Placeholder'
import { Registry } from './screens/Registry'
import { Rules } from './screens/Rules'
import { AggressorScreen, DutyLog, KnowledgeScreen, RosterScreen, TheatersScreen } from './screens/World'
import { Settings } from './screens/Settings'
import { loadTheme, saveTheme, THEMES, type Theme } from './theme'

function ThemePicker({ theme, onChange }: { theme: Theme; onChange: (theme: Theme) => void }) {
  return (
    <label>
      Theme{' '}
      <select value={theme} onChange={(e) => onChange(e.target.value as Theme)}>
        {THEMES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function App() {
  const [theme, setTheme] = useState<Theme>(loadTheme)
  const [campaign, setCampaign] = useState<CampaignSummary>()
  const [creating, setCreating] = useState(false)
  const [mode, setMode] = useState<Mode>('dev')
  const [screenId, setScreenId] = useState('dashboard')
  const [version, setVersion] = useState('')
  // Shown once per launch; fades into the start screen, or skips on click.
  const [splash, setSplash] = useState<'showing' | 'fading' | 'done'>('showing')

  useEffect(() => {
    const fade = window.setTimeout(() => setSplash('fading'), 1400)
    const done = window.setTimeout(() => setSplash('done'), 1800)
    return () => {
      window.clearTimeout(fade)
      window.clearTimeout(done)
    }
  }, [])

  const openProfile = campaign && getProfile(campaign.profileId)
  const guide = useGuide(campaign, openProfile, screenId)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    saveTheme(theme)
  }, [theme])

  useEffect(() => {
    void window.rwbm.appVersion().then(setVersion)
  }, [])

  const openCampaign = (opened: CampaignSummary, openMode: Mode) => {
    setCampaign(opened)
    setMode(openMode)
    setScreenId('dashboard')
    setCreating(false)
  }

  if (splash !== 'done') {
    return (
      <div className={splash === 'fading' ? 'splash fading' : 'splash'} onClick={() => setSplash('done')}>
        <img src={MAIN_LOGO.full} alt={MAIN_LOGO.alt} />
        <p>Backend Manager</p>
      </div>
    )
  }

  // The app always starts on the selection screen; nothing is shown until a campaign is open.
  if (!campaign) {
    return (
      <div className="start-shell">
        <div className="start-theme">
          <ThemePicker theme={theme} onChange={setTheme} />
        </div>
        {creating ? (
          <CampaignWizard onCreated={openCampaign} onCancel={() => setCreating(false)} />
        ) : (
          <CampaignSelection onOpen={openCampaign} onNew={() => setCreating(true)} />
        )}
      </div>
    )
  }

  const profile = openProfile!
  const found = SCREENS.find((s) => s.id === screenId) ?? SCREENS[0]!
  const screen = { ...found, label: screenLabel(found, profile) }
  const locked = mode === 'player' && screen.devOnly

  const changeMode = (next: Mode) => {
    // Dev mode reveals the enemy's plans and the true world, so leaving Player mode is deliberate.
    if (next === 'dev' && mode === 'player' && !window.confirm('Dev mode shows White Cell and Aggressor information. Switch?')) return
    setMode(next)
  }

  return (
    <div className="shell">
      <header className="topbar">
        <strong>RW Backend Manager</strong>
        <span className="with-emblem">
          <img className="emblem-sm" src={logoFor(profile.emblem).emblem} alt="" />
          {campaign.name}
        </span>
        <span className="tag">{profile.label}</span>
        <span className="muted with-emblem">
          vs
          <img className="emblem-sm" src={logoFor(getAggressor(campaign.aggressorId).emblem).emblem} alt="" />
          {getAggressor(campaign.aggressorId).label}
        </span>
        <span className="muted">
          Cycle: {campaign.cycle} · {formatGameTime(campaign.gameTime)}
        </span>
        <button className="link" onClick={() => setCampaign(undefined)}>
          Switch campaign
        </button>
        <span className="spacer" />
        <ThemePicker theme={theme} onChange={setTheme} />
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
                className={['nav', s.parent && 'sub', s.id === screen.id && 'active'].filter(Boolean).join(' ')}
                onClick={() => setScreenId(s.id)}
                aria-current={s.id === screen.id ? 'page' : undefined}
              >
                {screenLabel(s, profile)}
                {s.id === 'approvals' && mode === 'dev' && guide && guide.waiting > 0 ? ` (${guide.waiting})` : ''}
                {mode === 'player' && s.devOnly ? ' 🔒' : ''}
              </button>
            ))}
          </section>
        ))}
      </nav>

      <main className="workspace">
        {mode === 'dev' && <NextStepBar guide={guide} profile={profile} screenId={screen.id} onGo={setScreenId} />}
        {locked ? (
          <div className="panel">
            <h1>{screen.label}</h1>
            <div className="stamp">CLASSIFIED</div>
            <p>Locked in Player mode: this screen shows information your side would not have.</p>
          </div>
        ) : screen.id === 'exchange' ? (
          <MissionExchange campaign={campaign} />
        ) : screen.briefer === 'reports' ? (
          <BriefingReports campaign={campaign} profile={profile} mode={mode} />
        ) : screen.briefer === 'missions' ? (
          <BriefingMissions campaign={campaign} profile={profile} mode={mode} title={screen.label} />
        ) : screen.id === 'maps' ? (
          <MapLibrary campaign={campaign} />
        ) : screen.id === 'dashboard' ? (
          <Dashboard campaign={campaign} profile={profile} guide={guide} mode={mode} onGo={setScreenId} />
        ) : screen.id === 'approvals' ? (
          <Approvals campaign={campaign} />
        ) : screen.id === 'ailog' ? (
          <AiHistory campaign={campaign} />
        ) : screen.id === 'operations' ? (
          <Operations campaign={campaign} profile={profile} onCampaign={setCampaign} />
        ) : screen.id === 'blufor' ? (
          <S3Shop campaign={campaign} profile={profile} />
        ) : screen.id === 'theaters' ? (
          <TheatersScreen campaign={campaign} mode={mode} />
        ) : screen.id === 'opfor' ? (
          <AggressorScreen campaign={campaign} mode={mode} />
        ) : screen.id === 'forces' ? (
          <RosterScreen campaign={campaign} mode={mode} profile={profile} />
        ) : screen.id === 'intel' ? (
          <KnowledgeScreen campaign={campaign} mode={mode} />
        ) : screen.id === 'timeline' ? (
          <DutyLog campaign={campaign} mode={mode} />
        ) : screen.id === 'assets' ? (
          <EnemyAssets campaign={campaign} />
        ) : screen.id === 'rules' ? (
          <Rules campaign={campaign} />
        ) : screen.id === 'registry' ? (
          <Registry />
        ) : screen.id === 'settings' ? (
          <Settings />
        ) : (
          <Placeholder screen={screen} campaign={campaign} profile={profile} />
        )}
      </main>

      <footer className="statusbar">
        <span>Agents: White Cell — · S-3 Shop — · Aggressor — (not built)</span>
        <span className="spacer" />
        <span>{campaign.id}</span>
        <span>{/^\d/.test(version) ? `v${version}` : version}</span>
      </footer>
    </div>
  )
}
