import type { ChapterView } from './aiEnding'
import type { DebriefAnswers, DebriefQuestion } from './debrief'
import type { ConnectionsView } from './connections'
import type { OpenBoardsResult, OpenBoardsView } from './openBoards'
import type { SetupLevel, SetupView } from './playerSetup'
import type { DiscordPerson, DiscordStatus, LinkPlan, LinkResult, Roster, RosterResult, RosterView } from './roster'
import type { AccessMode, AccessResult, CampaignAccess, TransferResult } from './access'
import type { AfterActionReport } from './afterAction'
import type { AiRun, AiView } from './aiJobs'
import type { Autonomy } from './autonomy'
import type { CampaignRecord, Journal, StoryEditResult } from './aiStory'
import type { Debrief, Mission, MissionBrief, ResultRow, RonReport } from './mission'
import type { PhotoView } from './photos'
import type { Change, WorldEvent, WorldState } from './world'
import type { CampaignAssets } from './assets/campaign'
import type { AiActionResult, AiSettings, AiStatus, AiTestResult } from './ai'
import type { BriefingResult, MissionStatus, NewIntelReport, NewMissionItem } from './briefing'
import type { CampaignSnapshot, CampaignSummary, NewCampaign, UnreadableSave } from './campaign'
import type { PlanDraft } from './aiPlan'
import type { CampaignPlan, PlanProgress } from './campaignPlan'
import type { EndingView, ReopenChoice } from './ending'
import type { OutcomeView } from './outcome'
import type { OtherSideView } from './otherSide'
import type { ObjectiveSetting } from './objective'
import type { HandStep } from './chain'
import type { MapImportResult, MapLayers, MapProbe, MapResult, MapSummary, NewMapPlace, RouteMode, RouteResult } from './mapLibrary'
import type { Point } from './mapSearch'
import type { ResultSummary } from './rw2/exportDocument'
import type { Issue } from './rw2/issues'
import type { BoardsStatus, CloudflareStatus, CloudflareTokenResult, CollectResult, DiscordResult, GitHubStatus, GitHubTokenResult, PlayerAccessResult, PlayerAccessView, PlayerDebriefsView, PublishResult, ScheduleStatus, InvitesResult } from './playerAccess'
import type { NewMapString, NewPinnedNote, NewStroke, PinnedNoteChange, TocMapResult, TocMapView, TocStringResult, TocStrokeResult } from './tocMap'

export type CampaignResult = { ok: true; campaign: CampaignSummary } | { ok: false; message: string }
export type DeleteResult = { ok: true } | { ok: false; message: string }

// The only surface the renderer has into the main process (exposed as window.rwbm by the preload script).

export interface ExportExpectationInput {
  campaignId: string
  map: string
  cycle: number
  instructionIds?: string[]
}

export interface ExportCheckResult {
  ok: boolean
  issues: Issue[]
  header?: { campaignId: string; map: string; cycle: number; formatVersion: number }
  results: ResultSummary[]
  // SHA-256 of the pasted text without surrounding whitespace; identical pastes share it.
  contentHash?: string
}

export interface ImportInspectResult {
  status: 'ok' | 'cancelled' | 'error'
  fileName?: string
  issues: Issue[]
  header?: { campaignId: string; map: string; cycle: number }
  instructions: { type: string; id: string }[]
  settingsSections: string[]
}

export type AssetsResult = { ok: true; assets: CampaignAssets } | { ok: false; message: string }

// The campaign's world as it stands, with its full history.
export interface WorldView {
  state: WorldState
  events: WorldEvent[]
}

export type WorldResult = ({ ok: true } & WorldView) | { ok: false; message: string }

// The players' bases taken from the base mission's #rwexport (homeBases.ts): the map, how many Home Bases it
// reported and how many records that changed.
export type HomeBasesResult = ({ ok: true; map: string; bases: number; changed: number } & WorldView) | { ok: false; message: string }

// The mission in hand and everything the Operations screen shows about it.
export interface MissionView {
  // The campaign as it now stands: its cycle and game time move as the loop goes round.
  campaign: CampaignSummary
  mission: Mission
  // The mission's own clock: the game time of its current day. Before it has gone out, the campaign's clock.
  time: string
  // The team the user is working as, when one is chosen or there is only one; and every active team with where
  // it is. Each team has its own mission in hand.
  workingTeam?: number
  teams: { id: number; name: string; where: string }[]
  // The callsigns this campaign has to send out again (Report In on Home), the latest first: every active team that has
  // gone out, or that is no roster group, with who went the last time. out: in the field now, so not free to name.
  callsigns?: { id: number; name: string; party: number[]; support: number[]; out: boolean }[]
  // Leads or taskings active for the working team.
  activeItems: number
  // How many targets the draft is built to and does not hold (leadTarget.ts): the lead's target was never placed, so
  // the mission could not be judged on it. A count only, safe for players; the game master reads the issues.
  targetsMissing?: number
  // Leads only (SEAL Teams): the team picks its next mission from the leads on offer on the mission's map before it
  // is planned. live: open leads there; selected: one is selected; wanted: how many more the briefing officer should
  // offer first (minOnOffer in the guidance), 0 once one is selected.
  choice?: { live: number; selected: boolean; wanted: number }
  // A call-out for the working team (briefing.ts `MissionItem.callOut`): an emergency that replaces its planned
  // mission. While it waits the team answers it (`takeCallOut`) or says not tonight (`notTonight`); once answered
  // (`answered`) the mission in hand is built to it. Only what the TOC knows.
  callOut?: { id: number; missionType: string; target: string; map?: string; grid?: string; summary: string; answered: boolean }
  // The campaign's end date, when the game master has set one ("YYYY-MM-DD"), and whether the campaign's clock is past
  // it, so no new mission is got. No end date: the campaign runs on.
  endDate?: string
  tourOver?: boolean
  // Why no new mission is got, in words for the team: the end date passed, or the campaign plan's sessions are played.
  tourOverText?: string
  // Whether the campaign has ended, or could now (ending.ts). None for a single mission.
  ending?: EndingView
  // What is wrong with a draft. Empty once it is issued.
  issues: Issue[]
  // The mission folder chosen for the mission's map, and why it cannot be used, if it cannot.
  folder?: string
  folderProblem?: string
  // Set when the Campaign ID on the mission's RW Core module is not this campaign's, with what to change.
  campaignIdProblem?: string
  // The newest pasted export, line by line, and how many pastes this cycle has had.
  results: ResultRow[]
  resultsPastedAt?: string
  pastes: number
  // What the team did and brought back in the last mission that ended with the team back at base, over all its
  // days. It is not given while the team is still in the field. It holds only what the team itself would know,
  // so it is safe to show in Player mode.
  // The first cycle of the working team's last closed mission, which debriefs sent late are kept under.
  lastClosed?: number
  afterAction?: { cycle: number; days: number; report: AfterActionReport; team?: string; teamId?: number; party: { name: string; status: string }[]; support: { name: string; status: string; role: string }[] }
  // While a mission is in play: the debrief's questions for this campaign, what the form starts from (the team's own
  // tasks and counts only), and the words for what can be destroyed and how.
  debrief?: { questions: DebriefQuestion[]; prefill: DebriefAnswers; things: { id: string; label: string }[]; hows: { id: string; label: string }[] }
  // The team's fallen (remains.ts), while a mission is in play: those it left in the field on the mission's map and has
  // not brought home (the team's own word, with the grid it gave), how many bodies and body bags the game reports left
  // in the field from this mission's days and carried home on them (counts only, never where), and who Home's Debrief
  // ticks as brought home before the team says (only when that is no guess).
  fallen?: { out: { person: number; grid: string; mission: number }[]; leftBodies: number; leftBags: number; recovered: number; guess: number[] }
  // Once the order is written: the file photo of each man the team is sent for (photos.ts), with its image.
  photos?: PhotoView[]
  // The campaign objective in the players' words (objective.ts: playerObjective), while the campaign works toward one.
  objective?: string
}

// How a mission gets from its folder to where it is played (src/main/packing.ts), kept once for the app.
//  pack  the app packs the mission folder into a PBO and puts it in `folder`, for the user to upload
//  none  nothing is packed: the user hosts on this PC, straight from the mission folder
export type LaunchWay = 'pack' | 'none'
export interface LaunchView {
  way: LaunchWay
  // Where the PBO goes: the Desktop until the user chooses another folder.
  folder: string
  onDesktop: boolean
  // The name of the PBO the mission in hand packs into, and why it cannot be packed, if it cannot.
  file?: string
  problem?: string
  // Set once the day now in play has been packed: where the PBO was put, while it is still there.
  packed?: { path: string; at: string }
}
// `replace` is set when a file of that name is there that the app did not make: ask, then pack with `replace`.
export type LaunchResult = { ok: true; message?: string; launch: LaunchView } | { ok: false; message: string; replace?: boolean; canceled?: boolean }

// `canceled` is set when the user closed a file or folder picker without choosing: nothing happened, nothing to say.
// The campaign plan (campaignPlan.ts) and where it stands, for the Game Master's Campaign Plan screen only. Never part
// of MissionView, which the team's screens are given.
export interface PlanView {
  plan: CampaignPlan
  progress?: PlanProgress
  // A single mission has no plan.
  single: boolean
  // A plan the AI drafted from the user's words (draftPlan), waiting to be looked over: never in force until saved.
  draft?: PlanDraft
}
export type PlanResult = ({ ok: true } & PlanView) | { ok: false; message: string }

// The campaign objective (objective.ts, docs/CAMPAIGN_CHAIN_PROPOSAL.md) as the Game Master's Campaign Plan screen
// sees it: the setting, the ways this unit may finish a campaign, the enemy's people and sites that could be the
// target, and why it cannot be worked to now. Never part of MissionView (the players get `objective` words only).
export interface ObjectiveView {
  setting: ObjectiveSetting
  finishes: { id: string; label: string; missionType: string; targetKind: string }[]
  // Each candidate with the finishes (ids) it fits.
  candidates: { id: number; name: string; kind: string; map: string; grid: string; fits: string[] }[]
  problem?: string
  // While the chain runs (chain.ts): the stage it is at, and the yields come home at find so far.
  stage?: 'find' | 'fix' | 'finish'
  yields?: number
  // Needed at find now (one after the objective moved), and whether the chain is back at find because it moved.
  needed?: number
  moved?: boolean
  // The steps counted by the game master's word, and what may be counted at the stage now.
  byHand?: HandStep[]
  mayCount?: string[]
  // While the chain runs: the open leads and taskings from before it, which may be withdrawn.
  fromBefore?: { id: number; type: string; target: string }[]
  // A single mission has no objective.
  single: boolean
}
export type ObjectiveResult = ({ ok: true } & ObjectiveView) | { ok: false; message: string }

// A single mission's Discord webhook as the window sees it: the end of its id, or nothing when none is kept.
export interface SingleDiscordView {
  hint?: string
}
export type SingleDiscordResult = ({ ok: true; message?: string } & SingleDiscordView) | { ok: false; message: string }

export type MissionResult = ({ ok: true; message?: string } & MissionView) | { ok: false; message: string; canceled?: true }

// `inbox`: refused only because the players' inbox could not be read; the game master may end the campaign without it.
export type EndResult = MissionResult & { inbox?: true }

export type AiResult = ({ ok: true; message?: string } & AiView) | { ok: false; message: string }

export interface RwbmApi {
  appVersion: () => Promise<string>
  listCampaigns: () => Promise<CampaignSummary[]>
  // Save files in the campaigns folder that cannot be shown, and why.
  unreadableCampaigns: () => Promise<UnreadableSave[]>
  createCampaign: (campaign: NewCampaign) => Promise<CampaignResult>
  // The campaign's own copy of its enemy's classnames, variants and unused systems.
  campaignAssets: (id: string) => Promise<CampaignAssets | undefined>
  setCampaignAssets: (id: string, assets: CampaignAssets) => Promise<AssetsResult>
  // The campaign's world: theaters, areas, world entities, the roster and each side's beliefs. Every change is
  // checked, applied and written to the history together; a correction undoes one event and says why.
  world: (id: string) => Promise<WorldView | undefined>
  changeWorld: (id: string, change: Change, reason?: string) => Promise<WorldResult>
  correctWorld: (id: string, eventId: number, reason: string) => Promise<WorldResult>
  // The players' bases from the base mission's #rwexport text: kept as BLUFOR base entities, which the enemy keeps
  // away from.
  takeHomeBases: (id: string, exportText: string) => Promise<HomeBasesResult>
  // The manual loop: build a mission, write rw_import.txt, paste the export back, debrief and close the cycle.
  mission: (id: string) => Promise<MissionView | undefined>
  saveMission: (id: string, mission: Mission) => Promise<MissionResult>
  // Opens a folder picker for the mission folder of one map. Nothing is written until the mission is issued. The
  // folder is optional: a mission can be saved anywhere instead (`issueMission` with saveAs).
  chooseMissionFolder: (id: string, map: string) => Promise<MissionResult>
  // Checks the draft and writes rw_import.txt: into the mission folder, or with saveAs to a file the user picks
  // (to keep elsewhere or send to whoever hosts the mission).
  issueMission: (id: string, saveAs?: boolean) => Promise<MissionResult>
  // Saves another copy of the issued mission's rw_import.txt to a file the user picks. Changes nothing.
  saveImportCopy: (id: string) => Promise<MissionResult>
  reopenMission: (id: string) => Promise<MissionResult>
  // A single mission's order posted to a Discord channel as an attached text file, with the order's file photos.
  // The webhook is kept in the mission's own file; the window only ever sees its last digits.
  singleDiscord: (id: string) => Promise<SingleDiscordView>
  setSingleDiscord: (id: string, url: string) => Promise<SingleDiscordResult>
  postSingleOrder: (id: string) => Promise<SingleDiscordResult>
  // Saves the mission brief after the user has edited it, or clears it with null.
  setMissionBrief: (id: string, brief: MissionBrief | null) => Promise<MissionResult>
  pasteExport: (id: string, text: string) => Promise<MissionResult>
  // The same from the host's RPT log, picked in an open dialog (RW_2 0.9.20 or later writes the export there).
  // With `newest`, from the newest log of this PC's own Arma instead, for a mission hosted here: nothing is picked.
  exportFromRpt: (id: string, newest?: boolean) => Promise<MissionResult>
  closeMission: (id: string, debrief: Debrief) => Promise<MissionResult>
  // Who goes out on the mission in hand: one team, and the people of it who go. Can be corrected until it closes.
  setMissionParty: (id: string, team: number, people: number[], support?: number[]) => Promise<MissionResult>
  // Report In (Home): the callsign going out and who goes with it, before the mission is planned. An earlier callsign
  // is carried on with; a new one becomes a team of this campaign alone, never a roster group. Leads the other
  // callsigns left open come with it, save those of one still in the field.
  reportIn: (id: string, callsign: string, people: number[], support?: number[]) => Promise<MissionResult>
  // How the mission gets to where it is played: packed into a PBO in a folder of the user's, or not packed.
  launch: (id: string) => Promise<LaunchView | undefined>
  setLaunchWay: (id: string, way: LaunchWay) => Promise<LaunchResult>
  chooseLaunchFolder: (id: string) => Promise<LaunchResult>
  packMission: (id: string, replace?: boolean) => Promise<LaunchResult>
  // Opens Windows' own window on the PBO last packed for the mission in play.
  showPacked: (id: string) => Promise<LaunchResult>
  // Chooses the team the user is working as. Every mission screen and AI job then works on that team's mission.
  setWorkingTeam: (id: string, team: number) => Promise<MissionResult>
  // The campaign's end date ("YYYY-MM-DD"), or "" for none. Dev mode.
  setCampaignEnd: (id: string, date: string) => Promise<MissionResult>
  // Ending the campaign, playing on past what says it could end, and reopening it (docs/CAMPAIGN_ENDING_PROPOSAL.md).
  // Dev mode. Ending takes in what players have sent first; `withoutInbox` ends it though the inbox cannot be read.
  endCampaign: (id: string, withoutInbox?: boolean) => Promise<EndResult>
  playOn: (id: string) => Promise<MissionResult>
  reopenCampaign: (id: string, choice: ReopenChoice) => Promise<MissionResult>
  // How an ended campaign came out (outcome.ts): the players' half, and in Dev mode the enemy's half and the verdict
  // too. Undefined while the campaign is running, and for a single mission.
  outcome: (id: string) => Promise<OutcomeView | undefined>
  // The game master's one-line verdict on an ended campaign, "" for none. Dev mode.
  setVerdict: (id: string, text: string) => Promise<{ ok: true } | { ok: false; message: string }>
  // The final chapter of an ended campaign (aiEnding.ts), the unit's own and the game master's: written by the AI (billed;
  // whatever this end still lacks, or the one named in `again` once more), or kept as written by hand. Dev mode.
  writeEnding: (id: string, again?: ChapterView) => Promise<{ ok: boolean; message: string }>
  keepChapter: (id: string, view: ChapterView, change: { title: string; text: string }) => Promise<StoryEditResult>
  // The Other Side of an ended campaign (otherSide.ts): the players' own is there only once it is released; in Dev mode, the
  // draft too. Undefined while the campaign is running.
  otherSide: (id: string) => Promise<OtherSideView | undefined>
  // Dev mode. Builds the page from the record and has the AI write the accounts it lacks (billed); nobody else sees it.
  prepareOtherSide: (id: string) => Promise<{ ok: boolean; message: string }>
  // One mission's account, written (again) by the AI (billed).
  writeOtherSideAccount: (id: string, cycle: number) => Promise<{ ok: boolean; message: string }>
  // Words on the page changed by hand, by key (wordsOf); and a mission or part left out, or put back.
  editOtherSide: (id: string, changes: Record<string, string>) => Promise<{ ok: boolean; message: string }>
  leaveOutOfOtherSide: (id: string, key: string, out: boolean) => Promise<{ ok: boolean; message: string }>
  // Shows the players the page as it stands, frozen, or takes it back. `preparedAt`: of the page the game master has read.
  releaseOtherSide: (id: string, preparedAt: string) => Promise<{ ok: boolean; message: string }>
  takeBackOtherSide: (id: string) => Promise<{ ok: boolean; message: string }>
  // The campaign plan (Game Master only): read it, or set it (an empty plan takes it away).
  campaignPlan: (id: string) => Promise<PlanView | undefined>
  setCampaignPlan: (id: string, plan: CampaignPlan) => Promise<PlanResult>
  discardPlanDraft: (id: string) => Promise<PlanResult>
  // The campaign objective (Game Master only): read it, or set it (on or off, the target, the words, the finish).
  campaignObjective: (id: string) => Promise<ObjectiveView | undefined>
  setCampaignObjective: (id: string, value: unknown) => Promise<ObjectiveResult>
  // A step of the chain counted by the game master's word (chain.ts HandStep), or taken back.
  countChainStep: (id: string, value: { result: string; note: string; report?: number }) => Promise<{ ok: true } | { ok: false; message: string }>
  uncountChainStep: (id: string, stepId: number) => Promise<{ ok: true } | { ok: false; message: string }>
  withdrawFromBefore: (id: string, keep: number[]) => Promise<{ ok: true; withdrawn: number } | { ok: false; message: string }>
  // The team remains overnight: the day ends, the clock moves, and the same mission is made ready for the next
  // day with what was done kept done. No debrief; the tasking stays open.
  ronMission: (id: string, report: RonReport) => Promise<MissionResult>
  voidMission: (id: string, reason: string) => Promise<MissionResult>
  // A call-out waiting for the team (MissionView.callOut): answer it, which replaces the mission in hand, or leave it
  // to another unit ("not tonight").
  takeCallOut: (id: string) => Promise<MissionResult>
  // The game master gives the team in the field a follow-on for its next day by hand (type, target, grid, summary),
  // checked as one from the plan or the staff is (prepareFollowOn).
  giveFollowOn: (id: string, followOn: unknown) => Promise<MissionResult>
  notTonight: (id: string) => Promise<MissionResult>
  // AI jobs. Every run is kept in full with its estimated cost, and every change the model proposes waits for
  // the user's decision. An approved change goes through the change service, recorded as made by the AI.
  aiView: (id: string) => Promise<AiView | undefined>
  // One run with what was sent and what came back.
  aiRun: (id: string, runId: number) => Promise<AiRun | undefined>
  // Asks the model what the newest pasted results changed. This is billed to the user's API key.
  aiEvaluateResults: (id: string) => Promise<AiResult>
  // Drafts the mission in hand from its guidance. The draft is saved for review; nothing is sent to the game.
  // This is billed to the user's API key.
  aiDraftMission: (id: string) => Promise<AiResult>
  // Between missions: the enemy commander decides what its forces do, from what the enemy knows, and the game
  // master proposes what changes in the world in the time that has passed. Two calls, both billed.
  aiAdvanceWorld: (id: string) => Promise<AiResult>
  // Proposes the intel reports and leads or taskings the players' sources would now produce. Billed.
  aiFindOpportunities: (id: string) => Promise<AiResult>
  // Writes the mission brief for the players from the players' own picture, and keeps it with the mission. Billed.
  aiWriteOpord: (id: string) => Promise<AiResult>
  // Words to a campaign plan: a draft kept for the Campaign Plan screen, never in force until saved.
  aiDraftPlan: (id: string, words: string) => Promise<AiResult>
  // Proposes a starting picture for one of the campaign's maps: named areas and the enemy's forces and sites. Billed.
  aiSetupCampaign: (id: string, map: string, guidance?: string) => Promise<AiResult>
  // The campaign's story (shared/aiStory.ts). aiWriteBackstory writes the background once the world is laid out,
  // with a few named characters as proposals; aiWriteStory writes up the last finished mission: the game master's
  // digest and the unit's journal entry. Both are billed, and neither writes again what is already written unless
  // `again` is set. journal is the players' own story; campaignRecord is the game master's and shows the truth.
  aiWriteBackstory: (id: string, guidance?: string, again?: boolean) => Promise<AiResult>
  aiWriteStory: (id: string, again?: boolean) => Promise<AiResult>
  // After a finished mission: the game master judges whether a call-out comes in for the team. Billed, once per
  // finished mission; does nothing where none could come.
  aiCallOut: (id: string) => Promise<AiResult>
  // During a night out: whether the team in the field is given a follow-on, and the FRAGO that goes with it.
  aiFollowOn: (id: string) => Promise<AiResult>
  aiWriteFrago: (id: string) => Promise<AiResult>
  journal: (id: string) => Promise<Journal | undefined>
  campaignRecord: (id: string) => Promise<CampaignRecord | undefined>
  // Changes the heading or the words of one entry of the journal or the record by hand.
  editStoryEntry: (id: string, entryId: number, change: { title: string; text: string }) => Promise<StoryEditResult>
  // The enemy commander's orders from higher (Campaign Record, Dev mode). Empty clears them.
  setEnemyOrders: (id: string, text: string) => Promise<StoryEditResult>
  aiDecide: (id: string, proposalId: number, approve: boolean, note?: string) => Promise<AiResult>
  aiApproveAll: (id: string) => Promise<AiResult>
  // Running straight through: applies every waiting proposal the app can apply and sets aside the ones it
  // cannot, so nothing is left waiting. The message says how many of each.
  aiSettle: (id: string) => Promise<AiResult>
  // Which kinds of change apply on their own when the campaign runs straight through, and which are held for the
  // game master's decision (shared/autonomy.ts).
  aiSetAutonomy: (id: string, autonomy: Autonomy) => Promise<AiResult>
  // The most one cycle may spend, in dollars; null for no limit.
  aiSetCycleLimit: (id: string, limit: number | null) => Promise<AiResult>
  // Marks the campaign as the one in use and returns it with an updated last-opened time.
  openCampaign: (id: string) => Promise<CampaignResult>
  // Moves the campaign's file to the Recycle Bin. confirmName must match the campaign's name.
  deleteCampaign: (id: string, confirmName: string) => Promise<DeleteResult>
  // Campaign passwords (shared/access.ts). enterCampaign checks the password for a mode and remembers the mode the
  // campaign is open in; leaveCampaign forgets it. A password can be set or (with null) removed only in Dev mode.
  campaignAccess: (id: string) => Promise<CampaignAccess | undefined>
  enterCampaign: (id: string, mode: AccessMode, password?: string) => Promise<AccessResult>
  leaveCampaign: (id: string) => Promise<void>
  setCampaignPassword: (id: string, mode: AccessMode, password: string | null) => Promise<AccessResult>
  // Handing a campaign to someone else: exportCampaign saves a copy of its file where the user chooses, and
  // importCampaign brings such a file in, asking before it replaces a campaign that is already here.
  exportCampaign: (id: string) => Promise<TransferResult>
  importCampaign: () => Promise<TransferResult>
  // The snapshots the app has kept of a campaign, newest first, and putting it back as it was in one of them.
  campaignSnapshots: (id: string) => Promise<CampaignSnapshot[]>
  restoreSnapshot: (id: string, name: string) => Promise<TransferResult>
  // AI connection. The key goes in through setAiKey and never comes back out; status only says whether one is set.
  aiStatus: () => Promise<AiStatus>
  setAiKey: (key: string) => Promise<AiActionResult>
  removeAiKey: () => Promise<AiActionResult>
  updateAiSettings: (change: Partial<AiSettings>) => Promise<AiActionResult>
  testAiConnection: () => Promise<AiTestResult>
  // Briefing officer (NILO / Ops Officer): intel reports and leads / taskings. Each call returns the campaign's
  // whole briefing as it stands afterwards.
  getBriefing: (campaignId: string) => Promise<BriefingResult>
  addIntelReport: (campaignId: string, report: NewIntelReport) => Promise<BriefingResult>
  addMissionItem: (campaignId: string, item: NewMissionItem) => Promise<BriefingResult>
  respondToMission: (campaignId: string, itemId: number, status: MissionStatus, note?: string) => Promise<BriefingResult>
  removeBriefingItem: (campaignId: string, kind: 'report' | 'mission', itemId: number) => Promise<BriefingResult>
  // The Tactical Operations Map (shared/tocMap.ts): the notes the app pins from the players' own picture, the
  // notes people pinned and the grease pencil lines. Notes and lines are kept in the campaign file. A note call
  // returns the whole map as it then stands; a line call returns the lines.
  tocMap: (campaignId: string) => Promise<TocMapView | undefined>
  pinMapNote: (campaignId: string, note: NewPinnedNote) => Promise<TocMapResult>
  changeMapNote: (campaignId: string, noteId: number, change: PinnedNoteChange) => Promise<TocMapResult>
  removeMapNote: (campaignId: string, noteId: number) => Promise<TocMapResult>
  drawOnMap: (campaignId: string, strokes: NewStroke[]) => Promise<TocStrokeResult>
  eraseFromMap: (campaignId: string, strokeIds: number[]) => Promise<TocStrokeResult>
  wipeMapSheet: (campaignId: string, map: string, sheet: string) => Promise<TocStrokeResult>
  // A string run from push pin to push pin to measure with; kept in the campaign file. Returns the strings.
  stringOnMap: (campaignId: string, string: NewMapString) => Promise<TocStringResult>
  pullMapString: (campaignId: string, stringId: number) => Promise<TocStringResult>
  // A reply under a mark on the Operations Map (`target` its key), and the days the game master archived.
  replyOnMap: (campaignId: string, reply: { target: string; body: string; author?: string }) => Promise<TocMapResult>
  archiveMapDays: (campaignId: string, days: number[]) => Promise<TocMapResult>
  checkExport: (text: string, expect?: ExportExpectationInput) => Promise<ExportCheckResult>
  // Opens a file picker and validates an rw_import.txt. Only reads the file.
  inspectImportFile: () => Promise<ImportInspectResult>
  // Map library: terrain data from RW_2's Map Index export, shared by every campaign on that terrain.
  listMaps: () => Promise<MapSummary[]>
  // Opens a file picker, reads a Map Index (or one section's export) and stores it. Only reads the file.
  importMapIndex: () => Promise<MapImportResult>
  setMapNotes: (worldName: string, notes: string) => Promise<MapResult>
  // The terrain's features for drawing over the map sheet.
  mapLayers: (worldName: string) => Promise<MapLayers | undefined>
  // What the map data says about one point, and the shortest route between two.
  probeMap: (worldName: string, pos: Point) => Promise<MapProbe | undefined>
  routeOnMap: (worldName: string, from: Point, to: Point, mode: RouteMode) => Promise<RouteResult>
  addMapPlace: (worldName: string, place: NewMapPlace) => Promise<MapResult>
  removeMapPlace: (worldName: string, id: number) => Promise<MapResult>
  // Player Access, the open boards (docs/OPEN_BOARDS_PROPOSAL.md): the app's, not a campaign's. Who holds a code (one
  // per roster member); a code just issued is in that one result and never again.
  playerAccess: () => Promise<PlayerAccessView | undefined>
  issuePlayerCode: (member: string) => Promise<PlayerAccessResult>
  revokePlayerCode: (member: string) => Promise<PlayerAccessResult>
  // Publishing to GitHub Pages. The token is the app's and never comes back to the window, only whether there is
  // one. checkPublishing only reads.
  githubStatus: () => Promise<GitHubStatus>
  setGithubToken: (token: string | null) => Promise<GitHubTokenResult>
  setPublishRepo: (repo: string) => Promise<PlayerAccessResult>
  checkPublishing: () => Promise<PublishResult>
  publishBoards: (overwrite?: boolean) => Promise<PublishResult>
  // Whether publishing is set up and the site is up to date; given a campaign, also whether it is shown. Either mode.
  boardsStatus: (campaignId?: string) => Promise<BoardsStatus | undefined>
  setAutoPublish: (on: boolean) => Promise<{ ok: true; status: BoardsStatus } | { ok: false; message: string }>
  // The players' inbox (a Cloudflare Worker): the app's Cloudflare token (never sent back, only whether there is
  // one), setting the inbox up, and collecting it now.
  cloudflareStatus: () => Promise<CloudflareStatus>
  setCloudflareToken: (token: string | null) => Promise<CloudflareTokenResult>
  setupInbox: () => Promise<PublishResult>
  collectInbox: () => Promise<CollectResult>
  // The group's Discord channel.
  setWebhook: (url: string | null) => Promise<DiscordResult>
  testWebhook: () => Promise<DiscordResult>
  // A team's order, as its board shows it, posted to the group's channel (the campaign in Dev mode).
  postOrder: (campaignId: string, team: number) => Promise<DiscordResult>
  // Which campaigns are shown on the site, copying an older campaign's setup into the app's, and showing or hiding one.
  siteSetup: () => Promise<OpenBoardsView | undefined>
  copySiteSetup: (campaignId: string) => Promise<OpenBoardsResult>
  setShownOnSite: (campaignId: string, on: boolean) => Promise<OpenBoardsResult>
  setAnnounce: (choice: { off?: string[]; receipts?: boolean }) => Promise<DiscordResult>
  // The debrief answers players sent from the site for a mission (its first cycle). Either mode.
  // `check` looks in the inbox first, so nothing a player has already sent is missed.
  playerDebriefs: (campaignId: string, mission: number, check?: boolean) => Promise<PlayerDebriefsView | undefined>
  // Slash commands on the group's Discord server.
  setupCommands: (given: { appId: string; publicKey: string; botToken: string }) => Promise<DiscordResult>
  // The scheduled run while the app is closed: whether it is on, and turning it on or off.
  schedule: () => Promise<ScheduleStatus>
  // The Connections card: whether each part of Player Access works (connections.ts). Checking reads only.
  connections: () => Promise<ConnectionsView | undefined>
  checkConnections: () => Promise<ConnectionsView | undefined>
  // The roster (docs/ROSTER_PROPOSAL.md): one list of teams and members for every campaign, on the main menu.
  roster: () => Promise<RosterView>
  saveRosterTeam: (team: { id?: string; name: string; notes?: string; active?: boolean }) => Promise<RosterResult>
  saveRosterMember: (member: { id?: string; name: string; team?: string | null; notes?: string; inGroup?: boolean }) => Promise<RosterResult>
  removeRosterTeam: (id: string) => Promise<RosterResult>
  removeRosterMember: (id: string) => Promise<RosterResult>
  rosterLinkPlan: (campaignId: string) => Promise<(LinkPlan & { roster: Roster }) | undefined>
  linkToRoster: (campaignId: string, answers: { teams?: Record<string, string>; people?: Record<string, string> }) => Promise<LinkResult>
  // teams: all (each one's own team), first (the first one's only: a single mission) or none (straphangers).
  addFromRoster: (campaignId: string, members: string[], teams?: 'all' | 'first' | 'none') => Promise<LinkResult>
  // Discord for the roster: the bot, its servers, who is who (docs/ROSTER_PROPOSAL.md section 5).
  rosterDiscord: () => Promise<DiscordStatus>
  setRosterBot: (token: string | null) => Promise<{ ok: true; status: DiscordStatus } | { ok: false; message: string }>
  discordMembers: (server: string) => Promise<{ ok: true; members: DiscordPerson[]; suggested: Record<string, string> } | { ok: false; message: string }>
  matchDiscord: (matches: Record<string, { id: string; username: string } | null>) => Promise<RosterResult>
  // A roster team's patch (a PNG data URL made in the window, or null to take it off), and a campaign's teams' patches
  // by the campaign's team id.
  setTeamPatch: (teamId: string, patch: string | null) => Promise<RosterResult>
  teamPatches: (campaignId: string) => Promise<Record<number, string>>
  // Player pages (docs/PLAYER_PAGES_PROPOSAL.md): a player's picture, every player's whole record by roster member,
  // and the pages of everyone in a campaign with The Wall.
  setPlayerPicture: (memberId: string, picture: string | null) => Promise<RosterResult>
  careers: () => Promise<Record<string, import('./personnel').Career>>
  personnel: (campaignId: string) => Promise<import('./personnel').Personnel | undefined>
  // A new code for each player, sent by Discord direct message; those it cannot reach are listed once to hand over.
  sendInvites: (everyone: boolean) => Promise<InvitesResult>
  // The setup wizard (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md section 3): its steps, the level chosen, and the Game
  // Master saying they saw the site work (when there is no inbox to say so).
  playerSetup: () => Promise<SetupView | undefined>
  setSetupLevel: (level: SetupLevel) => Promise<SetupView | { ok: false; message: string }>
  confirmSeen: () => Promise<SetupView | { ok: false; message: string }>
  // One player's new invite (a new code), by Discord direct message or to hand over.
  sendInvite: (member: string) => Promise<InvitesResult>
  setSchedule: (on: boolean) => Promise<{ ok: true; message: string; schedule: ScheduleStatus } | { ok: false; message: string }>
}
