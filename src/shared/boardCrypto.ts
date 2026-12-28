import type { TeamBoard } from './board'
import type { EndingPage } from './endingPage'
import type { OtherSidePage } from './otherSidePage'

// Player codes, the open site's files, and what players send back (docs/OPEN_BOARDS_PROPOSAL.md sections 5 to 7).
// Everything here uses the Web Crypto API only, so the same code runs in the app's main process, in its window, in
// tests and on the players' web page, with no library.
//
// The site is open: anyone with its address reads every board shown on it, with no code. A code is needed only to
// write (a spot report, a map mark, a debrief). It belongs to one roster member and works in every campaign.
//
// A code is 12 letters and digits (60 bits), shown as XXXX-XXXX-XXXX. From a code and the app's salt (published in
// the site's index; only the code is secret), PBKDF2-SHA-256 derives two keys: one that signs what the player sends,
// and a lookup id that says whose code signed it. The app keeps those derived keys, never the code, so a code can be
// shown once and not again. The inbox is told the lookups (never the signing keys), so it can refuse a stranger and
// tell the page that a code is known.

export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const CODE_LENGTH = 12
export const SITE_FORMAT = 2
// OWASP's figure for PBKDF2-SHA-256. Under a second on a phone, once per sign-in.
export const DEFAULT_ITERATIONS = 600_000
// The site's index: every campaign shown, and what a page needs to sign in to write.
export const INDEX_FILE = 'site.json'
// A campaign's boards, by its key on the site.
export const campaignFile = (key: string): string => `campaigns/${key}.json`
// The enemy's side of a finished campaign, in a file of its own that is there only while the game master has it released.
export const otherSideFile = (key: string): string => `campaigns/${key}-other-side.json`
// What the page opens at #<campaign>/<...> besides a team's number: how a finished campaign ended, and its other side.
export const ENDING_TAB = 'ending'
export const OTHER_SIDE_TAB = 'other-side'

const subtle = () => globalThis.crypto.subtle
const random = (n: number): Uint8Array<ArrayBuffer> => globalThis.crypto.getRandomValues(new Uint8Array(n))

export const toBase64 = (bytes: Uint8Array): string => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}
export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
const toHex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

// --- Codes ---------------------------------------------------------------------------------------------------------

export function newCode(): string {
  const bytes = random(CODE_LENGTH)
  const chars = [...bytes].map((b) => CODE_ALPHABET[b % 32]!).join('')
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`
}

// A code as typed: any case, with or without dashes and spaces, O read as 0 and I or L as 1. undefined when it
// cannot be a code.
export function normalizeCode(input: unknown): string | undefined {
  if (typeof input !== 'string') return undefined
  const s = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return s.length === CODE_LENGTH && [...s].every((c) => CODE_ALPHABET.includes(c)) ? s : undefined
}

export const newSalt = (): string => toBase64(random(16))

// --- Keys ----------------------------------------------------------------------------------------------------------

// What the app keeps for one player, and what the page derives on sign-in: lookup says whose code it is; signKey
// signs what they send. Both base64.
export interface PlayerKeys {
  lookup: string
  signKey: string
}
export type SignInKeys = PlayerKeys

export async function deriveKeys(code: string, salt: string, iterations: number): Promise<PlayerKeys> {
  const normal = normalizeCode(code)
  if (!normal) throw new Error('Not a code.')
  const base = await subtle().importKey('raw', new TextEncoder().encode(normal), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(salt), iterations }, base, 48 * 8))
  return { signKey: toBase64(bits.slice(0, 32)), lookup: toBase64(bits.slice(32, 48)) }
}

// --- The site ------------------------------------------------------------------------------------------------------

// One campaign or single mission on the site's index: what the list shows, and its teams for the tabs.
export interface SiteEntry {
  key: string
  name: string
  profile: string
  single: boolean
  maps: string[]
  // The campaign's clock, in words.
  gameTimeText: string
  teams: { id: number; name: string; patch?: string }[]
  // A finished campaign: its last date, in words.
  finished?: string
  // What its tabs and the pages behind them are called (the profile's summaries): how it ended, and its other side while that is on the site.
  tabs?: { ended: string; otherSide?: string }
  // Its other side is on the site.
  otherSide?: true
}

export interface SiteIndex {
  format: typeof SITE_FORMAT
  version: number
  publishedAt: string
  // For signing in to write: the app's salt and rounds, and the inbox that takes what players send.
  salt: string
  iterations: number
  inbox?: string
  campaigns: SiteEntry[]
}

// A campaign's file: every active team's board.
export interface CampaignFile {
  format: typeof SITE_FORMAT
  key: string
  boards: TeamBoard[]
  // How a finished campaign ended (endingPage.ts): the players' side only.
  ending?: EndingPage
}

// The Other Side of a finished campaign (otherSidePage.ts), as the game master released it, with its maps' names.
export interface OtherSideFile {
  format: typeof SITE_FORMAT
  key: string
  page: OtherSidePage
  maps: { worldName: string; label: string }[]
}

// --- What players send back (proposal section 6.2) -----------------------------------------------------------------

// What a player sends: a spot report (spotReport.ts), a mark on the Operations Map (mapMark.ts), their debrief
// answers (debriefForm.ts), or that they signed in to write (no content: the setup wizard's "see it work").
export const SUBMISSION_KINDS = ['spot', 'map', 'debrief', 'opened'] as const
export type SubmissionKind = (typeof SUBMISSION_KINDS)[number]

// One message from the site. `lookup` says whose code signed it; `sig` is an HMAC-SHA-256 over everything else, with
// the key only that code gives. `campaign` is the campaign's key on the site and `team` the board it was sent from,
// so the app knows where it goes. The Worker stores it unread, save a map mark's payload, which it also shows live (worker/index.js); the app checks the signature.
export interface Submission {
  id: string
  kind: SubmissionKind
  lookup: string
  campaign: string
  team: number
  boardVersion: number
  sentAt: string
  payload: unknown
  sig: string
}

// The signed text: the fields in a fixed order, so the page and the app sign the same bytes.
const signedText = (s: Omit<Submission, 'sig'>): string => JSON.stringify([s.id, s.kind, s.lookup, s.campaign, s.team, s.boardVersion, s.sentAt, s.payload])

const hmacKey = (signKey: string, use: KeyUsage[]) => subtle().importKey('raw', fromBase64(signKey), { name: 'HMAC', hash: 'SHA-256' }, false, use)

export async function signSubmission(keys: SignInKeys, message: Omit<Submission, 'sig' | 'lookup' | 'id'> & { id?: string }): Promise<Submission> {
  const unsigned = { ...message, id: message.id ?? toHex(random(16)), lookup: keys.lookup }
  const sig = new Uint8Array(await subtle().sign('HMAC', await hmacKey(keys.signKey, ['sign']), new TextEncoder().encode(signedText(unsigned))))
  return { id: unsigned.id, kind: unsigned.kind, lookup: unsigned.lookup, campaign: unsigned.campaign, team: unsigned.team, boardVersion: unsigned.boardVersion, sentAt: unsigned.sentAt, payload: unsigned.payload, sig: toBase64(sig) }
}

// The message as received, if it is well formed and signed with this key. undefined otherwise.
export async function verifySubmission(signKey: string, raw: unknown): Promise<Submission | undefined> {
  if (typeof raw !== 'object' || raw === null) return undefined
  const m = raw as Record<string, unknown>
  if (
    typeof m.id !== 'string' ||
    !SUBMISSION_KINDS.includes(m.kind as SubmissionKind) ||
    typeof m.lookup !== 'string' ||
    typeof m.campaign !== 'string' ||
    typeof m.team !== 'number' ||
    typeof m.boardVersion !== 'number' ||
    typeof m.sentAt !== 'string' ||
    typeof m.sig !== 'string'
  )
    return undefined
  const message = { id: m.id, kind: m.kind as SubmissionKind, lookup: m.lookup, campaign: m.campaign, team: m.team, boardVersion: m.boardVersion, sentAt: m.sentAt, payload: m.payload } as const
  try {
    const ok = await subtle().verify('HMAC', await hmacKey(signKey, ['verify']), fromBase64(m.sig), new TextEncoder().encode(signedText(message)))
    return ok ? { ...message, sig: m.sig } : undefined
  } catch {
    return undefined
  }
}
