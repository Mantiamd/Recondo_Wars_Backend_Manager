import type { AnnounceKind } from './announce'
import type { DebriefMerge, PlayerDebrief } from './debriefMerge'

// Player Access (docs/PLAYER_ACCESS_PROPOSAL.md): what the Game Master's screen shows and gets back. The codes and
// the keys derived from them, and the GitHub token, stay in the main process; the window sees only who has a code
// and, once, a code just issued.

export interface PlayerAccessPerson {
  id: number
  name: string
  // The team the person is in now, which is the board their code opens.
  team?: number
  teamName?: string
  status: string
  // When the person's code was issued; undefined when they have none.
  issuedAt?: string
}

export interface LastPublish {
  at: string
  ok: boolean
  message: string
  repo: string
  version?: number
  // Made by automatic Publish rather than the Game Master's click.
  automatic?: boolean
}

export interface LastCollect {
  at: string
  ok: boolean
  message: string
  taken: number
  held: number
  dropped: number
}

// When the app last posted to Discord, or last told the inbox where its receipts go, and how that went.
export interface LastNotice {
  at: string
  ok: boolean
  message: string
}

// Discord (proposal section 8): a webhook per team, which kinds of headline are posted, and whether the inbox posts a
// receipt for each report. The window sees only whether a team has a webhook and the end of its id.
export interface DiscordView {
  teams: { id: number; name: string; webhook?: string }[]
  off: AnnounceKind[]
  receipts: boolean
  lastAnnounce?: LastNotice
  lastReceipts?: LastNotice
  // Slash commands (/board, /status, /spotrep): the Discord application they belong to, the address to paste into
  // its Interactions Endpoint URL, and the link that adds it to a server.
  commands?: { appId: string; endpoint?: string; install: string }
  hasBotToken: boolean
}

export interface PlayerAccessView {
  people: PlayerAccessPerson[]
  // How many times the boards have been published.
  version: number
  // The GitHub repository the site goes to, and the address players open.
  repo?: string
  url?: string
  lastPublish?: LastPublish
  // The inbox Worker's address, once set up, and the last time it was collected.
  inbox?: string
  // Set once this campaign's Player Access has moved to another campaign (Use … setup): it no longer publishes or
  // collects.
  handedOver?: { to: string; name: string; at: string }
  lastCollect?: LastCollect
  // The last collection that brought anything in, kept when later ones find nothing, so who sent it stays readable.
  lastBrought?: LastCollect
  discord: DiscordView
}

export type PlayerAccessResult = { ok: true; view: PlayerAccessView; code?: string } | { ok: false; message: string }

// The boards built and encrypted for a try-out on this PC, exactly as they would be published.
export type PreviewSiteResult = { ok: true; files: Record<string, string>; boards: number; players: number } | { ok: false; message: string }

// The app's GitHub token, as the window may know it: whether there is one and its last four characters.
export interface GitHubStatus {
  hasToken: boolean
  hint?: string
  encryptionAvailable: boolean
}

export type GitHubTokenResult = { ok: true; github: GitHubStatus } | { ok: false; message: string }

// The boards as the Dashboard and the guide see them. Nothing of the campaign's content: whether publishing is set
// up, whether what players would see has changed since the last Publish, and how that went.
export interface BoardsStatus {
  configured: boolean
  auto: boolean
  upToDate: boolean
  version: number
  url?: string
  lastPublish?: LastPublish
}

// overwrite: the repository's gh-pages branch holds something this campaign did not publish; ask, then publish
// again with overwrite.
export type PublishResult = { ok: true; message: string; view: PlayerAccessView } | { ok: false; message: string; overwrite?: boolean }

export interface CloudflareStatus {
  hasToken: boolean
  hint?: string
}

export type CloudflareTokenResult = { ok: true; cloudflare: CloudflareStatus } | { ok: false; message: string }

export type CollectResult = { ok: true; message: string; taken: number; held: number; dropped: number } | { ok: false; message: string }

export type DiscordResult = { ok: true; message: string; view: PlayerAccessView } | { ok: false; message: string }

// The debrief answers players sent from their boards for one mission, and what they agree on (debriefMerge.ts).
export interface PlayerDebriefsView {
  players: PlayerDebrief[]
  merge: DebriefMerge
}

// The Windows scheduled task that collects and publishes while the app is closed (proposal section 10.2).
export interface ScheduleStatus {
  available: boolean
  on: boolean
  // The command line it runs, to show the Game Master.
  command?: string
}

// A player's invite (docs/ROSTER_PROPOSAL.md section 5.3): the board's address, their code, and how to sign in. Sent
// by Discord direct message, or shown once to hand over by hand. Never kept.
// `discord`: for a Discord message, where the link shows as Team Boards rather than the address.
export function inviteText(i: { campaign: string; team?: string; name: string; url?: string; code: string; discord?: boolean }): string {
  return [
    `**${i.campaign}: your team board**`,
    `${i.name}${i.team ? `, you are in ${i.team}` : ''}.`,
    i.url ? `Open ${i.discord ? `[Team Boards](${i.url})` : i.url} and sign in with your code: \`${i.code}\`` : `Your code: \`${i.code}\` (the Game Master will send the board's address).`,
    'Tick Remember me on your phone. Keep the code to yourself; the Game Master can give you a new one at any time.'
  ].join('\n')
}

export interface HandOver {
  name: string
  reason: string
  code: string
  text: string
}

// What Send invites did: who got a Discord message, and whose invite is to be handed over by hand (shown once).
export type InvitesResult = { ok: true; message: string; sent: string[]; handOver: HandOver[]; view: PlayerAccessView } | { ok: false; message: string }

// Another campaign whose Player Access setup this one can take over (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md 5.2).
export interface SetupSource {
  id: string
  name: string
  repo: string
  inbox: boolean
  channels: number
  commands: boolean
}

export type TakeOverResult = { ok: true; message: string; view: PlayerAccessView; unmatched: string[] } | { ok: false; message: string }
