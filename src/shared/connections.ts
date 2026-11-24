import type { BoardsStatus, PlayerAccessView, ScheduleStatus } from './playerAccess'

// The Connections card (docs/PLAYER_ACCESS_SETUP_PROPOSAL.md section 4): one line per part of Player Access in use,
// green, amber or red, so the Game Master sees at a glance that all is well and knows the one thing to do when it is
// not. Worked out from what the app already keeps and from the last outside checks (ConnectionChecks), which only
// ever read. Nothing here is the enemy's, so the card shows in both modes.

export type Health = 'ok' | 'warn' | 'bad'

// One outside check: whether it passed, in words, and when what it checked expires (tokens).
export interface CheckResult {
  ok: boolean
  message: string
  expires?: string
}

// The last outside checks (PlayerAccessService.checkConnections), kept in the campaign's settings.
export interface ConnectionChecks {
  at: string
  github?: CheckResult
  cloudflare?: CheckResult
  inbox?: CheckResult
  // Per team id.
  webhooks?: Record<string, CheckResult>
  commands?: CheckResult
  schedule?: CheckResult & { lastRun?: string }
}

export interface ConnectionLine {
  id: 'boards' | 'github' | 'codes' | 'inbox' | 'cloudflare' | 'discord' | 'commands' | 'schedule'
  label: string
  health: Health
  text: string
  // The Game Master has something to do here (Player Access, Dev mode).
  fix?: boolean
}

export interface ConnectionsView {
  lines: ConnectionLine[]
  // The worst line: what the Dashboard's badge and the guide go by.
  worst?: Health
  checkedAt?: string
}

export interface ConnectionsInput {
  now: Date
  boards: BoardsStatus
  view: PlayerAccessView
  schedule: ScheduleStatus
  checks?: ConnectionChecks
}

// Statuses of a person who can still play, and so needs a code.
const PLAYING = ['active', 'wounded']
// A token closer to expiry than this many days turns its line amber.
export const EXPIRY_WARN_DAYS = 14

// "12 min ago", "3 h ago", "2 days ago".
export function ago(iso: string, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.round(hours / 24)} days ago`
}

// Days until a date, rounded down; negative once past.
export const daysUntil = (iso: string, now: Date): number => Math.floor((Date.parse(iso) - now.getTime()) / 86_400_000)

const expiryText = (iso: string, now: Date): { health: Health; text: string } => {
  const days = daysUntil(iso, now)
  if (days < 0) return { health: 'bad', text: 'has expired: make a new one' }
  if (days === 0) return { health: 'warn', text: 'expires today: make a new one' }
  return { health: days < EXPIRY_WARN_DAYS ? 'warn' : 'ok', text: `expires in ${days} ${days === 1 ? 'day' : 'days'}` }
}

const WORST: Health[] = ['ok', 'warn', 'bad']
export const worstOf = (lines: ConnectionLine[]): Health | undefined => (lines.length === 0 ? undefined : lines.reduce<Health>((w, l) => (WORST.indexOf(l.health) > WORST.indexOf(w) ? l.health : w), 'ok'))

export function connectionLines({ now, boards, view, schedule, checks }: ConnectionsInput): ConnectionLine[] {
  const lines: ConnectionLine[] = []
  if (!boards.configured) return lines

  // The boards: the outside check first (a token GitHub refuses), then the last Publish, then what is waiting.
  const last = boards.lastPublish
  if (checks?.github && !checks.github.ok) lines.push({ id: 'boards', label: 'Team boards', health: 'bad', text: checks.github.message, fix: true })
  else if (last && !last.ok) lines.push({ id: 'boards', label: 'Team boards', health: 'bad', text: `the last Publish failed: ${last.message}`, fix: true })
  else if (boards.version === 0) lines.push({ id: 'boards', label: 'Team boards', health: 'warn', text: 'not published yet', fix: true })
  else {
    const when = last ? `published ${ago(last.at, now)}` : ''
    if (boards.upToDate) lines.push({ id: 'boards', label: 'Team boards', health: 'ok', text: `up to date · ${when}` })
    else if (boards.auto) lines.push({ id: 'boards', label: 'Team boards', health: 'ok', text: `publishing on its own in a few minutes · ${when}` })
    else lines.push({ id: 'boards', label: 'Team boards', health: 'warn', text: `changes waiting: publish · ${when}` })
  }
  if (checks?.github?.expires) {
    const e = expiryText(checks.github.expires, now)
    lines.push({ id: 'github', label: 'GitHub token', health: e.health, text: e.text, ...(e.health === 'ok' ? {} : { fix: true }) })
  }

  // Codes: every person who can still play, in an active team, should have one.
  const teams = new Set(view.discord.teams.map((t) => t.id))
  const players = view.people.filter((p) => p.team !== undefined && teams.has(p.team) && PLAYING.includes(p.status))
  const holding = players.filter((p) => p.issuedAt !== undefined).length
  if (players.length > 0) {
    const missing = players.filter((p) => p.issuedAt === undefined).map((p) => p.name)
    lines.push(
      missing.length === 0
        ? { id: 'codes', label: 'Player codes', health: 'ok', text: `${holding} of ${players.length} players` }
        : { id: 'codes', label: 'Player codes', health: 'warn', text: `${holding} of ${players.length} players; none yet for ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''}`, fix: true }
    )
  }

  // The inbox: answering, and what last came in.
  if (view.inbox) {
    const collect = view.lastCollect
    if (checks?.inbox && !checks.inbox.ok) lines.push({ id: 'inbox', label: 'Inbox', health: 'bad', text: checks.inbox.message, fix: true })
    else if (collect && !collect.ok) lines.push({ id: 'inbox', label: 'Inbox', health: 'bad', text: `the last check failed: ${collect.message}`, fix: true })
    else {
      const brought = view.lastBrought
      const from = brought?.message.match(/From (.+)\.$/)?.[1]
      lines.push({ id: 'inbox', label: 'Inbox', health: 'ok', text: brought ? `last brought in ${ago(brought.at, now)}${from ? ` (${from})` : ''}` : 'working; nothing sent yet' })
    }
    // The Cloudflare token only matters for setting the inbox up again, so a problem with it is amber, never red.
    const cf = checks?.cloudflare
    if (cf && !cf.ok) lines.push({ id: 'cloudflare', label: 'Cloudflare token', health: 'warn', text: `${cf.message} (only needed to set the inbox up again)`, fix: true })
    else if (cf?.expires) {
      const e = expiryText(cf.expires, now)
      if (e.health !== 'ok') lines.push({ id: 'cloudflare', label: 'Cloudflare token', health: 'warn', text: `${e.text} (only needed to set the inbox up again)`, fix: true })
    }
  }

  // Discord: each active team's channel.
  const withHook = view.discord.teams.filter((t) => t.webhook)
  if (withHook.length > 0) {
    const parts = view.discord.teams.map((t) => {
      if (!t.webhook) return { name: t.name, health: 'warn' as Health, word: 'no channel' }
      const check = checks?.webhooks?.[String(t.id)]
      return check && !check.ok ? { name: t.name, health: 'bad' as Health, word: check.message } : { name: t.name, health: 'ok' as Health, word: '' }
    })
    const announce = view.discord.lastAnnounce
    const health = parts.some((p) => p.health === 'bad') || (announce && !announce.ok) ? 'bad' : parts.some((p) => p.health === 'warn') ? 'warn' : 'ok'
    const text = parts.map((p) => `${p.name} ${p.health === 'ok' ? '✓' : `✗ ${p.word}`}`).join(' · ') + (announce && !announce.ok ? ` · last post failed: ${announce.message}` : '')
    lines.push({ id: 'discord', label: 'Discord', health, text, ...(health === 'ok' ? {} : { fix: true }) })
  }

  // Slash commands, once set up.
  if (view.discord.commands) {
    const c = checks?.commands
    lines.push(c && !c.ok ? { id: 'commands', label: 'Slash commands', health: 'bad', text: c.message, fix: true } : { id: 'commands', label: 'Slash commands', health: 'ok', text: c ? c.message : 'set up' })
  }

  // The hourly run, when it is on.
  if (schedule.on) {
    const s = checks?.schedule
    lines.push(s && !s.ok ? { id: 'schedule', label: 'Hourly run', health: 'bad', text: s.message, fix: true } : { id: 'schedule', label: 'Hourly run', health: 'ok', text: s?.message ?? 'on' })
  }
  return lines
}
