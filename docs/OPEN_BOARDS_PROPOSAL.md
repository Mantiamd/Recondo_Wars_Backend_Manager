# Open boards: one site, one channel, one code

Status: built (2026-12-11), from the user's directions of that day. Step 1 was built alongside the old boards; then the user chose to switch everything over at once ("even if it means rebuilding a campaign"), so the per-campaign encrypted boards were replaced in place rather than run side by side as section 10 planned. The switch-over steps outside the app (renaming the repository, deploying the Worker again, new codes by Discord) are the Game Master's. Replaces parts of `docs/PLAYER_ACCESS_PROPOSAL.md` (sections 3, 4, 5, 8 and 9) and `docs/PLAYER_ACCESS_SETUP_PROPOSAL.md` (the per-campaign setup and **Use *name*'s setup**). Where they disagree, this wins.

## 1. The idea in one paragraph

Player Access is set up once for the app, not per campaign. One web site shows every campaign the Game Master puts on it, to anyone with the address, with no sign-in and no encryption. Every member of every team sees every order, lead, report, map and journal of those campaigns. One Discord channel gets the news of all of them, in plain words. Each player has one code for good, tied to their roster entry, and needs it only to write: spot reports, debriefs, map pins and lines, and `/me`.

## 2. The user's decisions (11 December 2026)

1. Discord and the web site are set up once for the whole app.
2. All members of all teams see all orders and everything else players may see.
3. A player has one code for everything, never a new one per campaign.
4. Reading needs no code and nothing is encrypted. Writing (a report, a debrief, a map mark) needs the code.
5. The site lists every campaign put on it, current ones first, each opening to its board (option 1a). Single missions may be put on it too.
6. One Discord channel for the whole group (option 2a).
7. Discord headlines say what is new in words, with a link (option 3).
8. Everything on the site is open, the Personnel pages included (option 4).
9. A player may write into any campaign on the site, whether their team is in it or not (option 5).
10. The enemy's side stays hidden exactly as now (below).

## 3. What must stay true

- **Nothing of the enemy reaches the site, Discord or a player**: no enemy entity or belief, placement, concept, guidance, director's note, the game master's story, the enemy commander's record or orders, the campaign plan, `teamHabits`, compositions, wreck site objects, the remains' truth, or debrief answers marked `gameMasterOnly`. Every part of a board stays an allow-list of fields, never a spread record. `tests/board.test.ts` keeps checking this.
- **Nothing private reaches it**: no Steam UID (sensor, RON and emplaced rows), no roster `notes`, no campaign person's `notes`, no Discord id or name beyond what Personnel already shows.
- Tokens stay in `KeyStore` on this PC. A code is shown once when it is issued and never stored.
- A campaign is on the site only while its **Show on the site** switch is on. E2E campaigns are never shown.
- Search engines are asked not to list the site (`<meta name="robots" content="noindex">` on the page; a project site's own `robots.txt` is not read). That is all that keeps it quiet: the repository is public, so its plain `board.json` files are also on the GitHub account's list of repositories and in GitHub's own search, where `noindex` does nothing. The user accepts that everything on the site is open to anyone who looks.

What is dropped from the old rules: "nothing of one team may reach another's", the per-team boards, the encrypted boards and `keys.json`, the one-code-per-campaign keys, and "only the kind and the 1 km square" in Discord.

## 4. One setup for the app

- The site (the GitHub repository and its site id), the inbox (the Cloudflare Worker), the Discord channel's webhook, the slash commands (application id, public key, server) and the level move from each campaign's `setting` table into the app's own data folder, beside the roster (in `roster.sqlite`, or a small `players.sqlite` of its own). The tokens are already app-wide.
- Player Access moves to the main menu under **This computer**. Like the Roster screen there, it has no Dev mode lock (Dev mode belongs to a campaign); **Show on the site** stays on Campaign Setup in Dev mode. The setup wizard keeps its steps, run once: site, codes, see it work, inbox, try a report, channel, slash commands, while the app is closed. Since reading no longer signs in, **See it work** is ticked by the Game Master's first good sign-in to write (the page's signed `opened` message, sent once the Worker has said the code is known).
- Each campaign keeps one switch: **Show on the site** (Dev mode, on Campaign Setup). It starts off for a new campaign; E2E campaigns are always off.
- A single mission has the same switch, and its **Post the Order to Discord** uses the group's channel unless it has its own webhook.
- **Use *name*'s setup**, `players:handedOver` and the per-campaign wizard state go. The app takes a campaign's working setup (today Co Chien's: `Mantiamd/co-chien-boards`, `rwbm-4jx9onhxhbvb`, the JSAR webhook, the commands) as its own with one button, so nothing has to be set up again (section 10).

## 5. The site

- One repository, one `gh-pages` branch, published in one commit as now. Its files:
  - `index.html` and the page's code;
  - `campaigns.json`: each campaign shown, with its name, profile, maps, dates and whether it is under way, newest first;
  - `campaigns/<site key>.json`: that campaign's boards, one per active team, in the clear.
- `<site key>` is a random id given to the campaign when it is first shown, never its file name.
- **The board**: a campaign's file holds the board of every active team, each built as a team's board is built today (its order, FRAGOs, after action report, debrief, overlay and the leads addressed to it), in the clear. The page shows the campaign with a tab per team (none when there is one team), so the board, the debrief and the map checks stay as they are. Two things change in how a team's board is built: a mission with no team is shown when there are several teams (today it is on nobody's board), and every player's page lists their missions on every board (today only on their own team's).
- **The page** opens on the list of campaigns, then the chosen campaign's teams, each the same `BoardView` as now. Links are by address (`#<site key>`, `#<site key>/<team>/order`), so Discord can link straight to an order.
- A **Sign in to write** button asks for the code once and keeps the player's keys in the browser until they sign out. Without it the page reads everything and the write forms are hidden.
- **How the page knows a code is right**: the page derives the code's `lookup` with the app's salt (published in `campaigns.json`; it is not a secret, only the code is) and asks the Worker (`GET /known?lookup=…`), which answers from the lookups the app gave it through `/config`. A mistyped or revoked code is told so at once, instead of looking signed in while every report it sends is dropped.
- Automatic Publish works as now, over all shown campaigns at once: one fingerprint for the whole site.
- The repository is renamed `jsar-rw-boards` when this goes live; the app is told the new name once.

## 6. One code per player

- A code belongs to a roster member. The salt is the app's (one, made once), so a code works in every campaign and every single mission, and survives a campaign being deleted.
- The app keeps each member's derived keys (`lookup` and `signKey`; `wrapKey` is no longer needed) in the app's data folder, never the code. **Send invites** on the Roster screen (or Player Access) DMs each member a code, once.
- Everyone gets one new code by DM when this goes live. The Co Chien codes stop working: they are tied to that campaign's salt, and no code was ever kept to move.
- Revoking a code is per member and stops it everywhere.

## 7. Writing to a campaign

- The inbox's address is now in plain view on the site, so **the Worker refuses a submission whose lookup the app has not given it**, before storing anything (today it stores first and leaves every check to the app). A stranger cannot fill the free plan's storage or post receipts.
- Every submission (spot report, map mark, debrief, `opened`) carries the campaign's site key, signed with the rest.
- `collect` checks the signature against the members' keys, then hands it to the campaign it names, if that campaign is still shown. A campaign taken off the site takes nothing.
- A member writing into a campaign their team is not in is allowed. The report is signed with their roster name. When the campaign has a linked person for them, that person is used (as now); otherwise the name alone.
- A debrief names its mission (first cycle and day). It is taken while that mission is out or has results, from anyone, and kept per mission and roster member (the member id, since a member may have no person in that campaign); merging on After Action is unchanged.
- Map lines may go on the campaign's standing overlay or any of its missions' overlays.

## 8. Discord

- One channel, one webhook, for every shown campaign. Each post names the campaign first.
- Headlines say what is new in words, from the board's own fields only: "New lead: tax post at Duc Vinh (grid 0135 0335)", "Order out: Eyes on the Duc Vinh Bend", "FRAGO for JSAR", "After action report: ...". A new order carries **Read the Order**, linking to `#<site key>/order`.
- **Post the Order** stays, to the group's channel.
- Receipts ("Spot report received from PO2 Miller (JSAR), Co Chien") go to the one channel, naming the campaign. The team patch is no longer the webhook's avatar (one webhook now); the app's own emblem is used.
- Slash commands: `/board` gives the site's address (and the newest campaign's link); `/status` the shown campaigns, each with when it was last published; `/spotrep` the address and a reminder that writing needs the code; `/me` unchanged. They no longer depend on the channel's team.

## 9. What goes

- `sealSite` / `openSite`, the board's encryption, `keys.json` and the per-team board files.
- Per-team webhooks (`players:discord`) and the per-team patch avatars.
- The per-campaign Player Access settings (`players:*` in a campaign's `setting`), once moved. Old campaign files keep the rows; nothing reads them.
- `takeOver` and **Use *name*'s setup**.
- Rules and tests that keep one team's things off another's board. `tests/board.test.ts` keeps the enemy checks and gains a check that every team's missions are on the one board.
- The "kind and 1 km square only" rule in `tests/announce.test.ts`. It becomes: words from the board's own fields only, nothing of the enemy, nothing the board does not show.

## 10. Going live without breaking Co Chien

Co Chien is published every few minutes while the app is open and every hour by the scheduled task, which runs this tree's build. So the new code is built beside the old and runs nothing on its own until the Game Master presses **Switch to the open boards** (one click, after steps 1 to 4 are built and shown):

- Until then the old per-campaign Player Access publishes and collects exactly as now.
- Moving the setup **copies** it from the campaign into the app's store and deletes nothing. It runs only from the window, never from `--scheduled`, the agent entry or the e2e runner. It turns **Show on the site** on for the campaign it came from, so going live does not take Co Chien off the site.
- The app's store is given its folder, so tests use a temporary one and the e2e runner and the agent entry get none.
- The outward steps wait for the switch, each with the user's yes at that time: deploying the Worker again (`/known`, refusing unknown lookups, the new `/config`), renaming the repository, and sending the new codes.

## 11. Build order

1. **App-wide setup.** The app's store, the copy from a campaign, the main-menu screen showing the app's setup (marked not live yet), and **Show on the site** per campaign and single mission (refused for E2E). Nothing changes for players yet.
2. **Open boards.** `campaignBoard`, `campaigns.json`, no encryption, the page's campaign list and `noindex`, links by site key. Publish every shown campaign in one commit.
3. **One code.** Member keys with the app's salt; **Send invites** per member; **Sign in to write** on the page with the Worker's `/known`; the Worker refuses unknown lookups; submissions name the campaign; `collect` routes them. Deploy the Worker again, then send the new codes.
4. **Discord.** One channel, headlines in words with links, `/status` over all campaigns, Post the Order to the channel.
5. **Clean up.** Remove what section 9 lists, update `CLAUDE.md`, the setup wizard's words and the test guide.

Each step is tested and shown to the user before the next. Steps 1 to 4 go live together, with the switch in section 10.

## 12. Decided (11 December 2026)

- **Show on the site** starts off for every new campaign and single mission; the Game Master turns it on. E2E campaigns are always off and cannot be turned on.
- The repository is renamed `jsar-rw-boards` when the open boards go live (steps 2 and 3), not before: GitHub Pages does not redirect a renamed project site, so the old address stops working at the rename.
- A finished campaign stays on the site, marked finished, until the Game Master turns its switch off. (Built 23 December 2026: `CAMPAIGN_ENDING_PROPOSAL.md` section 9.)
