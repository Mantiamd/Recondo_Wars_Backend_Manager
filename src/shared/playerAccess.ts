import type { AnnounceKind } from './announce'
import type { DebriefMerge, PlayerDebrief } from './debriefMerge'
import type { SetupSourceCampaign, SiteCampaign } from './openBoards'

// Player Access (docs/PLAYER_ACCESS_PROPOSAL.md, docs/OPEN_BOARDS_PROPOSAL.md): what the Game Master's screen shows
// and gets back. It is the app's, not a campaign's: one site, one inbox, one Discord channel, one code per roster
// member. The codes and the keys derived from them, and the tokens, stay in the main process; the window sees only
// who has a code and, once, a code just issued.

// A roster member, as Player Access lists them for codes.
export interface PlayerAccessPerson {
  // The roster member's id.
  id: string
  name: string
  // Their roster team.
  team?: string
  teamName?: string
  // Whether they can be given a code: in the group, in an active roster team.
  plays: boolean
  // When their code was issued; undefined when they have none.
  issuedAt?: string
  // Whether they are paired with a Discord account, so an invite can go by direct message.
  discord: boolean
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

// Discord (proposal section 8): the group's one channel, which kinds of headline are posted, and whether the inbox
// posts a receipt for each report. The window sees only whether there is a webhook and the end of its id.
export interface DiscordView {
  webhook?: string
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
  // Every roster member in the group.
  people: PlayerAccessPerson[]
  // Every campaign and single mission on this computer, and whether each is shown on the site.
  campaigns: SiteCampaign[]
  // The campaigns whose own (older) Player Access setup the app's may be copied from.
  sources: SetupSourceCampaign[]
  copiedFrom?: { campaign: string; name: string; at: string }
  // How many times the boards have been published.
  version: number
  // The GitHub repository the site goes to, and the address players open.
  repo?: string
  url?: string
  lastPublish?: LastPublish
  // The inbox Worker's address, once set up, and the last time it was collected.
  inbox?: string
  lastCollect?: LastCollect
  // The last collection that brought anything in, kept when later ones find nothing, so who sent it stays readable.
  lastBrought?: LastCollect
  discord: DiscordView
}

export type PlayerAccessResult = { ok: true; view: PlayerAccessView; code?: string } | { ok: false; message: string }


// The app's GitHub token, as the window may know it: whether there is one and its last four characters.
export interface GitHubStatus {
  hasToken: boolean
  hint?: string
  encryptionAvailable: boolean
}

export type GitHubTokenResult = { ok: true; github: GitHubStatus } | { ok: false; message: string }

// The site as the Dashboard and the guide see it. Nothing of a campaign's content: whether publishing is set up,
// whether what players would see has changed since the last Publish, and how that went; asked for a campaign, also
// whether it is shown.
export interface BoardsStatus {
  configured: boolean
  shown?: boolean
  auto: boolean
  upToDate: boolean
  version: number
  url?: string
  lastPublish?: LastPublish
  // Why nothing can be published just now, or why the last automatic round broke off: automatic Publish waits until it
  // is put right.
  stuck?: string
}

// overwrite: the repository's gh-pages branch holds something this app did not publish; ask, then publish again
// with overwrite.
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
  // Whether there is an inbox to look in for more.
  inbox: boolean
  // What came in after the mission was closed, written out.
  late: { name: string; at: string; answers: { question: string; answer: string }[] }[]
}

// The Windows scheduled task that collects and publishes while the app is closed (proposal section 10.2).
export interface ScheduleStatus {
  available: boolean
  on: boolean
  // The command line it runs, to show the Game Master.
  command?: string
}

// A player's invite (docs/OPEN_BOARDS_PROPOSAL.md section 6): the site's address, their code, and what it is for.
// Sent by Discord direct message, or shown once to hand over by hand. Never kept.
// `discord`: for a Discord message, where the link shows as Team Boards rather than the address.
export function inviteText(i: { team?: string; name: string; url?: string; code: string; discord?: boolean }): string {
  return [
    `**Your code for the Team Boards**`,
    `${i.name}${i.team ? `, ${i.team}` : ''}.`,
    i.url ? `Anyone in the group can read the boards at ${i.discord ? `[Team Boards](${i.url})` : i.url}, no code needed.` : 'The Game Master will send the boards’ address.',
    `To send a spot report, a debrief or a mark on the map, press Sign in to write and enter your code: \`${i.code}\``,
    'It is yours for every campaign. Keep it to yourself; the Game Master can give you a new one at any time.'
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
