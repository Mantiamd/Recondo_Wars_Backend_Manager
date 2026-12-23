import { teamOnAnswer, type Stage } from '../shared/chain'
import type { MissionItem } from '../shared/briefing'
import type { LeadPerson } from '../shared/leadMan'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type { AssetsResult, CampaignResult, DeleteResult, ExportExpectationInput, HomeBasesResult, WorldResult, WorldView } from '../shared/api'
import { takeHomeBases } from '../shared/homeBases'
import { join } from 'node:path'
import type { TransferResult } from '../shared/access'
import type { Change, ChangeMeta, WorldState } from '../shared/world'
import { AccessService } from './access'
import { insideRw2 } from './missions'
import { cleanCampaignAssets } from '../shared/assets/campaign'
import { cleanNewCampaign, deleteConfirmed, isCampaignId, type CampaignSnapshot } from '../shared/campaign'
import { checkExportText, inspectImportFile } from './exchange'
import { briefingApi } from '../shared/briefingService'
import { ENDED_TEXT } from '../shared/ending'
import { BriefingStore } from './storage/briefingStore'
import { SensorWatch } from './sensorWatch'
import type { CampaignStore } from './storage/campaignStore'
import { WorldStore, type ApplyResult } from './storage/worldStore'

function isExpectation(v: unknown): v is ExportExpectationInput {
  if (typeof v !== 'object' || v === null) return false
  const e = v as Record<string, unknown>
  return (
    typeof e.campaignId === 'string' &&
    typeof e.map === 'string' &&
    typeof e.cycle === 'number' &&
    (e.instructionIds === undefined || (Array.isArray(e.instructionIds) && e.instructionIds.every((id) => typeof id === 'string')))
  )
}

// A campaign whose own file here is damaged can still be replaced by a good copy.
const readable = <T>(read: () => T): T | undefined => {
  try {
    return read()
  } catch {
    return undefined
  }
}

const failure = (message: string): CampaignResult => ({ ok: false, message })

// workingTeam says which team the user is working as in a campaign, so a tasking typed in by hand is for that team.
// leadCycle is the cycle that team's leads are judged at (MissionService.leadCycle).
// `roster`: the roster service (docs/ROSTER_PROPOSAL.md). A person's edits to teams and people pass through it, and a
// campaign is brought into line with it when opened. The e2e runner gives none, so its campaigns are left as they are.
export interface RosterHooks {
  applyFromCampaign(campaignId: string, change: Change, meta: ChangeMeta): ApplyResult | undefined
  reconcile(campaignId: string): number
}

// `actor` is who the world's hand edits are recorded as: the person at the window, or the agent entry's Claude agent.
// `stageFor` gives a lead or tasking made by hand the campaign chain's stage it fits (MissionService.stageFor); without
// it, as for the e2e runner, a hand-made one has none. `leadPeople` gives the man a lead about a campaign character
// shows (MissionService.leadPeople).
export function registerIpc(campaigns: CampaignStore, workingTeam: (campaignId: string) => number | undefined, leadCycle: (campaignId: string) => number, roster?: RosterHooks, actor: 'human' | 'agent' = 'human', stageFor?: (campaignId: string, item: { missionType?: unknown; targetKind?: unknown; planStep?: unknown }) => Stage | undefined, leadPeople?: (campaignId: string, items: MissionItem[]) => Record<number, LeadPerson>): AccessService {
  ipcMain.handle('app:version', () => app.getVersion())

  ipcMain.handle('campaigns:list', () => campaigns.list())
  ipcMain.handle('campaigns:unreadable', () => campaigns.unreadable())

  ipcMain.handle('campaigns:create', (_event, input: unknown): CampaignResult => {
    const checked = cleanNewCampaign(input)
    if ('problem' in checked) return failure(checked.problem)
    try {
      return { ok: true, campaign: campaigns.create(checked.campaign) }
    } catch (e) {
      return failure(`Could not create the campaign: ${(e as Error).message}`)
    }
  })

  ipcMain.handle('campaigns:assets', (_event, id: unknown) => (isCampaignId(id) ? campaigns.assets(id) : undefined))

  ipcMain.handle('campaigns:setAssets', (_event, id: unknown, assets: unknown): AssetsResult => {
    const campaign = isCampaignId(id) ? campaigns.get(id) : undefined
    if (!campaign) return { ok: false, message: 'That campaign was not found.' }
    if (campaign.ended) return { ok: false, message: ENDED_TEXT }
    const checked = cleanCampaignAssets(assets, campaign.aggressorId)
    if ('problem' in checked) return { ok: false, message: checked.problem }
    try {
      return { ok: true, assets: campaigns.setAssets(campaign.id, checked.assets)! }
    } catch (e) {
      return { ok: false, message: `Could not save the assets: ${(e as Error).message}` }
    }
  })

  // The campaign's world. Every write goes through the change service and is recorded as made by a person.
  const world = new WorldStore(campaigns)
  const sensorWatch = new SensorWatch(campaigns, world, new BriefingStore(campaigns))
  const asReason = (reason: unknown) => (typeof reason === 'string' ? reason : '')

  ipcMain.handle('world:state', (_event, id: unknown): WorldView | undefined => {
    if (!isCampaignId(id)) return undefined
    const state = world.state(id)
    return state && { state, events: world.events(id) }
  })

  ipcMain.handle('world:apply', (_event, id: unknown, change: unknown, reason: unknown): WorldResult => {
    if (!isCampaignId(id) || typeof change !== 'object' || change === null) return { ok: false, message: 'That change could not be read.' }
    const meta: ChangeMeta = { actor, reason: asReason(reason) }
    const result = roster?.applyFromCampaign(id, change as Change, meta) ?? world.apply(id, change as Change, meta)
    // An enemy moved by hand past one of the players' sensors is picked up too.
    if (result.ok) sensorWatch.sweep(id)
    return result.ok ? { ok: true, state: result.state, events: world.events(id) } : result
  })

  ipcMain.handle('world:correct', (_event, id: unknown, eventId: unknown, reason: unknown): WorldResult => {
    if (!isCampaignId(id) || typeof eventId !== 'number') return { ok: false, message: 'That event could not be found.' }
    const result = world.correct(id, eventId, { actor, reason: asReason(reason) })
    return result.ok ? { ok: true, state: result.state, events: world.events(id) } : result
  })

  // The players' bases from the base mission's export. Each change goes through the change service.
  ipcMain.handle('world:homeBases', (_event, id: unknown, text: unknown): HomeBasesResult => {
    const campaign = isCampaignId(id) ? campaigns.get(id) : undefined
    const state = campaign && world.state(campaign.id)
    if (!campaign || !state) return { ok: false, message: 'That campaign was not found.' }
    const taken = takeHomeBases(typeof text === 'string' ? text : '', campaign.maps, state)
    if ('problem' in taken) return { ok: false, message: taken.problem }
    const meta: ChangeMeta = { actor: 'human', reason: `Home Bases from the base mission's #rwexport on ${taken.map}.` }
    let last: WorldState = state
    for (const change of taken.changes) {
      const applied = world.apply(campaign.id, change, meta)
      if (!applied.ok) return applied
      last = applied.state
    }
    return { ok: true, map: taken.map, bases: taken.bases.length, changed: taken.changes.length, state: last, events: world.events(campaign.id) }
  })

  ipcMain.handle('campaigns:open', (_event, id: unknown): CampaignResult => {
    if (!isCampaignId(id)) return failure('That is not a campaign ID.')
    try {
      const campaign = campaigns.markOpened(id)
      // Names and teams changed on the roster since it was last open.
      if (campaign && roster) {
        try {
          roster.reconcile(id)
        } catch {
          // Brought into line next time; the campaign opens regardless.
        }
      }
      return campaign ? { ok: true, campaign } : failure(`Campaign ${id} was not found.`)
    } catch (e) {
      return failure(`Could not open the campaign: ${(e as Error).message}`)
    }
  })

  ipcMain.handle('campaigns:delete', async (_event, id: unknown, confirmName: unknown): Promise<DeleteResult> => {
    if (!isCampaignId(id)) return { ok: false, message: 'That is not a campaign ID.' }
    const campaign = campaigns.get(id)
    const file = campaigns.fileFor(id)
    if (!campaign || !file) return { ok: false, message: `Campaign ${id} was not found.` }
    // Checked here as well as in the window, so nothing can delete a campaign without its name.
    if (!deleteConfirmed(campaign.name, confirmName)) return { ok: false, message: 'The name typed does not match the campaign.' }
    try {
      // Recycle Bin, not a permanent delete, so a mistake can be undone from Windows.
      await shell.trashItem(file)
      return { ok: true }
    } catch (e) {
      return { ok: false, message: `Could not move the campaign to the Recycle Bin: ${(e as Error).message}` }
    }
  })

  // Campaign passwords. Checked and remembered here, so the window never holds a password or its hash.
  const access = new AccessService(campaigns)
  ipcMain.handle('access:get', (_event, id: unknown) => access.access(id))
  ipcMain.handle('access:enter', (_event, id: unknown, mode: unknown, password: unknown) => access.enter(id, mode, password))
  ipcMain.handle('access:leave', (_event, id: unknown) => access.leave(id))
  ipcMain.handle('access:set', (_event, id: unknown, mode: unknown, password: unknown) => access.setPassword(id, mode, password))

  // Handing a campaign to someone else: a copy of its save file, written where the user chooses.
  ipcMain.handle('campaigns:export', async (event, id: unknown): Promise<TransferResult> => {
    const campaign = isCampaignId(id) ? campaigns.get(id) : undefined
    if (!campaign) return { ok: false, message: 'That campaign was not found.' }
    const pick = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender)!, {
      title: `Save a copy of ${campaign.name}`,
      defaultPath: join(app.getPath('documents'), `${campaign.id}.sqlite`),
      filters: [{ name: 'Campaign save', extensions: ['sqlite'] }]
    })
    if (pick.canceled || !pick.filePath) return { ok: false, canceled: true, message: '' }
    if (insideRw2(pick.filePath)) return { ok: false, message: 'That place is inside the RW_2 mod, which this app never writes to. Choose another place.' }
    try {
      campaigns.exportTo(campaign.id, pick.filePath)
      return { ok: true, campaignId: campaign.id, message: `Saved a copy of ${campaign.name} to ${pick.filePath}. Send that file; the other person brings it in with Import Campaign.` }
    } catch (e) {
      return { ok: false, message: `Could not save the copy: ${(e as Error).message}` }
    }
  })

  ipcMain.handle('campaigns:import', async (event): Promise<TransferResult> => {
    const win = BrowserWindow.fromWebContents(event.sender)!
    const pick = await dialog.showOpenDialog(win, {
      title: 'Import a campaign save',
      filters: [{ name: 'Campaign save', extensions: ['sqlite'] }],
      properties: ['openFile']
    })
    const path = pick.filePaths[0]
    if (pick.canceled || !path) return { ok: false, canceled: true, message: '' }
    const checked = campaigns.inspectFile(path)
    if ('problem' in checked) return { ok: false, message: checked.problem }
    const { campaign } = checked
    try {
      if (checked.here) {
        const mine = readable(() => campaigns.get(campaign.id))
        const answer = await dialog.showMessageBox(win, {
          type: 'warning',
          title: 'Replace the campaign?',
          message: `${campaign.name} (${campaign.id}) is already on this computer.`,
          detail: `Here: ${mine ? `cycle ${mine.cycle}, last opened ${new Date(mine.lastOpenedAt).toLocaleString()}` : 'a file that cannot be read'}.\nIn the file: cycle ${campaign.cycle}, last opened ${new Date(campaign.lastOpenedAt).toLocaleString()}.\n\nReplacing moves the one here to the Recycle Bin.`,
          buttons: ['Replace', 'Cancel'],
          defaultId: 1,
          cancelId: 1
        })
        if (answer.response !== 0) return { ok: false, canceled: true, message: '' }
        await shell.trashItem(campaigns.fileFor(campaign.id)!)
        access.leave(campaign.id)
      }
      const imported = campaigns.importFrom(path)
      return { ok: true, campaignId: imported.id, message: `Imported ${imported.name}${checked.here ? '; the one that was here is in the Recycle Bin' : ''}.` }
    } catch (e) {
      return { ok: false, message: `Could not import the campaign: ${(e as Error).message}` }
    }
  })

  // Briefing officer: every argument is checked in briefingApi, since anything can arrive over IPC.
  const store = new BriefingStore(campaigns)
  const briefing = briefingApi({
    campaign: (id) => campaigns.get(id),
    get: (id) => store.get(id),
    leadCycle,
    addReport: (id, report) => store.addReport(id, report),
    // A lead of the campaign chain is the whole campaign's: made for no team, the team's that selects it, and the
    // campaign's again when put back on offer (chain.ts).
    addMission: (id, item) => {
      const stage = stageFor?.(id, item)
      if (!stage) return store.addMission(id, item)
      const { team: _team, ...shared } = item
      return store.addMission(id, { ...shared, stage })
    },
    updateMission: (id, itemId, change) => {
      const item = store.get(id).missions.find((m) => m.id === itemId)
      if (item?.stage === undefined) return store.updateMission(id, itemId, change)
      return store.updateMission(id, itemId, { ...change, team: teamOnAnswer(item, change.status, workingTeam(id)) })
    },
    remove: (id, kind, itemId) => store.remove(id, kind, itemId),
    ...(leadPeople ? { people: leadPeople } : {})
  })
  ipcMain.handle('briefing:get', (_e, id) => briefing.getBriefing(id))
  ipcMain.handle('briefing:addReport', (_e, id, report) => briefing.addIntelReport(id, report))
  ipcMain.handle('briefing:addMission', (_e, id, item) =>
    briefing.addMissionItem(id, typeof item === 'object' && item !== null && item.team === undefined && isCampaignId(id) ? { ...item, team: workingTeam(id) } : item)
  )
  ipcMain.handle('briefing:respond', (_e, id, itemId, status, note) => briefing.respondToMission(id, itemId, status, note))
  ipcMain.handle('briefing:remove', (_e, id, kind, itemId) => briefing.removeBriefingItem(id, kind, itemId))

  ipcMain.handle('exchange:checkExport', (_event, text: unknown, expect: unknown) =>
    checkExportText(text, isExpectation(expect) ? expect : undefined)
  )

  ipcMain.handle('exchange:inspectImportFile', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const pick = await dialog.showOpenDialog(win!, {
      title: 'Inspect an rw_import.txt (read only)',
      filters: [{ name: 'RW_2 import', extensions: ['txt'] }],
      properties: ['openFile']
    })
    if (pick.canceled || !pick.filePaths[0]) return { status: 'cancelled', issues: [], instructions: [], settingsSections: [] }
    return inspectImportFile(pick.filePaths[0])
  })
  return access
}

// Putting a campaign back as it was in one of the app's own snapshots of it. Only the app's window has these: not the
// agent entry, nor the e2e runner. `working` says whether the AI is at work on a campaign: what it brings back must not
// land in the campaign as it was before.
export function registerSnapshotIpc(campaigns: CampaignStore, access: AccessService, working: (campaignId: string) => boolean): void {
  ipcMain.handle('campaigns:snapshots', (_event, id: unknown): CampaignSnapshot[] => (isCampaignId(id) ? campaigns.snapshots(id) : []))
  ipcMain.handle('campaigns:restore', (_event, id: unknown, name: unknown): TransferResult => {
    if (!isCampaignId(id) || typeof name !== 'string') return { ok: false, message: 'That snapshot was not found.' }
    if (working(id)) return { ok: false, message: 'The AI is working on this campaign. Wait for it to finish, then restore the snapshot.' }
    try {
      const campaign = campaigns.restoreSnapshot(id, name)
      access.leave(id)
      return { ok: true, campaignId: id, message: `${campaign.name} is back as it was in cycle ${campaign.cycle}. What it was before is kept as a snapshot too, so this can be undone.` }
    } catch (e) {
      return { ok: false, message: `The snapshot could not be restored: ${(e as Error).message}` }
    }
  })
}
