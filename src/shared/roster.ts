import type { Change } from './world'
import { nameOf, type WorldRecord, type WorldState } from './world'

// The roster (docs/ROSTER_PROPOSAL.md): one list of the group's teams and members for every campaign and single
// mission, kept on this PC beside the map library (storage/rosterStore.ts). A campaign keeps its own team and person
// records, as everything already reads them, but a linked record's name and team are the roster's: the app brings
// them into line (`reconcilePlan`), and an edit made in a campaign is sent to the roster first. Data flows one way,
// roster to campaign, so a change cannot echo back and forth. Status, rank and who went where stay the campaign's.
//
// Ids are random, not counters: a campaign file travels between PCs, and a counter from one roster would match the
// wrong person in another. A link to an id this roster does not know is left alone, never undone.

export interface RosterTeam {
  id: string
  name: string
  notes: string
  active: boolean
  // The team's patch: a small PNG as a data URL (made in the window from the uploaded picture), or '' for none. Shown
  // beside the team's name in the app, inside its encrypted board, and as its Discord posts' avatar.
  patch: string
}

// A patch is a PNG of at most PATCH_SIZE pixels a side, as a data URL no longer than PATCH_LIMIT characters.
export const PATCH_SIZE = 256
export const PATCH_LIMIT = 300_000
export const isPatch = (value: unknown): value is string => typeof value === 'string' && value.length <= PATCH_LIMIT && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(value)

export interface RosterMember {
  id: string
  name: string
  // The roster team, or null for none.
  team: string | null
  notes: string
  // False once they have left the group; kept so old campaigns still know them.
  inGroup: boolean
  // Their Discord account, once matched (docs/ROSTER_PROPOSAL.md section 5). Never written into a campaign.
  discordName: string
  discordId: string
  // Their page (docs/PLAYER_PAGES_PROPOSAL.md), read by every player in every campaign and on every board: a picture
  // (a small JPEG data URL, or ''), roles as plain tags, and notes written to be seen. `notes` above stays private.
  picture: string
  roles: string[]
  pageNotes: string
}

// A player's picture is a JPEG of at most PICTURE_WIDTH by PICTURE_HEIGHT pixels, as a data URL no longer than
// PICTURE_LIMIT characters: small, since every board carries every player's.
export const PICTURE_WIDTH = 192
export const PICTURE_HEIGHT = 240
export const PICTURE_LIMIT = 60_000
export const isPicture = (value: unknown): value is string => typeof value === 'string' && value.length <= PICTURE_LIMIT && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(value)

// Roles are tags: at most ROLES_LIMIT, each at most ROLE_LENGTH characters, no two the same (any case).
export const ROLES_LIMIT = 8
export const ROLE_LENGTH = 30
export const PAGE_NOTES_LIMIT = 2000
export function cleanRoles(value: unknown): string[] {
  const out: string[] = []
  for (const role of Array.isArray(value) ? value : []) {
    const tag = typeof role === 'string' ? role.replace(/\s+/g, ' ').trim().slice(0, ROLE_LENGTH) : ''
    if (tag !== '' && !out.some((r) => same(r, tag))) out.push(tag)
  }
  return out.slice(0, ROLES_LIMIT)
}

export interface Roster {
  teams: RosterTeam[]
  members: RosterMember[]
}

export const emptyRoster = (): Roster => ({ teams: [], members: [] })

// 16 random hex characters: unique enough for one group, and never a counter.
export function newRosterId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8))
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}
export const isRosterId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{16}$/.test(value)

export const NAME_LIMIT = 60
export const NOTES_LIMIT = 1000
const DISCORD_ID = /^\d{15,25}$/

type Checked<T> = { value: T } | { problem: string }

const text = (value: unknown, limit: number): string => (typeof value === 'string' ? value.trim().slice(0, limit) : '')

export function cleanTeam(input: unknown, roster: Roster): Checked<RosterTeam> {
  if (typeof input !== 'object' || input === null) return { problem: 'No team was given.' }
  const i = input as Record<string, unknown>
  const name = text(i.name, NAME_LIMIT + 1)
  if (name === '') return { problem: 'Name the team.' }
  if (name.length > NAME_LIMIT) return { problem: `Keep the team’s name under ${NAME_LIMIT} characters.` }
  const id = i.id === undefined ? newRosterId() : i.id
  if (!isRosterId(id)) return { problem: 'That team could not be found.' }
  if (i.id !== undefined && !roster.teams.some((t) => t.id === id)) return { problem: 'That team could not be found.' }
  if (roster.teams.some((t) => t.id !== id && same(t.name, name))) return { problem: `There is already a team called ${name}.` }
  // The patch is changed only through its own call (setPatch); an edit of the name keeps it.
  const before = roster.teams.find((t) => t.id === id)
  return { value: { id, name, notes: text(i.notes, NOTES_LIMIT), active: i.active !== false, patch: before?.patch ?? '' } }
}

export function cleanMember(input: unknown, roster: Roster): Checked<RosterMember> {
  if (typeof input !== 'object' || input === null) return { problem: 'No one was given.' }
  const i = input as Record<string, unknown>
  const name = text(i.name, NAME_LIMIT + 1)
  if (name === '') return { problem: 'Give their name.' }
  if (name.length > NAME_LIMIT) return { problem: `Keep the name under ${NAME_LIMIT} characters.` }
  const id = i.id === undefined ? newRosterId() : i.id
  if (!isRosterId(id)) return { problem: 'That member could not be found.' }
  const before = roster.members.find((m) => m.id === id)
  if (i.id !== undefined && !before) return { problem: 'That member could not be found.' }
  const team = typeof i.team === 'string' && i.team !== '' ? i.team : null
  if (i.team !== null && i.team !== undefined && i.team !== '' && (team === null || !roster.teams.some((t) => t.id === team))) return { problem: 'Choose one of the roster’s teams.' }
  const discordId = text(i.discordId ?? before?.discordId, 30)
  if (discordId !== '' && !DISCORD_ID.test(discordId)) return { problem: 'A Discord user id is a long number.' }
  return {
    value: {
      id,
      name,
      team,
      notes: text(i.notes, NOTES_LIMIT),
      inGroup: i.inGroup !== false,
      discordName: text(i.discordName ?? before?.discordName, 40),
      discordId,
      // The picture is changed only through its own call (setPicture); roles and page notes are kept when not given,
      // since a name or team edit (here, a link or a campaign's edit) passes only some fields.
      picture: before?.picture ?? '',
      roles: i.roles === undefined ? (before?.roles ?? []) : cleanRoles(i.roles),
      pageNotes: i.pageNotes === undefined ? (before?.pageNotes ?? '') : text(i.pageNotes, PAGE_NOTES_LIMIT)
    }
  }
}

const same = (a: unknown, b: unknown) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()

// --- Keeping a campaign in line with the roster ----------------------------------------------------------------------

export const memberOf = (person: WorldRecord): string | undefined => (isRosterId(person.values.member) ? (person.values.member as string) : undefined)
export const rosterTeamOf = (team: WorldRecord): string | undefined => (isRosterId(team.values.rosterTeam) ? (team.values.rosterTeam as string) : undefined)

// Whether any record of a campaign is linked to the roster: a linked campaign adds what is made in it to the roster.
export const isLinked = (state: WorldState): boolean => state.person.some((p) => memberOf(p) !== undefined) || state.team.some((t) => rosterTeamOf(t) !== undefined)

// The campaign's team that is this roster team, if it has one.
export const campaignTeamFor = (state: WorldState, rosterTeam: string): WorldRecord | undefined => state.team.find((t) => rosterTeamOf(t) === rosterTeam)

// What brings a campaign's linked records into line with the roster: updates to names and teams, only where they
// differ, so a campaign already in line gets none and its Duty Log nothing. A member or team this roster does not
// know is left as it is. A member moved to a team the campaign does not have is left with no team in it, rather than
// the team being made there: a new active team would change which team the campaign is working as. Bringing them in
// again (Bring in from the roster) makes the team.
export function reconcilePlan(state: WorldState, roster: Roster): Change[] {
  const teams = new Map(roster.teams.map((t) => [t.id, t]))
  const members = new Map(roster.members.map((m) => [m.id, m]))
  const changes: Change[] = []

  for (const team of state.team) {
    const linked = rosterTeamOf(team)
    const known = linked ? teams.get(linked) : undefined
    if (known && team.values.name !== known.name) changes.push({ op: 'update', table: 'team', id: team.id, values: { name: known.name } })
  }
  for (const person of state.person) {
    const linked = memberOf(person)
    const member = linked ? members.get(linked) : undefined
    if (!member) continue
    const values: Record<string, string | number | null> = {}
    if (person.values.name !== member.name) values.name = member.name
    const current = state.team.find((t) => t.id === person.values.team)
    const target = member.team === null ? undefined : campaignTeamFor(state, member.team)
    if (target) {
      if (person.values.team !== target.id) values.team = target.id
    } else if (current && rosterTeamOf(current) && (member.team === null || teams.has(member.team))) {
      // Now in no team, or in one this campaign does not have: out of the roster team they were in here. A team the
      // campaign alone has (not linked) is the campaign's business and is kept.
      values.team = null
    }
    if (Object.keys(values).length > 0) changes.push({ op: 'update', table: 'person', id: person.id, values })
  }
  return changes
}

// --- Linking an existing campaign ------------------------------------------------------------------------------------

// What linking a campaign by name would do. A record matches a roster entry of the same name (any case) that nothing
// else in this campaign is linked to; two candidates of one name are asked about, never guessed. What matches nothing
// is added to the roster when the link is made.
export interface LinkPlan {
  teams: { id: number; name: string; match?: string; candidates: string[] }[]
  people: { id: number; name: string; match?: string; candidates: string[] }[]
}

export function linkPlan(state: WorldState, roster: Roster): LinkPlan {
  const takenTeams = new Set(state.team.map(rosterTeamOf).filter(Boolean))
  const takenMembers = new Set(state.person.map(memberOf).filter(Boolean))
  return {
    teams: state.team
      .filter((t) => !rosterTeamOf(t))
      .map((t) => {
        const candidates = roster.teams.filter((r) => same(r.name, t.values.name) && !takenTeams.has(r.id)).map((r) => r.id)
        return { id: t.id, name: nameOf('team', t.values), ...(candidates.length === 1 ? { match: candidates[0]! } : {}), candidates }
      }),
    people: state.person
      .filter((p) => !memberOf(p))
      .map((p) => {
        const candidates = roster.members.filter((m) => same(m.name, p.values.name) && !takenMembers.has(m.id)).map((m) => m.id)
        return { id: p.id, name: nameOf('person', p.values), ...(candidates.length === 1 ? { match: candidates[0]! } : {}), candidates }
      })
  }
}

// --- What the window gets ---------------------------------------------------------------------------------------------

export interface RosterMemberView extends RosterMember {
  // The campaigns and single missions this member is in, and their status in each.
  campaigns: { id: string; name: string; status: string }[]
}

export interface RosterView {
  teams: (RosterTeam & { members: number })[]
  members: RosterMemberView[]
}

export type RosterResult = { ok: true; view: RosterView } | { ok: false; message: string }
export type LinkResult = { ok: true; state: WorldState; message: string } | { ok: false; message: string }

// --- Discord (docs/ROSTER_PROPOSAL.md section 5) ------------------------------------------------------------------------

// A member of the Discord server, as the roster screen sees it.
export interface DiscordPerson {
  id: string
  username: string
  // Its nickname on the server, display name and username: the names a player may be known by.
  names: string[]
}

// Who is who: a roster member is paired with the one Discord member whose names include theirs (any case), when
// exactly one does and no other roster member has that Discord account already. The rest are left to choose.
export function suggestDiscordMatches(members: RosterMember[], discord: DiscordPerson[]): Record<string, string> {
  const taken = new Set(members.map((m) => m.discordId).filter(Boolean))
  const out: Record<string, string> = {}
  for (const member of members) {
    if (member.discordId) continue
    const found = discord.filter((d) => !taken.has(d.id) && d.names.some((n) => same(n, member.name)))
    if (found.length === 1) {
      out[member.id] = found[0]!.id
      taken.add(found[0]!.id)
    }
  }
  return out
}

export interface DiscordStatus {
  hasBot: boolean
  // The application the bot belongs to, and the link that adds it to a server.
  app?: { id: string; name: string; install: string }
  servers?: { id: string; name: string }[]
  message?: string
}
