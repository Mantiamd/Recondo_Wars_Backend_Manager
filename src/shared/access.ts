// Campaign passwords: one for Dev mode and one for Player mode, both optional. They belong to the campaign and are
// kept in its file (as salted hashes, never the words themselves), so they travel with the campaign when it is
// given to someone else. A campaign with no passwords opens as it always has.
//
// This is a lock on the app's screens, not encryption: the campaign file itself is not scrambled.

export type AccessMode = 'dev' | 'player'

// Which passwords the campaign has. Never the passwords or their hashes.
export interface CampaignAccess {
  dev: boolean
  player: boolean
}

// needsPassword: the mode is locked and the password was missing or wrong, so ask for it.
export type AccessResult = { ok: true; mode: AccessMode; access: CampaignAccess } | { ok: false; message: string; needsPassword?: true }

// `canceled` is set when the user closed a file picker or said no to replacing: nothing happened.
export type TransferResult = { ok: true; message: string; campaignId: string; canceled?: undefined } | { ok: false; message: string; canceled?: true }

export const MIN_PASSWORD = 4
export const MAX_PASSWORD = 100

export const MODE_LABEL: Record<AccessMode, string> = { dev: 'Dev mode', player: 'Player mode' }

export function isAccessMode(value: unknown): value is AccessMode {
  return value === 'dev' || value === 'player'
}

// A password is used exactly as typed: spaces and case count.
export function cleanPassword(value: unknown): { password: string } | { problem: string } {
  if (typeof value !== 'string' || value.length < MIN_PASSWORD || value.length > MAX_PASSWORD) {
    return { problem: `A password is ${MIN_PASSWORD} to ${MAX_PASSWORD} characters.` }
  }
  return { password: value }
}
