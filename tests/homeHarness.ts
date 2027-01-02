import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { missionIo } from '../src/main/missions'
import { MissionService } from '../src/main/missionService'
import { PackService } from '../src/main/packing'
import { RosterService } from '../src/main/roster'
import { BriefingStore } from '../src/main/storage/briefingStore'
import { CampaignStore } from '../src/main/storage/campaignStore'
import { MapStore } from '../src/main/storage/mapStore'
import { RosterStore } from '../src/main/storage/rosterStore'
import { WorldStore } from '../src/main/storage/worldStore'
import type { AiResult, RwbmApi } from '../src/shared/api'
import type { AiView } from '../src/shared/aiJobs'
import { prepareCallOut, prepareMission as prepareItem, prepareReport, type NewMissionItem } from '../src/shared/briefing'
import { briefingApi } from '../src/shared/briefingService'
import { getGuidance } from '../src/shared/guidance'
import { newInstruction } from '../src/shared/mission'
import { getProfile } from '../src/shared/profiles'

// A campaign for Home to run on: the app's own services over a temp folder, answering the calls the window makes. Only
// what would need the model, a dialog, the web or Discord is played by the test, and what those did is in `said`.

export const MAP = 'rtbf_tien_giang'

// What only the game master may know. None of it may ever be on Home.
export const SECRETS = ['SECRET CAMP', 'SECRET PATROL', 'SECRET CONCEPT', 'SECRET GUIDANCE', 'SECRET DIRECTOR', 'SECRET PROPOSAL']

export type HomeApi = Partial<Record<keyof RwbmApi, (...args: never[]) => unknown>>

export function homeCampaign({ profileId = 'seal', folder = true, worldReady = true }: { profileId?: 'seal' | 'sog'; folder?: boolean; worldReady?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'rwbm-home-'))
  const desktop = join(dir, 'Desktop')
  mkdirSync(desktop)
  const campaigns = new CampaignStore(join(dir, 'campaigns'))
  const world = new WorldStore(campaigns)
  const missions = new MissionService(campaigns, world, new MapStore(join(dir, 'maps')), missionIo(join(dir, 'snapshots')))
  const roster = new RosterService(campaigns, new RosterStore(join(dir, 'roster.sqlite')), {}, (id) => missions.allMissions(id))
  const packing = new PackService((id) => missions.issuedFile(id), join(dir, 'launch.json'), () => desktop)
  const store = new BriefingStore(campaigns)
  const id = campaigns.create({ name: 'Game Warden', profileId, aggressorId: 'nva_vc', maps: [MAP] }).id
  const profile = getProfile(profileId)
  const guidance = getGuidance(profileId)
  const missionFolder = join(dir, `RW_Night.${MAP}`)
  mkdirSync(missionFolder)
  writeFileSync(join(missionFolder, 'mission.sqm'), `version=54; type="RW_Core_Module"; property="RW_Core_Module_CampaignId"; value="${id}";`)
  if (folder) missions.setFolder(id, MAP, missionFolder)

  const create = (table: 'team' | 'person' | 'entity', values: Record<string, unknown>): number => {
    const made = world.apply(id, { op: 'create', table, values }, { actor: 'human' })
    if (!made.ok) throw new Error(made.message)
    return made.event.recordId!
  }
  // Two groups of the roster, as Bring In from the Roster makes them, one of their people not in the campaign yet.
  for (const name of ['First Platoon', 'Second Platoon']) roster.saveTeam({ name, notes: '', active: true })
  const groups = roster.view().teams.map((t) => t.id)
  const member = (name: string, group: number) => {
    roster.saveMember({ name, team: groups[group], notes: '', inGroup: true })
    return roster.view().members.find((m) => m.name === name)!.id
  }
  const inside = [member('Miller', 0), member('Dunn', 0), member('Ruiz', 1), member('Kowalski', 1)]
  const added = roster.addToCampaign(id, inside, 'all')
  if (!added.ok) throw new Error(added.message)
  member('Ortega', 1)
  if (worldReady) create('entity', { name: 'SECRET CAMP', kind: 'camp', side: 'opfor', theater: 1, map: MAP, grid: '0300 0400', status: 'active' })

  const briefing = briefingApi({
    campaign: (c) => campaigns.get(c),
    get: (c) => store.get(c),
    leadCycle: (c) => missions.leadCycle(c),
    addReport: (c, report) => store.addReport(c, report),
    addMission: (c, item) => store.addMission(c, item),
    updateMission: (c, item, change) => store.updateMission(c, item, change),
    remove: (c, kind, item) => store.remove(c, kind, item)
  })

  // What the test decides, and may change as it goes.
  const state = {
    aiReady: true,
    // Undefined: the players' site is not set up.
    site: undefined as { webhook: boolean } | undefined,
    publishes: { ok: true, message: 'Published.' } as { ok: boolean; message: string; overwrite?: true },
    posts: { ok: true, message: 'Posted.' } as { ok: boolean; message: string },
    // What the next job of each name answers instead of doing its work.
    fails: {} as Record<string, string>,
    // The next plan has something in it that cannot go out.
    broken: false,
    log: undefined as string | undefined,
    held: 0
  }
  // The jobs run, posts made and pages published, in order.
  const said: string[] = []
  const view = () => missions.view(id)!

  const aiView = (): AiView => ({
    ready: state.aiReady,
    ...(state.aiReady ? {} : { notReady: 'No API key is saved. Add one under Settings.' }),
    worldDue: false,
    model: 'claude-opus-5-5',
    runs: [],
    proposals: state.held > 0 ? [{ id: 1, summary: 'SECRET PROPOSAL', status: 'pending' } as never] : [],
    cycle: view().mission.cycle,
    cycleCost: 0,
    cycleLimit: null,
    held: state.held
  })
  const job = (name: string, work: () => void = () => {}) => async (): Promise<AiResult> => {
    said.push(name)
    const problem = state.fails[name]
    if (problem) return { ok: false, message: problem }
    work()
    return { ok: true, ...aiView() }
  }

  const item = (over: Partial<NewMissionItem>): void => {
    const campaign = campaigns.get(id)!
    const ready = prepareItem({ missionType: 'ambush', target: 'A target', map: MAP, grid: '0510 0610', summary: 'What is known.', ...over } as NewMissionItem, campaign, [], missions.leadCycle(id))
    if ('problem' in ready) throw new Error(ready.problem)
    store.addMission(id, { ...ready.value, ...(view().workingTeam !== undefined ? { team: view().workingTeam! } : {}) })
  }
  const findOpportunities = () => {
    const report = prepareReport({ source: guidance.intelSources[0]!.id, reliability: 'B', credibility: 3, map: MAP, grid: '0512 0613', subject: 'Sampans at night', body: 'Three sampans seen unloading at 05120613.' }, campaigns.get(id)!)
    if ('problem' in report) throw new Error(report.problem)
    store.addReport(id, report.value)
    if (profileId === 'sog') return item({ missionType: 'area-recon', target: 'The truck park on Route 92', summary: 'Find out what the trucks carry.' })
    item({ target: 'Tax collectors at the canal junction', summary: 'Two or three men stop the sampans after dark.' })
    item({ target: 'Courier on the east trail', summary: 'He passes every third night.' })
  }
  const draft = () => {
    const { mission } = view()
    if (mission.instructions.length > 0) return
    const assets = campaigns.assets(id)!
    const drafted = { ...mission, title: 'Night Market', concept: 'SECRET CONCEPT', guidance: 'SECRET GUIDANCE', instructions: [...mission.instructions] }
    drafted.instructions.push({ ...newInstruction('destroy', drafted, assets, 'vc', 'localForce')!, label: 'The tax station', grid: '0510 0610' })
    drafted.instructions.push({ ...newInstruction('areaPatrol', drafted, assets, 'vc', 'localForce')!, label: 'SECRET PATROL', grid: state.broken ? '' : '0520 0620' })
    const saved = missions.saveDraft(id, drafted)
    if (!saved.ok) throw new Error(saved.message)
  }
  const order = () => {
    const body = (text: string) => `${text} `.repeat(6).trim()
    missions.setBrief(id, {
      title: 'OPERATION NIGHT MARKET',
      sections: [
        { heading: '1. Situation', body: body('Tax collectors work the canal junction after dark.') },
        { heading: '2. Mission', body: 'The team destroys the tax station in square 0506.' },
        { heading: '3. Execution', body: body('Insert by boat at last light and lie up until the traffic starts.') },
        { heading: '4. Service Support', body: body('One basic load each, and two claymores a man.') },
        { heading: '5. Command and Signal', body: body('The TOC listens on the hour.') }
      ],
      directorNotes: 'SECRET DIRECTOR',
      writtenAt: new Date().toISOString()
    })
  }
  // What RW_2 would export for the mission in play, every task done.
  const results = (kia = 2): string => {
    const { mission } = view()
    const rows = mission.instructions.map((i) => `["${i.id}",[["type","${i.type}"],["status","completed"],["grid","${i.grid.replace(' ', '')}"],["completedBy",""],["completedAt",[]],["kia",${kia}]]]`)
    return `[["header",[["type","export"],["campaignId","${id}"],["map","${MAP}"],["cycle",${mission.cycle}],["formatVersion",1]]],["results",[${rows.join(',')}]]]`
  }

  const worldView = () => {
    const now = world.state(id)
    return now && { state: now, events: world.events(id) }
  }
  const lines = () => (state.site ? [{ id: 'site', label: 'Web site', health: 'ok', text: 'answering' }, ...(state.site.webhook ? [{ id: 'discord', label: 'Discord', health: 'ok', text: 'the channel ✓' }] : [])] : [])

  const api: HomeApi = {
    appVersion: () => 'dev',
    listCampaigns: () => campaigns.list(),
    unreadableCampaigns: () => [],
    campaignAccess: () => ({ dev: false, player: false }),
    enterCampaign: () => ({ ok: true }),
    leaveCampaign: () => undefined,
    openCampaign: () => ({ ok: true, campaign: campaigns.markOpened(id) }),
    mission: () => view(),
    world: worldView,
    aiView,
    roster: () => roster.view(),
    addFromRoster: ((_id: string, members: string[], teams: never) => roster.addToCampaign(id, members, teams)) as never,
    teamPatches: () => ({}),
    careers: () => ({}),
    reportIn: ((_id: string, callsign: string, people: number[], support: number[]) => missions.reportIn(id, callsign, people, support)) as never,
    setMissionParty: ((_id: string, team: number, people: number[], support: number[]) => missions.setParty(id, team, people, new Date(), support)) as never,
    setWorkingTeam: ((_id: string, team: number) => missions.setWorkingTeam(id, team)) as never,
    saveMission: ((_id: string, mission: unknown) => missions.saveDraft(id, mission)) as never,
    chooseMissionFolder: () => missions.setFolder(id, MAP, missionFolder),
    issueMission: ((_id: string, saveAs: boolean) => (saveAs ? missions.issue(id, new Date(), join(dir, 'rw_import.txt')) : missions.issue(id))) as never,
    reopenMission: () => missions.reopen(id),
    voidMission: ((_id: string, reason: string) => missions.voidMission(id, reason)) as never,
    takeCallOut: () => missions.takeCallOut(id),
    notTonight: () => missions.notTonight(id),
    pasteExport: ((_id: string, text: string) => missions.acceptExport(id, text)) as never,
    exportFromRpt: () => (state.log === undefined ? { ok: false, message: 'No Arma log with results was found on this PC.' } : missions.acceptExport(id, state.log)),
    closeMission: ((_id: string, debrief: unknown) => missions.close(id, debrief)) as never,
    ronMission: ((_id: string, report: unknown) => missions.remainOvernight(id, report)) as never,
    getBriefing: () => briefing.getBriefing(id),
    respondToMission: ((_id: string, lead: number, status: never, note: string) => briefing.respondToMission(id, lead, status, note)) as never,
    addIntelReport: ((_id: string, report: never) => briefing.addIntelReport(id, report)) as never,
    playerDebriefs: () => ({ players: [], merge: { agreed: {}, differ: [] }, inbox: false, late: [] }),
    connections: () => ({ lines: lines(), worst: lines().length > 0 ? 'ok' : undefined }),
    checkConnections: () => ({ lines: lines(), worst: lines().length > 0 ? 'ok' : undefined }),
    boardsStatus: () => ({ configured: state.site !== undefined, shown: state.site !== undefined, auto: false, upToDate: false, version: 1 }),
    siteSetup: () => (state.site ? { off: [], receipts: true, ...(state.site.webhook ? { webhook: '…1234' } : {}), campaigns: [{ id, name: 'Game Warden', shown: true }] } : undefined),
    publishBoards: () => (said.push('publish'), state.publishes),
    postOrder: () => (said.push('post'), state.posts),
    launch: () => packing.view(id),
    setLaunchWay: ((_id: string, way: never) => packing.setWay(id, way)) as never,
    chooseLaunchFolder: () => ({ ok: false, message: 'No folder was chosen.', canceled: true }),
    packMission: ((_id: string, replace: boolean) => packing.pack(id, replace)) as never,
    showPacked: () => ({ ok: true }),
    aiSettle: () => ({ ok: true, ...aiView() }),
    aiAdvanceWorld: job('advanceWorld'),
    aiFindOpportunities: job('findOpportunities', findOpportunities),
    aiDraftMission: job('draftMission', draft),
    aiWriteOpord: job('writeOpord', order),
    aiEvaluateResults: job('evaluateResults'),
    aiWriteStory: job('writeStory'),
    aiCallOut: job('callOut')
  }

  return {
    id, dir, desktop, missionFolder, profile, campaigns, world, missions, roster, state, said, api, view, results,
    campaign: () => campaigns.get(id)!,
    items: () => store.get(id).missions,
    // An emergency the game master sent in.
    callOut: () => {
      const made = prepareCallOut({ missionType: guidance.callOut!.missionType, target: 'Covey 2 down', summary: 'An O-2 went down west of the river.', map: MAP, grid: '0530 0630', team: view().workingTeam }, campaigns.get(id)!, [])
      if ('problem' in made) throw new Error(made.problem)
      // Without its target's kind, so the rig's plan is not asked for a placement of its own.
      const { targetKind: _kind, ...value } = made.value
      store.addMission(id, value)
    },
    people: () => world.state(id)!.person,
    dispose: () => rmSync(dir, { recursive: true, force: true })
  }
}
