# Recondo Wars Backend Manager

Desktop app (Electron + TypeScript + React) that runs a persistent campaign alongside the RW_2 Arma 3 mod. Design docs are in `docs/`; read `docs/ARCHITECTURE.md` and `docs/MISSION_EXCHANGE_SPECIFICATION.md` before changing exchange or campaign code. `docs/BACKEND_BRAIN_PROPOSAL.md` is the current plan for the AI campaign engine and its build phases; where it disagrees with the older docs, it wins (its section 12 lists what it replaces).

## Hard rule: never change RW_2

The mod lives in `..\RW_2`. This project **reads** it (source files, examples) to learn the exchange contract, and must never write, commit, or otherwise change anything there. Gaps in what RW_2 reports are solved in this app.

## Layout

- `src/main/` — Electron main process. Owns all campaign data and file access. The renderer only gets views through IPC.
- `src/preload/` — the typed `window.rwbm` bridge.
- `src/renderer/` — React UI (low-fidelity until visual design is set).
- `src/main/ai/` — AI connection: encrypted API key store (`safeStorage`), app-wide AI settings, and the `AiProvider` interface (Anthropic via `@anthropic-ai/sdk`). The key never leaves the main process and is never written to a campaign or log.
- `src/main/storage/` — campaign storage: one SQLite file per campaign (`node:sqlite`) in `%APPDATA%\recondo-wars-backend-manager\campaigns`. Also the map library (`mapStore.ts`): one SQLite file per terrain in the `maps` folder beside it, shared by every campaign on that terrain.
- `src/shared/rw2/mapIndex.ts` — reads RW_2's Map Index export (roads, water, buildings, fields, flat areas). It keeps every entry whole, so new fields and sections from the mod are stored without a schema change. `src/main/mapLibrary.ts` imports a file; `MapLibrary.tsx` is the screen.
- `src/shared/` — pure code used by both sides and by tests: the SQF codec (`sqf/`), RW_2 exchange documents (`rw2/`), campaign profiles as JSON (`profiles/`: MACV-SOG, SEAL Teams, each naming its briefing officer), briefing guidance as JSON (`guidance/`: intel sources, mission types, limits and the author's narrative rules for the NILO / Ops Officer; keep these rules as data, not code), and the briefing checks shared by main and the browser preview (`briefing.ts`, `briefingService.ts`).
- `art/logos/` — original logo artwork (already transparent). `src/renderer/assets/logos/` holds the resized versions the app uses (512 px full logo and text-free emblem crop for each BLUFOR and Aggressor profile); `src/renderer/logos.ts` maps a profile's `emblem` to them, and `Matchup.tsx` shows BLUFOR vs Aggressor. Logos are shown as images, never as backgrounds behind content.
- `src/shared/rw2/registry.json` — the registry: every RW_2 instruction type and settings section with each setting's type, default, allowed values and the mod's own label and help text. It is generated, never edited by hand: `registrySource.ts` reads the mod's source (read-only), `npm run registry` rebuilds the file, and `npm test` fails while the mod and the file differ. `contract.ts` takes its lists from it; `Registry.tsx` is the Module Registry screen.
- `src/shared/assets/` — faction assets: `roles.json` groups the mod's ~100 classname settings into roles (riflemen, trucks, mortars, ...) and lists the ones that do not depend on the faction; one JSON file per faction (`vc.json`, `nva.json`; "draft" until the user confirms it) holds the classnames per role, the faction's force tiers and the systems it never uses. Keep this as data. A test fails when the mod gains a classname setting that has no role. `campaign.ts` there is a campaign's own copy of its enemy's assets (variant chosen, systems switched off, classnames), stored in the campaign file's `faction_assets` table; `AssetEditor.tsx` edits it, as the Enemy assets step of the Campaign Creation Wizard and as the Enemy Assets screen.
- `src/shared/mapSearch.ts` — pure map searches over one terrain: flat sites near a point, nearest feature, shortest route along roads, trails or water, and area summaries (per 1 km square for AI prompts). `src/main/mapTools.ts` (`MapTools`) loads a terrain from the library and answers these; the campaign engine's map tools should call it rather than read map files. `MapView.tsx` draws the data over the map sheet and is where the user names places (stored in the map's file, kept across imports).
- Official maps: Oscar Eight (`rtbf_oscar_eight`) and Tien Giang (`rtbf_tien_giang`), listed in `src/shared/maps.json`. `resources/maps/<worldname>.txt` holds each map's RW_2 Map Index; the app loads these into the map library at start (`seedBundledMaps`) and never overwrites a map the user imported from their own file. `art/maps/` holds the original 8552 px map sheets (about 95 MB each); `src/renderer/assets/maps/` holds the 4096 px copies the app shows, mapped by `src/renderer/mapImages.ts`, which also records where the terrain's edges sit inside each sheet image.
- `tests/` — Vitest. `rw2Examples.test.ts` parses every file in `..\RW_2\examples` read-only; set `RW2_PATH` to point elsewhere.

## Commands

- `npm run dev` — start the app with hot reload (`Start RWBM.bat` does the same and installs dependencies first).
- `npm test`, `npm run typecheck`.
- `npm run registry` — rebuild `registry.json` from `..\RW_2` after the mod changes.
