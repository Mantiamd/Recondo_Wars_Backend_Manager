# User Guide

This guide takes a Game Master from nothing to a running campaign: installing the app, connecting the AI, playing a first mission, and, if your group wants it, putting your campaigns on a website for your players to read.

Only the Game Master installs the app. Players need Arma 3 with RW_2 and its mods, and a browser if you use Player Access.

**Contents**

1. [Before you start](#1-before-you-start)
2. [Install and start the app](#2-install-and-start-the-app)
3. [Connect the AI](#3-connect-the-ai)
4. [Try a Single Mission first](#4-try-a-single-mission-first)
5. [Create a campaign](#5-create-a-campaign)
6. [Set up the campaign](#6-set-up-the-campaign)
7. [A mission, start to finish](#7-a-mission-start-to-finish)
8. [More about the debrief and the end](#8-more-about-the-debrief-and-the-end)
9. [Player mode, Dev mode and passwords](#9-player-mode-dev-mode-and-passwords)
10. [The roster](#10-the-roster)
11. [Player Access: team boards on the web (optional)](#11-player-access-team-boards-on-the-web-optional)
12. [Backing up and handing over a campaign](#12-backing-up-and-handing-over-a-campaign)
13. [FAQ](#13-faq)

---

## 1. Before you start

You will need:

| What | Why |
|---|---|
| A Windows 10 or 11 PC | The app runs on Windows only. |
| **Arma 3** with **RW_2** and the mods it requires: **CBA**, **ACE**, the **S.O.G. Prairie Fire CDLC** (paid, on Steam), **Unsung** and the **QTVN** factions | RW_2 builds and plays the missions. Everyone who plays needs the same mods. |
| The terrains you want to play on: Oscar Eight, Tien Giang, U Minh Forest, November Seven or the six Mo Cay maps (which also need RTBF Terrains Core) | The app already knows these ten maps. Others can be added (see the [FAQ](#can-i-use-a-map-that-isnt-listed)). |
| An **Anthropic account** with an API key, from platform.claude.com | The AI runs the campaign. It is pay as you go on your own account. You can use the app without it, but then you build every mission by hand. |
| **Node.js 22 or newer**, from nodejs.org | Needed to run the app until there is an installer. |

> **An installer is coming.** For now the app runs from its source code, as described below. When the installer is released, this step becomes "download and run Setup.exe".

---

## 2. Install and start the app

1. **Install Node.js.** Download the LTS version from nodejs.org and run the installer with its default options.
2. **Get the app.** Clone this repository with Git, or download it as a ZIP from GitHub (**Code → Download ZIP**) and unzip it somewhere easy to find, for example your Desktop.
3. **Start it.** Double-click **`Start RWBM.bat`** in the app's folder.
   - The first time, it installs what the app needs. This takes a few minutes and needs an internet connection.
   - After that it starts in a few seconds.
4. The app opens on the **main menu**, with your saved campaigns, single missions and the Roster.

Keep the black console window open while you use the app. Closing it closes the app.

Your campaigns are kept in `%APPDATA%\recondo-wars-backend-manager`, not in the app's folder, so you can update or move the app without losing them.

---

## 3. Connect the AI

1. On the main menu, under **This computer**, press **Settings**. (The same panel is step 1 of a campaign's **Campaign Setup**, and appears on a single mission's Mission tab until the AI is connected.)
2. Under **AI connection**, paste your Anthropic API key (it starts `sk-ant-`) into **Paste key** and press **Save Key**.
3. Press **Test Connection**. You should see a ✓. The test is not billed.
4. Under **AI use**, tick **Use AI in campaigns**.
5. Choose a **Model**:
   - **Claude Opus 5.5** is the default and a good balance.
   - **Claude Fable 5.2** is the most capable and costs more.
   - **Sonnet** and **Haiku** cost less, and place things and write orders less well.
6. Choose an **Effort**. Higher means the model thinks harder and costs more.

The key is stored only on this PC, encrypted with your Windows account. It is never put into a campaign file, a log or `rw_import.txt`, so sharing a campaign never shares your key. You set it once and every campaign uses it.

---

## 4. Try a Single Mission first

A Single Mission is one mission and its order on one map, with no campaign behind it. It is the quickest and cheapest way to see the whole chain work: app → Arma → app.

1. On the main menu, press **Single Mission**.
2. Work through the wizard:
   - **Name**: what to call it.
   - **BLUFOR profile**: **MACV-SOG** or **SEAL Teams**.
   - **Aggressor profile**: **VC** or **NVA**.
   - **Enemy assets**: what the enemy has. The defaults are fine to start with.
   - **Map**: pick one of the official maps.
   - **Mission**: the type of mission, any notes for the planner, the team and who goes, and the date and time.
   - **Review**: check it and finish.
3. Press **Generate the Mission**. The AI plans the mission and writes the order. This takes a few minutes.
4. Read the order, then save `rw_import.txt` into your Arma mission folder (see [Point the app at your Arma mission](#point-the-app-at-your-arma-mission)).
5. Play it in Arma.

The enemy's placements are hidden behind the **Enemy Placements** button, which asks before it shows them. Leave it alone if you want to play the mission blind.

---

## 5. Create a campaign

1. On the main menu, press **New Campaign**.
2. Work through the **Campaign Creation Wizard**:
   - **Name**: the campaign's name.
   - **BLUFOR profile**: **MACV-SOG** (the Ops Officer issues taskings and you get an S-3 Operation Order) or **SEAL Teams** (the NILO offers leads and you get a Patrol Leader's Order).
   - **Aggressor profile**: **VC** or **NVA**.
   - **Enemy assets**: the units, vehicles and RW_2 systems this enemy uses. You can change them later under Game Master → Enemy Assets.
   - **Area of operations**: the map or maps the campaign is fought on. Each map you add becomes part of a theater.
   - **Review**: check and create.
3. The campaign opens on **Home**.

**Home** is where you run the campaign. First it lists what is left to set up and takes you there. After that, every mission is done on Home from start to finish. When you're not sure what to do, go to Home and press the large button at the bottom right: it is always the next thing to do. On every other screen, the **Next** bar at the top says what that is, and **Go to Home** takes you there.

**Finding anything else.** Type what you want to do into **Where do I…?** in the menu on the left, in your own words: *add a player*, *mission folder*, *spending limit*. Press an answer and the app opens the right place and outlines it. **See the Whole List** shows every task it knows. The other screens are under **Team Room** and **Game Master** in the same menu; press a name to open it.

---

## 6. Set up the campaign

Everything in this section is on **Campaign → Campaign Setup**.

### Add your team

Press **Add Person** to add your team and its people by hand, or **Bring In from the Roster** if you have set up the [Roster](#10-the-roster). The order names them, and the debrief records who came back. You can change this at any time under Team Room → Task Organization.

### Build the campaign world

Press **Build the Campaign World**. The game master AI reads the map, names areas and lays out what the enemy has in them. This takes a few minutes. You are not shown what it placed: finding out is the campaign.

### Point the app at your Arma mission

RW_2 checks that `rw_import.txt` was made for this campaign, using a **Campaign ID**.

1. Campaign Setup shows this campaign's **Campaign ID**. Copy it.
2. In Arma's Eden editor, open your RW_2 mission, open its **RW Core** module and paste the ID into its **Campaign ID** field. Save the mission.
3. Back in the app, press **Choose Folder…** and choose the mission folder (the one that holds `mission.sqm`).

The app then checks the ID and writes `rw_import.txt` straight into that folder. This step is optional. If someone else hosts the mission, skip it and save the file anywhere to send to them.

---

## 7. A mission, start to finish

Everything here is on **Home**. Four steps run along the top: **Report In**, **Issue the Order**, **Launch** and **Debrief**. Home always opens on the step your mission is on. You can press any step to look back at what was done or ahead at what will happen; nothing changes when you look.

### Step 1. Report In

1. Type the **callsign** going out tonight, or press one you have used before. A callsign is not one of your roster's groups: anyone from any group can go with it, and nobody's group changes.
2. Tick **who is going**: **On the ground**, or **In support** for anyone who flies or runs a boat for the team. Someone on the roster who is not in the campaign yet is brought in when you tick them.
3. Press **Report to the Ops Officer** (or **NILO** for SEAL Teams). Time moves on and intel reports come in. This takes a few minutes.
   - **MACV-SOG** is given a tasking, and the order is written.
   - **SEAL Teams** are offered leads. Pick one and press **Plan the Selected Lead**. The mission is planned and the order is written.

**Go on Patrol Instead** plans a patrol with no tasking or lead behind it. If a **call-out** comes in, answer it or say **Not Tonight** first.

A new callsign takes over the leads the last one left open, unless that callsign is still in the field. Once the order is written the callsign stays, but you can correct who went until the mission is closed: press **1. Report In** at the top.

### Step 2. Issue the Order

Read the order, then press **Issue the Order**. That one press:

- writes `rw_import.txt` into your mission folder (with no folder chosen, it asks where to save the file)
- accepts the tasking, for MACV-SOG
- updates the players' site, if you have one
- posts a link to the order to Discord, if **Post the order to Discord** is ticked

The next page shows how each part went. If the site or Discord did not work, the mission goes out all the same: press **Try Again** beside that part.

### Step 3. Launch

Choose once how the mission gets to where it is played. The app remembers.

- **Pack it, and I upload it**: press **Pack the Mission**. The app packs your mission folder into one PBO file and puts it on your Desktop, or in the folder you choose with **Change Folder…**. Stop your server, upload the file over the old one, then start the server and play.
- **No packing**: you host on this PC, straight from the mission folder.

If the mission is already where it should be, press **It Is Already on the Server**.

If someone else needs the file, **Something Wrong?** has **Save a Copy of rw_import.txt…**.

When the session is over, bring in the results in one of these ways:

- An admin types **`#rwexport`** in Arma's chat and copies all of the text from the window that opens. Paste it on Home and press **Save the Results**.
- Press **Read the Server Log…** and choose the RPT log of the machine that hosted the mission.
- If you host on this PC, press **Get the Results**. The app reads them from Arma's own log.

### Step 4. Debrief

1. Say **who went** and whether **anyone was hurt or lost**.
2. List where aircraft landed, real and feint, and, for MACV-SOG, the targets you passed to air.
3. Say what happens now:
   - **Stay out**: set the hours until the next day starts and press **Remain Overnight**. The enemy acts overnight on what it learned, and the next day of the same mission is made ready. Home goes back to step 2 to issue it.
   - **Come home**: add a **full debrief** if you like (some answers are already filled in from the results), then press **Close Cycle N**. You get the **after action report**, and the unit journal is written. Press **Next Mission** when you're ready for another.

### When something goes wrong

**Something Wrong?** beside the large button lists what can be put right at that step: take the mission back to a draft, post the order again, bring the results in again, or abandon the session after a crash. The small lights at the top right show what the app is connected to. Press a red one to go where it is fixed.

### While you play

These are under **Team Room**. The **S-3 Shop** has the order to read again, and the last after action report. The **S-2 Shop** holds the intel your side has, and the **Operations Map** shows every grid you have been given. Pin notes and draw on it as you plan. **Place a Symbol** puts a map marker on it: a unit (such as mortars, a MANPAD or a cache) or an action or point (such as withdraw, ambush, a sector, an LZ or an RV). The colour shows whose it is, and support by fire, withdraw, ambush and sector can be turned to point the right way.

---

## 8. More about the debrief and the end

**Feint landings.** Pilots can touch down or hover at false landing zones, with nobody getting off, to draw the enemy away from the real one. Nothing has to be set up: fly them, then list each one under **Feint landings** on the debrief (the aircraft, the grid, the time).

- A landing is noticed when an enemy position is within 800 m by day, or 500 m at night (18:00 to 06:00, or when no time is given). Real landings are measured the same way.
- The enemy believes what it saw, an aircraft coming down, and is never told which landing was real. It reacts from the next night or the next mission on, not while you are still playing.
- A feint too far from any enemy does nothing. Feints noticed on three or more of the last ten missions may make the enemy suspicious.
- The after action report says how many feints were flown, never whether they worked.

**Air strikes the team calls in (MACV-SOG).** When the team finds a target and passes it to air, whether your pilots fly the strike or RETRO Fire Support does, list it on the debrief: what it was, the 8-digit grid and the time on target. Give one row for each target, hit or not, and leave out fire called in only to break contact.

- If the team remains overnight, list the day's strikes with the night's report. The next day it gets a FRAGO to go back and photograph each place.
- If the team goes home, list them in the debrief. Its next tasking is the bomb damage assessment.
- The assessment comes whether or not anything was destroyed, and nobody tells the team which it was. It is complete when the team turns in a photo of every place that was struck, taken within 300 m of it.
- A **Target Acquisition** counts as complete once the team has called a strike in within 300 m of the target, even if the strike missed. If that target is the campaign's objective, the objective is finished only when the game confirms the target destroyed.

### Ending the campaign

A campaign ends only when the Game Master ends it. When its objective is finished, its end date is past, or its planned sessions have all been played, Home says so in Dev mode and offers:

- **End the Campaign**: takes in what players have sent from the site, keeps a snapshot, and stops the campaign as it stands.
- **Play On**: carries on and hides the suggestion until something else says the campaign could end. Past an end date or the last planned session, no new missions are given until you change the date or the length.
- **Set a New Objective**: opens the Campaign Plan, when it was the objective that was finished.

You can also end a campaign at any time, in Dev mode, at the foot of **Campaign Setup**. Close or abandon every team's mission first, and decide anything waiting under **Approvals**.

An ended campaign can still be read, journal entries can be edited and a past mistake corrected. Nothing else in it changes, and anything players send to it from the site is not taken in.

**How it came out** is on **SEAL Campaign Summary** (**MACV SOG Campaign Summary** for a SOG campaign), listed under Campaign once it has ended: whether the objective was met, the missions and tasks, days in the field, enemy killed, prisoners, and the unit's own losses. In Dev mode you also see the enemy's side there: its goals and whether it reached them, and what was still standing on the last day. You can write a one-line verdict; the app suggests one when the campaign had both an objective and an enemy goal with a target. Players see neither the enemy's side nor the verdict.

**The final chapter** is written by the AI as soon as you end the campaign, if the AI is switched on. There are two, each billed to your API key:

- The last entry of the **Unit Journal**, in the unit's own voice and from its own side only: what it was sent to do, how it went, who was lost, and what it never found out. Players can read it on the campaign summary, in the journal and on the site.
- Your own account of how it really went, in the **Campaign Record**. Players never see it.

On the campaign summary, in Dev mode, you can have either written again, correct it with **Edit**, or write it yourself. If the AI was off or over its spending limit, the campaign has still ended, and you can have them written later.

**To reopen it**, press **Reopen the Campaign** in the same place, as often as you like. Everything goes on from where it stood. If the end date is past or the planned sessions are used up, you're asked for a new date or length, or none. Your verdict is dropped, and how it came out is worked out afresh at the next end. The final chapter stays in the journal, and the next end adds its own.

#### What your players see on the site

If the campaign is shown on your site, the next Publish moves it to **Finished campaigns**, below the ones still running, with its last date. It then opens on its summary, a tab called **SEAL Campaign Summary** or **MACV SOG Campaign Summary**: how it came out, the final chapter, a map with every mission at its 1 km squares, the unit's journal, and who served. The team boards are still there behind their tabs, to read only. It stays until you turn off **Show on the site**.

If you use Discord headlines, the channel gets one post when the campaign ends and one if you release the enemy's side. Each is a link and says nothing of what is behind it. The link has the same name as the tab it opens; the enemy's side is **VC Side Summary** for a SEAL campaign and **NVA Side Summary** for a SOG one. You can switch off either under **What is posted**.

#### Showing your players the other side

Once a campaign has ended you can let your players read what the enemy really had and thought. Until you release it, nobody but you can see any of it. It is all on **VC Side Summary** (**NVA Side Summary** for a SOG campaign), listed under Campaign in Dev mode once the campaign has ended.

1. **Prepare the Enemy's Side** builds the page from the campaign's record: for each mission a map of both sides, what the enemy had there and what became of it, what your players believed, where they were spotted, who noticed their landings, and what the enemy commander made of it. For the whole campaign it adds what was really behind it, the enemy's plan and goals, and what became of its people. If the AI is switched on, it also writes a short account of each mission, billed to your API key.
2. **Read all of it.** You can change any of the words, leave out a part or a whole mission, and have an account written again or write it yourself. **See It as Your Players Will** shows the page without your buttons.
3. **Release the Enemy's Side** lets anyone who opens the campaign in Player mode in this app read it, exact places and all. If the campaign is shown on your site, the page goes there too with the next Publish, where **anyone who has the address can read it**. If it isn't shown there, it goes there if you ever turn on **Show on the site**. The app says which before you release it.

Your players get a copy of the page as it stood when you released it. If you change it later, press **Release It Again** to give them the new one. **Take It Back** locks it in the app at once and takes it off the site with the next Publish; GitHub may go on showing the old page for up to ten minutes after that. What has been read or copied cannot be taken back.

A page you released before the site could show it stays in the app only. Release it again if you want it on the site.

The game keeps no track of where your players walked, so the page never says what they passed on the way. Steam and Discord accounts, notes on people, debrief answers meant for you, and your own guidance and orders are never on it.

**If you reopen the campaign after a release**, the page is locked again, leaves the site with the next Publish, and you choose what the enemy does:

- **Go on as it is**: the enemy stays where it was.
- **Let the enemy move first**: the AI moves what could have moved, in one turn billed to your API key. Villages, bases, routes and tunnels stay. If the AI is switched off, the campaign opens all the same and the enemy moves before the next mission is planned.

---

## 9. Player mode, Dev mode and passwords

The campaign has two modes, chosen at the top of the window:

- **Player mode** shows only what a soldier of the unit would see: Campaign and Team Room. Play in this mode if you're playing the missions yourself.
- **Dev mode** also unlocks the **Game Master** screens: the true enemy picture, the Mission Builder with every placement, Approvals, the AI's logs and costs, Rules of Play and Player Access.

Switching up to Dev mode asks you to confirm, because it shows the enemy's side.

**Passwords** are optional. In Dev mode, at the bottom of **Campaign Setup**, under **Campaign passwords**, you can set:
- a **Dev mode password**, so only the Game Master can see the enemy's side, and
- a **Player password**, so only your group can open the campaign at all.

The Dev mode password also opens Player mode. Passwords travel with the campaign file. They lock the screens and do not encrypt the file.

### Useful Game Master screens

| Screen | What it's for |
|---|---|
| **Approvals** | What the AI proposed and what became of it. Under **Who decides what**, choose which kinds of decision apply on their own and which wait for you. |
| **Mission Builder** | The mission in full. Change or add placements by hand and check it before it goes to the game. |
| **Aggressor** | The true enemy picture, by area. |
| **Rules of Play** | Your rules for the three AI roles. |
| **AI Decision History** | Every call to the model, what it cost, and the spending limit per cycle. |
| **Duty Log** | Every change to the world, who made it and why. Correct mistakes here. |

---

## 10. The roster

The **Roster** (main menu) is one list of your group's teams and members, shared by every campaign and single mission on this PC.

1. On the main menu, open **Roster**. Add your teams and their members. You can give each team a **patch** image.
2. In a campaign, on Campaign Setup or Task Organization, press **Link to the Roster** to connect the campaign's teams to it, or **Bring In from the Roster** to add members.

After that, a change to a name or team in the roster reaches every linked campaign. Rank, status and who went on which mission stay with each campaign.

The roster's **Discord** section can pair members with their Discord accounts, which lets you send Player Access codes by direct message (section 11).

---

## 11. Player Access: team boards on the web (optional)

Player Access puts your campaigns on a free website: orders, intel reports, the Operations Map, the after action reports, the journal and the player pages, readable on a phone.

- **There is one site for everything.** You set it up once. It lists each campaign and single mission you choose to show, with a tab for each team.
- **Anyone with the address can read it.** There is no sign-in and nothing is hidden behind a code, so show only what you are happy for anyone to see. Nothing of the enemy's side is ever on it.
- **A code is needed only to write.** Each player has one code of their own, good for every campaign, to send spot reports, debriefs and marks on the map.

Open **Player Access** on the main menu, or under **Game Master** in a campaign (Dev mode). At the top, choose a level:

| Level | What players get | Accounts you need | About |
|---|---|---|---|
| **Basic** | The boards on the web, for anyone with the address | GitHub | 10 min |
| **Standard** | Plus spot reports, map notes and lines, and debriefs sent from the boards | GitHub and Cloudflare (free) | 20 min |
| **Full** | Plus Discord headlines, receipts and the `/board`, `/status`, `/spotrep`, `/me` commands | GitHub, Cloudflare and a Discord server you manage | 35 min |

The wizard shows numbered steps and ticks each one only once the app has checked it works. The steps are below. Every setting is also under **Advanced: every setting** at the foot of the screen.

### Basic

**Step 1. The team boards site (GitHub)**

1. Make a free account at github.com if you have none.
2. Make a new **public** repository for the site. One serves every campaign. The app suggests a name and a link that fills it in. Tick **Add a README file** (GitHub cannot publish to an empty repository) and press **Create repository**.
3. Make a token: GitHub → your picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. Give it a name and an expiry (up to a year), choose **Only select repositories** with your new repository, and under Repository permissions set **Contents** to **Read and write**. Nothing else. Generate it and copy it.
4. In the app, paste the token, enter the repository as `your-name/repository-name`, and press **Check**.
5. In each campaign you want players to see, tick **Show on the site** (Campaign Setup in Dev mode, or Player Access opened from inside the campaign).
6. Press **Publish**.
7. Once, after the first Publish: in the repository on GitHub, go to **Settings → Pages → Build and deployment → Deploy from a branch**, choose branch **gh-pages**, folder **/ (root)**, and Save. The site is up about a minute later at the address the app shows.

**Step 2. Invite your players**

Codes go to the members of your [roster](#10-the-roster). Issue each player a code, or press **Send Invites** to send codes by Discord direct message (this needs the roster's Discord section set up). **A code is shown only once.** The app does not keep it, so pass it on straight away. If a code is lost, issue a new one. **Revoke** takes a code away. A player who only reads needs no code.

**Step 3. See it work**

Open the site on your own phone. You should see your campaign and each team's board. With the inbox set up (Standard), press **Sign in to Write** and enter a code to see the forms for sending things.

From now on the app **publishes on its own** a few minutes after anything players would see changes, while it is open. Issuing an order publishes at once. You can also press **Publish Boards** on Home, under **Campaign Status**. GitHub Pages can take up to **10 minutes** to show a change.

### Standard

**Step 4. The inbox (Cloudflare)**

1. Make a free account at cloudflare.com (no card needed). Open **Workers & Pages**. If it asks you to choose a workers.dev name, choose one.
2. Profile (top right) → **API Tokens → Create Token** → template **Edit Cloudflare Workers** → your account, all zones → **Continue → Create Token**. Copy it.
3. In the app, under **Inbox for spot reports**, paste the token, press **Save Token**, then **Set Up the Inbox**.
4. Publish. A player who has signed in to write now sees a **Send a spot report** form, the debrief and the map tools.

> **After updating the app**, press **Set Up the Inbox Again** once. The inbox runs on Cloudflare, so it only gets fixes when you put it up again.

**Step 5. Send a report from your phone**

Send one spot report from a board, then press **Check Inbox** in the app. It appears in the S-2 Shop. The app also checks the inbox every 5 minutes on its own.

Reports apply to the campaign straight away. To approve each one first, set **Player reports** to wait for you under **Approvals → Who decides what**.

### Full

**Step 6. The Discord channel**

One channel serves the whole group. In it, open the cog → **Integrations → Webhooks → New Webhook**, name it (for example *RW Backend*), and **Copy Webhook URL**. Paste it under **Discord** in the app, press **Save**, then **Test**.

After each Publish, the channel is told in a line of words what is new, with a link to it. It also gets a receipt when a player's report arrives. To announce an order, leave **Post the order to Discord** ticked when you issue it: it posts a link that opens the order on the site.

**Step 7. Slash commands**

1. Open discord.com/developers/applications → **New Application** → name it.
2. Copy the **Application ID** and **Public Key** into the app (Player Access → Discord → **Slash commands**).
3. In the Developer Portal open **Bot → Reset Token**, and copy the token into **Bot token** in the app.
4. Open the **Install link** the app shows, choose your server and authorize.
5. In the app press **Set Up Slash Commands**. It shows an address ending `/interactions`.
6. In the Developer Portal → **General Information**, paste that address into **Interactions Endpoint URL** and **Save Changes**.

Players can now type `/board`, `/status`, `/spotrep` and `/me` (their own service record), even while your PC is off. Only the one who asks sees the answer.

### Optional: while the app is closed

**Step 8.** Under **While the app is closed**, tick **Collect and publish every hour while the app is closed**. Windows then starts the app every hour with no window, takes in what players sent and publishes. It runs only while you are signed in to Windows and the PC is on (and not on battery).

### The Connections card

Home (under **Campaign Status**) and Player Access show a **Connections** card with one green, amber or red line for each part you use. A red line also puts ⚠ beside Player Access in the sidebar and adds a step to the guide. Press **Fix on Player Access** to see what's wrong.

---

## 12. Backing up and handing over a campaign

A campaign is a single file.

- **Back it up or send it:** on the main menu, use **Save a Copy…** on the campaign.
- **Open one someone sent you:** on the main menu, press **Import a campaign**. An import never overwrites a campaign that's already here without asking. If you agree to replace one, the old one goes to the Recycle Bin.

What does **not** travel with the file: your AI key, the map library and the roster. Those stay on each PC.

---

## 13. FAQ

### What does the AI cost?
It depends on the model and how much happens each cycle. **Campaign Status** on Home shows the totals, and **AI Decision History** breaks the cost down by cycle and by job. Set a **Limit per cycle, in dollars** there and press **Save Limit**; the app stops making calls once it is reached. A Single Mission is the cheapest way to see what one mission costs on your account.

### Can I use the app without AI?
Yes. Untick **Use AI in campaigns** in Settings (main menu). Every part of the app still works by hand: build missions in the Mission Builder, check files in Mission Exchange, and debrief by hand.

### Will the AI change my campaign on its own?
The AI only ever proposes. The app checks each proposal and applies it. By default proposals apply on their own so play isn't held up. Under **Approvals → Who decides what**, set any kind of decision (the starting picture, enemy reinforcements, intel and so on) to wait for your approval.

### Arma says the import file belongs to another campaign.
The Campaign ID in the mission's **RW Core** module doesn't match this campaign. Copy the ID from Campaign Setup into the module in Eden and save the mission ([section 6](#point-the-app-at-your-arma-mission)).

### Where is `rw_import.txt` supposed to go?
In the mission folder, beside `mission.sqm`, named exactly `rw_import.txt`. On a dedicated server, that means the mission folder the server loads.

### The results won't paste, or the app says something is wrong with them.
Make sure you copied all of the `#rwexport` text, from the first line to the last. The results must come from the mission this app issued for the current cycle.

### Arma won't load the mission, or says a mod is missing.
The app does not check your mods; Arma does. Make sure everyone, including the server, has RW_2, CBA, ACE, the S.O.G. Prairie Fire CDLC, Unsung, the QTVN factions and the terrain.

### Can I use a map that isn't listed?
Yes. Export the terrain's **Map Index** from RW_2 in Arma and import it on the main menu, under **This computer → Map Library**. The app then knows its roads, water, buildings and open ground. Only the ten official maps come with a map sheet image.

### Can players see the enemy?
Not in Player mode, and never on their team boards. Only Dev mode shows the enemy's side. Set a Dev mode password if players use the same PC.

### Our group has one team on the roster. Can it play under another name in a campaign?
Yes. Under Task Organization, add the team you play as (such as RT Ohio), add a team of kind **support** if some of you fly, and set your own team to **standing down**. Leave everyone in your own team, because the roster is shared by all your campaigns. Before each mission, choose the team you play as, tick who goes with it under **Straphangers from another team**, and tick your pilots under **In support**. The order names them as that team and its support.

### Can we run more than one team?
Yes. Add the teams under Task Organization. Each team has its own mission, and a callsign named on Home is a team of its own. With Player Access, each team gets its own tab on the site.

### A player lost their code.
Issue a new one on Player Access. The old code stops working at once. Codes can't be looked up, because the app never keeps them.

### Who can read the team boards?
Anyone with the site's address. Only campaigns you ticked **Show on the site** are there, and never anything of the enemy's side, unless a campaign has ended and you released it. To take one off, untick it and publish.

### Players don't see a change on their board.
GitHub Pages can take up to 10 minutes to show a Publish. Wait, then press **Check for Newer Boards** or reload the page. Check the Connections card for anything red.

### Where are my campaigns stored?
In `%APPDATA%\recondo-wars-backend-manager\campaigns`, one file per campaign. Use **Save a Copy…** rather than copying these files while the app is open.

### How do I update the app?
Until there is an installer: close the app, get the newer version (`git pull`, or download and unzip the new ZIP over the old folder), open a console in the app's folder and run `npm install`, then start `Start RWBM.bat` again. Your campaigns are kept, and older campaign files open in newer versions of the app.

### Something went wrong and the app shows an error.
Note the exact message and what you were doing, and report it as an issue on this project's GitHub page.
