// The inbox for the players' team boards (docs/OPEN_BOARDS_PROPOSAL.md sections 7 and 8): a Cloudflare Worker on the
// free plan, deployed by the Recondo Wars Backend Manager. It does these things only:
//   POST /submit  takes a report sent from the site and keeps it (Workers KV) until the app collects it, then posts a
//                 receipt ("Spot report received from PO2 Miller (JSAR), Co Chien") to the group's Discord channel, if
//                 the app gave it one (never for a map mark, which shows on the site at once). A report whose code
//                 the app has not told it of is refused before anything is kept, since the site, and so this
//                 address, is open to anyone.
//   GET  /known   whether a code's lookup id is one the app told it of, and whose: the page's check at sign-in, so a
//                 mistyped or revoked code is told at once.
//   GET  /inbox   hands the waiting reports to the app, which shows the inbox key.
//   POST /ack     deletes the reports the app has taken.
//   POST /config  what the app tells it: each code's lookup id and who holds it (name and team), the channel for
//                 receipts, each shown campaign's name, the site's address and when it was last published, the Discord
//                 application's public key, and each paired Discord account's /me line.
//   GET  /live    the live marks: each map mark (a note, lines, a string, a reply, a link, a detail, or an erase) sent for a shown campaign, kept beside the
//                 inbox so the page shows it to everyone at once, before the app has taken it in and published it. Read
//                 by anyone, as the boards are: the sender's name, the board's team and the mark, nothing more.
//   POST /live/settle  the app, after a Publish: the marks it has taken in went out in that version of the site (or
//                 were refused), so a page holding that version or newer no longer needs them live.
//   GET  /        whether it answers; for the app, which shows the inbox key, whether it can still keep a message too.
//   POST /interactions  Discord's slash commands (/board, /status, /spotrep, /me), answered from what the Worker holds;
//                 each request is checked against the application's public key, as Discord requires.
// A receipt names the kind, the sender and the campaign, never what the report says. The Worker cannot check a
// signature (only the app knows the signing keys), so the app still checks every report before taking it in.
// A live mark is trusted on the code alone (a known lookup), since the Worker cannot check its signature; the app checks
// it when it collects it, and may still refuse it then.
// It holds no campaign, no code, no signing key and nothing of the enemy. Lost, it loses only reports not yet
// collected; each is kept for 30 days at most.
//
// Bindings (set by the app when it deploys): INBOX (KV namespace), INBOX_KEY (secret), ALLOW_ORIGIN (the site, for
// the browser's cross-origin check).

const LIMIT = 16000
const KEEP_SECONDS = 60 * 60 * 24 * 30
const BATCH = 100
const CONFIG = 'config:receipts'
const HEALTH = 'health'
const WEBHOOK = /^https:\/\/discord\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/
const KINDS = { spot: 'Spot report', debrief: 'Debrief' }
// At most one receipt per code every RECEIPT_GAP ms, in this copy of the Worker: a guard against a flood.
const RECEIPT_GAP = 20000
const lastReceipt = new Map()
let arrivals = 0
// Live marks: one list per shown campaign (`live:<campaign key>`), newest last, written only by /submit; and one map
// of the settled ones (inbox key to the site's version and when), written only by the app through /live/settle. KV
// has no atomic update, so no key has two writers. A settled mark is shown an hour more, past GitHub's ten minutes of
// caching, so a page still holding the older site keeps showing it until it reads the newer one.
const LIVE = 'live:'
const SETTLED = 'live-settled'
const LIVE_MOST = 300
const SETTLED_KEEP_MS = 60 * 60 * 1000
const PENS = ['black', 'red', 'blue', 'green']
const PAPERS = ['lilac', 'white', 'blue', 'green', 'orange', 'tan']
const ELEMENTS = ['ground', 'air', 'boat']
// Map symbols (src/shared/mapMark.ts MARK_FRAMES, MARK_UNITS, MARK_COLOURS, FRAME_COLOURS, TURNING; tests/mapMark.test.ts
// checks).
const SYMBOL_FRAMES = { friendly: 'blue', enemy: 'red', neutral: 'green', unknown: 'yellow' }
const SYMBOL_UNITS = ['none', 'infantry', 'armor', 'recon', 'airAssault', 'hq', 'commandPost', 'artillery', 'mortar', 'weapons', 'airDefense', 'manpad', 'antiTank', 'sensor', 'cache', 'sbf', 'withdraw', 'ambush', 'sector', 'lz', 'rv', 'op', 'mark', 'query']
// The ones that turn: they may carry the bearing they point on.
const SYMBOL_TURNS = ['sbf', 'withdraw', 'ambush', 'sector']
const SYMBOL_COLOURS = ['blue', 'red', 'green', 'yellow', 'purple', 'white']

// What KV holds under a name, or `none` when there is nothing there or it cannot be understood. KV itself failing (the
// free plan's day used up, Cloudflare in trouble) is thrown, never taken for nothing: a player would be told their code
// is unknown, and the live marks would be written over with an empty list.
const readJson = async (env, name, none, ok) => {
  const text = await env.INBOX.get(name)
  try {
    const value = JSON.parse(text || 'null')
    return ok(value) ? value : none
  } catch {
    return none
  }
}
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

const readConfig = (env) => readJson(env, CONFIG, {}, isMap)

// What the app put under a name, never what every object is born with: a name comes from whoever sent the request, and
// "constructor" or "toString" would otherwise pass for a known code.
const own = (map, name) => (map && typeof map === 'object' && typeof name === 'string' && Object.hasOwn(map, name) ? map[name] : undefined)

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

// How many reports wait in the inbox. One list of the queue, read from each report's metadata.
async function waiting(env) {
  let count = 0
  let cursor
  for (let page = 0; page < 5; page++) {
    const listed = await env.INBOX.list({ prefix: 'msg:', limit: 1000, ...(cursor ? { cursor } : {}) })
    for (const k of listed.keys) if (k.metadata && k.metadata.kind !== 'opened') count++
    if (listed.list_complete) break
    cursor = listed.cursor
  }
  return count
}

// The answer to a slash command. Only the asker sees it (flags 64).
async function answer(env, config, interaction) {
  const name = interaction && interaction.data ? interaction.data.name : ''
  const site = typeof config.site === 'string' ? config.site : ''
  let content
  if (!site) content = 'The Game Master has not published the team boards yet.'
  // Links are masked: Discord shows only their words.
  else if (name === 'board') content = `Read the [Team Boards](${site}): every campaign, open to everyone in the group. Sign in to write with your own code.`
  else if (name === 'me') {
    const user = (interaction.member && interaction.member.user) || interaction.user || {}
    const line = own(config.me, user.id)
    content = line ? `${line} [Team Boards](${site})` : `The Game Master has not paired your Discord account with the roster yet. [Team Boards](${site})`
  } else if (name === 'spotrep') content = `[Send a spot report](${site}): open the campaign, press Sign in to write and enter your code; the form is under the board.`
  else if (name === 'status') {
    const count = await waiting(env)
    const at = Date.parse(config.publishedAt || '')
    const published = Number.isFinite(at) ? ` The boards were last published <t:${Math.floor(at / 1000)}:R>.` : ''
    const names = Object.values(config.campaigns || {})
    const shown = names.length > 0 ? ` On the site: ${names.join(', ')}.` : ''
    content = `${count === 0 ? 'Nothing' : count === 1 ? '1 report' : `${count} reports`} waiting for the Game Master's app to take in.${published}${shown}`
  } else content = 'That command is not one of ours.'
  return { type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } }
}

// The receipt for a stored report, or nothing when the app gave no channel for receipts.
async function receipt(config, message, now, post) {
  // Signing in is not a report, and a map mark shows on the site at once (live marks): no receipt for either.
  if (message.kind === 'opened' || message.kind === 'map') return
  const holder = own(config.lookups, message.lookup)
  if (!holder || typeof config.hook !== 'string' || !WEBHOOK.test(config.hook)) return
  if (now - (lastReceipt.get(message.lookup) || 0) < RECEIPT_GAP) return
  lastReceipt.set(message.lookup, now)
  const kind = own(KINDS, message.kind) || 'Report'
  const who = `${holder.name}${holder.team ? ` (${holder.team})` : ''}`
  const campaign = own(config.campaigns, message.campaign)
  const content = `${kind} received from ${who}${campaign ? `, ${campaign}` : ''}. The Game Master's app takes it in when it next checks.`
  await post(config.hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) }).catch(() => undefined)
}

// A map mark checked as far as the Worker can without the campaign: its shape and sizes. The app's own checks come
// when it collects it. Answers the mark as it will be shown, or undefined.
const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && Number.isFinite(v))
const shortText = (v, most) => (typeof v === 'string' && v.length <= most ? v : undefined)
// A mark named by its key on the board ("pin:3", "report:5") or while live ("live:<inbox key>:<index>").
const isRef = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200 && /^[a-z]+:[^\s]+$/.test(v)
// The element a sender is with and the game time on their board, when sent and well formed.
const stampOf = (payload) => ({
  ...(ELEMENTS.includes(payload.element) ? { element: payload.element } : {}),
  ...(typeof payload.gameTime === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(payload.gameTime) ? { gameTime: payload.gameTime } : {})
})
function liveMark(payload) {
  if (!payload || typeof payload !== 'object') return undefined
  // Replies, links and a mark's detail name marks; the app checks each is on the board when it takes it in.
  if (payload.op === 'reply' && isRef(payload.to)) {
    const text = shortText(payload.text, 1000)
    return text && text.trim() ? { op: 'reply', to: payload.to, text: text.trim(), ...stampOf(payload) } : undefined
  }
  if (payload.op === 'link' && isRef(payload.a) && isRef(payload.b) && payload.a !== payload.b) return { op: 'link', a: payload.a, b: payload.b }
  if (payload.op === 'detail' && isRef(payload.to)) {
    const text = shortText(payload.text, 2000)
    return text === undefined ? undefined : { op: 'detail', to: payload.to, text: text.trim() }
  }
  // An erase names a note, line, string, reply or link by its id on the board, or by the inbox key it came in under
  // while live. The page leaves the TOC's own alone, and the app refuses to erase them.
  if (payload.op === 'erase' && ['pin', 'line', 'string', 'reply', 'link'].includes(payload.what)) {
    if (Number.isInteger(payload.id) && payload.id > 0) return { op: 'erase', what: payload.what, id: payload.id }
    if (typeof payload.live === 'string' && payload.live.startsWith('msg:') && payload.live.length <= 200)
      return { op: 'erase', what: payload.what, live: payload.live, index: Number.isInteger(payload.index) && payload.index >= 0 ? payload.index : 0 }
    return undefined
  }
  if (typeof payload.map !== 'string' || payload.map.length > 60) return undefined
  const map = payload.map
  if (payload.op === 'pin') {
    const title = shortText(payload.title, 60)
    const body = shortText(payload.body ?? '', 2000)
    if (!title || !title.trim() || body === undefined || !isPoint(payload.pos)) return undefined
    const s = payload.symbol
    const symbol =
      s && typeof s === 'object' && Object.hasOwn(SYMBOL_FRAMES, s.frame) && SYMBOL_UNITS.includes(s.unit)
        ? {
            frame: s.frame,
            unit: s.unit,
            colour: SYMBOL_COLOURS.includes(s.colour) ? s.colour : SYMBOL_FRAMES[s.frame],
            ...(SYMBOL_TURNS.includes(s.unit) && Number.isInteger(s.facing) && s.facing >= 0 && s.facing < 360 ? { facing: s.facing } : {})
          }
        : undefined
    return { op: 'pin', map, pos: payload.pos, paper: PAPERS.includes(payload.paper) ? payload.paper : PAPERS[0], title: title.trim(), body: body.trim(), ...(symbol ? { symbol } : {}), ...stampOf(payload) }
  }
  if (payload.op === 'lines' && typeof payload.sheet === 'string' && payload.sheet.length <= 40) {
    // Each line with its pencil; a page from before sent one pen for all its lines.
    const given = Array.isArray(payload.strokes) ? payload.strokes : Array.isArray(payload.lines) ? payload.lines.map((points) => ({ pen: payload.pen, points })) : []
    const strokes = given
      .slice(0, 200)
      .filter((s) => s && PENS.includes(s.pen) && Array.isArray(s.points) && s.points.length >= 2 && s.points.length <= 1500 && s.points.every(isPoint))
      .map((s) => ({ pen: s.pen, points: s.points }))
    return strokes.length > 0 ? { op: 'lines', map, sheet: payload.sheet, strokes, ...stampOf(payload) } : undefined
  }
  if (payload.op === 'string' && Array.isArray(payload.points) && payload.points.length >= 2 && payload.points.length <= 30 && payload.points.every(isPoint)) {
    return { op: 'string', map, points: payload.points, ...stampOf(payload) }
  }
  return undefined
}

const readList = (env, name) => readJson(env, name, [], Array.isArray)
const readSettled = (env) => readJson(env, SETTLED, {}, isMap)

// A mark still to show: settled less than an hour ago, or not settled and younger than the inbox keeps anything.
const showing = (m, settled, now) => (settled[m.key] ? now - settled[m.key].at < SETTLED_KEEP_MS : now - Date.parse(m.sentAt) < KEEP_SECONDS * 1000)

// Adds a mark to its campaign's list. KV takes one write a second to a key, so the writes of this copy of the Worker
// go one after another, each read afresh, and a refused write is tried again a moment later. A mark that still cannot
// be kept live is only late: the app takes it in from the inbox all the same.
const writing = new Map()
function addLive(env, campaign, entry) {
  const name = `${LIVE}${campaign}`
  const next = (writing.get(name) || Promise.resolve()).then(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const now = Date.now()
        const settled = await readSettled(env)
        const list = (await readList(env, name)).filter((m) => showing(m, settled, now))
        list.push(entry)
        await env.INBOX.put(name, JSON.stringify(list.slice(-LIVE_MOST)))
        return
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 1100))
      }
    }
  })
  writing.set(name, next.catch(() => undefined))
  return next.catch(() => undefined)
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
    const cors = {
      'Access-Control-Allow-Origin': env.ALLOW_ORIGIN || '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400'
    }
    // The store failing is told to whoever asked, in an answer the page may read, so nothing is taken for sent or lost.
    try {
      return await this.answer(request, env, ctx, post, cors)
    } catch {
      return json({ ok: false, message: 'The inbox cannot keep or read anything just now. Try again later.' }, 503, cors)
    }
  },

  async answer(request, env, ctx, post, cors) {
    const url = new URL(request.url)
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
      // A code the app has not told it of is refused before anything is kept.
      const config = await readConfig(env)
      const lookup = typeof m.lookup === 'string' ? m.lookup.slice(0, 100) : ''
      const holder = own(config.lookups, lookup)
      if (!holder) return json({ ok: false, message: 'That code is not known. Check it, or ask the Game Master for a new one.' }, 403, cors)
      // Arrival order: the time, then a count kept by this copy of the Worker, so two reports in the same millisecond
      // are collected in the order they came.
      arrivals = (arrivals + 1) % 1e9
      const key = `msg:${String(Date.now()).padStart(15, '0')}:${String(arrivals).padStart(9, '0')}:${crypto.randomUUID()}`
      await env.INBOX.put(key, text, { expirationTtl: KEEP_SECONDS, metadata: { lookup, kind: typeof m.kind === 'string' ? m.kind.slice(0, 20) : '' } })
      // A map mark for a shown campaign goes up live at once, under the same key the app will settle it by.
      const live = m.kind === 'map' && own(config.campaigns, m.campaign) ? liveMark(m.payload) : undefined
      // Under the name the app signs the sender's marks with in that campaign, so a live mark reads as it will published.
      if (live) await addLive(env, m.campaign, { key, team: Number.isInteger(m.team) ? m.team : 0, name: own(holder.as, m.campaign) || holder.name, sentAt: new Date().toISOString(), mark: live })
      const sent = receipt(config, m, Date.now(), post)
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(sent)
      else await sent
      return json({ ok: true }, 200, cors)
    }

    if (url.pathname === '/known' && request.method === 'GET') {
      const config = await readConfig(env)
      const holder = own(config.lookups, (url.searchParams.get('lookup') || '').slice(0, 100))
      return json(holder ? { ok: true, name: holder.name, ...(holder.team ? { team: holder.team } : {}), ...(holder.as ? { as: holder.as } : {}) } : { ok: false }, 200, cors)
    }

    if (url.pathname === '/live' && request.method === 'GET') {
      const campaign = (url.searchParams.get('campaign') || '').slice(0, 40)
      if (!/^[a-z0-9]{1,40}$/.test(campaign)) return json({ ok: false }, 400, cors)
      const now = Date.now()
      const settled = await readSettled(env)
      const marks = (await readList(env, `${LIVE}${campaign}`)).filter((m) => showing(m, settled, now)).map((m) => (settled[m.key] ? { ...m, settled: settled[m.key].v } : m))
      return json({ ok: true, marks }, 200, { ...cors, 'Cache-Control': 'no-store' })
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

    if (url.pathname === '/live/settle' && request.method === 'POST') {
      if (!authorized) return json({ ok: false }, 401, {})
      let body
      try {
        body = await request.json()
      } catch {
        return json({ ok: false }, 400, {})
      }
      const keys = new Set(Array.isArray(body && body.keys) ? body.keys.filter((k) => typeof k === 'string').slice(0, 1000) : [])
      const version = body && Number.isInteger(body.version) ? body.version : undefined
      if (version === undefined) return json({ ok: false }, 400, {})
      const now = Date.now()
      const map = await readSettled(env)
      let settled = 0
      for (const key of keys) {
        if (map[key]) continue
        map[key] = { v: version, at: now }
        settled++
      }
      // Forgotten once the inbox would have forgotten the message itself.
      for (const [key, s] of Object.entries(map)) if (!s || typeof s.at !== 'number' || now - s.at > KEEP_SECONDS * 1000) delete map[key]
      await env.INBOX.put(SETTLED, JSON.stringify(map))
      return json({ ok: true, settled }, 200, {})
    }

    if (url.pathname === '/config' && request.method === 'POST') {
      if (!authorized) return json({ ok: false }, 401, {})
      let body
      try {
        body = await request.json()
      } catch {
        return json({ ok: false }, 400, {})
      }
      const lookups = {}
      const given = body && typeof body.lookups === 'object' && body.lookups !== null ? body.lookups : {}
      for (const [lookup, holder] of Object.entries(given).slice(0, 1000)) {
        if (lookup.length <= 100 && holder && typeof holder.name === 'string')
          lookups[lookup] = {
            name: holder.name.slice(0, 80),
            ...(typeof holder.team === 'string' ? { team: holder.team.slice(0, 80) } : {}),
            // The name their marks are signed with in each shown campaign, where it differs.
            ...(holder.as && typeof holder.as === 'object'
              ? { as: Object.fromEntries(Object.entries(holder.as).filter(([k, v]) => /^[a-z0-9]{1,40}$/.test(k) && typeof v === 'string').slice(0, 50).map(([k, v]) => [k, v.slice(0, 80)])) }
              : {})
          }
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
        lookups,
        campaigns: names(body.campaigns, (k) => /^[a-z0-9]{1,40}$/.test(k)),
        me: lines(body.me),
        ...(typeof body.hook === 'string' && WEBHOOK.test(body.hook) ? { hook: body.hook } : {}),
        ...(typeof body.site === 'string' && /^https:\/\//.test(body.site) ? { site: body.site.slice(0, 300) } : {}),
        ...(typeof body.publishedAt === 'string' ? { publishedAt: body.publishedAt.slice(0, 40) } : {}),
        ...(typeof body.discordKey === 'string' && /^[0-9a-f]{64}$/i.test(body.discordKey) ? { discordKey: body.discordKey } : {})
      }
      await env.INBOX.put(CONFIG, JSON.stringify(config))
      return json({ ok: true, codes: Object.keys(lookups).length }, 200, {})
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

    // Whether it works. With the inbox key, whether it can still keep and read messages too: only the app may ask that,
    // since each time uses up one of the day's writes.
    if (url.pathname === '/' && request.method === 'GET') {
      if (!request.headers.get('Authorization')) return json({ ok: true }, 200, cors)
      if (!authorized) return json({ ok: false }, 401, {})
      const at = String(Date.now())
      await env.INBOX.put(HEALTH, at)
      await env.INBOX.get(CONFIG)
      return json({ ok: true, keeps: true }, 200, {})
    }
    return json({ ok: false }, 404, cors)
  }
}
