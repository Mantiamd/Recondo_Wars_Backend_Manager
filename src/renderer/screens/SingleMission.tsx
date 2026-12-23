import { useEffect, useState, type ReactNode } from 'react'
import { getAggressor } from '../../shared/aggressors'
import type { CampaignSummary } from '../../shared/campaign'
import { BUTTONS } from '../../shared/guide'
import { getGuidance } from '../../shared/guidance'
import { mapLabel } from '../../shared/maps'
import { formatGameTime, MAX_GUIDANCE, WEATHER_LABELS, weatherOn } from '../../shared/mission'
import type { CampaignProfile } from '../../shared/profiles'
import { generateSingle } from '../../shared/runThrough'
import type { CampaignAssets } from '../../shared/assets/campaign'
import { targetKind as kindOfId } from '../../shared/recipes'
import { singleKind, singleKinds, singleTypes } from '../../shared/single'
import { nameOf } from '../../shared/world'
import { HomeBasesPanel } from '../HomeBases'
import { logoFor } from '../logos'
import { TeamPatch, usePatches } from '../TeamPatch'
import { useWorld } from '../WorldRecords'
import { BriefBody, CopyButton } from './Brief'
import { EnemyAssets } from './EnemyAssets'
import { MissingMapData } from './MapLibrary'
import { Operations } from './Operations'
import { folderReady, Message, MissionFolder, usePlay, Working } from './playParts'
import { useRun } from '../runs'
import { AiSettings } from './Settings'
import { TocMap } from './TocMap'
import { ShowOnSite } from './OpenBoards'
import { fieldedAt, ruleContext } from '../../shared/rules'
import { mayLeave, useUnsaved } from '../unsaved'
import { ErrorBoundary } from '../ErrorScreen'

// A single mission's own window (shared/single.ts). It has no Player and Dev modes: the order is what you see, and
// where the enemy is stays out of sight until you ask for it, so the person who generated the mission can play it.

export const SINGLE_BUTTONS = {
  generate: 'Generate the Mission',
  again: 'Generate a New One…',
  reveal: 'Show Enemy Placements',
  postOrder: 'Post the Order to Discord',
  keepWebhook: 'Keep This Webhook',
  changeWebhook: 'Change Webhook',
  forgetWebhook: 'Forget It'
}

const TABS = [
  { id: 'mission', label: 'Mission' },
  { id: 'map', label: 'Operations Map' },
  { id: 'placements', label: 'Enemy placements', secret: true },
  { id: 'assets', label: 'Enemy assets' }
] as const

type TabId = (typeof TABS)[number]['id']

const REVEAL_QUESTION = 'This shows where the enemy is and what the mission holds. If you mean to play it yourself, it will spoil it. Show it?'

function MissionTab({ campaign, profile, onCampaign, onTab }: { campaign: CampaignSummary; profile: CampaignProfile; onCampaign: (campaign: CampaignSummary) => void; onTab: (tab: TabId) => void }) {
  const { mission, ai, reload } = usePlay(campaign)
  const [world, setWorld] = useWorld(campaign)
  const patches = usePatches(campaign.id, world)
  const { busy, note, setNote, run } = useRun(campaign.id, 'single')
  const [type, setType] = useState<string>()
  const [kindChosen, setKindChosen] = useState<string>()
  const [notes, setNotes] = useState<string>()
  // The enemy's assets, for the types and target kinds it can be given.
  const [assets, setAssets] = useState<CampaignAssets>()
  useEffect(() => {
    void window.rwbm.campaignAssets(campaign.id).then(setAssets)
  }, [campaign.id])
  const asked = mission?.mission
  useUnsaved(
    'what you asked of the mission',
    asked !== undefined && ((type !== undefined && type !== (asked.missionType ?? '')) || (kindChosen !== undefined && kindChosen !== asked.targetKind) || (notes !== undefined && notes.trim() !== asked.guidance.trim()))
  )

  if (!mission || !ai || !world) return <div className="panel">Loading…</div>

  const guidance = getGuidance(campaign.profileId)
  const order = guidance.order.document
  const m = mission.mission
  const brief = m.brief
  const inPlay = m.status !== 'draft'
  const errors = mission.issues.filter((i) => i.level === 'error').length
  const ready = m.instructions.length > 0 && errors === 0 && brief !== undefined
  const going = world.state.team.find((t) => t.id === m.team) ?? world.state.team[0]
  const people = world.state.person.filter((p) => (m.party ? m.party.includes(p.id) : false))
  // What the author's rules forbid at the mission's date and on its map is not offered (an SR-71 before 1968).
  const fielded = fieldedAt(assets, campaign.profileId, ruleContext(m.time ?? campaign.gameTime, [m.map]))
  const types = singleTypes(campaign.profileId, fielded)
  const wantedType = type ?? m.missionType ?? ''
  const askedType = types.some((t) => t.id === wantedType) ? wantedType : ''
  const kinds = askedType ? singleKinds(campaign.profileId, askedType, fielded) : []
  const askedKind = askedType ? singleKind(campaign.profileId, askedType, kindChosen ?? m.targetKind, fielded) : undefined
  const askedNotes = notes ?? m.guidance

  // What is asked for is kept on the mission, so the planner reads it from there.
  const saveAsk = async (): Promise<boolean> => {
    if (askedType === (m.missionType ?? '') && askedKind === m.targetKind && askedNotes === m.guidance) return true
    const { missionType: _old, targetKind: _oldKind, ...rest } = m
    const saved = await window.rwbm.saveMission(campaign.id, { ...rest, guidance: askedNotes.trim(), ...(askedType ? { missionType: askedType } : {}), ...(askedKind ? { targetKind: askedKind } : {}) })
    if (!saved.ok) setNote({ ok: false, text: saved.message })
    return saved.ok
  }
  const generate = async (again: boolean) => {
    if (again && !window.confirm('The mission and its order are thrown away and a new mission is planned from what you ask for here. It is billed to your API key. Go on?')) return
    if (!(await saveAsk())) return
    await run((say) => generateSingle(window.rwbm, campaign.id, { briefer: profile.briefer.title, order }, say, again))
    setType(undefined)
    setKindChosen(undefined)
    setNotes(undefined)
    await reload()
  }
  const issue = async (saveAs: boolean) => {
    const result = await window.rwbm.issueMission(campaign.id, saveAs)
    if (!result.ok) return result.canceled ? undefined : setNote({ ok: false, text: result.message })
    onCampaign(result.campaign)
    await reload()
    setNote({
      ok: true,
      text: saveAs
        ? 'rw_import.txt is saved. Put it into the mission folder under that name (or send it to whoever hosts the mission), then load the mission in Arma and play it.'
        : 'rw_import.txt is written. Load the mission in Arma and play it.'
    })
  }
  const saveCopy = async () => {
    const result = await window.rwbm.saveImportCopy(campaign.id)
    if (result.ok || !result.canceled) setNote({ ok: result.ok, text: result.message ?? 'Saved.' })
  }
  const takeBack = async () => {
    const result = await window.rwbm.reopenMission(campaign.id)
    setNote(result.ok ? { ok: true, text: 'The mission is a draft again. Write the file again when you have changed it.' } : { ok: false, text: result.message })
    await reload()
  }

  const ask = (
    <>
      <label className="field">
        Type of mission
        <select value={askedType} onChange={(e) => setType(e.target.value)} disabled={busy !== undefined}>
          <option value="">Planner&apos;s choice</option>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      {kinds.length > 1 && (
        <label className="field">
          About
          <select value={askedKind} onChange={(e) => setKindChosen(e.target.value)} disabled={busy !== undefined}>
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
        <textarea rows={3} maxLength={MAX_GUIDANCE} value={askedNotes} onChange={(e) => setNotes(e.target.value)} disabled={busy !== undefined} placeholder="e.g. A quiet one in the hills in the north-west, with a river to cross." />
      </label>
      <p className="muted">These go to the planner only. The {order} is written from your side&apos;s picture and names the type of mission, never your notes.</p>
    </>
  )

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h1>
            {campaign.name}: {order}
          </h1>
          {brief && (
            <button className="secondary" onClick={() => onTab('map')}>
              See It on the Map
            </button>
          )}
          {brief && <CopyButton brief={brief} />}
        </div>
        <p>
          {mapLabel(m.map)} · {formatGameTime(mission.time)}
          {going ? (
            <>
              {' '}
              · Going out: <TeamPatch src={patches[going.id]} name={nameOf('team', going.values)} />
              <strong>{nameOf('team', going.values)}</strong>
              {people.length > 0 ? ` · ${people.map((p) => [p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' ')).join(', ')}` : ''}
            </>
          ) : null}
        </p>
        {/* Wanted whenever the Eden mission is set up, before or after the file is sent, so it is always here. */}
        <p>
          Campaign ID: <code>{campaign.id}</code>{' '}
          <button
            className="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(campaign.id)
              setNote({ ok: true, text: 'Campaign ID copied. Paste it into the Campaign ID field of the mission’s RW Core module in Eden.' })
            }}
          >
            Copy
          </button>
        </p>
        {inPlay ? (
          <p>
            The mission has been sent to the game. Load it in Arma and play it.{' '}
            <button className="secondary" onClick={() => void saveCopy()}>
              {BUTTONS.saveCopy}
            </button>{' '}
            <button className="secondary" onClick={() => void takeBack()} disabled={m.status !== 'issued'}>
              Take It Back to Change It
            </button>
          </p>
        ) : ready ? (
          <p className="muted">Read the order, then send the mission to the game below.</p>
        ) : (
          <>
            <p className="muted">
              No mission has been generated yet. The planner reads the map, lays out the enemy and what the team is sent to do, and the {profile.briefer.title}{' '}
              writes the {order}. It takes a few minutes and is billed to your API key.
            </p>
            {ask}
            <div className="button-row">
              <button onClick={() => void generate(false)} disabled={busy !== undefined || !ai.ready}>
                {SINGLE_BUTTONS.generate}
              </button>
              {!ai.ready && <span className="warning-text">{ai.notReady}</span>}
            </div>
            {!ai.ready && <AiSettings onChanged={() => void reload()} />}
            <MissingMapData campaign={campaign} />
            {m.instructions.length > 0 && errors > 0 && (
              <p className="warning-text">
                A mission was planned but has {errors === 1 ? 'a problem' : `${errors} problems`} to fix. Either generate again, or open{' '}
                <button className="link" onClick={() => onTab('placements')}>
                  Enemy Placements
                </button>{' '}
                to put it right.
              </p>
            )}
          </>
        )}
        <Working line={busy} />
        <Message note={note} />
        {brief && m.forecast && (
          <p>
            Weather: <strong>{WEATHER_LABELS[weatherOn(m.forecast, 1)!.weather]}</strong>
            {weatherOn(m.forecast, 1)!.note ? `. ${weatherOn(m.forecast, 1)!.note}` : ''}
          </p>
        )}
        {brief && <BriefBody brief={brief} photos={mission.photos} />}
      </section>

      {brief && <DiscordPost campaign={campaign} order={order} />}
      <ShowOnSite campaignId={campaign.id} />

      {ready && !inPlay && (
        <section className="panel">
          <h1>Send it to the game</h1>
          <MissionFolder campaign={campaign} mission={mission} reload={reload} />
          <div className="button-row">
            {folderReady(mission) && <button onClick={() => void issue(false)}>{BUTTONS.issue}</button>}
            <button className={folderReady(mission) ? 'secondary' : undefined} onClick={() => void issue(true)}>
              {BUTTONS.saveAs}
            </button>
          </div>
          <p className="muted">
            {folderReady(mission) ? `“${BUTTONS.issue}” writes the mission into the folder above, replacing any rw_import.txt already there. ` : ''}“{BUTTONS.saveAs}”
            saves it wherever you choose, to put into the mission folder yourself or send to whoever hosts the mission; the game reads it only from the mission
            folder, named rw_import.txt.
          </p>
        </section>
      )}

      {ready && !inPlay && (
        <section className="panel">
          <h1>Not the mission you wanted?</h1>
          {ask}
          <div className="button-row">
            <button className="secondary" onClick={() => void generate(true)} disabled={busy !== undefined || !ai.ready}>
              {SINGLE_BUTTONS.again}
            </button>
          </div>
        </section>
      )}

      {world && <HomeBasesPanel campaign={campaign} view={world} onView={setWorld} />}
    </>
  )
}

// Posts the order to a Discord channel as an attached text file, with the file photos the order shows (the user's
// choice of 9 December 2026). The players' order only: what the window shows above, never the enemy's placements.
// The webhook is kept in this mission's file; the window is only ever told its last digits.
function DiscordPost({ campaign, order }: { campaign: CampaignSummary; order: string }) {
  const [hint, setHint] = useState<string | undefined>()
  const [loaded, setLoaded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string }>()

  useEffect(() => {
    let live = true
    void window.rwbm.singleDiscord(campaign.id).then((view) => {
      if (!live) return
      setHint(view.hint)
      setLoaded(true)
    })
    return () => {
      live = false
    }
  }, [campaign.id])

  const keep = async (value: string) => {
    setBusy(true)
    const result = await window.rwbm.setSingleDiscord(campaign.id, value)
    setBusy(false)
    if (!result.ok) return setNote({ ok: false, text: result.message })
    setHint(result.hint)
    setEditing(false)
    setUrl('')
    setNote({ ok: true, text: result.hint ? `Kept. The order will be posted to webhook ${result.hint}.` : 'The webhook is forgotten.' })
  }
  const post = async () => {
    setBusy(true)
    setNote(undefined)
    const result = await window.rwbm.postSingleOrder(campaign.id)
    setBusy(false)
    setNote(result.ok ? { ok: true, text: result.message ?? 'Posted.' } : { ok: false, text: result.message })
  }

  if (!loaded) return null
  const asking = editing || !hint
  return (
    <section className="panel">
      <h1>Post the {order} to Discord</h1>
      <p className="muted">
        Posts the {order} as it stands now to a Discord channel, as an attached text file, with the file photos shown above. Only the {order}: never where the
        enemy is. Post it again after a change and the channel gets the new one as a new post.
      </p>
      {asking ? (
        <>
          <label className="field">
            The channel&apos;s webhook (in Discord: the channel&apos;s settings, Integrations, Webhooks, Copy Webhook URL)
            <input type="password" autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://discord.com/api/webhooks/…" disabled={busy} />
          </label>
          <div className="button-row">
            <button onClick={() => void keep(url)} disabled={busy || url.trim() === ''}>
              {SINGLE_BUTTONS.keepWebhook}
            </button>
            {hint && (
              <button className="secondary" onClick={() => setEditing(false)} disabled={busy}>
                Cancel
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="button-row">
          <button onClick={() => void post()} disabled={busy}>
            {SINGLE_BUTTONS.postOrder}
          </button>
          <span className="muted">Webhook {hint}</span>
          <button className="secondary" onClick={() => setEditing(true)} disabled={busy}>
            {SINGLE_BUTTONS.changeWebhook}
          </button>
          <button className="secondary" onClick={() => void keep('')} disabled={busy}>
            {SINGLE_BUTTONS.forgetWebhook}
          </button>
        </div>
      )}
      <Message note={note} />
    </section>
  )
}

export function SingleMissionShell({
  campaign,
  profile,
  version,
  attempt,
  themePicker,
  onCampaign,
  onLeave
}: {
  campaign: CampaignSummary
  profile: CampaignProfile
  version: string
  // Changes when the open tab is to be drawn afresh, after something it asked for failed.
  attempt: number
  themePicker: ReactNode
  onCampaign: (campaign: CampaignSummary) => void
  onLeave: () => void
}) {
  const [tab, setTab] = useState<TabId>('mission')
  // Agreed to once per opening; closing the mission hides the placements again.
  const [revealed, setRevealed] = useState(false)

  useEffect(() => {
    setTab('mission')
    setRevealed(false)
  }, [campaign.id])

  const go = (next: TabId) => {
    if (next === tab || !mayLeave()) return
    if (next === 'placements' && !revealed) {
      if (!window.confirm(REVEAL_QUESTION)) return
      setRevealed(true)
    }
    setTab(next)
  }

  return (
    <div className="shell">
      <header className="topbar">
        <strong>RW Backend Manager</strong>
        <span className="with-emblem">
          <img className="emblem-sm" src={logoFor(profile.emblem).emblem} alt="" />
          {campaign.name}
        </span>
        <span className="tag">Single mission</span>
        <span className="tag">{profile.label}</span>
        <span className="muted with-emblem">
          vs
          <img className="emblem-sm" src={logoFor(getAggressor(campaign.aggressorId).emblem).emblem} alt="" />
          {getAggressor(campaign.aggressorId).label}
        </span>
        <button className="link" onClick={() => mayLeave() && onLeave()}>
          Main Menu
        </button>
        <span className="spacer" />
        {themePicker}
      </header>

      <nav className="sidebar" aria-label="Screens">
        <section>
          <h2>Single Mission</h2>
          {TABS.map((t) => (
            <button key={t.id} className={t.id === tab ? 'nav active' : 'nav'} onClick={() => go(t.id)} aria-current={t.id === tab ? 'page' : undefined}>
              {t.label}
              {'secret' in t && !revealed ? ' 🔒' : ''}
            </button>
          ))}
        </section>
      </nav>

      <main className="workspace">
        <ErrorBoundary key={`${tab}:${attempt}`} what="This screen" safe="Your mission is saved on this computer. Only what was typed on this screen and not saved may be lost.">
          {tab === 'mission' ? (
            <MissionTab campaign={campaign} profile={profile} onCampaign={onCampaign} onTab={go} />
          ) : tab === 'map' ? (
            <TocMap campaign={campaign} profile={profile} mode="player" onGo={() => go('mission')} />
          ) : tab === 'placements' ? (
            <Operations campaign={campaign} profile={profile} onCampaign={onCampaign} />
          ) : (
            <EnemyAssets campaign={campaign} />
          )}
        </ErrorBoundary>
      </main>

      <footer className="statusbar">
        <span className="spacer" />
        <span>{campaign.id}</span>
        <span>{/^\d/.test(version) ? `v${version}` : version}</span>
      </footer>
    </div>
  )
}
