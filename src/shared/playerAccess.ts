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

export interface PlayerAccessView {
  people: PlayerAccessPerson[]
  // How many times the boards have been published.
  version: number
  // The GitHub repository the site goes to, and the address players open.
  repo?: string
  url?: string
  lastPublish?: LastPublish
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
