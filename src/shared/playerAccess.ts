// Player Access (docs/PLAYER_ACCESS_PROPOSAL.md): what the Game Master's screen shows and gets back. The codes and
// the keys derived from them stay in the main process; the window sees only who has a code and, once, a code just
// issued.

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

export interface PlayerAccessView {
  people: PlayerAccessPerson[]
  // How many times the boards have been published.
  version: number
}

export type PlayerAccessResult = { ok: true; view: PlayerAccessView; code?: string } | { ok: false; message: string }

// The boards built and encrypted for a try-out on this PC, exactly as they would be published.
export type PreviewSiteResult = { ok: true; files: Record<string, string>; boards: number; players: number } | { ok: false; message: string }
