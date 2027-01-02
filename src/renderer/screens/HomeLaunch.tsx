import { useEffect, useState } from 'react'
import type { LaunchView, LaunchWay } from '../../shared/api'
import { BUTTONS } from '../../shared/guide'
import { isReady } from '../../shared/home'
import { acceptsTasking, isNews, issueTheOrder } from '../../shared/issueOrder'
import { dayOf } from '../../shared/mission'
import { campaignChanged } from '../campaignChanged'
import { BriefBody, CopyButton, FragoList } from './Brief'
import { abandonSession, useResults } from './debriefParts'
import { abandonItem, IssuedParts, StepPage, useRetry, wordsOf, type Here, type WrongItem } from './homeParts'
import { NeedsGameMaster } from './HomeReportIn'
import { GoingOut } from './missionParts'
import { folderReady, MissionFolder } from './playParts'

// Steps 2 and 3 of Home (docs/EASE_OF_USE_PROPOSAL.md sections 5 and 6): the order is read and issued with one press, and
// the mission goes to where it is played and comes back with its results.

// The order as the team reads it.
export function OrderPage({ here }: { here: Here }) {
  const { mission, world, onGo } = here
  const { brief, fragos } = mission.mission
  return (
    <>
      <GoingOut mission={mission} world={world} />
      <FragoList fragos={fragos} />
      {brief ? (
        <section className="panel">
          <div className="button-row home-order-tools">
            <button className="secondary" onClick={() => onGo('tocmap')}>
              See It on the Map
            </button>
            <CopyButton brief={brief} />
          </div>
          <BriefBody brief={brief} photos={mission.photos} />
        </section>
      ) : (
        <p className="muted">This mission was built by hand and has no order.</p>
      )}
    </>
  )
}

export function IssueOrder({ here }: { here: Here }) {
  const { campaign, mission, ai, site, kept, mode, onGo, onCampaign, run, reload } = here
  const { item, flow, order } = wordsOf(here)
  const m = mission.mission
  const day = dayOf(m)
  // Ticked while the order is news to the players: on day 1, and on a later day only when a FRAGO came for it.
  const [ticked, setTicked] = useState<boolean>()
  const post = ticked ?? isNews(m)
  const inFolder = folderReady(mission)
  const ready = isReady(mission, ai.ready)

  const issue = async () => {
    await run(async (say) => {
      const done = await issueTheOrder(window.rwbm, campaign.id, { saveAs: !inFolder, ...(site.posts ? { post } : {}), flow, item }, say)
      if (!done.ok) return { ok: done.canceled === true, message: done.canceled ? '' : done.message, cost: 0 }
      kept.keepParts(done.view.mission, done.parts)
      onCampaign(done.view.campaign)
      return { ok: true, message: '', cost: 0 }
    })
  }
  const does = [inFolder ? 'Writes rw_import.txt into the mission folder' : 'Asks where to save rw_import.txt', ...(acceptsTasking(m, flow) ? [`accepts the ${item}`] : []), ...(site.publishes ? ['updates the players’ site'] : [])]

  return (
    <StepPage
      here={here}
      title={day > 1 ? `Day ${day}` : BUTTONS.issueOrder}
      lead={
        day > 1
          ? `The team is still in the field and the order stands. Day ${day} is ready to go to the game.${isNews(m) ? ' A FRAGO came in for it.' : ''}`
          : `Read the ${order}, then issue it to the team and the game.`
      }
      say={ready ? `${does.length > 1 ? `${does.slice(0, -1).join(', ')} and ${does.at(-1)}` : does[0]}.` : <span className="warning-text">Something in the mission has to be put right first.</span>}
      extra={
        site.posts ? (
          <label>
            <input type="checkbox" checked={post} onChange={(e) => setTicked(e.target.checked)} /> Post the order to Discord
          </label>
        ) : mode === 'dev' ? (
          <span>
            Posting to Discord is not set up:{' '}
            <button className="link" onClick={() => onGo('players')}>
              Player Access
            </button>
          </span>
        ) : undefined
      }
      main={{ label: BUTTONS.issueOrder, onPress: () => void issue(), disabled: !ready }}
    >
      {!ready && (
        <p>
          <NeedsGameMaster here={here} />
        </p>
      )}
      {!inFolder && (
        <section className="home-card">
          <h2>Where does the mission file go?</h2>
          <MissionFolder campaign={campaign} mission={mission} reload={reload} />
        </section>
      )}
      <OrderPage here={here} />
    </StepPage>
  )
}

// Posting the order again, from Something Wrong?
export function useRepost(here: Here): WrongItem[] {
  const { again } = useRetry(here)
  if (!here.site.posts) return []
  return [
    {
      label: 'Post the order to Discord again',
      onPress: () => void again('discord').then((part) => here.setNote({ ok: part.state === 'done', text: `${part.text}.` }))
    }
  ]
}

const WAYS: { way: LaunchWay; title: string; text: string }[] = [
  { way: 'pack', title: 'Pack it, and I upload it', text: 'The app packs the mission folder into one PBO file and puts it where you say.' },
  { way: 'none', title: 'No packing', text: 'I host on this PC, straight from the mission folder.' }
]

export function useLaunch(here: Pick<Here, 'campaign' | 'mission'>): [LaunchView | undefined, (next: LaunchView) => void] {
  const [launch, setLaunch] = useState<LaunchView>()
  useEffect(() => {
    void window.rwbm.launch(here.campaign.id).then(setLaunch)
  }, [here.campaign.id, here.mission])
  return [launch, setLaunch]
}

const fileName = (path: string) => path.split(/[\\/]/).at(-1)!
const placeOf = (launch: LaunchView) => (launch.onDesktop ? 'on your Desktop' : `in ${launch.folder}`)

// The PBO as it was packed, in the list of what was done.
export function PackedLine({ here, launch }: { here: Here; launch: LaunchView | undefined }) {
  if (!launch?.packed) return null
  return (
    <li>
      <span className="ok">
        ✓ {fileName(launch.packed.path)} is {placeOf(launch)}
      </span>
      <button
        className="secondary"
        onClick={async () => {
          const shown = await window.rwbm.showPacked(here.campaign.id)
          if (!shown.ok) here.setNote({ ok: false, text: shown.message })
        }}
      >
        Show It in the Folder
      </button>
    </li>
  )
}

// `redo`: results are in already and are being brought in again; `onDone` goes back to the debrief.
export function Launch({ here, redo, onDone }: { here: Here; redo: boolean; onDone: () => void }) {
  const { campaign, mission, kept, run, setNote, reload, onCampaign } = here
  const m = mission.mission
  const [launch, setLaunch] = useLaunch(here)
  // The user is looking at the ways again after choosing one.
  const [choosing, setChoosing] = useState(false)
  const { paste, setPaste, save, fromLog } = useResults(campaign, reload, setNote)
  const repost = useRepost(here)
  const take = async (taken: Promise<boolean>) => {
    if (await taken) onDone()
  }

  const packing = !redo && launch?.way === 'pack' && !launch.packed && !kept.launched
  const atWays = launch !== undefined && (packing || choosing)
  const hostedHere = launch?.way === 'none'

  const choose = async (way: LaunchWay) => {
    const result = await window.rwbm.setLaunchWay(campaign.id, way)
    setNote(result.ok ? undefined : { ok: false, text: result.message })
    if (result.ok) setLaunch(result.launch)
  }
  const folder = async () => {
    const result = await window.rwbm.chooseLaunchFolder(campaign.id)
    setNote(result.ok || result.canceled ? undefined : { ok: false, text: result.message })
    if (result.ok) setLaunch(result.launch)
  }
  const pack = async (replace = false): Promise<void> => {
    let ask: string | undefined
    await run(async (say) => {
      say(`Packing ${launch?.file ?? 'the mission'}…`)
      const result = await window.rwbm.packMission(campaign.id, replace)
      if (result.ok) {
        setLaunch(result.launch)
        kept.setToday({ launched: true })
        setChoosing(false)
        return { ok: true, message: '', cost: 0 }
      }
      if (result.replace) ask = result.message
      return { ok: result.replace === true, message: result.replace ? '' : result.message, cost: 0 }
    })
    if (ask !== undefined && window.confirm(ask)) await pack(true)
  }

  const wrong: WrongItem[] = redo ? [] : [
    {
      label: 'Change the mission (back to a draft)',
      onPress: async () => {
        const result = await window.rwbm.reopenMission(campaign.id)
        setNote(result.ok ? { ok: true, text: 'Back to a draft. Nothing is in play until you issue it again.' } : { ok: false, text: result.message })
        await reload()
        campaignChanged()
      }
    },
    ...repost,
    {
      label: BUTTONS.saveCopy,
      onPress: async () => {
        const result = await window.rwbm.saveImportCopy(campaign.id)
        if (result.ok || !result.canceled) setNote({ ok: result.ok, text: result.message ?? 'Saved.' })
      }
    },
    {
      label: 'There are no results to bring in',
      onPress: () => kept.setToday({ noResults: true }),
      ask: { question: 'Debrief without results? The campaign learns nothing of what happened in the game, and the team cannot stay out another day.', yes: 'Debrief Without Them' }
    },
    abandonItem((reason) => void abandonSession(campaign, reason, { onCampaign, reload, setNote }))
  ]

  if (atWays)
    return (
      <StepPage
        here={here}
        title="Launch"
        say={launch.way === 'none' ? 'The mission folder already has everything.' : launch.problem ? <span className="warning-text">{launch.problem}</span> : `Puts ${launch.file} ${placeOf(launch)}.`}
        main={launch.way === 'none' ? { label: 'Ready to Play', onPress: () => setChoosing(false) } : { label: BUTTONS.pack, onPress: () => void pack(), disabled: launch.problem !== undefined }}
        {...(launch.way === 'pack'
          ? {
              second: {
                label: launch.packed || kept.launched ? 'Leave It as It Is' : 'It Is Already on the Server',
                onPress: () => {
                  if (!launch.packed) kept.setToday({ launched: true })
                  setChoosing(false)
                }
              }
            }
          : {})}
        wrong={wrong}
      >
        <IssuedParts here={here}>
          <PackedLine here={here} launch={launch} />
        </IssuedParts>
        <section className="home-card">
          <h2>How does the mission get to where it is played?</h2>
          <p className="muted">The app remembers your choice.</p>
          <div className="home-grid">
            {WAYS.map(({ way, title, text }) => (
              <div key={way} className="home-pick">
                <input type="radio" id={`way-${way}`} name="way" checked={launch.way === way} onChange={() => void choose(way)} />
                <div>
                  <label htmlFor={`way-${way}`}>
                    <strong>{title}</strong>
                    <br />
                    {text}
                  </label>
                  {way === 'pack' && launch.way === 'pack' && (
                    <p>
                      Goes to: <strong>{launch.onDesktop ? 'your Desktop' : launch.folder}</strong>{' '}
                      <button className="link" onClick={() => void folder()}>
                        Change Folder…
                      </button>
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
          {launch.way === 'pack' && !folderReady(mission) && <MissionFolder campaign={campaign} mission={mission} reload={reload} />}
        </section>
      </StepPage>
    )

  const pasted = paste.trim() !== ''
  return (
    <StepPage
      here={here}
      title={redo ? 'Bring the Results In Again' : 'In the Field'}
      {...(redo ? { lead: 'What you bring in now replaces the results there are. What you have filled in of the debrief stays.' } : {})}
      say={
        pasted
          ? 'Takes in what you pasted, and goes on to the debrief.'
          : hostedHere
            ? 'Reads the results from this PC’s own Arma log. No #rwexport needed.'
            : 'Paste the results first, or read them from the server’s log.'
      }
      main={
        pasted
          ? { label: BUTTONS.saveResults, onPress: () => void take(save()) }
          : hostedHere
            ? { label: BUTTONS.getResults, onPress: () => void take(fromLog(true)) }
            : { label: BUTTONS.saveResults, onPress: () => void take(save()), disabled: true }
      }
      {...(redo
        ? {
            extra: (
              <span>
                <button className="link" onClick={onDone}>
                  Keep the Results There Are
                </button>
              </span>
            )
          }
        : {})}
      second={{ label: BUTTONS.resultsFromLog, onPress: () => void take(fromLog()) }}
      wrong={wrong}
    >
      <IssuedParts here={here}>
        <PackedLine here={here} launch={launch} />
      </IssuedParts>
      {!redo && (
        <section className="home-card">
          <h2>Next: play it</h2>
          <p>
            {hostedHere
              ? 'Host the mission in Arma from its mission folder and play.'
              : launch?.packed
                ? `Stop the server, upload ${fileName(launch.packed.path)} over the old one, then start the server and play.`
                : 'With the mission on the server, start it and play.'}{' '}
            Come back here when the session is over.{' '}
            {launch && (
              <button className="link" onClick={() => setChoosing(true)}>
                {launch.packed ? 'Pack It Again, or Change How It Gets There' : 'Change How the Mission Gets There'}
              </button>
            )}
          </p>
        </section>
      )}
      <section className="home-card">
        <h2>
          <label htmlFor="results">Results{dayOf(m) > 1 ? ` of day ${dayOf(m)}` : ''}</label>
        </h2>
        <p className="muted">
          An admin types <code>#rwexport</code> in Arma’s chat and copies all of the text from the window that opens. Or choose the RPT log of the machine that hosted it.
        </p>
        <textarea id="results" rows={3} className="mono" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste the #rwexport text here" />
      </section>
    </StepPage>
  )
}
