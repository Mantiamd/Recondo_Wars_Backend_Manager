# Recondo Wars Backend Manager

Desktop app (Electron + TypeScript + React) that runs a persistent campaign alongside the RW_2 Arma 3 mod. Design docs are in `docs/`; read `docs/ARCHITECTURE.md` and `docs/MISSION_EXCHANGE_SPECIFICATION.md` before changing exchange or campaign code. `docs/BACKEND_BRAIN_PROPOSAL.md` is the current plan for the AI campaign engine and its build phases; where it disagrees with the older docs, it wins (its section 12 lists what it replaces).

## Hard rule: never change RW_2

The mod lives in `..\RW_2`. This project **reads** it (source files, examples) to learn the exchange contract, and must never write, commit, or otherwise change anything there. Gaps in what RW_2 reports are solved in this app.

## Rules that hold everywhere

The detail and the reasons are in `.claude/rules/` (below); these hold whatever file you are in.

- **Three views, kept apart.** The game master sees the truth; the players' side and the enemy commander each see only what their side knows. Nothing in Campaign or Team Room, on a board, in an order, in the journal or in Discord may show the enemy's side: no enemy entity, belief, placement, result row, guidance, concept or director's note. The enemy commander is never given the players' side or the game master's words. Tests check each; keep them true. The one exception is The Other Side (`src/shared/otherSide.ts`): the page of an ended campaign that the game master has released, in the app's Player mode and in a file of its own on the site (`campaigns/<key>-other-side.json`), nowhere else.
- **Players get a task, lead or report as its 1 km square**, never its exact grid (`src/shared/squares.ts`).
- **Every change to the world goes through the change service** (`applyChange` / `applyCorrection`, `WorldStore`). Events are only added; a correction is a new event.
- **The AI proposes, the app applies.** The model never writes to a campaign, a file or the game, and supplies what, where and whose, never classnames or settings.
- **Three kinds of file are written outside the app's data folder, and no others**: `rw_import.txt`, files the user saves from a dialog, and the mission's PBO in the folder the user chose for it (the Desktop until changed; Pack the Mission, the user, 1 January 2027). Never inside `RW_2`.
- **Secrets stay in the main process**: the AI key, tokens, webhooks, passwords. Player codes are never kept. Steam UIDs, Discord accounts and private notes never reach a campaign's AI view, a board or a log.
- **Campaign files are the users' own.** Add a step to `MIGRATIONS` (`campaignStore.ts`) for every schema change and never edit one that has shipped.
- **Rules, ideas, guidance, prompts, forms and questions are data** (JSON under `src/shared/`), not code. When the user states a campaign rule in plain words, add it to `rules.json`.
- **Never run `--scheduled` from a test or by hand**: it collects and publishes the user's real campaigns. Tests use recorded replies and never call the model or a live service.
- When a step of the loop, a screen or a button changes, update `guideSteps` (`src/shared/guide.ts`), and keep these files true.

## The rest of the instructions

Each file in `.claude/rules/` loads by itself when a file it covers is opened with the Read, Edit or Write tool. **It does not load for a change made from a shell or for a new file: read the one that fits first.**

| File | Read it before touching |
|---|---|
| `world-and-missions.md` | the world, missions, results and the exchange files, packing the PBO, days and RON, several teams, callsigns and who goes |
| `ai-jobs.md` | any AI job, prompt, schema, rule or idea; the story; the spending limit; who decides what |
| `drafting.md` | the mission planner, where things are placed, compositions, map searches |
| `leads-and-recipes.md` | leads, taskings, mission types, recipes and judges, patrols, call-outs, strikes, snatch, road watch, Eldest Son |
| `campaign-direction.md` | the campaign plan, the objective and its chain, enemy goals, follow-ons and FRAGOs, the agent entry |
| `field-records.md` | home bases, sensors, remains and the fallen, recon photos |
| `aftermath-and-debrief.md` | wreckage, the debrief, landings and feints, habits, the after action report |
| `cast.md` | character faces, the cast, file photos |
| `screens.md` | any screen; Home; the guide; `runThrough.ts`; passwords; single missions; the Operations Map; grid squares |
| `boards.md` | the players' web page, publishing, the inbox Worker, Discord, Connections |
| `roster.md` | the roster, player pages, The Wall |
| `registry-and-assets.md` | RW_2's registry, faction assets |
| `maps.md` | official and joined maps, the Map Index |
| `tests.md` | tests, the checks on GitHub, end-to-end runs in Arma |

## Layout

- `src/main/` — Electron main process. Owns all campaign data and file access. The renderer only gets views through IPC.
- `src/preload/` — the typed `window.rwbm` bridge.
- `src/renderer/` — React UI (low-fidelity until visual design is set).
- `src/main/ai/` — AI connection: encrypted API key store (`safeStorage`), app-wide AI settings, and the `AiProvider` interface (Anthropic via `@anthropic-ai/sdk`). The key never leaves the main process and is never written to a campaign or log.
- `src/main/storage/` — campaign storage: one SQLite file per campaign (`node:sqlite`) in `%APPDATA%\recondo-wars-backend-manager\campaigns`. Also the map library (`mapStore.ts`): one SQLite file per terrain in the `maps` folder beside it, shared by every campaign on that terrain.
- `src/shared/` — pure code used by both sides and by tests: the SQF codec (`sqf/`), RW_2 exchange documents (`rw2/`), campaign profiles as JSON (`profiles/`: MACV-SOG, SEAL Teams, each naming its briefing officer), briefing guidance as JSON (`guidance/`: intel sources, mission types, limits and the author's narrative rules for the NILO / Ops Officer; keep these rules as data, not code), and the briefing checks shared by main and the browser preview (`briefing.ts`, `briefingService.ts`).
- `art/logos/` — original logo artwork (already transparent). `src/renderer/assets/logos/` holds the resized versions the app uses (512 px full logo and text-free emblem crop for each BLUFOR and Aggressor profile); `src/renderer/logos.ts` maps a profile's `emblem` to them, and `Matchup.tsx` shows BLUFOR vs Aggressor. Logos are shown as images, never as backgrounds behind content.

## Commands

- `npm run dev` — start the app with hot reload (`Start RWBM.bat` does the same and installs dependencies first).
- `npm test`, `npm run typecheck`. GitHub runs both and the build on every push (`.github/workflows/checks.yml`).
- `npm run registry` — rebuild `registry.json` from `..\RW_2` after the mod changes.

Finished or replaced documents are in `docs/archive/`; do not follow them.
