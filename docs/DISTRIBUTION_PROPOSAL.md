# Distribution — the Backend App and RW_2 for other groups

Status: proposal, nothing built. Would become B24 in `BACKEND_BRAIN_PROPOSAL.md` once decided. Goes with `PLAYER_ACCESS_PROPOSAL.md`, whose setup it has to make easy for strangers.

## 1. The idea in one paragraph

Any Arma group can run a Recondo Wars campaign from a Getting Started guide, without help from us. RW_2 is on the Steam Workshop as now; the Backend App is a normal Windows installer on GitHub Releases that updates itself. On first start a setup wizard asks for the three things the app cannot run without (an AI key, the RW_2 version it is working with, and the maps) and checks each one. Every group runs its own copy with its own accounts: there is no server of ours, nothing for us to pay for, and no campaign of theirs ever reaches us.

```
Steam Workshop ── RW_2 (and the mods it needs) ──▶ the group's Arma
GitHub Releases ── RWBM Setup.exe, then updates ──▶ the Game Master's PC
                                                     │
                     first-run wizard: AI key ─ RW_2 version ─ maps ─ mission folder
                                                     │
                     optional: Player Access (their own GitHub, Cloudflare, Discord)
```

## 2. What must stay true

- **Each group is on its own.** Their AI key, their campaigns, their player codes and their accounts stay on their Game Master's PC and with their own providers. The app sends nothing to us: no analytics, no crash reports unless the user chooses to send one (§9).
- **Nothing in RW_2 changes for this.** The hard rule in `CLAUDE.md` holds: anything RW_2 lacks for distribution (a version number, §5) is asked of RW_2's author as a request, never written into the mod from here.
- **Only the Game Master installs the app.** Players need RW_2 and its mods in Arma, and a browser if the group uses Player Access.
- **A campaign survives updates.** A campaign file made by an older app opens in a newer one (the schema steps already move it forward). A file from a newer app is already refused by an older one (`campaignStore.ts`, `mapStore.ts`); the message should also say which version to install.

## 3. Who installs what

| Who | Installs | From |
|---|---|---|
| Game Master | The Backend App | GitHub Releases (Setup.exe) |
| Game Master, players, host | RW_2 and the mods it requires (§6) | Steam Workshop, plus the S.O.G. Prairie Fire CDLC |
| Mission host (may be the Game Master) | The same mods on the server; the mission folder | Steam / the group's server |
| Players, if Player Access is used | Nothing | A browser |

## 4. The installer and updates

- **Packaging.** Build a Windows installer with `electron-builder` (NSIS): Start menu entry, uninstaller, per-user install (no admin rights). Campaigns and the map library stay in `%APPDATA%\recondo-wars-backend-manager` and are kept when the app is uninstalled unless the user ticks "remove my campaigns".
- **Nothing else to install.** Node.js, `npm` and `Start RWBM.bat` are for development only. The installer carries Electron, `node:sqlite` and the bundled maps.
- **Updates.** `electron-updater` reading GitHub Releases (free). The app checks at start, shows what is new, and installs on the next restart, never in the middle of a session. The user can turn checking off. Before an update installs, the app copies every campaign file to a dated backup folder.
- **Windows SmartScreen.** An unsigned installer shows "Windows protected your PC". Choices, in order of cost:
  1. Ship unsigned, with a screenshot in the guide showing **More info → Run anyway**. Common for mods; the warning fades as more people install the same release.
  2. Microsoft's Trusted Signing (Azure Artifact Signing), about US$10 a month, needs an identity check.
  3. A traditional code-signing certificate, a few hundred US$ a year.
  Decided: 1 (§14). The audience is a small corner of the Arma community.
- **Windows only.** Arma 3's players are on Windows; macOS and Linux are not planned.

## 5. Matching the mod's version

The app's knowledge of RW_2 (the registry, the mission catalogue, the guidance per system) is built from the mod's source when the app is built. A group with a different RW_2 could get files the mod reads wrongly.

- **Every release states the RW_2 version it was built and tested against**, shown in About and in the release notes, and written into `registry.json` when `npm run registry` runs.
- **RW_2 needs a version number.** Today `mod.cpp` and `rw_core`'s `config.cpp` carry none. This is a request to RW_2's author (to go in `docs/` beside the other requests, like `RW2_SERVER_RUNNER_REQUEST.md`): a version in `mod.cpp`, and the same version written into the Map Index and mission exports, so the app can read it from a pasted export.
- **The app checks it** wherever it sees it: on a pasted export, on a Map Index import, and in the mission folder if RW_2's files are there. A different version is a warning with the two numbers, not a refusal; an older RW_2 than the app knows is a stronger warning, since the app may write settings it does not have.
- **Releasing together.** When RW_2 changes, the order is: RW_2 published on the Workshop → `npm run registry`, `npm test`, `npm run e2e -- --game simulated` → app released naming that version. The existing memory "RW_2 update workflow" becomes this release checklist (§10).
- Players never need RW_2's source; the app ships its registry.

## 6. The mods RW_2 requires

From `rw_core`'s `requiredAddons`: CBA, ACE, the S.O.G. Prairie Fire CDLC (paid DLC), Unsung, and the QTVN factions (NLF 65/68, PAVN 65/68, civilians). Plus the terrains of the official maps (§7).

- The Getting Started guide lists them with Workshop links, and the RW_2 Workshop page sets them as required items so Steam subscribes them together.
- The app does not check the user's mods; Arma does that on load. The guide says what the error looks like when one is missing.
- Unsung objects in compositions are already declared (`requires` in `catalog.json`); without Unsung those objects are left out. Since RW_2 itself requires Unsung, every group has it.

## 7. Maps

- **The official maps** (Oscar Eight, Tien Giang) ship with their Map Index (`resources/maps/`) and their map sheet images. The group needs those terrains in Arma; the guide links them.
- **Permission for the map sheets.** The 4096 px images are drawn from the terrains. Before a public release, ask the terrains' authors whether the app may carry them (and whether Player Access may publish them, `PLAYER_ACCESS_PROPOSAL.md` §12). Without permission, the app ships without images and draws the Map Index data (roads, water, buildings) on a plain sheet, as `MapView.tsx` can already do over the data.
- **Any other terrain** works through RW_2's own Map Index export, imported on Map Library. The guide shows how to make one. There is no map sheet image for those unless the user adds one (a later feature: import an image and mark its corners, as `mapImages.ts` records for the official ones).
- `maps.json` marks the official maps `verified`; others show as unverified until someone has played a campaign on them.

## 8. The first-run wizard

Shown the first time the app starts, and again from Settings. Each step says why it is needed, checks what was entered, and can be skipped where the app still works without it.

1. **Welcome.** What the app is, what it needs, what it costs (§9), and that nothing is sent to us.
2. **AI key.** Link to Anthropic's console, paste the key, and the app checks it and the chosen model with the existing connection test (which runs nothing billable). A cycle spending limit is set here with a suggested value. Skipping it leaves the app usable by hand (Mission Builder, Mission Exchange) with the AI jobs locked and saying why.
3. **RW_2.** Which RW_2 version the group plays (read from an export if they paste one, otherwise picked from a list), compared with the app's (§5).
4. **Maps.** The official maps are already loaded; the step says which terrains to have in Arma, and offers to import a Map Index for any other.
5. **Mission folder** (optional). Where `rw_import.txt` goes, or "I send the file to a host" (Save a copy).
6. **Done.** Offers the Single Mission generator as a first try, since it is the cheapest and quickest way to see the app work, then a campaign.

Player Access has its own wizard on its screen (`PLAYER_ACCESS_PROPOSAL.md` §10.5), opened only if the group wants it.

## 9. Costs for a group

| Thing | Cost |
|---|---|
| The app | Free |
| RW_2 and the free mods | Free |
| S.O.G. Prairie Fire CDLC | Paid, on Steam (already needed by RW_2) |
| AI | Pay as you go, on the group's own Anthropic account. Held by the cycle spending limit; shown per cycle and per job on the Dashboard and AI Decision History |
| Player Access | Free (GitHub Pages, Discord, Cloudflare Worker free plan) |

- **A real figure for AI cost** must be in the guide before release: measured from `npm run e2e` runs (cost per mission, per campaign cycle, per Single Mission) for each model the app offers. Open question until measured (§12).
- **Choice of model.** AI settings already let the user pick; the guide says what a cheaper model does worse (placement, the order's writing).
- **Crash reports.** None by default. On an error the app offers to save a report file (log lines with keys and campaign content removed) for the user to attach to a GitHub issue themselves.

## 10. Releasing a version

A checklist in `docs/RELEASING.md` (to write when this is built):

1. RW_2 version settled; `npm run registry`; `npm test`; `npm run typecheck`.
2. `npm run e2e -- --game simulated` for each profile; when RW_2's runner directives are built, `--game rw2` too.
3. Version bumped in `package.json`; release notes name the RW_2 version and any campaign file change.
4. `electron-builder` builds and publishes to GitHub Releases as a draft; installed on a clean Windows account to check first run; then published.

## 11. The Getting Started guide

The repository's README, with longer pages beside it in the repository as needed. It is the main support: problems are reported through GitHub Issues, and the app's error report (§9) says how to attach it to one. For a Game Master who has never seen the app:

1. What Recondo Wars is: RW_2 in Arma, the Backend App beside it, the AI as game master and enemy.
2. What you need: Arma 3, the S.O.G. CDLC, the mods (links), an Anthropic account, and what it costs.
3. Install the mods; install the app (with the SmartScreen screenshot).
4. The first-run wizard, step by step with screenshots.
5. Your first Single Mission: generate, put `rw_import.txt` in the mission folder, play, paste the export back.
6. Your first campaign: Campaign Setup, the S-3 Shop, After Action; Player mode and Dev mode, and the passwords for handing a campaign to someone else.
7. Hosting on a dedicated server.
8. Optional: Player Access.
9. When something goes wrong: the version warning, a missing mod, the AI key, where campaigns are kept and how to back one up.

The in-app guide (`guide.ts`, the "Next" bar) already covers the loop once a campaign exists; the Getting Started guide covers everything before it.

## 12. Open questions

- **Nothing in the repository that is someone else's**, checked before it goes public: the author's source documents are kept out already (a test checks names from them), but the composition files' originals and the map sheets need a look.
- **Map sheet permission** from the terrains' authors (§7). Who are they, and are the terrains public?
- **AI cost per mission and per cycle**, measured (§9).
- **RW_2 version number**: asked of the RW_2 agent (§5); the field name in the exports to be settled with it.

## 13. Build order

1. RW_2 version request written; the version written into `registry.json` and shown in About.
2. Installer with `electron-builder`; data folder kept on uninstall; tested on a clean Windows account.
3. Version checks on exports, Map Index and mission folder; the newer-file message names the version to install.
4. First-run wizard.
5. Updates through GitHub Releases, with campaign backups before each.
6. AI cost measured; Getting Started guide with screenshots; `RELEASING.md`.
7. Map sheet permission settled; plain-sheet drawing for maps without images.
8. First public release.

## 14. Decisions so far

- Each group runs its own copy with its own accounts; nothing is run or paid for by us. (2026-11-24)
- The code is public and free, under the MIT licence. Not sold. (2026-11-24)
- The content (profiles, guidance, rules, compositions, art) is under the same MIT licence as the code. Anything in the repository that is someone else's, such as the map sheets, is not covered and needs its owner's permission (§7, §12). (2026-11-24)
- The installer ships unsigned, with the SmartScreen step in the guide. (2026-11-24)
- Support is the GitHub README and instructions, with problems reported through GitHub Issues. (2026-11-24)
- RW_2 gets a version number, asked of the RW_2 agent (§5). (2026-11-24)
