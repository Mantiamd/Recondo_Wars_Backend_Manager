# Brief: let the AI build the rest of the RW_2 systems, choose compositions, and check map rules

You are working in the Recondo Wars Backend Manager (Electron + TypeScript + React). Before you change anything, read `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/MISSION_EXCHANGE_SPECIFICATION.md` and `docs/BACKEND_BRAIN_PROPOSAL.md`. Where the proposal disagrees with the older docs, the proposal wins.

## Hard rules

- **Never change anything in `..\RW_2`.** Read its source and `..\RW_2\examples` to learn the contract (`rw_import_test_all.txt` has an example of every system), and solve every gap in this app.
- The AI never writes to the campaign. It proposes; the app checks and applies.
- In a mission draft the model supplies **what, where and whose**. Classnames and settings come from the app: the campaign's faction assets (`src/shared/assets/`), and the author's settings in `src/shared/guidance/systems.json` via `authorSettings`. The model must never write classnames, object lists or settings. The one exception is in-world text for Kit Carson conversations (below).
- Keep rules and guidance as data (`rules.json`, `guidance/systems.json`, `missionCatalog.json`, `prompts.json`), not code.
- Keep the views apart. The enemy commander's request (`opforTurnRequest`) gets only the enemy's own records and `enemyKnowledge`. Nothing in Campaign or Team Room may show the enemy's side. The existing tests that check this must keep passing; extend them to cover anything new.
- Tests use recorded replies and never call the model. `npm test` and `npm run typecheck` must pass at the end of each part.
- Update `CLAUDE.md` for anything you add. If a player step changes, update `guideSteps` in `src/shared/guide.ts`.

## Background: how drafting works today

- `src/shared/missionCatalog.json` lists the 24 systems the AI may draft, each with a one-line placement rule. Only systems that work from a single grid are in it.
- `src/shared/aiDraft.ts`: `draftMissionRequest` builds the request (each system carries the author's guidance from `guidanceFor`), and `draftSchema` is the answer shape: system, name, grid, targetGrid, faction, tier, entityId, reason. `draftToMission` turns each answer into an instruction with `newInstruction` (`src/shared/mission.ts`), then applies `authorSettings` and targetGrid. Fields other than settings (`composition`, `sites`, `waypointGrids`, ...) go in `MissionInstruction.extra` as SQF array text.
- The map tools (`MAP_TOOLS`, `runMapTool`, over `MapLookups` / `src/main/mapTools.ts` / `src/shared/mapSearch.ts`) give the overview, look_at, flat_ground and route (foot / vehicle / boat).
- `src/shared/rules.ts` `ruleIssues` checks a mission against `rules.json` `enforce` blocks: forbidSystems, near (min / within), cover, maxCount, alone, onlyAfterDetected, apart. It knows nothing about the map. It measures each instruction's `grid`.
- `missionCatalog.json` `carriedState` lists the settings carried from one day's results to the next day of a multi-day mission (`nextDay` in `mission.ts`).

## Part 1: make six more systems draftable

Add each to the catalog with its placement rule. Extend the answer schema only as far as each system needs, and build the instruction in `draftToMission`. Each system must pass the mission check (`checkMission`) and the author's rules.

The author's guidance and rules for all six are already in `guidance/systems.json` and `rules.json`. Read them; they say when and how each is used.

1. **POO Site (`poo`)**: grid plus a required `targetGrid`, like Mobile Mortar. Add a check that the target is within the gun's range; find the range in the mod's source. Placement: near American bases and outposts.
2. **Static Defense (`staticDefense`)**: no `grid`. It takes a `sites` list of `[grid, direction, gunClassname]`.
   - The model gives site grids and directions; the gun classname comes from the faction's assets. Add a role in `assets/roles.json` if one is missing; don't invent classnames.
   - Author's rules: guns in pairs within 200 m of each other, 100 m to 3 km from objectives, one or two per 1 km square near the objectives.
   - `ruleIssues` measures `grid`, so make it measure each site of a Static Defense instead. The rule `static-defense-placement` must then actually fire.
3. **POW (`pow`)**: grid plus a `prisoners` list. A prisoner is a classname or `[["class", ...], ["name", ...]]`.
   - Prisoners come from the campaign: people the world records as captured, or a character entity. Otherwise use a default aircrew classname from data, never one the model makes up.
   - Check the mod's `state` field and whether it belongs in `carriedState` (prisoners already freed stay freed).
   - The mod needs a Home Base for extraction; flag it in the mission check when there is none.
4. **Kit Carson (`kitCarson`)**: grid plus `conversation`, `items`, `loadout`, `composition`.
   - The model may write the conversation (questions, replies, tips). This is the one place it writes in-world text.
   - A tip must point only at an instruction or grid that is in the same mission, which `draftToMission` checks.
   - Loadout and items come from data.
   - Author's rules: never within 300 m of an objective (`kit-carson-apart`); good early in SEAL campaigns.
5. **Boat Route (`boatRoute`)**: grid plus `waypointGrids` (in order), `haltWaypoints`, `startGrid` / `endGrid` (a grid or `"edge"`).
   - Waypoints must come from the `route` tool in boat mode, and the app checks they lie on water and connect.
   - "edge" is allowed only when the waterway really reaches the map edge.
6. **Logistics Route (`logisticsRoute`)**: grid (the anchor) plus `stages`: boat / truck / mule legs, and stash / drop / carry steps, some with compositions.
   - It is the most complex. Read the example and the mod's source closely.
   - Author's notes: no boats without waterways that reach the edge, no vehicles without roads that reach the edge; stops pause at objectives near roads; where objectives are away from roads, mules walk to them.
   - Stash compositions come from Part 2. Until then, use the mod's defaults or leave the stage out.

For each system: add tests with a recorded reply showing the instruction it builds, what is dropped as invalid, and the rule checks. Add the right `playerTasks` wording to the catalog for any that the players are sent to do (POW, POO). Check `afterAction.ts` for result fields the team would itself know.

## Part 2: a composition library the AI chooses from

The user will supply compositions. **Ask the user what form they come in** (for example Eden exports, or files written by a tool in RW_2) before you build the import. Then:

- **Store them as data.** Each composition has:
  - an id and a name
  - the systems it fits (camp, destroy, hvt, pow, poo, brightlight, sr71, photograph, generic, kitCarson, logisticsRoute stash, ...)
  - optionally the profile and faction it suits
  - a short description of what it is ("NVA bivouac with cook fire and hammocks", "VC weapons cache under a hooch")
  - tags such as `hasAmmo` (so Eldest Son can be offered), `vehicles` or `artillery`
  - the footprint radius
  - the object list in RW_2's form (`[classname, [x, y, z], direction]`, with `true` as a fourth value marking the target)
  - for systems with a target (`destroy` `targetClass`, `poo`), which object is the target

  Decide whether the library is app-wide (like the map library) or per campaign. App-wide, copied into a campaign when used, is probably right, so a campaign file stays self-contained. Give it a screen under Game Master.
- **The AI chooses by id.** In the draft request, each system lists the compositions that fit it in this campaign: id, name, description, tags, footprint. The answer gains a nullable `compositionId`. `draftToMission` puts that composition's object list into `extra.composition` and sets `targetClass` from it. The model never writes or edits an object list. An unknown or unsuitable id is dropped and listed, like any other invalid choice. With no composition chosen, the mod's default is used, as today.
- **Use the footprint when placing.** Pass the chosen composition's footprint to `flat_ground` (its `minRadius`) and check it when the draft comes back.
- **The world jobs see compositions too.** `advanceWorld` and `setupCampaign` should be able to say which composition a new site is, so a site keeps its look from mission to mission. Store the composition id on the entity, and have the draft reuse it when that entity appears in a mission.
- **Never show compositions to the players.** They are the enemy's side.

## Part 3: rules that need the map

These author's rules are only given to the AI as text today, because `ruleIssues` has no map. Make the app check them: add `enforce` kinds and give the mission check a map (through `MapTools` in the main process, and a stand-in in tests):

- Civilian Activity and Civilian Traffic within 300 m of a village (`civilians-at-villages`). Use the map index's villages, or buildings, if villages are missing.
- Foot Patrol on or within 50 m of a road, trail or path, and not on a road a Convoy in the same mission uses (`foot-patrols-on-trails`).
- Convoy, and Logistics Route vehicle legs, only where roads reach the map edge; boat legs only where waterways do (`convoy-edge-to-edge`).
- Waterway Ambush, Waterway Ambience and Boat Route only on a map with waterways (`waterways-only`).

Run the same checks in `draftToMission`, so a draft that breaks them is flagged in its notes. Breaking an author's rule stays a warning, never a bar.

## Part 4: insertion time of day

The author's rules say:

- MACV-SOG teams insert at dawn or just before dark and remain overnight; missions last 3 to 5 days.
- SEAL teams insert in darkness, hit just before first light, and extract within 24 hours.

Today the draft cannot choose the time of day: the mission's time comes from the campaign clock (`Mission.time`, `withWeather`). Let the draft propose an insertion time on the mission's day. The app checks it, sets `Mission.time`, and moves the campaign clock correctly (`laterOf`, multiple teams). Put the profile's usual windows in data, in `guidance/<profile>.json`, not code.

## Part 5 (ask first): Eldest Son and Psychological Warfare

These are settings sections (`eldestSon`, `psychWarfare`). The app deliberately writes no settings section except `weather` (see `CLAUDE.md`). **Ask the user before changing that.** If they agree:

- Let the draft switch Eldest Son on for a mission whose objective holds ammunition (a composition tagged `hasAmmo`) when the game master chooses not to have it destroyed.
- Let it switch Psychological Warfare on alongside other objectives in SEAL campaigns.
- The author's notes say a completed Eldest Son or calling cards lower the enemy's morale. Make sure the results evaluation is told when either happened, so the world reflects it.

## Order of work

Do one part at a time, with its tests, and stop for the user between parts. Part 1 can be split by system, starting with POO and Static Defense. Ask the user before Part 2's import format and before Part 5.
