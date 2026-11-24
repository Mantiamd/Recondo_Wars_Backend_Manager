# Testing Player Access from the start

A step-by-step run through everything players get outside the app: the team boards on the web, spot reports, map marks and debriefs sent from a board, Discord headlines, receipts and slash commands, and the hourly run while the app is closed. It follows the build order in `docs/PLAYER_ACCESS_PROPOSAL.md`, and each part builds on the one before, so go in order.

Each step says what to **do**, what you should **see**, and what to send back if you don't. None of Parts D to I has touched real Cloudflare, Discord or a phone before, so expect a few things to need fixing. That is what this run is for.

---

## Before you start

**Time:** about two hours for everything; Parts A to C take about 30 minutes.

**What you need:**
- The app on the latest `player-access` branch. Close it if it is open, then start it with `npm run dev` (or `Start RWBM.bat`), so the players' page is rebuilt.
- A **player device**: your phone is best, since that is how players will use it. For Part H, add a second browser window in private or incognito mode as a second player.
- The campaign already publishing to `Mantiamd/team-boards`. Using it keeps the site that is already there. A new test campaign would need its own repository, because the app will not write over another campaign's site without asking.
- In that campaign's **Task Organization**: one active team with at least two people. Part J needs a second team.
- A **Discord server** where you can manage channels (for Parts F and G), with a channel for the team.
- A free **Cloudflare** account (Part D makes one).

**Open the campaign in Dev mode.** Player Access is under Game Master in the sidebar.

**If something goes wrong, send me:**
1. The part and step number (for example "D4").
2. The exact message the app or page showed. A screenshot is fine.
3. For the players' page: what the phone showed, and whether it was a fresh sign-in or a page left open.

**Two waits that are normal:**
- **GitHub Pages keeps each file for up to 10 minutes.** After a Publish, a player may see the old board, or "That code does not open any board" for a new code, for up to 10 minutes. Wait, then press **Check for a newer board** or reload.
- **The app collects the inbox every 5 minutes.** Press **Check inbox** to collect at once.

---

## Part A: Codes and the try-out (on this PC only)

Nothing leaves your PC in this part.

| # | Do | You should see |
|---|---|---|
| A1 | Player Access → **Codes**. Find a person in the team and press **Issue code** (or **Issue a new code**). | A box **Code for &lt;name&gt;** with a 12-character code like `5DXS-V9CW-A2BW`. Copy it somewhere safe; it is shown only once. |
| A2 | Close the box. | The person now shows when their code was issued. The code itself is shown nowhere. |
| A3 | Scroll to **Try a code** → **Build the boards**. | A tick saying how many boards were built for how many players. |
| A4 | Type the code → **Open board**. | That team's board: roster, taskings or leads, S-2 reports, the Operations Map, the journal. Nothing of the enemy: no enemy camps, placements or Game Master notes. |
| A5 | Type a wrong code (change one character) → **Open board**. | Refused: the code does not open any board. |

---

## Part B: Publish to the web

| # | Do | You should see |
|---|---|---|
| B1 | **Publish to the web**: the GitHub token shows as saved and the repository is `Mantiamd/team-boards`. Press **Check**. | ✓ The token can write to `Mantiamd/team-boards`, and this campaign's boards are there. |
| B2 | Press **Publish**. | ✓ Published version N: how many boards and files, and that players see it within about 10 minutes. |
| B3 | On the phone, open **https://mantiamd.github.io/team-boards/**. | The **Team Board** sign-in page. |
| B4 | Enter the code from A1, tick **Remember me on this device**, then **Open board**. | The same board as in A4. At the top: "Board as of …" with the time of the Publish. If it says the code opens no board, wait the 10 minutes (it is a new code) and try again. |
| B5 | Turn the phone sideways and back, and zoom the map. | Readable on the phone; the map sheet shows with its notes. |
| B6 | Close the browser and open the link again. | It signs in by itself (Remember me). **Sign out** forgets the code. |

---

## Part C: Automatic Publish and the Dashboard

| # | Do | You should see |
|---|---|---|
| C1 | Player Access → **Publish to the web**: make sure **Publish on my own** is ticked. | Ticked (it switched itself on after your first Publish). |
| C2 | Make a change players would see. For example, add an intel report in the S-2 Shop, or change a person's status in Task Organization. | Nothing at once. |
| C3 | Open the **Dashboard**. | The **Team boards** panel says "Something players would see has changed since the last Publish", with **Publish boards**. |
| C4 | Wait about 7 minutes without changing anything else. | The panel says "Up to date", and the last Publish is marked (automatic). |
| C5 | After 10 more minutes, press **Check for a newer board** on the phone. | The change from C2 is there. |

---

## Part D: The inbox and spot reports

**Set up Cloudflare (once, about 10 minutes):**

| # | Do | You should see |
|---|---|---|
| D1 | Make a free account at **cloudflare.com** (no card needed). In its dashboard open **Workers & Pages**. If it asks you to choose a **workers.dev** name, choose one. | Your account's Workers page. |
| D2 | Profile (top right) → **API Tokens** → **Create Token** → template **Edit Cloudflare Workers** → Account Resources: your account; Zone Resources: All zones → **Continue** → **Create Token**. Copy it. | A long token (shown once). |
| D3 | In the app: Player Access → **Inbox for spot reports** → paste the token → **Save token**. | Token: saved (…last 4 characters). |
| D4 | Press **Set up the inbox**. | ✓ The inbox is up at `https://rwbm-….<your name>.workers.dev`. **Send me the exact message if this fails**: it is the first real call to Cloudflare. |
| D5 | Press **Publish**, wait 10 minutes, and press **Check for a newer board** on the phone. | Under the board: **Send a spot report** (SALUTE). |

**Send a report:**

| # | Do | You should see |
|---|---|---|
| D6 | On the phone, fill in at least Activity and a Location with a grid (for example `grid 0452 0873`), then **Send spot report**. | ✓ Sent. It appears under **Sent from this device**. |
| D7 | In the app, press **Check inbox**. | ✓ 1 report taken in. |
| D8 | Open the **S-2 Shop**. | The report as a spot report, Probable, with the player and team as source ("PO2 Miller (Alpha Squad), from the team board"). |
| D9 | Open the **Duty Log**. | The newest entry is by **Player**. |
| D10 | Open the **Operations Map**. | A note at the grid you gave. |
| D11 | Let automatic Publish run (or press **Publish**), then check the phone after 10 minutes. | The report is among the spot reports on the board. |

**Holding reports for review:**

| # | Do | You should see |
|---|---|---|
| D12 | **Approvals** → **Who decides what** → set **Player reports** to wait for you. | Saved. |
| D13 | Send another spot report from the phone, then **Check inbox**. | ✓ 1 waiting under Approvals. Nothing new in the S-2 Shop yet. |
| D14 | Approve it under **Approvals**. | It appears in the S-2 Shop. Set Player reports back to apply on its own if you prefer. |

---

## Part E: Map marks from the board

The board must show **Send a spot report** (Part D done): the map tools appear only when the board has an inbox.

| # | Do | You should see |
|---|---|---|
| E1 | On the phone, scroll to **Operations Map**. | Buttons: **Look**, **Pin a note**, **Grease pencil**, **Pin and string**. |
| E2 | **Pin a note** → tap the map → write a title and detail → pick a paper → **Keep note**. Pin a second one. | Both notes sit on the map with a dashed edge (not sent yet). Under the map: "Not sent yet: 2 notes." |
| E3 | **Grease pencil** → pick red → draw a line → pick blue → draw another. | Each line keeps its own colour. "Not sent yet: 2 notes, 2 lines." **Tell me if the page scrolled instead of drawing.** |
| E4 | **Pin and string** → tap three points (it shows the length) → **New string** → tap two more points. | "Not sent yet: 2 notes, 2 lines, 2 strings." Then press **Submit work**: ✓ Sent, and the dashed work is gone from the map. |
| E5 | In the app: **Check inbox**. | ✓ 5 marks put on the Operations Map (2 notes, the lines together, 2 strings), with your name. |
| E6 | Open the **Operations Map** in the app. | Both notes (signed with the player's name), the red and the blue line, and both strings. |
| E7 | After the next Publish (plus 10 minutes), look at the phone. | All of it on the board's map. |

---

## Part F: Discord headlines and receipts

| # | Do | You should see |
|---|---|---|
| F1 | In Discord: the team's channel → the cog → **Integrations** → **Webhooks** → **New Webhook** → name it (for example RW Backend) → **Copy Webhook URL**. | A link starting `https://discord.com/api/webhooks/`. |
| F2 | In the app: Player Access → **Discord** → paste it beside the team → **Save**. | ✓ The team's webhook is saved; the team shows "webhook saved (…1234)". |
| F3 | Press **Test**. | In Discord: "Test from the Game Master's app: news of &lt;team&gt;'s board will be posted here." |
| F4 | Add an intel report with a grid in the S-2 Shop, then press **Publish**. | The Publish message ends with "Posted to Discord for &lt;team&gt;." Discord shows **New on &lt;team&gt;'s board** with "New intel report (grid square ….)" and a **Team Boards** link. **No words of the report itself.** |
| F5 | Press **Publish** again with nothing changed. | Nothing new is posted. |
| F6 | Untick **A new intel report** under **What is posted**, add another report, and Publish. | No headline for it. Tick it again afterwards. |
| F7 | Make sure **A receipt when a team's spot report reaches the inbox** is ticked. Send a spot report from the phone. | Within seconds, Discord shows "Spot report received from &lt;team&gt;. The Game Master's app takes it in when it next checks." It never shows what the report says. |
| F8 | If no receipt came: look at the **Receipts** line under the Discord panel. | If it says the inbox is older than receipts, press **Set up the inbox again**, then repeat F7. |

---

## Part G: Slash commands

Parts D and F must be done first. If you set up the inbox before step 8 was built, press **Set up the inbox again** first.

| # | Do | You should see |
|---|---|---|
| G1 | Open **discord.com/developers/applications** → **New Application** → name it (for example RW Backend). | The application's **General Information** page. |
| G2 | Copy the **Application ID** and the **Public Key** into the app (Player Access → Discord → **Slash commands**). | An **Install link** appears under the fields. |
| G3 | In the Developer Portal, open **Bot** → **Reset Token** → copy it into **Bot token** in the app. | |
| G4 | Copy the install link into your browser, choose your server, and authorize. | The application is added to the server. |
| G5 | In the app, press **Set up slash commands**. | ✓ /board, /status and /spotrep are on your server, followed by an address ending `/interactions`. **Send me the exact message if this fails.** |
| G6 | In the Developer Portal → **General Information** → paste that address into **Interactions Endpoint URL** → **Save Changes**. | Discord accepts it. If Discord says it could not verify the URL, send me that message. |
| G7 | In the team's channel, type `/board`. | Only you see: "Open **&lt;team&gt;'s board** and sign in with your own code", with the team's board as a link. |
| G8 | Send a spot report from the phone, then **straight away** (before the app collects) type `/status` in the team's channel. | "&lt;team&gt;: 1 report waiting for the Game Master's app to take in. The boards were last published &lt;time ago&gt;." |
| G9 | Type `/spotrep`, open the link on the phone, and sign in if asked. | The page opens on the **Send a spot report** form. |
| G10 | Type `/status` in a channel that is no team's. | "Ask in your team's channel." and a **Team Boards** link, with no team's numbers. |

---

## Part H: Debriefs from several players

This needs a mission out for the team (issued, or with results pasted) and a code for a second person in the team.

| # | Do | You should see |
|---|---|---|
| H1 | Get a mission out for the team in the S-3 Shop as usual, up to writing `rw_import.txt`. You need not play it. | The mission is issued. |
| H2 | Issue a code to a second person in the team (A1), then Publish. | |
| H3 | After 10 minutes: Player A on the phone, Player B in a private window, both **Check for a newer board** or sign in. | Both boards show **Your debrief: &lt;mission&gt;** under the spot report form. |
| H4 | Both answer the same choice question **differently**, write different notes, and both add the **same** sighting (same size and grid). Each presses **Send my debrief**. | ✓ Sent on both. |
| H5 | Player A changes an answer and sends again. | ✓ Sent (it replaces A's earlier answers). |
| H6 | In the app: **Check inbox**. | ✓ 2 debriefs for After Action. |
| H7 | Open **After Action** → panel **3. Debrief**. | **From the team boards** names both players. The notes hold both players' words, each with a name. The sighting appears **once**. A's answer is the changed one. |
| H8 | Under the differing choice question: each answer with **Use this**. Press one. | That answer goes into the form below. |
| H9 | If you don't want to close the mission now, leave it. Nothing is final until **Return to base**. | |

---

## Part I: The hourly run while the app is closed

| # | Do | You should see |
|---|---|---|
| I1 | Player Access → **While the app is closed** → tick **Collect and publish every hour while the app is closed**. | ✓ Every hour while this PC is on … and the command Task Scheduler runs. |
| I2 | Open Windows **Task Scheduler** → folder **Recondo Wars Backend Manager** → **Team boards**. | The task, hourly, for your user. |
| I3 | Send a spot report from the phone, then **close the app**. | |
| I4 | In Task Scheduler, right-click **Team boards** → **Run**. Wait about a minute. | No window opens. Discord gets a headline if the board changed. |
| I5 | Start the app. | The S-2 Shop has the report; Player Access shows an automatic Publish. |
| I6 | With the app **open**, run the task again from Task Scheduler. | Nothing happens to the app's window: the run sees the app is open and leaves the work to it. |
| I7 | If you don't want it running every hour, untick the box. | ✓ The scheduled run is removed; it is gone from Task Scheduler. |

Before you start, note that **Run** in Task Scheduler starts the build last made by `npm run dev` or `npm run build`, and that Windows skips the task on battery.

---

## Part J: Keeping teams apart, and taking a code away

Needs a second team with a person in it.

| # | Do | You should see |
|---|---|---|
| J1 | Issue a code to a person in the **second** team; Publish; wait 10 minutes. | |
| J2 | Sign in with that code in a private window. | Only the second team's board: its roster and its own leads or taskings. Nothing of the first team's mission, order or lines. Shared things (intel reports, the journal, the standing map) are on both. |
| J3 | From the second team's board, draw a line. Then **Check inbox** and Publish. | The line is on the second team's board. On the first team's board, it appears only if it went on the standing overlay. |
| J4 | Player Access → **Codes** → **Revoke** for Player B. Publish; wait 10 minutes. | Player B's code no longer opens any board. A report Player B sends after the revoke is dropped at **Check inbox** ("dropped"). |
| J5 | Player A still signs in. | Player A's board opens as before. |

---

## When it all works

Tell me which parts passed and send whatever failed. I'll fix it and record the first real runs in the proposal's decisions. Things worth noting even when they work:
- How long a Publish took to show on the phone.
- Whether drawing on the phone felt usable.
- Whether the Discord headlines are too many or too few.
