import { formatGameTime } from '../shared/mission'
import { useEffect, useState } from 'react'
import { getAggressor } from '../shared/aggressors'
import type { CampaignSummary } from '../shared/campaign'
import { getProfile } from '../shared/profiles'
import { campaignChanged, NextStepBar, useGuide } from './Guide'
import { logoFor, MAIN_LOGO } from './logos'
import { GROUPS, SCREENS, screenLabel, type Mode, isListed } from './navigation'
import { BriefingMissions, BriefingReports } from './screens/Briefing'
import { CampaignSelection } from './screens/CampaignSelection'
import { CampaignWizard } from './screens/CampaignWizard'
import { MapLibrary } from './screens/MapLibrary'
import { MenuPage } from './MenuPage'
import { RosterScreen } from './screens/Roster'
import { TeamPatch, usePatches } from './TeamPatch'
import { MissionExchange } from './screens/MissionExchange'
import { EnemyAssets } from './screens/EnemyAssets'
import { AiHistory, Approvals } from './screens/AiScreens'
import { Operations } from './screens/Operations'
import { AfterAction } from './screens/AfterAction'
import { Home } from './screens/Home'
import { CampaignSetup } from './screens/CampaignSetup'
import { EndingScreen } from './screens/Ending'
import { OtherSideScreen } from './screens/OtherSide'
import { MissionRoom } from './screens/MissionRoom'
import { Registry } from './screens/Registry'
import { Compositions } from './screens/Compositions'
import { Rules } from './screens/Rules'
import { CampaignPlanScreen } from './screens/CampaignPlan'
import { PlayerAccess } from './screens/PlayerAccess'
import { AggressorScreen, DutyLog, KnowledgeScreen, TaskOrganizationScreen, TheatersScreen } from './screens/World'
import { AiSettings } from './screens/Settings'
import { SingleMissionShell } from './screens/SingleMission'
import { TocMap } from './screens/TocMap'
import { CampaignRecordScreen, UnitJournal } from './screens/Journal'
import { PersonnelScreen } from './screens/Personnel'
import { clearNotes, SWITCH_WAIT, useRuns } from './runs'
import { mayLeave } from './unsaved'
import { ErrorBoundary, FailureNotice } from './ErrorScreen'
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

const SCREEN_SAFE = 'Your campaign is saved on this computer. Only what was typed on this screen and not saved may be lost.'

export function App() {
  // Counted up to throw the open screen away and draw it afresh, when something it asked for failed.
  const [attempt, setAttempt] = useState(0)
  return (
    <>
      <Workbench attempt={attempt} />
      <FailureNotice onAgain={() => mayLeave() && setAttempt((n) => n + 1)} />
    </>
  )
}

function Workbench({ attempt }: { attempt: number }) {
  const [theme, setTheme] = useState<Theme>(loadTheme)
  const [campaign, setCampaign] = useState<CampaignSummary>()
  // What a screen tells of the open campaign. A chain that ends after another campaign was opened changes nothing here.
  const updateCampaign = (next: CampaignSummary) => setCampaign((open) => (open?.id === next.id ? next : open))
  const { busy } = useRuns(campaign?.id)
  // Why the last switch of teams was refused.
  const [teamNote, setTeamNote] = useState<string>()
  // A page of the main menu: a wizard, the roster, or one of the app's own screens.
  const [creating, setCreating] = useState<'campaign' | 'single' | 'roster' | 'settings' | 'maps' | 'registry' | 'site'>()
  const [mode, setMode] = useState<Mode>('dev')
  const [screenId, setScreenId] = useState('dashboard')
  const [version, setVersion] = useState('')
  // The note the operations map opens on, when another screen sent the user there to see one.
  const [mapFocus, setMapFocus] = useState<string>()
  // Going to a screen by its own name; the map then opens on the whole sheet.
  const go = (id: string) => {
    if (id !== screenId && !mayLeave()) return
    setMapFocus(undefined)
    setScreenId(id)
  }
  const showOnMap = (noteKey: string) => {
    if (!mayLeave()) return
    setMapFocus(noteKey)
    setScreenId('tocmap')
  }
  // The Dev mode password prompt, shown when switching up from Player mode in a campaign that has one.
  const [unlock, setUnlock] = useState<{ password: string; message?: string }>()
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
  // A single mission has no loop to guide.
  const guide = useGuide(campaign?.kind === 'single' ? undefined : campaign, openProfile, screenId)
  // Each team's patch from the roster, for the header; looked up again as the guide changes.
  const patches = usePatches(campaign?.kind === 'single' ? undefined : campaign?.id, guide)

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
    setCreating(undefined)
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
        <ErrorBoundary key={`${creating ?? ''}:${attempt}`} what="This screen" safe={SCREEN_SAFE} {...(creating ? { other: { label: 'Back to the Main Menu', onPress: () => setCreating(undefined) } } : {})}>
          {creating === 'roster' ? (
            <RosterScreen onBack={() => setCreating(undefined)} />
          ) : creating === 'settings' ? (
            <MenuPage title="Settings" intro="The AI connection, for every campaign and single mission on this computer." onBack={() => setCreating(undefined)}>
              <AiSettings />
            </MenuPage>
          ) : creating === 'maps' ? (
            <MenuPage title="Map Library" intro="Terrain data for every campaign on this computer, one file per map, and the places you name on each." onBack={() => setCreating(undefined)}>
              <MapLibrary />
            </MenuPage>
          ) : creating === 'registry' ? (
            <MenuPage title="Module Registry" intro="Everything RW_2 can be told to do, read from the mod." onBack={() => setCreating(undefined)}>
              <Registry />
            </MenuPage>
          ) : creating === 'site' ? (
            <MenuPage title="Player Access" intro="The players' web site, inbox and Discord channel, set up once for every campaign and single mission on this computer." onBack={() => setCreating(undefined)}>
              <PlayerAccess />
            </MenuPage>
          ) : creating ? (
            <CampaignWizard key={creating} single={creating === 'single'} onCreated={openCampaign} onCancel={() => setCreating(undefined)} />
          ) : (
            <CampaignSelection
              onOpen={openCampaign}
              onNew={() => setCreating('campaign')}
              onNewSingle={() => setCreating('single')}
              onRoster={() => setCreating('roster')}
              onPage={(page) => setCreating(page)}
            />
          )}
        </ErrorBoundary>
      </div>
    )
  }

  const profile = openProfile!

  if (campaign.kind === 'single') {
    return (
      <SingleMissionShell
        attempt={attempt}
        campaign={campaign}
        profile={profile}
        version={version}
        themePicker={<ThemePicker theme={theme} onChange={setTheme} />}
        onCampaign={updateCampaign}
        onLeave={() => {
          void window.rwbm.leaveCampaign(campaign.id)
          setCampaign(undefined)
        }}
      />
    )
  }

  const found = SCREENS.find((s) => s.id === screenId) ?? SCREENS[0]!
  const screen = { ...found, label: screenLabel(found, profile) }
  const locked = mode === 'player' && screen.devOnly

  const changeMode = async (next: Mode) => {
    if (next === mode) return
    // The game master's screens close in Player mode.
    if (next === 'player' && !mayLeave()) return
    setUnlock(undefined)
    if (next === 'dev') {
      // Dev mode reveals the enemy's plans and the true world, so leaving Player mode is deliberate: it takes the
      // Dev mode password when the campaign has one, and a yes when it has none.
      const access = await window.rwbm.campaignAccess(campaign.id)
      if (access?.dev) {
        setUnlock({ password: '' })
        return
      }
      if (!window.confirm('Dev mode shows the Game Master’s and the Aggressor’s information. Switch?')) return
    }
    const entered = await window.rwbm.enterCampaign(campaign.id, next)
    if (entered.ok) setMode(next)
  }

  const submitUnlock = async () => {
    if (!unlock) return
    const entered = await window.rwbm.enterCampaign(campaign.id, 'dev', unlock.password)
    if (entered.ok) {
      setUnlock(undefined)
      setMode('dev')
    } else {
      setUnlock({ password: '', message: entered.message })
    }
  }

  const switchCampaign = () => {
    if (!mayLeave()) return
    void window.rwbm.leaveCampaign(campaign.id)
    setUnlock(undefined)
    setCampaign(undefined)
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
        <button className="link" onClick={switchCampaign}>
          Switch Campaign
        </button>
        {guide && guide.teams.length > 1 && (
          <label className={guide.workingTeam === undefined && screen.id !== 'dashboard' ? 'warning-text' : undefined}>
            <TeamPatch src={guide.workingTeam !== undefined ? patches[guide.workingTeam] : undefined} />
            Working as{' '}
            <select
              value={guide.workingTeam ?? ''}
              disabled={busy !== undefined}
              title={busy !== undefined ? SWITCH_WAIT : undefined}
              onChange={async (e) => {
                const team = Number(e.target.value)
                if (!mayLeave()) return
                const result = await window.rwbm.setWorkingTeam(campaign.id, team)
                setTeamNote(result.ok ? undefined : result.message)
                if (!result.ok) return
                clearNotes(campaign.id)
                campaignChanged()
              }}
            >
              {guide.workingTeam === undefined && <option value="">{screen.id === 'dashboard' ? 'No one yet' : 'Choose a team…'}</option>}
              {guide.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.where})
                </option>
              ))}
            </select>
          </label>
        )}
        {teamNote && <span className="warning-text">{teamNote}</span>}
        <span className="spacer" />
        <ThemePicker theme={theme} onChange={setTheme} />
        <label>
          Mode{' '}
          <select value={mode} onChange={(e) => void changeMode(e.target.value as Mode)}>
            <option value="dev">Dev mode</option>
            <option value="player">Player mode</option>
          </select>
        </label>
      </header>

      <nav className="sidebar" aria-label="Screens">
        {GROUPS.map((group) => (
          <section key={group}>
            <h2>{group}</h2>
            {SCREENS.filter((s) => s.group === group && isListed(s, mode, guide?.ending)).map((s) => (
              <button
                key={s.id}
                className={['nav', s.parent && 'sub', s.id === screen.id && 'active'].filter(Boolean).join(' ')}
                onClick={() => go(s.id)}
                aria-current={s.id === screen.id ? 'page' : undefined}
              >
                {screenLabel(s, profile)}
                {s.id === 'approvals' && mode === 'dev' && guide && guide.waiting > 0 ? ` (${guide.waiting})` : ''}
                {s.id === 'players' && guide?.connections === 'bad' ? ' ⚠' : s.id === 'players' && guide?.connections === 'warn' ? ' •' : ''}
                {mode === 'player' && s.devOnly ? ' 🔒' : ''}
              </button>
            ))}
          </section>
        ))}
      </nav>

      <main className="workspace" key={`${guide?.workingTeam ?? 0}:${attempt}`}>
        {screen.id !== 'dashboard' && <NextStepBar guide={guide} profile={profile} screenId={screen.id} onGo={go} />}
        <ErrorBoundary key={screen.id} what="This screen" safe={SCREEN_SAFE}>
          {locked ? (
            <div className="panel">
              <h1>{screen.label}</h1>
              <div className="stamp">CLASSIFIED</div>
              <p>Locked in Player mode: this is the Game Master&apos;s screen and shows what your side would not know. Switch to Dev mode to open it.</p>
            </div>
          ) : screen.id === 'exchange' ? (
            <MissionExchange campaign={campaign} />
          ) : screen.briefer === 'reports' ? (
            <BriefingReports campaign={campaign} profile={profile} mode={mode} onShowOnMap={showOnMap} />
          ) : screen.briefer === 'missions' ? (
            <BriefingMissions campaign={campaign} profile={profile} mode={mode} title={screen.label} onShowOnMap={showOnMap} />
          ) : screen.id === 'tocmap' ? (
            <TocMap campaign={campaign} profile={profile} mode={mode} focus={mapFocus} onGo={go} />
          ) : screen.id === 'personnel' ? (
            <PersonnelScreen campaign={campaign} />
          ) : screen.id === 'journal' ? (
            <UnitJournal campaign={campaign} profile={profile} mode={mode} />
          ) : screen.id === 'record' ? (
            <CampaignRecordScreen campaign={campaign} />
          ) : screen.id === 'dashboard' ? (
            <Home campaign={campaign} profile={profile} guide={guide} mode={mode} onCampaign={updateCampaign} onGo={go} />
          ) : screen.id === 'setup' ? (
            <CampaignSetup campaign={campaign} profile={profile} mode={mode} onGo={go} />
          ) : screen.id === 'ending' ? (
            <EndingScreen campaign={campaign} mode={mode} />
          ) : screen.id === 'otherside' ? (
            <OtherSideScreen campaign={campaign} mode={mode} />
          ) : screen.id === 'after' ? (
            <AfterAction campaign={campaign} profile={profile} onCampaign={updateCampaign} onGo={go} />
          ) : screen.id === 'approvals' ? (
            <Approvals campaign={campaign} />
          ) : screen.id === 'ailog' ? (
            <AiHistory campaign={campaign} />
          ) : screen.id === 'operations' ? (
            <Operations campaign={campaign} profile={profile} onCampaign={updateCampaign} />
          ) : screen.id === 'blufor' ? (
            <MissionRoom campaign={campaign} profile={profile} onCampaign={updateCampaign} onGo={go} />
          ) : screen.id === 'theaters' ? (
            <TheatersScreen campaign={campaign} />
          ) : screen.id === 'opfor' ? (
            <AggressorScreen campaign={campaign} />
          ) : screen.id === 'forces' ? (
            <TaskOrganizationScreen campaign={campaign} mode={mode} profile={profile} />
          ) : screen.id === 'intel' ? (
            <KnowledgeScreen campaign={campaign} profile={profile} mode={mode} />
          ) : screen.id === 'timeline' ? (
            <DutyLog campaign={campaign} mode={mode} />
          ) : screen.id === 'assets' ? (
            <EnemyAssets campaign={campaign} />
          ) : screen.id === 'compositions' ? (
            <Compositions campaign={campaign} />
          ) : screen.id === 'rules' ? (
            <Rules campaign={campaign} />
          ) : screen.id === 'plan' ? (
            <CampaignPlanScreen campaign={campaign} />
          ) : (
            <PlayerAccess campaign={campaign} />
          )}
        </ErrorBoundary>
      </main>

      {unlock && (
        <div className="unlock-backdrop" onClick={() => setUnlock(undefined)}>
          <form
            className="panel unlock"
            role="dialog"
            aria-modal="true"
            aria-labelledby="unlock-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape') return setUnlock(undefined)
              if (e.key !== 'Tab') return
              // Tab goes round inside the box: what is behind it cannot be used until it is closed.
              const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('input, button:not(:disabled)')]
              const end = e.shiftKey ? stops[0] : stops[stops.length - 1]
              if (document.activeElement !== end) return
              e.preventDefault()
              ;(e.shiftKey ? stops[stops.length - 1] : stops[0])!.focus()
            }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault()
              void submitUnlock()
            }}
          >
            <h1 id="unlock-title">Dev mode</h1>
            <p>Dev mode shows the Game Master’s and the Aggressor’s information. This campaign needs the Dev mode password to open it.</p>
            <label className="field">
              Dev mode password
              <input
                type="password"
                autoFocus
                autoComplete="off"
                value={unlock.password}
                onChange={(e) => setUnlock({ ...unlock, password: e.target.value })}
              />
            </label>
            {unlock.message && <p className="issues error">✗ {unlock.message}</p>}
            <div className="button-row">
              <button type="submit" disabled={unlock.password === ''}>
                Switch to Dev Mode
              </button>
              <button type="button" className="secondary" onClick={() => setUnlock(undefined)}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      <footer className="statusbar">
        <span className="spacer" />
        <span>{campaign.id}</span>
        <span>{/^\d/.test(version) ? `v${version}` : version}</span>
      </footer>
    </div>
  )
}
