import type { TeamBoard } from './board'

// Player codes and the encrypted site (docs/PLAYER_ACCESS_PROPOSAL.md sections 3 and 5). Everything here uses the
// Web Crypto API only, so the same code runs in the app's main process, in its window, in tests and on the players'
// web page, with no library.
//
// A code is 12 letters and digits (60 bits), shown as XXXX-XXXX-XXXX. The site is public, so anyone may download it
// and try codes offline; 60 bits behind PBKDF2 is what makes that hopeless, and is why a short PIN is never allowed.
//
// From a code and the campaign's salt, PBKDF2-SHA-256 derives three keys: one that unwraps the team key, one that
// signs what the player sends back (step 4), and one that only finds the player's entry in the index. The app keeps
// those derived keys, never the code, so a code can be shown once and not again.
//
// At each Publish every team gets a new random key; its board is encrypted with it (AES-GCM), and for every player
// of the team the key is wrapped under that player's own key. The index (keys.json) lists each player's entry by
// lookup id, sorted by it, and the board file each entry opens is inside the wrapping, so the index shows neither
// teams nor names.

export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const CODE_LENGTH = 12
export const SITE_FORMAT = 1
// OWASP's figure for PBKDF2-SHA-256. Under a second on a phone, once per sign-in.
export const DEFAULT_ITERATIONS = 600_000
export const INDEX_FILE = 'keys.json'
const AAD = new TextEncoder().encode('rwbm-board-1')
const WRAP_AAD = new TextEncoder().encode('rwbm-key-1')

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

// What the app keeps for one player, all base64. lookup finds the entry; wrapKey unwraps the team key; signKey
// signs submissions.
export interface PlayerKeys {
  lookup: string
  wrapKey: string
  signKey: string
}

export async function deriveKeys(code: string, salt: string, iterations: number): Promise<PlayerKeys> {
  const normal = normalizeCode(code)
  if (!normal) throw new Error('Not a code.')
  const base = await subtle().importKey('raw', new TextEncoder().encode(normal), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(salt), iterations }, base, 96 * 8))
  return { wrapKey: toBase64(bits.slice(0, 32)), signKey: toBase64(bits.slice(32, 64)), lookup: toBase64(bits.slice(64, 80)) }
}

const aesKey = (raw: Uint8Array<ArrayBuffer>, use: KeyUsage[]) => subtle().importKey('raw', raw, 'AES-GCM', false, use)

async function encrypt(key: CryptoKey, plain: Uint8Array<ArrayBuffer>, aad: Uint8Array<ArrayBuffer>): Promise<{ iv: string; data: string }> {
  const iv = random(12)
  const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, plain))
  return { iv: toBase64(iv), data: toBase64(data) }
}

async function decrypt(key: CryptoKey, sealed: { iv: string; data: string }, aad: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer> | undefined> {
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(sealed.iv), additionalData: aad }, key, fromBase64(sealed.data)))
  } catch {
    return undefined
  }
}

// --- The site ------------------------------------------------------------------------------------------------------

export interface IndexEntry {
  id: string
  iv: string
  data: string
}

export interface SiteIndex {
  format: typeof SITE_FORMAT
  version: number
  publishedAt: string
  salt: string
  iterations: number
  entries: IndexEntry[]
}

export interface SealedBoard {
  format: typeof SITE_FORMAT
  iv: string
  data: string
}

export interface SitePlayer {
  team: number
  keys: PlayerKeys
}

export interface SealedSite {
  // Published path → file text. keys.json and one file per team under boards/.
  files: Record<string, string>
  boards: number
  players: number
}

export async function sealSite(boards: TeamBoard[], players: SitePlayer[], options: { salt: string; iterations: number; version: number; publishedAt: string }): Promise<SealedSite> {
  const files: Record<string, string> = {}
  const entries: IndexEntry[] = []
  for (const board of boards) {
    const members = players.filter((p) => p.team === board.team.id)
    // A board nobody can open is left out.
    if (members.length === 0) continue
    const raw = random(32)
    const name = `boards/${toHex(random(16))}.json`
    const sealed = await encrypt(await aesKey(raw, ['encrypt']), new TextEncoder().encode(JSON.stringify(board)), AAD)
    files[name] = JSON.stringify({ format: SITE_FORMAT, ...sealed } satisfies SealedBoard)
    const payload = new TextEncoder().encode(JSON.stringify({ key: toBase64(raw), board: name }))
    for (const member of members) {
      const wrapped = await encrypt(await aesKey(fromBase64(member.keys.wrapKey), ['encrypt']), payload, WRAP_AAD)
      entries.push({ id: member.keys.lookup, ...wrapped })
    }
  }
  entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const index: SiteIndex = { format: SITE_FORMAT, version: options.version, publishedAt: options.publishedAt, salt: options.salt, iterations: options.iterations, entries }
  files[INDEX_FILE] = JSON.stringify(index)
  return { files, boards: Object.keys(files).length - 1, players: entries.length }
}

// GitHub keeps each published file for up to ten minutes, so a code issued just before a Publish may not open
// anything for a few minutes after it.
const NO_BOARD = 'That code does not open any board. If the Game Master published in the last ten minutes, wait a little and try again; otherwise check the code, or ask the Game Master.'

// What sign-in gives the page besides the board: the player's lookup id and signing key, to sign what they send.
export interface SignInKeys {
  lookup: string
  signKey: string
}

export type OpenResult = { ok: true; board: TeamBoard; version: number; publishedAt: string; keys: SignInKeys } | { ok: false; message: string }

// What the players' page does on sign-in: read the index, derive the keys from the code, find the entry, unwrap the
// team key and decrypt the board. `read` fetches a published file's text, or undefined when it is not there.
export async function openSite(code: unknown, read: (path: string) => Promise<string | undefined>): Promise<OpenResult> {
  const normal = normalizeCode(code)
  if (!normal) return { ok: false, message: 'A code is 12 letters and numbers, like K7QM-4XZP-9TRB.' }
  const indexText = await read(INDEX_FILE)
  if (!indexText) return { ok: false, message: 'Nothing has been published yet.' }
  let index: SiteIndex
  try {
    index = JSON.parse(indexText) as SiteIndex
  } catch {
    return { ok: false, message: 'The published files could not be read.' }
  }
  if (index.format !== SITE_FORMAT) return { ok: false, message: 'This board was published by a newer version of the app. Reload the page.' }
  const keys = await deriveKeys(normal, index.salt, index.iterations)
  const entry = index.entries.find((e) => e.id === keys.lookup)
  if (!entry) return { ok: false, message: NO_BOARD }
  const payload = await decrypt(await aesKey(fromBase64(keys.wrapKey), ['decrypt']), entry, WRAP_AAD)
  if (!payload) return { ok: false, message: NO_BOARD }
  const { key, board: name } = JSON.parse(new TextDecoder().decode(payload)) as { key: string; board: string }
  const boardText = await read(name)
  if (!boardText) return { ok: false, message: 'Your board is missing from the site. Ask the Game Master to publish again.' }
  const plain = await decrypt(await aesKey(fromBase64(key), ['decrypt']), JSON.parse(boardText) as SealedBoard, AAD)
  if (!plain) return { ok: false, message: 'Your board could not be opened. Ask the Game Master to publish again.' }
  return { ok: true, board: JSON.parse(new TextDecoder().decode(plain)) as TeamBoard, version: index.version, publishedAt: index.publishedAt, keys: { lookup: keys.lookup, signKey: keys.signKey } }
}

// --- What players send back (proposal section 6.2) -----------------------------------------------------------------

// What a player sends: a spot report (spotReport.ts), a mark on the Operations Map (mapMark.ts), their debrief
// answers (debriefForm.ts), or that they opened their board (no content: the setup wizard's "see it work").
export const SUBMISSION_KINDS = ['spot', 'map', 'debrief', 'opened'] as const
export type SubmissionKind = (typeof SUBMISSION_KINDS)[number]

// One message from a team board. `lookup` says whose code signed it; `sig` is an HMAC-SHA-256 over everything else,
// with the key only that code gives. The Worker stores it unread; the app checks the signature.
export interface Submission {
  id: string
  kind: SubmissionKind
  lookup: string
  boardVersion: number
  sentAt: string
  payload: unknown
  sig: string
}

export const SUBMISSION_LIMIT = 16_000

// The signed text: the fields in a fixed order, so the page and the app sign the same bytes.
const signedText = (s: Omit<Submission, 'sig'>): string => JSON.stringify([s.id, s.kind, s.lookup, s.boardVersion, s.sentAt, s.payload])

const hmacKey = (signKey: string, use: KeyUsage[]) => subtle().importKey('raw', fromBase64(signKey), { name: 'HMAC', hash: 'SHA-256' }, false, use)

export async function signSubmission(keys: SignInKeys, message: Omit<Submission, 'sig' | 'lookup' | 'id'> & { id?: string }): Promise<Submission> {
  const unsigned = { ...message, id: message.id ?? toHex(random(16)), lookup: keys.lookup }
  const sig = new Uint8Array(await subtle().sign('HMAC', await hmacKey(keys.signKey, ['sign']), new TextEncoder().encode(signedText(unsigned))))
  return { id: unsigned.id, kind: unsigned.kind, lookup: unsigned.lookup, boardVersion: unsigned.boardVersion, sentAt: unsigned.sentAt, payload: unsigned.payload, sig: toBase64(sig) }
}

// The message as received, if it is well formed and signed with this key. undefined otherwise.
export async function verifySubmission(signKey: string, raw: unknown): Promise<Submission | undefined> {
  if (typeof raw !== 'object' || raw === null) return undefined
  const m = raw as Record<string, unknown>
  if (typeof m.id !== 'string' || !SUBMISSION_KINDS.includes(m.kind as SubmissionKind) || typeof m.lookup !== 'string' || typeof m.boardVersion !== 'number' || typeof m.sentAt !== 'string' || typeof m.sig !== 'string') return undefined
  const message = { id: m.id, kind: m.kind as SubmissionKind, lookup: m.lookup, boardVersion: m.boardVersion, sentAt: m.sentAt, payload: m.payload } as const
  try {
    const ok = await subtle().verify('HMAC', await hmacKey(signKey, ['verify']), fromBase64(m.sig), new TextEncoder().encode(signedText(message)))
    return ok ? { ...message, sig: m.sig } : undefined
  } catch {
    return undefined
  }
}
