// The inbox for the players' team boards (docs/PLAYER_ACCESS_PROPOSAL.md section 10.3): a Cloudflare Worker on the
// free plan, deployed by the Recondo Wars Backend Manager. It does these things only:
//   POST /submit  takes a report from a team board and keeps it (Workers KV) until the app collects it, then posts a
//                 receipt ("Spot report received from PO2 Miller (Team 2)") to the team's Discord channel, if the app
//                 gave it one.
//   GET  /inbox   hands the waiting reports to the app, which shows the inbox key.
//   POST /ack     deletes the reports the app has taken.
//   POST /config  what the app tells it: where receipts go (per sign-in lookup, the team's name and Discord webhook),
//                 which team each sign-in and each Discord channel belongs to, the boards' address and when they were
//                 last published, the Discord application's public key, and each paired Discord account's /me line
//                 (the player's name, team, roles and record in counts; nothing of any mission).
//   POST /interactions  Discord's slash commands (/board, /status, /spotrep, /me), answered from what the Worker holds;
//                 each request is checked against the application's public key, as Discord requires.
// A receipt names the kind and the team, never what the report says. The Worker cannot check a signature, so a
// receipt says only that something arrived; the app still checks every one before taking it in.
// It never reads or checks a report: the app checks each one's signature, because only the app knows the codes.
// It holds no campaign, no code, no board key and nothing of the enemy. Lost, it loses only reports not yet
// collected; each is kept for 30 days at most.
//
// Bindings (set by the app when it deploys): INBOX (KV namespace), INBOX_KEY (secret), ALLOW_ORIGIN (the boards'
// site, for the browser's cross-origin check).

const LIMIT = 16000
const KEEP_SECONDS = 60 * 60 * 24 * 30
const BATCH = 100
const CONFIG = 'config:receipts'
const WEBHOOK = /^https:\/\/discord\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/
const KINDS = { spot: 'Spot report', map: 'Map update', debrief: 'Debrief' }
// At most one receipt per sign-in every RECEIPT_GAP ms, in this copy of the Worker: a guard against someone posting
// junk under a lookup copied from the public keys.json to flood a channel.
const RECEIPT_GAP = 20000
const lastReceipt = new Map()
let arrivals = 0

const readConfig = async (env) => {
  try {
    return JSON.parse((await env.INBOX.get(CONFIG)) || '{}') || {}
  } catch {
    return {}
  }
}

const hexBytes = (hex) => (typeof hex === 'string' && /^([0-9a-f]{2})+$/i.test(hex) ? new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16))) : undefined)

// Discord signs each interaction with the application's key (Ed25519 over the timestamp and the raw body).
async function signedByDiscord(publicKey, signature, timestamp, body) {
  const key = hexBytes(publicKey)
  const sig = hexBytes(signature)
  if (!key || !sig || typeof timestamp !== 'string' || timestamp === '') return false
  const data = new TextEncoder().encode(timestamp + body)
  for (const algorithm of [{ name: 'Ed25519' }, { name: 'NODE-ED25519', namedCurve: 'NODE-ED25519' }]) {
    try {
      const imported = await crypto.subtle.importKey('raw', key, algorithm, false, ['verify'])
      return await crypto.subtle.verify(algorithm.name, imported, sig, data)
    } catch {
      // This runtime names the algorithm the other way: try it.
    }
  }
  return false
}

// How many reports from a team's sign-ins wait in the inbox. One list of the queue, read from each report's metadata.
async function waitingFor(env, config, team) {
  const lookups = config.lookups || {}
  let count = 0
  let cursor
  for (let page = 0; page < 5; page++) {
    const listed = await env.INBOX.list({ prefix: 'msg:', limit: 1000, ...(cursor ? { cursor } : {}) })
    for (const k of listed.keys) if (k.metadata && k.metadata.kind !== 'opened' && lookups[k.metadata.lookup] === team) count++
    if (listed.list_complete) break
    cursor = listed.cursor
  }
  return count
}

// The answer to a slash command. Only the asker sees it (flags 64). A channel that is no team's gets the boards'
// address only, never another team's count.
async function answer(env, config, interaction) {
  const name = interaction && interaction.data ? interaction.data.name : ''
  const channel = interaction.channel_id || (interaction.channel && interaction.channel.id)
  const team = (config.channels || {})[channel]
  const site = typeof config.site === 'string' ? config.site : ''
  let content
  if (!site) content = 'The Game Master has not published the team boards yet.'
  // Links are masked: Discord shows only their words.
  else if (name === 'board') content = `Open [${team ? `${team}'s board` : 'Team Boards'}](${site}) and sign in with your own code.`
  else if (name === 'me') {
    const user = (interaction.member && interaction.member.user) || interaction.user || {}
    const line = typeof user.id === 'string' ? (config.me || {})[user.id] : undefined
    content = line ? `${line} [Your page](${site}#people)` : `The Game Master has not paired your Discord account with the roster yet. [Team Boards](${site})`
  } else if (name === 'spotrep') content = `[Send a spot report](${site}#spot): sign in with your code; the form is under the board.`
  else if (name === 'status') {
    if (!team) content = `Ask in your team's channel. [Team Boards](${site})`
    else {
      const waiting = await waitingFor(env, config, team)
      const at = Date.parse(config.publishedAt || '')
      const published = Number.isFinite(at) ? ` The boards were last published <t:${Math.floor(at / 1000)}:R>.` : ''
      content = `${team}: ${waiting === 0 ? 'nothing' : waiting === 1 ? '1 report' : `${waiting} reports`} waiting for the Game Master's app to take in.${published}`
    }
  } else content = 'That command is not one of ours.'
  return { type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } }
}

// The receipt for a stored report, or nothing when the app gave no channel for that sign-in.
async function receipt(env, message, now, post) {
  const config = await readConfig(env)
  // A board opened is not a report: no receipt.
  if (message.kind === 'opened') return
  const to = config && config.receipts && typeof message.lookup === 'string' ? config.receipts[message.lookup] : undefined
  if (!to || typeof to.hook !== 'string' || !WEBHOOK.test(to.hook)) return
  if (now - (lastReceipt.get(message.lookup) || 0) < RECEIPT_GAP) return
  lastReceipt.set(message.lookup, now)
  const kind = KINDS[message.kind] || 'Report'
  const team = typeof to.team === 'string' ? to.team.slice(0, 80) : 'the team'
  // Who sent it, when the app said: their name as on the roster, and their team.
  const who = typeof to.name === 'string' && to.name !== '' ? `${to.name.slice(0, 80)} (${team})` : team
  const content = `${kind} received from ${who}. The Game Master's app takes it in when it next checks.`
  await post(to.hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) }).catch(() => undefined)
}

const json = (body, status, headers) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } })

// Compares two strings in time that does not depend on where they differ.
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export default {
  // ctx.waitUntil lets the receipt go out after the page has its answer. `post` is fetch, or a stand-in in tests.
  async fetch(request, env, ctx, post = fetch) {
    const url = new URL(request.url)
    const cors = {
      'Access-Control-Allow-Origin': env.ALLOW_ORIGIN || '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400'
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })

    if (url.pathname === '/submit' && request.method === 'POST') {
      const text = await request.text()
      if (text.length > LIMIT) return json({ ok: false, message: 'That report is too long.' }, 413, cors)
      let m
      try {
        m = JSON.parse(text)
        if (typeof m !== 'object' || m === null || typeof m.id !== 'string' || typeof m.sig !== 'string') throw new Error('shape')
      } catch {
        return json({ ok: false, message: 'That is not a report.' }, 400, cors)
      }
      // Arrival order: the time, then a count kept by this copy of the Worker, so two reports in the same millisecond
      // are collected in the order they came.
      arrivals = (arrivals + 1) % 1e9
      const key = `msg:${String(Date.now()).padStart(15, '0')}:${String(arrivals).padStart(9, '0')}:${crypto.randomUUID()}`
      const lookup = typeof m.lookup === 'string' ? m.lookup.slice(0, 100) : ''
      await env.INBOX.put(key, text, { expirationTtl: KEEP_SECONDS, metadata: { lookup, kind: typeof m.kind === 'string' ? m.kind.slice(0, 20) : '' } })
      const sent = receipt(env, m, Date.now(), post)
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(sent)
      else await sent
      return json({ ok: true }, 200, cors)
    }

    const authorized = same(request.headers.get('Authorization') || '', `Bearer ${env.INBOX_KEY}`)

    if (url.pathname === '/inbox' && request.method === 'GET') {
      if (!authorized) return json({ ok: false }, 401, {})
      const listed = await env.INBOX.list({ prefix: 'msg:', limit: BATCH })
      const messages = []
      for (const { name } of listed.keys) {
        const text = await env.INBOX.get(name)
        if (text !== null) messages.push({ key: name, text })
      }
      return json({ ok: true, messages, more: !listed.list_complete }, 200, {})
    }

    if (url.pathname === '/ack' && request.method === 'POST') {
      if (!authorized) return json({ ok: false }, 401, {})
      let keys = []
      try {
        keys = (await request.json()).keys
      } catch {
        return json({ ok: false }, 400, {})
      }
      if (!Array.isArray(keys)) return json({ ok: false }, 400, {})
      let deleted = 0
      for (const key of keys.slice(0, BATCH)) {
        if (typeof key === 'string' && key.startsWith('msg:')) {
          await env.INBOX.delete(key)
          deleted++
        }
      }
      return json({ ok: true, deleted }, 200, {})
    }

    if (url.pathname === '/config' && request.method === 'POST') {
      if (!authorized) return json({ ok: false }, 401, {})
      let body
      try {
        body = await request.json()
      } catch {
        return json({ ok: false }, 400, {})
      }
      const receipts = {}
      const given = body && typeof body.receipts === 'object' && body.receipts !== null ? body.receipts : {}
      for (const [lookup, to] of Object.entries(given).slice(0, 500)) {
        if (to && typeof to.hook === 'string' && WEBHOOK.test(to.hook) && typeof to.team === 'string')
          receipts[lookup] = { team: to.team.slice(0, 80), hook: to.hook, ...(typeof to.name === 'string' ? { name: to.name.slice(0, 80) } : {}) }
      }
      const names = (map, keyOk) => {
        const out = {}
        const given = map && typeof map === 'object' ? map : {}
        for (const [k, v] of Object.entries(given).slice(0, 500)) if (keyOk(k) && typeof v === 'string') out[k] = v.slice(0, 80)
        return out
      }
      // /me lines are longer than names: up to 600 characters each, by Discord user id.
      const lines = (map) => {
        const out = {}
        const given = map && typeof map === 'object' ? map : {}
        for (const [k, v] of Object.entries(given).slice(0, 500)) if (/^\d{15,25}$/.test(k) && typeof v === 'string') out[k] = v.slice(0, 600)
        return out
      }
      const config = {
        receipts,
        lookups: names(body.lookups, (k) => k.length <= 100),
        channels: names(body.channels, (k) => /^\d{5,25}$/.test(k)),
        me: lines(body.me),
        ...(typeof body.site === 'string' && /^https:\/\//.test(body.site) ? { site: body.site.slice(0, 300) } : {}),
        ...(typeof body.publishedAt === 'string' ? { publishedAt: body.publishedAt.slice(0, 40) } : {}),
        ...(typeof body.discordKey === 'string' && /^[0-9a-f]{64}$/i.test(body.discordKey) ? { discordKey: body.discordKey } : {})
      }
      await env.INBOX.put(CONFIG, JSON.stringify(config))
      return json({ ok: true, receipts: Object.keys(receipts).length }, 200, {})
    }

    if (url.pathname === '/interactions' && request.method === 'POST') {
      const body = await request.text()
      const config = await readConfig(env)
      const ok = config.discordKey && (await signedByDiscord(config.discordKey, request.headers.get('X-Signature-Ed25519'), request.headers.get('X-Signature-Timestamp'), body))
      if (!ok) return new Response('invalid request signature', { status: 401 })
      let interaction
      try {
        interaction = JSON.parse(body)
      } catch {
        return new Response('bad request', { status: 400 })
      }
      if (interaction.type === 1) return json({ type: 1 }, 200, {})
      if (interaction.type === 2) return json(await answer(env, config, interaction), 200, {})
      return new Response('bad request', { status: 400 })
    }

    if (url.pathname === '/' && request.method === 'GET') return json({ ok: true }, 200, cors)
    return json({ ok: false }, 404, cors)
  }
}
