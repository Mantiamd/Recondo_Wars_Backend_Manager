# Recondo Wars Backend Manager

A Windows desktop app that runs a persistent, AI-driven campaign alongside the **RW_2** (Recondo Wars) Arma 3 mod.

The campaign lives in the app: the enemy, its camps and supply lines, your teams and their casualties, the intelligence picture, the story so far. Arma is where each mission is played. Between sessions the AI plays the game master, the enemy commander and your own headquarters. It moves the war on, writes your intel reports and orders, and builds the next mission for RW_2 to load.

> **New here?** Start with the **[User Guide](docs/USER_GUIDE.md)**. It takes you step by step from installing the app to your first mission, and has an FAQ at the end.

---

## How it works

```
        ┌──────────────── RW Backend Manager (your PC) ────────────────┐
        │                                                              │
        │   Game Master AI ── sees the true world, builds the mission  │
        │   Enemy Commander AI ── sees only what the enemy knows       │
        │   Your HQ (S-2 / S-3) ── sees only what your side knows      │
        │                                                              │
        └──────────┬───────────────────────────────────▲───────────────┘
                   │ rw_import.txt                     │ #rwexport results
                   ▼                                   │
             ┌──────────── Arma 3 + RW_2 ──────────────┴─┐
             │      your group plays the mission         │
             └───────────────────────────────────────────┘
```

1. **Get the mission.** In the S-3 Shop you pick the team going out and report to the briefing officer. Time moves on, intel comes in, the AI plans the mission and you get a written order.
2. **Play it.** The app writes `rw_import.txt` into your Arma mission folder, or saves it anywhere to send to whoever hosts. RW_2 builds the mission from it.
3. **Bring the results back.** After the session an admin types `#rwexport` in Arma's chat, and you paste the text into After Action.
4. **Debrief and close.** The team answers its debrief and gets an after action report. The enemy reacts to what it learned, and the next mission is ready when you are.

Each side only knows what it should. The enemy commander never sees your side, and the order you read never shows the enemy's real positions. Finding out is the campaign.

---

## Features

### The campaign
- **Persistent world.** Theaters, named areas, enemy forces and sites, your teams, people and bases. Every change is recorded with who made it and why, and nothing is ever silently overwritten.
- **Two campaign profiles.** **MACV-SOG** (an S-3 Operation Order, taskings from the Ops Officer) and **SEAL Teams** (a Patrol Leader's Order, leads from the NILO), against **VC** or **NVA** aggressors.
- **Ten official maps** ship with the app: Oscar Eight, Tien Giang, U Minh Forest, November Seven and the six Mo Cay maps, which join edge to edge and can be fought over as one stretch of country. Any other terrain can be added from RW_2's Map Index export.
- **An objective to work toward** (optional). A campaign can run toward one enemy man or site: find him, fix him, finish him, each mission's result opening the next. You can also give it a plan of your own, in your own words.
- **Multi-day missions.** A team can remain overnight (RON). The next day carries on from where the last one ended: destroyed sites stay destroyed, wiped-out groups stay gone, the weather follows a forecast, and the enemy gets a night to react.
- **Several teams**, each with its own mission and taskings, kept at least 3 km apart.
- **Wreckage and aftermath.** What you destroy stays on the map as wrecks and burned ground that age over the following days, and missions can send you back to photograph it.
- **A campaign story.** The game master writes the background, named characters and a running account. Your unit keeps its own journal, written only from what it knows.

### The AI
- **Three roles with three views.** The Game Master sees everything, the Enemy Commander sees only the enemy's side, and your headquarters sees only yours. Tests check that each view stays apart.
- **Mission planning on the real map.** The planner reads roads, rivers, villages and open ground through map tools, picks from the RW_2 systems your enemy actually has, and places compositions off roads and water.
- **Orders in the briefing officer's voice**, built only from what your side knows.
- **Your rules, in plain words.** Write campaign rules on the Rules of Play screen. Where the app can check a rule itself, it does.
- **You stay in control.** The AI only proposes, and the app applies. Choose which kinds of decision apply on their own and which wait for your approval. Every call is logged with its cost, and a spending limit per cycle stops further calls.
- **Works without AI too.** With AI off, every part of the app can be done by hand.

### Mission building
- **Mission Builder** (Game Master only): see and edit every enemy placement, check the mission against RW_2's own rules before a file is written, and debrief by hand.
- **Composition library**: enemy camps, caches, truck parks, wrecks and civilian sites, previewed from above.
- **Module Registry**: every RW_2 system and setting, read straight from the mod, so the app always matches the version it was built against.
- **Single Mission Generator**: one mission and its order on one map, with no campaign behind it. It is the quickest way to try the app.

### Playing as a team
- **Player mode and Dev mode.** In Player mode you see only what a soldier of the unit would see. The Game Master screens unlock in Dev mode. Either mode can have its own password.
- **Team Room**: the S-3 Shop (orders), the S-2 Shop (intel and spot reports), the Unit Journal, Task Organization and the **Operations Map**, a map sheet with pinned notes, grease pencil and pin-and-string measuring.
- **Debrief questions** written as data, with the team's own results filled in.
- **Roster**: one list of teams and members, shared by all your campaigns, with team patches.
- **Hand a campaign over.** A campaign is one file. Save a copy, send it, import it on another PC.

### Player Access (optional)
- **Team boards on the web.** One free GitHub Pages site for every campaign you choose to show on it: orders, intel, the map and the journal on a phone. Anyone with the address can read it, with no sign-in. Nothing of the enemy's side is ever on it.
- **Spot reports, map marks and debriefs from the board**, through a small free Cloudflare inbox, taken into the campaign by the app. Sending needs a personal 12-character code; each player has one, for every campaign.
- **Discord**: headlines in your group's channel, a link to a new order, receipts for reports, `/board`, `/status`, `/spotrep` and `/me` slash commands, and invites sent as direct messages.
- **Runs while you're away.** The app publishes automatically, and a Windows scheduled task can collect and publish every hour while it is closed.
- **A setup wizard** at three levels (Basic, Standard, Full) and a Connections card that shows what is working.

---

## What you need

- **Windows 10 or 11.**
- **Arma 3** with **RW_2** and the mods it requires: CBA, ACE, the S.O.G. Prairie Fire CDLC (paid), Unsung and the QTVN factions, plus the terrains you want to play on.
- **An Anthropic API key**, if you want the AI. Usage is pay as you go on your own account, and the app shows what each cycle cost.
- **Node.js** (22 or newer), until there is an installer.

See the **[User Guide](docs/USER_GUIDE.md)** for setup.

---

## Privacy

Everything stays on your PC. Your AI key is encrypted with your Windows account and never written to a campaign, a log or `rw_import.txt`. Campaigns are plain files in `%APPDATA%\recondo-wars-backend-manager`. The app sends no analytics. The only outside services it talks to are the ones you set up: Anthropic for the AI, and GitHub, Cloudflare and Discord if you use Player Access.

A campaign goes on the team boards site only when you tick **Show on the site** for it. The site is public: anyone with its address can read what your players can, including the names on your roster's player pages.

---

## For developers

| Command | What it does |
|---|---|
| `npm run dev` | Start the app with hot reload (`Start RWBM.bat` does the same and installs dependencies first) |
| `npm test` | Run the test suite (Vitest) |
| `npm run typecheck` | Type-check the project |
| `npm run registry` | Rebuild the RW_2 registry after the mod changes |
| `npm run e2e` | Play a whole campaign end to end (see [docs/E2E_TESTS.md](docs/E2E_TESTS.md)) |

Every push runs the types, the tests and the build on GitHub (`.github/workflows/checks.yml`). The few tests that read RW_2's own files run only on a PC with the mod in a folder beside this one.

Electron, TypeScript and React. The design documents are in [docs/](docs/). Start with [ARCHITECTURE.md](docs/ARCHITECTURE.md) and [BACKEND_BRAIN_PROPOSAL.md](docs/BACKEND_BRAIN_PROPOSAL.md).

---

## Licence

The code and the campaign content (profiles, guidance, rules, compositions, logos) are free to use under the [MIT Licence](LICENSE).

It does not cover what belongs to others: the map sheets in `art/maps`, `src/renderer/assets/maps` and the terrain data in `resources/maps`, which come from the terrains' author, and the character portraits in `resources/portraits`, which show faces from RW_2's character addons. This project is not affiliated with Bohemia Interactive.
