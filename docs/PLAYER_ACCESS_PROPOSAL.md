# Player access — the Team Board on the web

Status: proposal, nothing built. Would become B23 in `BACKEND_BRAIN_PROPOSAL.md` once decided. Replaces the line in B22 "Sign-in and sharing a campaign file between PCs are not built" for players; the Game Master still works on one PC.

## 1. The idea in one paragraph

A group of 6 to 12 players, in several teams, reads its own side of the campaign in a web browser and sends reports back, with no server to run. Only the Game Master installs the app. When the Game Master presses **Publish**, the app builds one board per team (Operations Map, taskings or leads, S-2 reports, the order, the after action report, the journal), encrypts each with that team's key and pushes them to a GitHub Pages site. A player opens the link, enters their personal code, and sees their own team's board and nothing else. A spot report, a pin on the map or a debrief answer is signed with the code and sent to a hidden Discord channel through a webhook. The next time the Game Master opens the app, it reads that channel and turns each one into a proposal, applied or held like any other. The app also posts short headlines ("New tasking for Team 2") to the group's Discord, where the players already are.

```
GM's app ── Publish ──▶ GitHub repo (gh-pages) ──▶ GitHub Pages: site + encrypted boards, one per team
   │                                                      │
   │ ◀── reads the inbox channel when opened ◀── Discord webhook ◀── Submit (signed with the player's code)
   │
   └── Announce ──▶ Discord team channels (headlines only)
```

## 2. What must stay true

- **The campaign file never leaves the Game Master's PC.** It holds the truth: enemy entities, placements, the enemy commander's record. The Player password locks screens, it does not encrypt the file. Nothing in this proposal copies the file anywhere.
- **One writer.** Only the Game Master's app writes to the campaign. Players send messages; the app decides what becomes of them.
- **A board carries only the players' picture.** It is built from the views that are already player-safe and already tested (`tocNotes`, `afterActionReport`, `playerStoryOf`, the briefing screens, the Unit Journal). The rule for Campaign and Team Room (no enemy entity, belief, placement, results row, proposal text or enemy turn) applies to the board word for word, and a test checks it.
- **A team sees its own board only.** Everyone but the Game Master is in Player mode and signs in as a member of one team.
- **Submissions are proposals, never writes.** They go through `checkProposal` and the change service like the AI's.

## 3. People, teams and codes

- The Game Master gives every player a **personal code**, tied to one person record and one team in the world. Codes are managed in the app (Dev mode only) under a new **Player Access** screen in Game Master: issue, show once, revoke, reissue.
- Codes are kept in the campaign file's `setting` table (schema step 13), which never leaves the Game Master's PC. The board holds only what a code unlocks, never the code.
- A code must be long enough to resist guessing against a public file: about 60 bits, e.g. four words from a fixed list (`ember-ridge-canoe-falcon`) or 12 letters and digits. Short PINs are not safe here, because anyone can download the encrypted board and try codes offline.
- A team leader's code unlocks the same board as everyone else's in the team (open question, §11).
- The Game Master can also hold a code if they play on a team.

## 4. The board

One JSON document per team, built at Publish. Nothing in it is worked out in the browser except drawing it.

| Part | From | Notes |
|---|---|---|
| Header | campaign | Campaign name, team, game time (`campaign.gameTime`, the team's mission clock if out), real publish time, a board version number |
| Roster | world | The team's people and their status (Task Organization, players' view) |
| Taskings or leads | `MissionItem` with `forTeam` | Open ones and recently closed, in the profile's words |
| S-2 reports | intel reports, BLUFOR beliefs | What the S-2 Shop shows, with grades |
| The order | `Mission.brief` | Only once the team has it (`missionIsKnown`), never before |
| Operations Map | `tocNotes`, `map_note`, `map_stroke`, `map_string` | The team's notes, pins, pencil lines and strings, as the TOC Map draws them |
| After action report | `afterActionReport` | The newest mission with results, for this team |
| Unit Journal | `playerStoryOf` | The unit's own record |
| Debrief questions | `questionsFor` | So each player can answer their own; no prefill beyond what the team itself knows |
| Inbox address | settings | The webhook for submissions (§6), inside the encryption |

Things shared by every team (the unit's background, the journal) are copied into each team's board rather than published in the clear.

Every board says when it was published, everywhere it is shown: "Board as of 221830H NOV". A board that is days old is fine in this setting; it must just never look live.

## 5. Encryption

All in the browser's built-in Web Crypto; no library and no server.

- At each Publish, every team gets a **new random key** (AES-GCM, 256 bits). The board is encrypted with it.
- For each player in the team, the team key is also stored **wrapped**: encrypted under a key derived from that player's code (PBKDF2-SHA-256, a random salt per player, a high iteration count). The site publishes a small file per team listing `{ playerHash, salt, wrappedKey }`.
- Signing in: the player types their code; the page derives the key, unwraps the team key, decrypts the board. A wrong code fails to unwrap. The page can remember the code on that device if the player asks (browser storage, per device).
- **Revoking** a code: the next Publish leaves that player out and gives the team a new key, so the old code opens nothing new.
- **History.** Git keeps old commits, and an old board could still be opened with an old code. Publish therefore replaces the `gh-pages` branch with a single new commit each time (an orphan commit, force-updated), so only the latest boards exist on GitHub. Anyone who already downloaded an old board keeps it; that is accepted.

## 6. Submissions

### 6.1 Kinds, in build order

1. **Spot report** — the S-2 Shop's SALUTE form (size, activity, location, unit, time, equipment), with a grid. Becomes a BLUFOR belief, graded as the S-2 Shop grades a new report.
2. **Map pin, pencil line, string** — what the TOC Map lets players draw. Becomes a `map_note`, `map_stroke` or `map_string` with the player as author.
3. **Debrief answers** — each player answers the debrief questions for the mission just closed. The answers are gathered on After Action for the Game Master to merge (§7), instead of one person filling in panel 3 for the team.
4. Later: **requests to the TOC** (resupply, a recon of a grid, a question to the S-2), which the BLUFOR TOC job could answer through `findOpportunities`.

### 6.2 How one is sent

- The page builds a JSON message: `{ id, kind, team, person, boardVersion, sentAt, payload }`, `id` a random identifier.
- It signs it: an HMAC over the message with a second key derived from the player's code (a different derivation from the one that unwraps the board). The Game Master's app knows the codes, so it can check the signature; nobody else can make one.
- It posts the message to the team's **inbox webhook** as an attached JSON file, so long reports are not cut at Discord's 2000-character message limit. The inbox is a hidden channel only the Game Master can read.
- The page shows the player what was sent and keeps a local copy until the board shows it applied.

### 6.3 Why Discord, not GitHub

A page can only write to GitHub with a token, and any token in a public page can be read and abused. Writing through GitHub Issues would need every player to have a GitHub account. The group already lives on Discord, and a webhook takes a post from a browser without any account. The cost: the webhook address sits in the page (inside the encrypted board), so a player could find it and post junk. Junk is unsigned and is dropped; the players are trusted anyway.

### 6.4 Intake

- When the Game Master opens the campaign (and on a **Check inbox** button), the app reads the inbox channels through Discord's REST API with a **bot token** kept with `safeStorage`, like the AI key. The bot never runs anywhere; only the app uses its token, and only while the app is open.
- For each message: check the signature against the person's code, drop it if it fails or the code is revoked, skip it if its `id` was seen before. The app keeps the last message read per channel in `setting`.
- A good submission becomes a **proposal** with the player named as its source, checked by `checkProposal`. It belongs to a new responsibility **Player reports** in `autonomy.ts`: applied on its own by default, or held for Approvals if the Game Master prefers to read them first. Applied ones are written with actor `player` (a new value in `ACTORS`) and the person in the event.
- A spot report about something the enemy really has does not touch the truth. It is a belief of the players' side, as it is when typed into the S-2 Shop today.
- The next Publish shows the result on the board, so the player sees their report taken in.

## 7. Debrief answers from several players

Each player can send answers to the same questions. On After Action (panel 3), the Game Master sees them side by side under each question, with the app's prefill, and picks or merges them into the one answer that `MissionService.close` stores. Answers to `gameMasterOnly` questions are never sent to a board, so players never see them. Counts and sightings that disagree are shown, never summed on their own.

## 8. Announcements on Discord

- Each team has a normal channel and an **announce webhook** for it, kept in the campaign's settings. A unit-wide channel is optional.
- On Publish, the app posts a headline for each thing new on that team's board since the last Publish: a new tasking or lead, a new intel report, the order ready, the after action report ready, a new journal entry. The line names the kind and, at most, a 1 km square. Never the content of a report, and never anything from the Game Master's side.
- Headlines are built from the board itself, after it is filtered, so they cannot carry more than the board does. A test checks this.
- Posting is optional per kind (Settings → Player Access).

## 9. The site

- A separate Vite entry in this repo (`src/web/`), built with the app. It reuses the renderer's player screens read-only: the TOC Map drawing, the report and order views, the journal. No Game Master screen is in its bundle (a build check fails if one is imported).
- Publish pushes the built site, the boards and the key files to a **public** GitHub repository's `gh-pages` branch through GitHub's REST API (no git install needed), with a fine-grained token limited to that one repository and kept with `safeStorage`. GitHub Pages serves it in about a minute.
- GitHub Pages is public even from a private repository on a paid plan, which is why everything about a team is encrypted (§5). The site's code is public; that is fine.
- The map sheets (the 4096 px copies) are part of the site. They show terrain only. Whether to encrypt them too is an open question (§11).
- Works on a phone: a player can read the board on a second screen during a session.
- Limits that matter at this size: 1 GB per site, about 10 Pages builds an hour, 100 GB of traffic a month. A Publish is one build.

## 10. What changes elsewhere

- `world.ts`: `ACTORS` gains `player`.
- `autonomy.ts`: a responsibility `playerReports`, and `responsibilityOf` places player proposals there.
- Storage: schema step 13 for player codes and inbox progress in `setting`; nothing else new in the campaign file.
- `src/main/`: a `PlayerAccessService` (codes, building and encrypting boards, publishing to GitHub, reading the inbox, announcing), with the GitHub token, bot token and webhooks stored like the AI key.
- `src/shared/board.ts`: builds a team's board from the existing player-safe views. Pure, tested.
- Renderer: Player Access screen (Game Master); a Publish button and the inbox count on the Dashboard (the count only, no content, in Player mode); After Action panel 3 shows players' debrief answers.
- `guide.ts`: a step for Publish once a mission's order or after action report is ready, pointing at the Dashboard button.
- Tests: no enemy data in a board or a headline; codes and Game Master settings never in a board; a board for one team holds nothing addressed to another; signature checks; replayed `id`s dropped; revoked codes refused.

## 11. Open questions

- **Map sheets public or encrypted?** Public is simpler and loads faster; depends also on whether the terrain's map may be published.
- **What a team leader's code unlocks.** The same as the team, or also another team's taskings when teams work together?
- **Who merges debrief answers** if the Game Master is not at the session: could the team leader's answers count as the team's?
- **Discord to check before building:** that a bot which never connects to the gateway can read a channel through REST; that the Message Content intent (needed to read posts by webhooks) is a switch in the developer portal for a bot in one server; that Discord's webhook endpoint accepts a post from a browser page (CORS). If the last fails, the fallback is a small Cloudflare Worker that only forwards (§12).
- **One inbox channel or one per team.** One per team keeps a stray webhook from mixing teams; one is simpler to set up.

## 12. Later

- **A Cloudflare Worker** (free, serverless, always on) as the inbox instead of Discord, if Discord gets in the way, or to answer a `/spotrep` slash command inside Discord itself. The submission format stays the same.
- **Requests to the TOC** answered by the BLUFOR TOC job.
- **Live updates** while the Game Master's app is open, through a tunnel, if waiting for Publish ever feels slow.

## 13. Build order

1. `board.ts` and its tests: a team's board from the existing views, nothing enemy in it.
2. Codes and encryption: Player Access screen, wrapped keys, a local test page that opens a board with a code.
3. Publish to GitHub Pages: the site, the token, the orphan commit.
4. Spot reports through the Discord inbox, intake as proposals, the Player reports responsibility.
5. Announcements.
6. Map pins, lines and strings from players.
7. Debrief answers from several players.

## 14. Decisions so far

- Only the Game Master installs the app; players use a browser. (2026-11-22)
- Everyone but the Game Master is in Player mode and signs in to one team. (2026-11-22)
- The Game Master hands out personal codes. (2026-11-22)
- First submissions: spot reports, then map pins and lines, then debrief answers. (2026-11-22)
- GitHub Pages for reading, Discord for the inbox and announcements, no server. (2026-11-22)
