import { ipcMain } from 'electron'
import { isCampaignId } from '../shared/campaign'
import {
  campaignTeamFor,
  cleanMember,
  cleanTeam,
  isLinked,
  isRosterId,
  linkPlan,
  memberOf,
  reconcilePlan,
  rosterTeamOf,
  type LinkPlan,
  type LinkResult,
  type Roster,
  type RosterMemberView,
  type RosterResult,
  type RosterView,
  suggestDiscordMatches,
  isPatch,
  isPicture,
  type DiscordPerson,
  type DiscordStatus
} from '../shared/roster'
import { editableFields, find, WORLD, type Change, type ChangeMeta } from '../shared/world'
import { ENDED_TEXT } from '../shared/ending'
import type { CampaignStore } from './storage/campaignStore'
import type { RosterStore } from './storage/rosterStore'
import { WorldStore, type ApplyResult } from './storage/worldStore'
import type { KeyStore } from './ai/keyStore'
import { statSync } from 'node:fs'
import type { Mission } from '../shared/mission'
import { campaignService, careerOf, serviceLine, serviceOf, wallOrder, type CampaignService, type Career, type Personnel } from '../shared/personnel'
import { botApplication, botServers, installUrl, isBotToken, serverMembers, type DiscordFetch } from './discord'

// The roster service (docs/ROSTER_PROPOSAL.md): the one list of teams and members, and keeping every campaign's
// linked records in line with it. Every write to a campaign goes through the change service with actor `app`, so a
// campaign's Duty Log shows what came from the roster. Data flows one way: an edit made in a campaign to a linked
// name or team is made to the roster, and the campaigns are then brought into line from it.

const FROM_ROSTER: ChangeMeta = { actor: 'app', reason: 'From the roster.' }

export class RosterService {
  private readonly world: WorldStore

  constructor(
    private readonly campaigns: CampaignStore,
    private readonly store: RosterStore,
    // The Discord bot's token (app-wide, encrypted; shared with the slash commands) and the way to reach Discord.
    private readonly discord: { botStore?: KeyStore; fetch?: DiscordFetch } = {},
    // Every day of every mission of a campaign, for the players' service records (docs/PLAYER_PAGES_PROPOSAL.md).
    private readonly missions?: (campaignId: string) => Mission[]
  ) {
    // Names, teams and links are kept right in an ended campaign too: they say who someone is, not what happened.
    this.world = new WorldStore(campaigns, { whenEnded: true })
  }

  roster(): Roster {
    return this.store.get()
  }

  view(): RosterView {
    const roster = this.roster()
    const where = new Map<string, RosterMemberView['campaigns']>()
    for (const campaign of this.campaigns.list()) {
      const state = this.world.state(campaign.id)
      for (const person of state?.person ?? []) {
        const member = memberOf(person)
        if (member) where.set(member, [...(where.get(member) ?? []), { id: campaign.id, name: campaign.name, status: String(person.values.status ?? '') }])
      }
    }
    return {
      teams: roster.teams.map((t) => ({ ...t, members: roster.members.filter((m) => m.team === t.id).length })),
      members: roster.members.map((m) => ({ ...m, campaigns: where.get(m.id) ?? [] }))
    }
  }

  // --- The roster screen -------------------------------------------------------------------------------------------

  saveTeam(input: unknown, now = new Date()): RosterResult {
    const checked = cleanTeam(input, this.roster())
    if ('problem' in checked) return { ok: false, message: checked.problem }
    this.store.saveTeam(checked.value)
    this.reconcileAll(now)
    return { ok: true, view: this.view() }
  }

  saveMember(input: unknown, now = new Date()): RosterResult {
    const checked = cleanMember(input, this.roster())
    if ('problem' in checked) return { ok: false, message: checked.problem }
    this.store.saveMember(checked.value)
    this.reconcileAll(now)
    return { ok: true, view: this.view() }
  }

  // Someone still in a campaign is marked as having left the group rather than removed, so the campaign keeps them.
  removeMember(id: unknown): RosterResult {
    if (!isRosterId(id)) return { ok: false, message: 'That member could not be found.' }
    const member = this.view().members.find((m) => m.id === id)
    if (!member) return { ok: false, message: 'That member could not be found.' }
    if (member.campaigns.length > 0) return { ok: false, message: `${member.name} is in ${member.campaigns.map((c) => c.name).join(', ')}. Mark them as having left the group instead.` }
    this.store.removeMember(id)
    return { ok: true, view: this.view() }
  }

  // A team's patch: a PNG data URL made in the window (resized there), or null to take it off.
  setPatch(id: unknown, patch: unknown): RosterResult {
    const team = this.roster().teams.find((t) => t.id === id)
    if (!team) return { ok: false, message: 'That team could not be found.' }
    if (patch !== null && !isPatch(patch)) return { ok: false, message: 'That picture could not be used. Try a PNG or JPG under a few megabytes.' }
    this.store.saveTeam({ ...team, patch: patch ?? '' })
    return { ok: true, view: this.view() }
  }

  // Each campaign team's patch, by the campaign's own team id, through its roster link. Teams with none are left out.
  patchesFor(campaignId: unknown): Record<number, string> {
    if (!isCampaignId(campaignId)) return {}
    const state = this.world.state(campaignId)
    if (!state) return {}
    const teams = new Map(this.roster().teams.map((t) => [t.id, t.patch]))
    const out: Record<number, string> = {}
    for (const team of state.team) {
      const patch = teams.get(String(team.values.rosterTeam ?? ''))
      if (patch) out[team.id] = patch
    }
    return out
  }

  // A player's picture: a JPEG data URL made in the window (resized there), or null to take it off.
  setPicture(id: unknown, picture: unknown): RosterResult {
    const member = this.roster().members.find((m) => m.id === id)
    if (!member) return { ok: false, message: 'That player could not be found.' }
    if (picture !== null && !isPicture(picture)) return { ok: false, message: 'That picture could not be used. Try a PNG or JPG under a few megabytes.' }
    this.store.saveMember({ ...member, picture: picture ?? '' })
    return { ok: true, view: this.view() }
  }

  // --- Player pages (docs/PLAYER_PAGES_PROPOSAL.md) ----------------------------------------------------------------

  // Each campaign file as last read into the service ledger (its size and time), so only a changed file is read again.
  private readonly scanned = new Map<string, string>()

  // Reads every campaign changed since it was last read into the service ledger. A campaign no longer on this PC
  // keeps its part of each record; one that cannot be read now is read when it can be.
  refreshService(now = new Date()): void {
    if (!this.missions) return
    for (const campaign of this.campaigns.list()) {
      const file = this.campaigns.fileFor(campaign.id)
      if (!file) continue
      try {
        const stat = statSync(file)
        const stamp = `${stat.size}:${stat.mtimeMs}`
        if (this.scanned.get(campaign.id) === stamp) continue
        const state = this.world.state(campaign.id)
        if (!state) continue
        const records = campaignService(campaign, state, this.world.events(campaign.id), this.missions(campaign.id))
        // A campaign with nobody linked writes nothing, so the ledger is not touched for every test campaign.
        if (records.length > 0 || this.store.service().some((r) => r.record.campaign === campaign.id)) this.store.saveService(campaign.id, records, now)
        this.scanned.set(campaign.id, stamp)
      } catch {
        // Read next time.
      }
    }
  }

  // Every player's whole record, by roster member.
  careers(): Map<string, Career> {
    this.refreshService()
    const records = new Map<string, CampaignService[]>()
    for (const { member, record } of this.store.service()) records.set(member, [...(records.get(member) ?? []), record])
    return new Map(this.roster().members.map((m) => [m.id, careerOf(records.get(m.id) ?? [])]))
  }

  // The pages of everyone in one campaign, and The Wall. A person not linked to the roster has this campaign's record
  // only, and no picture, roles or notes.
  personnel(campaignId: unknown): Personnel | undefined {
    if (!isCampaignId(campaignId)) return undefined
    const campaign = this.campaigns.get(campaignId)
    const state = campaign && this.world.state(campaignId)
    if (!campaign || !state) return undefined
    const events = this.world.events(campaignId)
    const missions = this.missions?.(campaignId) ?? []
    const careers = this.careers()
    const roster = this.roster()
    const members = new Map(roster.members.map((m) => [m.id, m]))
    const teams = new Map(roster.teams.map((t) => [t.id, t.name]))
    return {
      pages: state.person.flatMap((p) => {
        const here = serviceOf(campaign, state, events, missions, p.id)
        if (!here) return []
        const linked = memberOf(p)
        const member = linked ? members.get(linked) : undefined
        if (!member) return [{ person: p.id, here, career: careerOf([here]) }]
        return [{ person: p.id, here, member: { id: member.id, name: member.name, picture: member.picture, roles: member.roles, pageNotes: member.pageNotes }, career: careers.get(member.id) ?? careerOf([here]) }]
      }),
      wall: roster.members
        .filter((m) => m.inGroup)
        .map((m) => ({ member: m.id, name: m.name, team: m.team ? (teams.get(m.team) ?? '') : '', killed: careers.get(m.id)?.counts.killed ?? 0, ...(m.picture ? { picture: m.picture } : {}) }))
        .sort(wallOrder)
    }
  }

  // /me in Discord: per paired Discord account of someone in the group, their line. In a campaign they are in, with
  // the rank and team they have there.
  meLines(campaignId: unknown): Record<string, string> {
    const careers = this.careers()
    const roster = this.roster()
    const state = isCampaignId(campaignId) ? this.world.state(campaignId) : undefined
    const teams = new Map(roster.teams.map((t) => [t.id, t.name]))
    const out: Record<string, string> = {}
    for (const m of roster.members) {
      if (!m.discordId || !m.inGroup) continue
      const person = state?.person.find((p) => memberOf(p) === m.id)
      const rank = person && typeof person.values.rank === 'string' ? person.values.rank : ''
      const team = person ? state!.team.find((t) => t.id === person.values.team) : undefined
      const teamName = team ? String(team.values.name ?? '') : m.team ? (teams.get(m.team) ?? '') : ''
      out[m.discordId] = serviceLine([rank, m.name].filter(Boolean).join(' '), teamName, m.roles, careers.get(m.id) ?? careerOf([]))
    }
    return out
  }

  removeTeam(id: unknown): RosterResult {
    if (!isRosterId(id)) return { ok: false, message: 'That team could not be found.' }
    if (!this.store.removeTeam(id)) return { ok: false, message: 'Move its members to another team first.' }
    return { ok: true, view: this.view() }
  }

  // --- Discord (docs/ROSTER_PROPOSAL.md section 5) -----------------------------------------------------------------

  async discordStatus(): Promise<DiscordStatus> {
    const bot = this.discord.botStore?.load()
    if (!bot) return { hasBot: false }
    const app = await botApplication(bot, this.discord.fetch)
    if (!app.ok) return { hasBot: true, message: app.message }
    const servers = await botServers(bot, this.discord.fetch)
    return {
      hasBot: true,
      app: { ...app.value, install: installUrl(app.value.id) },
      ...(servers.ok ? { servers: servers.value } : { message: servers.message })
    }
  }

  async setBotToken(token: unknown): Promise<{ ok: true; status: DiscordStatus } | { ok: false; message: string }> {
    const store = this.discord.botStore
    if (!store) return { ok: false, message: 'Not available here.' }
    if (token === null) {
      store.remove()
      return { ok: true, status: await this.discordStatus() }
    }
    if (!isBotToken(typeof token === 'string' ? token.trim() : token)) return { ok: false, message: 'That does not look like a bot token. Copy it from the application’s Bot page (Reset Token).' }
    const app = await botApplication((token as string).trim(), this.discord.fetch)
    if (!app.ok) return app
    store.save((token as string).trim())
    return { ok: true, status: await this.discordStatus() }
  }

  // A server's members beside the roster, with the pairs the app is sure of already.
  async discordMembers(server: unknown): Promise<{ ok: true; members: DiscordPerson[]; suggested: Record<string, string> } | { ok: false; message: string }> {
    const bot = this.discord.botStore?.load()
    if (!bot) return { ok: false, message: 'Paste the bot token first.' }
    if (typeof server !== 'string' || !/^\d{5,25}$/.test(server)) return { ok: false, message: 'Choose the server.' }
    const members = await serverMembers(bot, server, this.discord.fetch)
    if (!members.ok) return members
    return { ok: true, members: members.value, suggested: suggestDiscordMatches(this.roster().members, members.value) }
  }

  // Keeps who is who: per roster member, a Discord account (its id and username) or null to unpair. Only the roster
  // file holds them.
  matchDiscord(matches: unknown): RosterResult {
    if (typeof matches !== 'object' || matches === null) return { ok: false, message: 'Nothing to save.' }
    const roster = this.roster()
    const used = new Map<string, string>()
    for (const m of roster.members) if (m.discordId) used.set(m.discordId, m.id)
    for (const [memberId, to] of Object.entries(matches as Record<string, unknown>)) {
      const member = roster.members.find((m) => m.id === memberId)
      if (!member) continue
      if (to === null) {
        if (member.discordId) used.delete(member.discordId)
        this.store.saveMember({ ...member, discordId: '', discordName: '' })
        continue
      }
      const account = to as { id?: unknown; username?: unknown }
      if (typeof account.id !== 'string' || !/^\d{15,25}$/.test(account.id) || typeof account.username !== 'string') return { ok: false, message: `${member.name}: that Discord account could not be read.` }
      const holder = used.get(account.id)
      if (holder && holder !== member.id) return { ok: false, message: `${account.username} is already ${roster.members.find((m) => m.id === holder)?.name ?? 'someone else'} on the roster.` }
      used.set(account.id, member.id)
      this.store.saveMember({ ...member, discordId: account.id, discordName: account.username.slice(0, 40) })
    }
    return { ok: true, view: this.view() }
  }

  // --- Keeping campaigns in line -----------------------------------------------------------------------------------

  // Brings one campaign's linked records into line with the roster. Only differences are written, so a campaign in
  // line gets nothing, and no team is ever made here (reconcilePlan says why).
  reconcile(campaignId: string, now = new Date()): number {
    const state = this.world.state(campaignId)
    if (!state || !isLinked(state)) return 0
    let written = 0
    for (const change of reconcilePlan(state, this.roster())) if (this.world.apply(campaignId, change, FROM_ROSTER, now).ok) written++
    return written
  }

  reconcileAll(now = new Date()): void {
    for (const campaign of this.campaigns.list()) {
      try {
        this.reconcile(campaign.id, now)
      } catch {
        // A campaign that cannot be read now is brought into line when it is next opened.
      }
    }
  }

  // --- Linking an existing campaign --------------------------------------------------------------------------------

  linkPlan(campaignId: unknown): (LinkPlan & { roster: Roster }) | undefined {
    if (!isCampaignId(campaignId)) return undefined
    const state = this.world.state(campaignId)
    if (!state) return undefined
    const roster = this.roster()
    return { ...linkPlan(state, roster), roster }
  }

  // Links a campaign's teams and people to the roster, keeping every record's id (codes, parties and debriefs are
  // kept by them). `answers` gives, per campaign record id, the roster id it is, or 'new' to add it to the roster.
  // A record the answers leave out takes its plan's single match, or is added when it has none; one with several
  // candidates and no answer is left unlinked.
  link(campaignId: unknown, answers: unknown, now = new Date()): LinkResult {
    const plan = this.linkPlan(campaignId)
    if (!plan) return { ok: false, message: 'That campaign was not found.' }
    const id = campaignId as string
    const given = (typeof answers === 'object' && answers !== null ? answers : {}) as { teams?: Record<string, unknown>; people?: Record<string, unknown> }
    const choose = (entry: { id: number; match?: string; candidates: string[] }, answer: unknown): string | 'new' | undefined => {
      if (answer === 'new') return 'new'
      if (isRosterId(answer) && entry.candidates.includes(answer)) return answer
      if (answer !== undefined) return undefined
      return entry.match ?? (entry.candidates.length === 0 ? 'new' : undefined)
    }
    let linked = 0
    const meta: ChangeMeta = { actor: 'app', reason: 'Linked to the roster.' }
    // A roster entry is linked to one record of this campaign at most, even when two here share a name.
    const takenTeams = new Set<string>()
    const takenPeople = new Set<string>()
    for (const team of plan.teams) {
      let to = choose(team, given.teams?.[String(team.id)])
      if (to === undefined || (to !== 'new' && takenTeams.has(to))) continue
      if (to === 'new') {
        const made = cleanTeam({ name: team.name }, this.roster())
        if ('problem' in made) continue
        this.store.saveTeam(made.value)
        to = made.value.id
      }
      if (this.world.apply(id, { op: 'update', table: 'team', id: team.id, values: { rosterTeam: to } }, meta, now).ok) {
        takenTeams.add(to)
        linked++
      }
    }
    for (const person of plan.people) {
      let to = choose(person, given.people?.[String(person.id)])
      if (to === undefined || (to !== 'new' && takenPeople.has(to))) continue
      const state = this.world.state(id)!
      const record = find(state, 'person', person.id)
      if (!record) continue
      if (to === 'new') {
        const team = find(state, 'team', record.values.team)
        const made = cleanMember({ name: person.name, team: team ? (rosterTeamOf(team) ?? null) : null }, this.roster())
        if ('problem' in made) continue
        this.store.saveMember(made.value)
        to = made.value.id
      }
      if (this.world.apply(id, { op: 'update', table: 'person', id: person.id, values: { member: to } }, meta, now).ok) {
        takenPeople.add(to)
        linked++
      }
    }
    this.reconcileAll(now)
    const left = this.linkPlan(id)!
    const open = left.teams.length + left.people.length
    return { ok: true, state: this.world.state(id)!, message: `${linked} linked to the roster${open > 0 ? `; ${open} still to choose` : ''}.` }
  }

  // Brings roster members into a campaign: each gets a person record linked to them. `teams` says which of their
  // roster teams come too, made (linked) where the campaign lacks them:
  //   all   each one's own team (Bring in from the roster, which picks people by team);
  //   first the first one's team only, the rest going with them in no team (a single mission's one team);
  //   none  no team: a straphanger, who goes with a team without joining it.
  // A team is made only on the person's own click here, never as a side effect, since a new active team changes which
  // team the campaign is working as.
  addToCampaign(campaignId: unknown, memberIds: unknown, teams: unknown = 'all', now = new Date()): LinkResult {
    if (!isCampaignId(campaignId) || !this.world.state(campaignId)) return { ok: false, message: 'That campaign was not found.' }
    if (this.campaigns.get(campaignId)?.ended) return { ok: false, message: ENDED_TEXT }
    if (!Array.isArray(memberIds) || !memberIds.every(isRosterId)) return { ok: false, message: 'Choose who to bring in.' }
    const roster = this.roster()
    const meta: ChangeMeta = { actor: 'app', reason: 'Brought in from the roster.' }
    const which = teams === 'first' || teams === 'none' ? teams : 'all'
    let added = 0
    for (const [index, memberId] of (memberIds as string[]).entries()) {
      const member = roster.members.find((m) => m.id === memberId)
      const state = this.world.state(campaignId)!
      if (!member || state.person.some((p) => memberOf(p) === memberId)) continue
      let team: number | null = null
      if (member.team && (which === 'all' || (which === 'first' && index === 0))) {
        const existing = campaignTeamFor(state, member.team)
        if (existing) team = existing.id
        else {
          const rosterTeam = roster.teams.find((t) => t.id === member.team)
          if (rosterTeam) {
            const made = this.world.apply(campaignId, { op: 'create', table: 'team', values: { name: rosterTeam.name, status: 'active', rosterTeam: rosterTeam.id } }, meta, now)
            if (made.ok) team = made.event.recordId
          }
        }
      }
      const made = this.world.apply(campaignId, { op: 'create', table: 'person', values: { name: member.name, team, status: 'active', member: member.id } }, meta, now)
      if (made.ok) added++
    }
    return { ok: true, state: this.world.state(campaignId)!, message: `${added} brought in from the roster.` }
  }

  // --- Edits made in a campaign --------------------------------------------------------------------------------------

  // A person's own change to a campaign's world (world:apply). The roster's links are never theirs to set. In a
  // linked campaign, a team or person made there joins the roster too, and a linked record's name or team is changed
  // in the roster, then every campaign is brought into line; the rest of the change (status, rank, notes) is the
  // campaign's own and is applied as it is. undefined: not the roster's business, apply it as usual.
  applyFromCampaign(campaignId: string, change: Change, meta: ChangeMeta, now = new Date()): ApplyResult | undefined {
    if (this.campaigns.get(campaignId)?.ended) return { ok: false, message: ENDED_TEXT }
    if (change.op !== 'remove' && Object.keys(change.values ?? {}).some((key) => WORLD[change.table]?.fields.some((f) => f.key === key && f.app))) {
      return { ok: false, message: 'That is kept by the app itself, so it cannot be set by hand.' }
    }
    if (change.table !== 'team' && change.table !== 'person') return undefined
    const state = this.world.state(campaignId)
    if (!state || !isLinked(state)) return undefined
    const roster = this.roster()

    if (change.op === 'create') {
      // The campaign takes the record first; the roster gets it only if that worked, so a refused one leaves nothing.
      const values = change.values
      if (change.table === 'team') {
        const made = cleanTeam({ name: values.name, notes: '' }, roster)
        if ('problem' in made) return { ok: false, message: `${made.problem} It is on the roster already: bring it in from there.` }
        const applied = this.world.apply(campaignId, { ...change, values: { ...values, rosterTeam: made.value.id } }, meta, now)
        if (applied.ok) this.store.saveTeam(made.value)
        return applied
      }
      const team = typeof values.team === 'number' ? find(state, 'team', values.team) : undefined
      const made = cleanMember({ name: values.name, team: team ? (rosterTeamOf(team) ?? null) : null }, roster)
      if ('problem' in made) return { ok: false, message: made.problem }
      const applied = this.world.apply(campaignId, { ...change, values: { ...values, member: made.value.id } }, meta, now)
      if (applied.ok) this.store.saveMember(made.value)
      return applied
    }
    if (change.op !== 'update') return undefined

    const record = find(state, change.table, change.id)
    if (!record) return undefined
    const own = { ...change.values }
    // What goes to the roster, saved only once the campaign has taken its own part of the change.
    let toRoster: (() => void) | undefined
    if (change.table === 'team') {
      const linked = rosterTeamOf(record)
      const team = linked ? roster.teams.find((t) => t.id === linked) : undefined
      if (!team || !('name' in own) || own.name === record.values.name) return undefined
      const renamed = cleanTeam({ ...team, name: own.name }, roster)
      if ('problem' in renamed) return { ok: false, message: renamed.problem }
      toRoster = () => this.store.saveTeam(renamed.value)
      delete own.name
    } else {
      const linked = memberOf(record)
      const member = linked ? roster.members.find((m) => m.id === linked) : undefined
      const renaming = 'name' in own && own.name !== record.values.name
      const moving = 'team' in own && (own.team ?? null) !== (record.values.team ?? null)
      if (!member || (!renaming && !moving)) return undefined
      let rosterTeam = member.team
      if (moving) {
        const target = typeof own.team === 'number' ? find(state, 'team', own.team) : undefined
        if (own.team !== null && own.team !== undefined && own.team !== '' && !target) return { ok: false, message: 'That team is not in this campaign.' }
        if (target && !rosterTeamOf(target)) return { ok: false, message: `${target.values.name} is not on the roster yet. Link this campaign to the roster again first.` }
        rosterTeam = target ? rosterTeamOf(target)! : null
      }
      const saved = cleanMember({ ...member, name: renaming ? own.name : member.name, team: rosterTeam }, roster)
      if ('problem' in saved) return { ok: false, message: saved.problem }
      toRoster = () => this.store.saveMember(saved.value)
      delete own.name
      delete own.team
    }
    // The campaign's own part of the change first; if it is refused, the roster is left as it was. Then the roster,
    // and every campaign brought into line from it (this one included).
    const editable = new Set(editableFields(change.table).map((f) => f.key))
    const rest = Object.fromEntries(Object.entries(own).filter(([k]) => editable.has(k)))
    const changedRest = Object.entries(rest).some(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(record.values[k] ?? null))
    if (changedRest) {
      const result = this.world.apply(campaignId, { op: 'update', table: change.table, id: change.id, values: rest }, meta, now)
      if (!result.ok) return result
    }
    toRoster?.()
    this.reconcileAll(now)
    const latest = this.world.events(campaignId).at(-1)
    return latest ? { ok: true, state: this.world.state(campaignId)!, event: latest } : { ok: false, message: 'Nothing changed.' }
  }
}

export function registerRosterIpc(service: RosterService): void {
  ipcMain.handle('roster:view', () => service.view())
  ipcMain.handle('roster:saveTeam', (_e, team) => service.saveTeam(team))
  ipcMain.handle('roster:saveMember', (_e, member) => service.saveMember(member))
  ipcMain.handle('roster:removeTeam', (_e, id) => service.removeTeam(id))
  ipcMain.handle('roster:removeMember', (_e, id) => service.removeMember(id))
  ipcMain.handle('roster:linkPlan', (_e, campaignId) => service.linkPlan(campaignId))
  ipcMain.handle('roster:link', (_e, campaignId, answers) => service.link(campaignId, answers))
  ipcMain.handle('roster:add', (_e, campaignId, members, teams) => service.addToCampaign(campaignId, members, teams))
  ipcMain.handle('roster:discord', () => service.discordStatus())
  ipcMain.handle('roster:setPicture', (_e, id, picture) => service.setPicture(id, picture))
  ipcMain.handle('roster:careers', () => Object.fromEntries(service.careers()))
  ipcMain.handle('roster:personnel', (_e, campaignId) => service.personnel(campaignId))
  ipcMain.handle('roster:setPatch', (_e, id, patch) => service.setPatch(id, patch))
  ipcMain.handle('roster:patches', (_e, campaignId) => service.patchesFor(campaignId))
  ipcMain.handle('roster:setBot', (_e, token) => service.setBotToken(token))
  ipcMain.handle('roster:discordMembers', (_e, server) => service.discordMembers(server))
  ipcMain.handle('roster:matchDiscord', (_e, matches) => service.matchDiscord(matches))
}

