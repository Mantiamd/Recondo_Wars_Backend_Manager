import { useEffect, useState, type ReactNode } from 'react'
import type { MissionView, WorldView } from '../../shared/api'
import { forTeam, intelLines, isLiveItem, onMap, type BriefingView, type MissionItem } from '../../shared/briefing'
import type { CampaignSummary } from '../../shared/campaign'
import { BUTTONS } from '../../shared/guide'
import { choiceLabel, getGuidance } from '../../shared/guidance'
import { mapLabel } from '../../shared/maps'
import { dayOf, formatGameTime, supportOf, WEATHER_LABELS, weatherOn } from '../../shared/mission'
import { kindWords } from '../../shared/recipes'
import { blurGrids, gridWords, itemGrid, playersGrid } from '../../shared/squares'
import { nameOf, theaterOfMap, type WorldRecord } from '../../shared/world'
import { LeadMan } from '../BoardView'
import { IntelBehind } from './Briefing'

// What the S-3 Shop and Home share of getting a mission: the leads on offer, a call-out, the map, and who goes in what
// weather. All of it is what the team itself would know.

// The leads the team may pick from for its next mission, with what stands behind each.
export function useLeads(campaign: CampaignSummary, mission: MissionView): { briefing?: BriefingView; leads: MissionItem[] } {
  const [briefing, setBriefing] = useState<BriefingView>()
  useEffect(() => {
    void window.rwbm.getBriefing(campaign.id).then((r) => setBriefing(r.ok ? r.briefing : undefined))
  }, [campaign.id, mission])
  const leads = (briefing?.missions ?? []).filter((i) => i.kind === 'leads' && (i.status === 'open' || i.status === 'accepted') && isLiveItem(i, briefing!.leadCycle) && forTeam(i, mission.workingTeam) && onMap(i, mission.mission.map))
  return { ...(briefing ? { briefing } : {}), leads }
}

// One lead. `children` is how it is picked, which differs by screen.
export function LeadCard({ campaign, mission, briefing, item, selected, children }: { campaign: CampaignSummary; mission: MissionView; briefing: BriefingView; item: MissionItem; selected: boolean; children?: ReactNode }) {
  return (
    <article className="brief-card">
      <header>
        {selected && <span className="tag status-selected">Selected</span>}
        <strong>{choiceLabel(getGuidance(campaign.profileId).missionTypes, item.missionType)}</strong>
        {kindWords(item.targetKind) && <span>: {kindWords(item.targetKind)}</span>}
        <span>· {blurGrids(item.target)}</span>
        {playersGrid(item.grid) && <span className="muted">· grid square {playersGrid(item.grid)}</span>}
      </header>
      <LeadMan who={briefing.people?.[item.id]} />
      <p className="brief-body">{blurGrids(item.summary)}</p>
      <IntelBehind lines={intelLines(item, briefing.reports, { gameTime: mission.time, cycle: briefing.leadCycle }).map(blurGrids)} />
      {children}
    </article>
  )
}

// A call-out for the team: waiting to be answered or left to another unit, or answered and to be planned.
export function CallOutCard({ campaign, mission, busy, onAnswer }: { campaign: CampaignSummary; mission: MissionView; busy: boolean; onAnswer: (take: boolean) => void }) {
  const { callOut } = mission
  if (!callOut) return null
  const guidance = getGuidance(campaign.profileId)
  const grid = itemGrid({ ...callOut, callOut: true }, guidance)
  return (
    <div className="callout-card">
      <h2>{callOut.answered ? 'Answering a call-out' : 'Call-out'}</h2>
      <p>
        <strong>
          {choiceLabel(guidance.missionTypes, callOut.missionType)}: {blurGrids(callOut.target)}
        </strong>
        {grid ? ` in ${gridWords(grid)}` : ''}
        {callOut.map && campaign.maps.length > 1 ? `, ${mapLabel(callOut.map)}` : ''}
      </p>
      <p>{blurGrids(callOut.summary)}</p>
      {callOut.answered ? (
        <p className="muted">The {guidance.order.document} is written for this call-out alone.</p>
      ) : (
        <>
          <p className="muted">It takes the place of the mission you were going to get. Answer it, or say not tonight and another unit goes; either way the campaign will show what came of it.</p>
          <div className="button-row">
            <button onClick={() => onAnswer(true)} disabled={busy}>
              {BUTTONS.answerCallOut}
            </button>
            <button className="secondary" onClick={() => onAnswer(false)} disabled={busy}>
              {BUTTONS.notTonight}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

// Which map the next mission is planned on, for a campaign with several.
export function MapChoice({ campaign, mission, world, onChoose }: { campaign: CampaignSummary; mission: MissionView; world: WorldView; onChoose: (map: string) => void }) {
  if (campaign.maps.length < 2) return null
  const several = world.state.theater.length > 1
  return (
    <label className="field">
      <span>Area of operations for the next mission</span>
      <select value={mission.mission.map} onChange={(e) => onChoose(e.target.value)}>
        {campaign.maps.map((map) => {
          const theater = several ? theaterOfMap(world.state, map) : undefined
          return (
            <option key={map} value={map}>
              {mapLabel(map)}
              {theater ? ` (${nameOf('theater', theater.values)})` : ''}
            </option>
          )
        })}
      </select>
      <span className="muted">The mission is planned on this map{several ? ', from that theater’s own situation' : ''}. Each map has its own Arma mission folder.</span>
    </label>
  )
}

const people = (list: WorldRecord[]): string => list.map((p) => [p.values.rank, nameOf('person', p.values)].filter(Boolean).join(' ')).join(', ')

// When, who and in what weather, above the order.
export function GoingOut({ mission, world }: { mission: MissionView; world: WorldView }) {
  const m = mission.mission
  const going = world.state.team.find((t) => t.id === m.team)
  const weather = m.forecast && weatherOn(m.forecast, dayOf(m))
  return (
    <>
      {going && (
        <p>
          {formatGameTime(mission.time)} · Going out: <strong>{nameOf('team', going.values)}</strong>
          {' · '}
          {people(world.state.person.filter((p) => m.party?.includes(p.id)))}
          {(m.support ?? []).length > 0 && ` · In support: ${people(supportOf(m, world.state.person))}`}
        </p>
      )}
      {weather && (
        <p>
          Weather for day {dayOf(m)}: <strong>{WEATHER_LABELS[weather.weather]}</strong>
          {weather.note ? `. ${weather.note}` : ''}
        </p>
      )}
    </>
  )
}
