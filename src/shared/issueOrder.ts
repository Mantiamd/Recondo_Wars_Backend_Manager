import type { MissionView, RwbmApi } from './api'
import { acceptedFor } from './briefing'
import { isPatrol } from './guidance'
import { dayOf, type Mission } from './mission'

// Issue the Order (Home; docs/EASE_OF_USE_PROPOSAL.md section 5): one press writes rw_import.txt, which accepts the
// tasking, updates the players' site and, when ticked, posts a link to the order to Discord. Only the file has to work:
// each of the others is told of by itself and can be tried again, and none of them holds the mission up.

export type IssueApi = Pick<RwbmApi, 'issueMission' | 'getBriefing' | 'boardsStatus' | 'publishBoards' | 'siteSetup' | 'postOrder'>

export interface IssuePart {
  id: 'file' | 'accept' | 'site' | 'discord'
  // left: not done, because it is not set up or was not asked for. Nothing is wrong.
  state: 'done' | 'failed' | 'left'
  text: string
  // The site holds something this app did not publish: ask before trying again over it.
  overwrite?: true
}

export type IssueOutcome = { ok: true; parts: IssuePart[]; view: MissionView } | { ok: false; message: string; canceled?: boolean }

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

// Whether the order can be posted to Discord: the group's channel is saved and the campaign is shown on the site, since
// what is posted is a link to the order there.
export async function canPost(api: Pick<RwbmApi, 'siteSetup'>, id: string): Promise<boolean> {
  const site = await api.siteSetup()
  return site?.webhook !== undefined && site.campaigns.some((c) => c.id === id && c.shown)
}

export async function updateSite(api: Pick<RwbmApi, 'boardsStatus' | 'publishBoards'>, id: string, overwrite = false): Promise<IssuePart> {
  try {
    const status = await api.boardsStatus(id)
    if (!status?.configured) return { id: 'site', state: 'left', text: 'The players’ site is not set up, so nothing was published' }
    if (!status.shown) return { id: 'site', state: 'left', text: 'This campaign is not shown on the players’ site' }
    const result = await api.publishBoards(overwrite)
    if (result.ok) return { id: 'site', state: 'done', text: 'The players’ site is updated; they see it within about ten minutes' }
    return { id: 'site', state: 'failed', text: `The players’ site was not updated: ${result.message}`, ...(result.overwrite ? { overwrite: true as const } : {}) }
  } catch (e) {
    return { id: 'site', state: 'failed', text: `The players’ site was not updated: ${messageOf(e)}` }
  }
}

export async function postTheOrder(api: Pick<RwbmApi, 'postOrder'>, id: string, team: number | undefined): Promise<IssuePart> {
  if (team === undefined) return { id: 'discord', state: 'failed', text: 'The order was not posted to Discord: no team is named on the mission' }
  try {
    const result = await api.postOrder(id, team)
    return result.ok ? { id: 'discord', state: 'done', text: 'A link to the order is posted to Discord' } : { id: 'discord', state: 'failed', text: `The order was not posted to Discord: ${result.message}` }
  } catch (e) {
    return { id: 'discord', state: 'failed', text: `The order was not posted to Discord: ${messageOf(e)}` }
  }
}

// Whether sending this mission out accepts a tasking: day 1 of one built to a tasking.
export const acceptsTasking = (mission: Mission, flow: 'tasking' | 'leads'): boolean => flow === 'tasking' && dayOf(mission) === 1 && mission.callOut === undefined && !isPatrol(mission)

// The order is news to the players on day 1, and on a later day only when a FRAGO came for it.
export const isNews = (mission: Mission): boolean => dayOf(mission) === 1 || (mission.fragos ?? []).some((f) => f.day === dayOf(mission))

export async function issueTheOrder(
  api: IssueApi,
  id: string,
  // saveAs: no mission folder is chosen, so the user says where the file goes. post: left out when Discord is not set up.
  ask: { saveAs: boolean; post?: boolean; flow: 'tasking' | 'leads'; item: string },
  say: (line: string) => void
): Promise<IssueOutcome> {
  say('Writing rw_import.txt…')
  const issued = await api.issueMission(id, ask.saveAs)
  if (!issued.ok) return { ok: false, message: issued.message, ...(issued.canceled ? { canceled: true } : {}) }
  const m = issued.mission
  const parts: IssuePart[] = [
    { id: 'file', state: 'done', text: ask.saveAs ? 'rw_import.txt is saved. Put it into the mission folder under that name, or send it to whoever hosts the mission' : 'rw_import.txt is in the mission folder' }
  ]
  if (acceptsTasking(m, ask.flow)) {
    const briefing = await api.getBriefing(id).catch(() => undefined)
    if (briefing?.ok && acceptedFor(briefing.briefing.missions, m).length > 0) parts.push({ id: 'accept', state: 'done', text: `The ${ask.item} is accepted` })
  }
  say('Updating the players’ site…')
  parts.push(await updateSite(api, id))
  if (ask.post === true) {
    say('Posting the order to Discord…')
    parts.push(await postTheOrder(api, id, m.team ?? issued.workingTeam))
  } else if (ask.post === false) {
    parts.push({ id: 'discord', state: 'left', text: 'Not posted to Discord: the box was not ticked' })
  }
  return { ok: true, parts, view: issued }
}
