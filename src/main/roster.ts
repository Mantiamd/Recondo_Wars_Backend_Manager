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
  type RosterView
} from '../shared/roster'
import { editableFields, find, WORLD, type Change, type ChangeMeta } from '../shared/world'
import type { CampaignStore } from './storage/campaignStore'
import type { RosterStore } from './storage/rosterStore'
import { WorldStore, type ApplyResult } from './storage/worldStore'

// The roster service (docs/ROSTER_PROPOSAL.md): the one list of teams and members, and keeping every campaign's
// linked records in line with it. Every write to a campaign goes through the change service with actor `app`, so a
// campaign's Duty Log shows what came from the roster. Data flows one way: an edit made in a campaign to a linked
// name or team is made to the roster, and the campaigns are then brought into line from it.

const FROM_ROSTER: ChangeMeta = { actor: 'app', reason: 'From the roster.' }

export class RosterService {
  private readonly world: WorldStore

  constructor(
    private readonly campaigns: CampaignStore,
    private readonly store: RosterStore
  ) {
    this.world = new WorldStore(campaigns)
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

  removeTeam(id: unknown): RosterResult {
    if (!isRosterId(id)) return { ok: false, message: 'That team could not be found.' }
    if (!this.store.removeTeam(id)) return { ok: false, message: 'Move its members to another team first.' }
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
    if (change.op !== 'remove' && Object.keys(change.values ?? {}).some((key) => WORLD[change.table]?.fields.some((f) => f.key === key && f.app))) {
      return { ok: false, message: 'The roster’s links are kept by the app.' }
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
}

