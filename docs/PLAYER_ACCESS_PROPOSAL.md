# Player access — the Team Board on the web

Status: built, then changed. The boards are no longer encrypted or one per code: since 11 December 2026 there is one open site for every campaign, one Discord channel and one code per player, needed only to write. Where this differs, [OPEN_BOARDS_PROPOSAL.md](OPEN_BOARDS_PROPOSAL.md) wins. As first written: Would become B23 in `BACKEND_BRAIN_PROPOSAL.md` once decided. Replaces the line in B22 "Sign-in and sharing a campaign file between PCs are not built" for players; the Game Master still works on one PC.

## 1. The idea in one paragraph

A group of 6 to 12 players, in several teams, reads its own side of the campaign in a web browser and sends reports back, with no server to run. Only the Game Master installs the app. When the Game Master presses **Publish**, the app builds one board per team (Operations Map, taskings or leads, S-2 reports, the order, the after action report, the journal), encrypts each with that team's key and pushes them to a GitHub Pages site. A player opens the link, enters their personal code, and sees their own team's board and nothing else. A spot report, a pin on the map or a debrief answer is signed with the code and sent to a small Cloudflare Worker on the free plan (§10.3), which keeps it until the app collects it. The app turns each one into a proposal, applied or held like any other. The app also posts short headlines ("New tasking for Team 2") to the group's Discord, where the players already are. Publishing, announcing and collecting all happen on their own while the app is open (§10).

```
GM's app ── Publish ──▶ GitHub repo (gh-pages) ──▶ GitHub Pages: site + encrypted boards, one per team
   │                                                      │
   │ ◀── collects the inbox (on open, every few minutes) ◀── Cloudflare Worker ◀── Submit (signed with the player's code)
   │                                                            │
   │                                         Discord slash commands (/board, /status)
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
- Codes are kept in the campaign file's `setting` table (`players:*` keys, no schema change), which never leaves the Game Master's PC. The app keeps only the keys derived from each code, never the code itself, so a code is shown once when issued and cannot be read back. The board holds only what a code unlocks, never the code.
- A code must be long enough to resist guessing against a public file: about 60 bits, e.g. four words from a fixed list (`ember-ridge-canoe-falcon`) or 12 letters and digits. Short PINs are not safe here, because anyone can download the encrypted board and try codes offline.
- A team leader's code unlocks the same board as everyone else's in the team (decided, §15).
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
| Operations Map | `tocNotes`, `map_note`, `map_stroke`, `map_string` | The team's notes, pins, pencil lines and strings, as the TOC Map draws them. Its own missions' overlays only; pins, strings and the standing overlay are the unit's wall and on every board |
| After action report | `afterActionReport` | The newest mission with results, for this team |
| Unit Journal | `journalOf` | The unit's own record, as the Unit Journal screen shows it |
| Debrief questions | `questionsFor` | So each player can answer their own; no prefill beyond what the team itself knows |
| Inbox address | settings | The webhook for submissions (§6), inside the encryption |

Things shared by every team (the unit's background, the journal, intel reports, the S-2's spot reports, friendly bases) are copied into each team's board rather than published in the clear. A mission that belongs to no team is on no board while the campaign has several teams. Built: `src/shared/board.ts` (`teamBoard`, `teamBoards`), gathered by `src/main/board.ts`, tested in `tests/board.test.ts`.

Every board says when it was published, everywhere it is shown: "Board as of 221830H NOV". A board that is days old is fine in this setting; it must just never look live.

## 5. Encryption

All in the browser's built-in Web Crypto; no library and no server.

- At each Publish, every team gets a **new random key** (AES-GCM, 256 bits). The board is encrypted with it.
- For each player in the team, the team key is also stored **wrapped**: encrypted under a key derived from that player's code (PBKDF2-SHA-256, 600,000 rounds, one random salt per campaign). One derivation gives three keys: one unwraps the team key, one signs submissions (§6.2), one only finds the player's entry. The site publishes one index, `keys.json`, listing `{ id, iv, data }` per player, sorted by `id`; which board an entry opens is inside the wrapping, so the index shows neither teams nor names. Board files have random names.
- One salt per campaign, not per player, so signing in costs one derivation however many players there are. Someone guessing codes against the site tests each guess against every player at once; at 60 bits that changes nothing.
- Signing in: the player types their code; the page derives the keys, finds its entry, unwraps the team key, decrypts the board. A wrong code finds no entry. The page can remember the code on that device if the player asks (browser storage, per device).
- Built: `src/shared/boardCrypto.ts` (Web Crypto only, so the same code runs in the app and on the page), `src/main/playerAccess.ts`, the Player Access screen with a try-out that opens a board with a code exactly as the page will.
- **Revoking** a code: the next Publish leaves that player out and gives the team a new key, so the old code opens nothing new.
- **History.** Git keeps old commits, and an old board could still be opened with an old code. Publish therefore replaces the `gh-pages` branch with a single new commit each time (an orphan commit, force-updated), so only the latest boards exist on GitHub. Anyone who already downloaded an old board keeps it; that is accepted.

## 6. Submissions

### 6.1 Kinds, in build order

1. **Spot report** — the S-2 Shop's SALUTE form (size, activity, location, unit, time, equipment), with a grid. Becomes a BLUFOR belief, graded as the S-2 Shop grades a new report.
2. **Map pin, pencil line, string** — what the TOC Map lets players draw. Becomes a `map_note`, `map_stroke` or `map_string` with the player as author.
   - Built (step 6): the board's map on the players' page has tools (Pin a note, Grease pencil, Pin and string) when the board has an inbox; a mark is `src/shared/mapMark.ts` (imports nothing, its papers, pencils and limits checked against the TOC Map's by `tests/mapMark.test.ts`), sent as kind `map`. `PlayerAccessService.takeMark` checks it with the TOC Map's own `cleanNewNote`, `cleanStrokes` and `cleanString` and stores it straight away: a note signed with the person's name (whatever name was sent) as `by: 'player'`, lines only on an overlay the player's own board shows (the standing one or the team's own mission still under way), so nothing drawn reaches another team. Map marks are not proposals and are not held under Approvals: they are the players' own wall, as on the TOC Map in the app. Players add only; taking a note or line down is still done on the TOC Map in the app.
3. **Debrief answers** — each player answers the debrief questions for the mission just closed. The answers are gathered on After Action for the Game Master to merge (§7), instead of one person filling in panel 3 for the team.
4. Later: **requests to the TOC** (resupply, a recon of a grid, a question to the S-2), which the BLUFOR TOC job could answer through `findOpportunities`.

### 6.2 How one is sent

- The page builds a JSON message: `{ id, kind, team, person, boardVersion, sentAt, payload }`, `id` a random identifier.
- It signs it: an HMAC over the message with a second key derived from the player's code (a different derivation from the one that unwraps the board). The Game Master's app knows the codes, so it can check the signature; nobody else can make one.
- It posts the message to the **inbox**: the Cloudflare Worker's address (§10.3), which answers "received" at once and keeps the message until the app collects it.
- The page shows the player what was sent and keeps a local copy until the board shows it applied.

### 6.3 Why a Worker, not GitHub or a Discord channel

A page can only write to GitHub with a token, and any token in a public page can be read and abused. Writing through GitHub Issues would need every player to have a GitHub account.

A Discord webhook into a hidden channel also works, and was the first plan, but it leaves three things to prove before building (§12): that a page may post to a webhook (CORS), that a bot may read webhook posts (the Message Content intent), and that it may read them without connecting to the gateway. The Worker removes all three: it is our own address, it accepts the page's post, and the app reads it back with its own key. It is free at this size (§10.3). The Discord inbox stays as the fallback if the Worker is ever unwanted; the message format is the same either way.

Either way the inbox address sits in the page (inside the encrypted board), so a player could find it and post junk. Junk is unsigned and is dropped; the players are trusted anyway.

### 6.4 Intake

- The app collects the inbox when the campaign opens, every few minutes while it is open, and on a **Check inbox** button (§10.1). It reads the Worker with an **inbox key** kept with `safeStorage`, like the AI key; the Worker hands its queue only to that key.
- For each message: check the signature against the person's code, drop it if it fails or the code is revoked, skip it if its `id` was seen before. The app tells the Worker which messages it has taken, and the Worker deletes them. The app keeps the `id`s it has seen in `setting`.
- A good submission becomes a **proposal** with the player named as its source, checked by `checkProposal`. It belongs to a new responsibility **Player reports** in `autonomy.ts`: applied on its own by default, or held for Approvals if the Game Master prefers to read them first. Applied ones are written with actor `player` (a new value in `ACTORS`) and the person in the event.
- A spot report about something the enemy really has does not touch the truth. It is a belief of the players' side, as it is when typed into the S-2 Shop today.
- The next Publish shows the result on the board, so the player sees their report taken in.
- Built (step 4): the Worker is `worker/index.js` (bundled into the app as text and deployed by it); the page's form is `src/web/SpotReportForm.tsx`, the spot report rules `src/shared/spotReport.ts` (SALUTE, the grid read from the location), signing `signSubmission` / `verifySubmission` in `boardCrypto.ts`; deployment and reading in `src/main/cloudflare.ts`; intake `PlayerAccessService.collect`, every five minutes from the same once-a-minute timer, and on **Check inbox**. The inbox key is kept in the campaign's `setting` (`players:inbox`), not in `safeStorage`: it opens only the queue, and the campaign file never leaves the Game Master's PC. Reports become proposals through `AiService.takePlayerReport` (run 0, job `playerReport`), not `checkProposal`, which is for the AI's answers; the change service checks them as it checks any change. The spot report is a BLUFOR belief, status `reported` (Probable), with the person and team as its source and its grid when one was given.

## 7. Debrief answers from several players

Each player can send answers to the same questions. On After Action (panel 3), the Game Master sees them side by side under each question, with the app's prefill, and picks or merges them into the one answer that `MissionService.close` stores. Answers to `gameMasterOnly` questions are never sent to a board, so players never see them. Counts and sightings that disagree are shown, never summed on their own.

Built (step 7): the players' page shows **Your debrief** while the team's mission is out or its results are in, with the same form as After Action (`DebriefForm.tsx`, which now takes its types from the import-free `src/shared/debriefForm.ts`; the board carries the lists of things and hows). A draft is kept on the device; sending again replaces that player's answers. The app takes kind `debrief` only for the mission the player's own board has open, cleans it to the board's questions (`cleanAnswers`) and keeps it per mission and person (`players:debriefs`). `src/shared/debriefMerge.ts` (`mergeDebriefs`) decides: one answer, or all the same (ignoring case and spaces, and the order of rows), is agreed; free text is kept from everyone, each with their name; differing choices, counts and rows are left to choose. On After Action, **From the team boards** (`TeamDebriefs.tsx`) puts what is agreed into any question still empty in the form, and shows each differing answer with **Use this**. Nothing is taken without that person pressing Return to base, as before.

## 8. Announcements on Discord

- Each team has a normal channel and an **announce webhook** for it, kept in the campaign's settings. A unit-wide channel is optional.
- On Publish, the app posts a headline for each thing new on that team's board since the last Publish: a new tasking or lead, a new intel report, the order ready, the after action report ready, a new journal entry. The line names the kind and, at most, a 1 km square. Never the content of a report, and never anything from the Game Master's side.
- Headlines are built from the board itself, after it is filtered, so they cannot carry more than the board does. A test checks this.
- Posting is optional per kind (Settings → Player Access).
- Built (step 5): `src/shared/announce.ts` turns a board into marks (a key per tasking or lead, intel report, spot report, order, after action report and journal entry; a spot report a player sent from the board is left out, since its receipt already told the channel) and headlines ("New intel report (grid square 0506).", "The order is ready."). After each Publish that reached GitHub, `PlayerAccessService` posts one message per team with what is new since its channel was last told (`players:announced`), with the site's link and the ten-minute wait. A new webhook starts from what the board holds then, so the channel is not flooded; a failed post is tried again at the next Publish. Webhooks are kept in the campaign's settings (`players:discord`) and only `discord.com` is called (`src/main/discord.ts`), with mentions switched off. The Discord panel on Player Access takes a webhook per team, tests it, and switches each kind and the receipts on or off. `tests/announce.test.ts` checks that no text from the board reaches a headline.

## 9. The site

- A separate Vite entry in this repo (`src/web/`), built with the app. It reuses the renderer's player screens read-only: the TOC Map drawing, the report and order views, the journal. No Game Master screen is in its bundle (a build check fails if one is imported).
- Publish pushes the built site, the boards and the key files to a **public** GitHub repository's `gh-pages` branch through GitHub's REST API (no git install needed), with a fine-grained token limited to that one repository and kept with `safeStorage`. GitHub Pages serves it in about a minute.
- Built (step 3, first half): the page is `src/web/` (`npm run build:web` → `out/web`, built by `npm run dev` and `npm run build`), showing the board with `src/renderer/BoardView.tsx`, the same component as the try-out. It may import only the board's types, `boardCrypto`, `BoardView` and the map sheets; `tests/webBundle.test.ts` checks the imports and the built code. `src/main/github.ts` publishes: one root commit replacing `gh-pages`, unchanged files not sent again, only `api.github.com` and only that branch. The branch carries `rwbm-site.json` with the campaign's random site id; a `gh-pages` without it, or with another id, is never written over without the Game Master's yes. The token needs **Contents: read and write** only; the Game Master switches Pages on by hand once after the first Publish (Settings → Pages → Deploy from a branch → `gh-pages`, root). The repository must not be empty (GitHub cannot make a branch in an empty one), so it is made with "Add a README". The version counts only a Publish that reached GitHub; with nobody holding a code the index is published empty. The commit message, file names and page title carry nothing of the campaign.
- GitHub Pages is public even from a private repository on a paid plan, which is why everything about a team is encrypted (§5). The site's code is public; that is fine.
- The map sheets (the 4096 px copies) are part of the site, published as they are. They show terrain only, and the terrains' author, who advises on this project, has cleared it (§15).
- Works on a phone: a player can read the board on a second screen during a session.
- Limits that matter at this size: 1 GB per site, about 10 Pages builds an hour, 100 GB of traffic a month. A Publish is one build.

## 10. Automation

The aim: after the one-time setup, the Game Master's only upkeep is to open the app and run sessions as now. Everything below is automatic unless the Game Master turns it off (Settings → Player Access).

### 10.1 Inside the app

- **Publish on its own** whenever the players' picture changes: an order written, a report or proposal applied, a cycle closed, a code issued or revoked. Changes close together are gathered into one Publish (wait a minute after the last change), which keeps well inside the Pages build limit. The **Publish** button stays for doing it at once.
  - Built: `PlayerAccessService.autoTick`, run once a minute from `src/main/index.ts` only (never the e2e runner). It compares a fingerprint of what players would see (every board built with a fixed stamp, who holds a code for which team, the page's files) with the one kept at the last Publish (`players:publishedPrint`). It publishes when they differ, the fingerprint has not moved since the previous check, and the last Publish was at least six minutes ago. It is on by default only once a Publish has worked (`players:auto`, switch on Player Access). A `gh-pages` branch that is no longer this campaign's turns it off instead of being written over. No change-tracking hooks are needed in the other services.
  - GitHub Pages keeps each file for up to ten minutes (`max-age=600`), so players see a Publish within about ten minutes. The app says so after each Publish, and the page says so when a code finds no board.
  - The Dashboard has a **Team boards** panel (once publishing is set up) with **Publish boards**, and the guide a step that points to it; the step never holds the player up.
- **Announce on its own** as part of each Publish (§8).
- **Collect the inbox** when the campaign opens and every few minutes while the app is open (§6.4).
- **Apply player reports on their own** through the Player reports responsibility in `autonomy.ts`, or hold them for Approvals.
- **Debrief answers**: when only one player answers, or all answers agree, they are taken as the team's on their own. The Game Master is asked only when answers disagree (§7).
- **Warnings, not chores**: the Dashboard says when the GitHub token is close to expiring (fine-grained tokens last at most a year), when a Publish or a collection failed and why, and when the Worker is near a free-plan limit.

### 10.2 With the app closed: a scheduled task (optional)

- The app can register a Windows scheduled task that runs it with no window (as `npm run e2e` already runs it) every hour or at chosen times: collect the inbox, apply what applies on its own, Publish, then exit. The PC must be on; the campaign file stays where it is.
- It never runs an AI job. Planning, orders and evaluations still start from the Game Master or the player flow, so no AI money is spent while nobody is watching.
- Off by default. Turned on and off in Settings → Player Access; the app removes the task when turned off or uninstalled.
- Built (step 8): `src/main/schedule.ts` (`TaskScheduler`) makes an hourly task `Recondo Wars Backend Manager\Team boards` with `schtasks` for the signed-in user only (no `/RU`, no password), running the app with `--scheduled` (the exe when packaged, `electron.exe` and the app's folder in dev). `src/main/index.ts` then opens no window, runs `PlayerAccessService.scheduledRun` (the inbox told and collected, and a Publish wherever what players see differs from the last Publish, at most every six minutes, without waiting for changes to settle) and quits, with a five-minute hard stop. The app now holds a single-instance lock: a second start brings the window forward, and opening the app while a scheduled run works turns that run into the app. The e2e runner never registers the scheduler. The panel **While the app is closed** on Player Access turns it on and off. Removing it on uninstall waits for the installer (distribution proposal).

### 10.3 Always on: the Cloudflare Worker (free plan)

A small Worker on Cloudflare's **free plan** (about 100,000 requests a day; no card, no trial, no subscription; check the limits at sign-up). Its address is the free `<name>.workers.dev`; a custom domain is not needed. At this group's size it uses a small fraction of the free limits. It does three things, and nothing else:

1. **The inbox.** Takes a signed submission from the page, answers "received", and keeps it (Workers KV, free) until the app collects it with the inbox key, then deletes it. It does not read or check the message; the app checks signatures, because only the app knows the codes.
2. **Receipts in Discord.** Posts "Spot report received from Team 2" to the team's channel through its webhook, so players know it arrived even while the Game Master's PC is off. The kind and team only, never the content.
   - Built (step 5): the app gives the Worker, through `POST /config` with the inbox key, each code's lookup with its team's name and webhook, and sends it again whenever that changes (a code issued or revoked, a webhook changed; checked every minute). The Worker cannot check a signature, and the lookups are public in `keys.json`, so a receipt only says something arrived: the app still checks each report. It posts at most one receipt per sign-in every 20 seconds. An inbox set up before step 5 answers 404 to `/config`, and the app asks for Set up the inbox again.
3. **Slash commands in Discord.** `/board` (the site's link), `/status` (how many of the team's reports are waiting to be taken in, and when the board was last published), `/spotrep` (a link that opens the board's spot report form). They answer from what the Worker itself holds; none of them reads or changes the campaign.
   - Built (step 8): `POST /interactions` on the Worker checks each request's Ed25519 signature against the Discord application's public key (401 otherwise, as Discord requires) and answers PING. Answers are private to the one who asks. The team is known by the channel: the app reads each webhook's channel and server from Discord when it is saved, and gives the Worker, through `/config`, each channel's team, each sign-in's team (reports are stored with the sign-in as metadata, so `/status` counts the team's own), the site's address, the last Publish time and the public key; kept in KV, so setting the inbox up again does not lose it. A channel that is no team's gets the site's address only. The app registers the commands per server (`PUT /applications/{id}/guilds/{guild}/commands`, which appear at once) with a bot token kept encrypted on the PC (`discord/bot.bin`). The Game Master makes the application, adds it to the server with the install link, presses **Set up slash commands**, then pastes `<inbox>/interactions` into the application's Interactions Endpoint URL.

What the Worker never has: the campaign file, any player code, any board key, the AI key, or anything of the enemy. If it is lost or deleted, nothing is lost but messages not yet collected.

Setting it up: the app deploys the Worker itself through Cloudflare's API with a token the Game Master pastes in once (kept with `safeStorage`), so no Cloudflare tools need installing.

### 10.4 What is not automated, on purpose

- **The campaign never moves to the cloud.** A fully hands-off campaign (the AI planning and evaluating with the PC off) would mean putting the campaign file, which holds the enemy's whole picture, and the AI key on a server. That breaks §2 and is a different project.
- Issuing and revoking codes, and handing them to players, stay with the Game Master.

### 10.5 The Game Master's upkeep

| When | What |
|---|---|
| Once (about an hour, the app walks through it) | GitHub repository and token; Cloudflare account and token; Discord channels, announce webhooks and the slash command app; a code for each player |
| Each session | Open the app before the session, as now. Nothing else |
| Now and then | A code when someone joins or leaves; a new GitHub token about once a year (the app warns); a look at Approvals if player reports are held |

## 11. What changes elsewhere

- `world.ts`: `ACTORS` gains `player`.
- `autonomy.ts`: a responsibility `playerReports`, and `responsibilityOf` places player proposals there.
- Storage: player keys and inbox progress in `setting` under `players:*`; no schema step and nothing else new in the campaign file.
- `src/main/`: a `PlayerAccessService` (codes, building and encrypting boards, publishing to GitHub, collecting the inbox, announcing, the automatic Publish and collection of §10.1, the scheduled task of §10.2), with the GitHub token, Cloudflare token, inbox key and webhooks stored like the AI key.
- `worker/`: the Cloudflare Worker's source (§10.3), deployed by the app.
- `src/shared/board.ts`: builds a team's board from the existing player-safe views. Pure, tested.
- Renderer: Player Access screen (Game Master); a Publish button and the inbox count on the Dashboard (the count only, no content, in Player mode); After Action panel 3 shows players' debrief answers.
- `guide.ts`: a step for Publish once a mission's order or after action report is ready, pointing at the Dashboard button.
- Tests: no enemy data in a board or a headline; codes and Game Master settings never in a board; a board for one team holds nothing addressed to another; signature checks; replayed `id`s dropped; revoked codes refused; the Worker's receipts and slash command answers carry no content.

## 12. Open questions

- **Who merges debrief answers** if the Game Master is not at the session: could the team leader's answers count as the team's?
- **The Worker as the inbox, or beside a Discord inbox.** The proposal now takes submissions through the Worker (§6.3, §10.3). If the Discord inbox is kept instead, three things need checking before building: that a bot which never connects to the gateway can read a channel through REST; that the Message Content intent (needed to read posts by webhooks) is a switch in the developer portal for a bot in one server; that Discord's webhook endpoint accepts a post from a browser page (CORS).
- **Worker free-plan limits** to confirm at sign-up (requests a day, KV writes a day). At 6 to 12 players they should not be reached.
- **The scheduled task (§10.2):** worth building in the first round, or only once automatic Publish inside the app has been used for a while?

## 13. Later

- **Requests to the TOC** answered by the BLUFOR TOC job.
- **Live updates** while the Game Master's app is open, through a tunnel, if waiting for Publish ever feels slow.
- **More slash commands**, if the three in §10.3 are used: each answers only from what the Worker holds.

## 14. Build order

1. `board.ts` and its tests: a team's board from the existing views, nothing enemy in it.
2. Codes and encryption: Player Access screen, wrapped keys, a try-out in the app that opens a board with a code. (Built.)
3. Publish to GitHub Pages: the site, the token, the orphan commit; automatic Publish (§10.1), the Dashboard button and the guide step. (Built; first real Publish to `Mantiamd/team-boards` worked 2026-11-24.)
4. The Worker and spot reports: the app deploys it, collects the inbox on its own, intake as proposals, the Player reports responsibility. (Built.)
5. Announcements, and the Worker's receipts in Discord. (Built.)
6. Map pins, lines and strings from players. (Built.)
7. Debrief answers from several players, taken on their own when they agree. (Built.)
8. Slash commands; the scheduled task (§10.2). (Built.)

## 15. Decisions so far

- Only the Game Master installs the app; players use a browser. (2026-11-22)
- Everyone but the Game Master is in Player mode and signs in to one team. (2026-11-22)
- The Game Master hands out personal codes. (2026-11-22)
- First submissions: spot reports, then map pins and lines, then debrief answers. (2026-11-22)
- GitHub Pages for reading, Discord for the inbox and announcements, no server. (2026-11-22)
- No paid plans: GitHub Pages, Discord and a Cloudflare Worker on the free plan. The Worker is part of the plan; the proposal uses it as the inbox (open question §12). (2026-11-24)
- Automate the Game Master's upkeep inside the app (§10); the campaign file never moves to the cloud. (2026-11-24)
- Map sheets are published on the site as they are; the terrains' author, who advises on this project, is fine with it. (2026-11-24)
- A team leader's code unlocks the same board as the rest of the team. (2026-11-24)
- Step 1 built: the team board (`board.ts`). (2026-11-24)
- Step 2 built: codes of 12 letters and digits, one salt per campaign, keys kept instead of codes, the Player Access screen and its try-out. (2026-11-24)
- Step 3 split in two: manual Publish first; automatic Publish only after the first real Publish works. The token is limited to Contents; Pages is switched on by hand. (2026-11-24)
- First real Publish worked; GitHub switched Pages on by itself when the `gh-pages` branch appeared. Step 3 finished with automatic Publish, on by default once a Publish has worked. (2026-11-24)
- First real run of steps 3 to 8 passed (docs/archive/PLAYER_ACCESS_TEST_GUIDE.md): automatic Publish, the Cloudflare inbox deployed by the app, spot reports and map marks from a phone, Player reports held under Approvals, Discord headlines and receipts, the three slash commands (Discord accepted the interactions endpoint), two players' debriefs merged on After Action, the hourly run with the app closed, two teams kept apart, and a revoked code refused. Added on the way: Check inbox names who sent what, and the last collection that brought anything in is kept; spot reports get a headline (except those players send, which have a receipt). (2026-11-24)
- Step 8 built: slash commands answered by the Worker, the team known by its channel; an hourly Windows task for the signed-in user that collects and publishes with no window; a single-instance lock. (2026-11-24)
- Step 7 built: each player sends their own debrief from the board; agreed answers fill the After Action form, differing ones are shown side by side to choose; free text from everyone is kept with names. (2026-11-24)
- Step 6 built: players pin notes, draw lines and run strings from the board; they go straight onto the Operations Map (not held), and players can add but not take down. (2026-11-24)
- Step 5 built: one Discord webhook per team, kept in the campaign; headlines name the kind and the 1 km square only, posted after each Publish; the Worker posts receipts. (2026-11-24)
- Step 4 built: the Worker is the inbox (not a Discord channel); the app deploys it with a token from Cloudflare's "Edit Cloudflare Workers" template; the account's workers.dev name is chosen by the Game Master in Cloudflare's dashboard, never by the app. (2026-11-24)
