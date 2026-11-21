import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { cleanPassword, isAccessMode, MODE_LABEL, type AccessMode, type AccessResult, type CampaignAccess } from '../shared/access'
import { isCampaignId } from '../shared/campaign'
import type { CampaignStore } from './storage/campaignStore'

// Campaign passwords (shared/access.ts). The hashes live in the campaign file's setting table; which mode each open
// campaign was unlocked in is remembered here, in the main process, for as long as the app runs. A password is
// checked here and never in the window, and neither it nor its hash is ever sent back.

const key = (mode: AccessMode) => `access:${mode}`

const hash = (password: string, salt: Buffer) => scryptSync(password, salt, 32)

function seal(password: string): string {
  const salt = randomBytes(16)
  return `scrypt:${salt.toString('hex')}:${hash(password, salt).toString('hex')}`
}

function matches(password: string, stored: string | undefined): boolean {
  const [scheme, salt, expected] = (stored ?? '').split(':')
  if (scheme !== 'scrypt' || !salt || !expected) return false
  const want = Buffer.from(expected, 'hex')
  const got = hash(password, Buffer.from(salt, 'hex'))
  return want.length === got.length && timingSafeEqual(want, got)
}

export class AccessService {
  private readonly entered = new Map<string, AccessMode>()

  constructor(private readonly campaigns: CampaignStore) {}

  private stored(db: DatabaseSync, mode: AccessMode): string | undefined {
    return (db.prepare('SELECT value FROM setting WHERE key = ?').get(key(mode)) as { value: string } | undefined)?.value
  }

  // Which passwords the campaign has. undefined when there is no such campaign.
  access(id: unknown): CampaignAccess | undefined {
    if (!isCampaignId(id) || !this.campaigns.get(id)) return undefined
    return this.campaigns.withDb(id, (db) => ({ dev: this.stored(db, 'dev') !== undefined, player: this.stored(db, 'player') !== undefined }))
  }

  // The mode the campaign was last entered in since the app started.
  modeOf(id: string): AccessMode | undefined {
    return this.entered.get(id)
  }

  // Enters a mode. Dev mode needs the Dev mode password when one is set. Player mode needs the Player password when
  // one is set, and the Dev mode password opens it too. Stepping down from Dev mode to Player mode needs nothing.
  enter(id: unknown, mode: unknown, password: unknown): AccessResult {
    const access = this.access(id)
    if (!isCampaignId(id) || !access) return { ok: false, message: 'That campaign was not found.' }
    if (!isAccessMode(mode)) return { ok: false, message: 'Choose Dev mode or Player mode.' }
    const typed = typeof password === 'string' ? password : ''
    const open =
      !access[mode] ||
      this.entered.get(id) === 'dev' ||
      (typed !== '' && this.campaigns.withDb(id, (db) => matches(typed, this.stored(db, mode)) || (mode === 'player' && matches(typed, this.stored(db, 'dev')))))
    if (!open) {
      return { ok: false, needsPassword: true, message: typed === '' ? `${MODE_LABEL[mode]} has a password on this campaign. Enter it to go on.` : 'That password is not right.' }
    }
    this.entered.set(id, mode)
    return { ok: true, mode, access }
  }

  // Forgets that the campaign was unlocked, so the next one to open it is asked again.
  leave(id: unknown): void {
    if (typeof id === 'string') this.entered.delete(id)
  }

  // Sets or (with null) removes a password. Only from Dev mode, so a player cannot change either.
  setPassword(id: unknown, mode: unknown, password: unknown): AccessResult {
    if (!isCampaignId(id) || !this.access(id)) return { ok: false, message: 'That campaign was not found.' }
    if (!isAccessMode(mode)) return { ok: false, message: 'Choose which password to change.' }
    if (this.entered.get(id) !== 'dev') return { ok: false, message: 'Passwords can only be changed in Dev mode.' }
    if (password === null) {
      this.campaigns.withDb(id, (db) => db.prepare('DELETE FROM setting WHERE key = ?').run(key(mode)))
    } else {
      const checked = cleanPassword(password)
      if ('problem' in checked) return { ok: false, message: checked.problem }
      this.campaigns.withDb(id, (db) =>
        db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key(mode), seal(checked.password))
      )
    }
    return { ok: true, mode: 'dev', access: this.access(id)! }
  }
}
