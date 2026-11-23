# Aftermath and the team debrief — plan

Status: built (steps 1–4). Step 5, our own aircraft losses, is for later. Replaces the way destroyed sites are shown today (the planner picking a hand-made destroyed composition, `prompts.json` "A site keeps its look..."), and adds a proper debrief to After Action.

## 1. The idea in one paragraph

When something is destroyed in a mission, the next mission that comes near the place shows what is left of *that* thing: a truck becomes that truck's wreck on burned ground, a hut becomes its ruin, an ammunition point becomes craters. The app builds the objects itself from a wreck table (data), from what it knows stood there and from what the team reports in the debrief. The placement is loose ("everything blew up here"). The site then ages with game time, one day per stage: smouldering on the first day, cold on the second, old from the third. Wrecks stay for the rest of the campaign. Convoy losses are left beside the road, never on it.

## 2. What we know was destroyed

RW_2 does not list destroyed objects, and it spawns nothing for a destroyed site (an objective imported as `destroyed` spawns completed with no objects). Everything the ground shows afterwards is ours to place. Sources, in order of trust:

| Source | What it gives | What we infer |
|---|---|---|
| Destroy objective with a composition, `status: destroyed` | The objective is done; we hold the composition's object list | Every vehicle and structure in it is destroyed |
| Destroy objective on the mod's own site | Done; `targetClass` | The target, plus burned ground |
| Convoy | `vehiclesLost: n`, `"loss"` contacts with grids (newest 5, men and vehicles mixed) | The first n vehicle classes the convoy was built with, near the loss grids |
| Mounted QRF | `vehiclesSpawned`, `vehiclesLost` | As for the convoy, at the QRF zone or its loss grids |
| Logistics Route, truck or boat stage | `losses[]`: load, stage, stage type, grid (newest 10) | One wreck per loss at its grid. "Lost" also means immobilised or no driver: still left as a wreck (the enemy does not recover it, wrecks stay) |
| **Debrief: what did you destroy** (§6) | What the team says it destroyed, how many, where, how | Anything else: trucks shot up at a site whose objective was not completed, a strike called on a road, sampans |

The debrief form opens pre-filled with what the export already confirms, so the user only adds or corrects. Nothing is counted twice: a debrief line at the same place as an export-derived loss of the same kind replaces it rather than adding to it.

On a RON day (`nextDay`) there is no debrief yet, so day two gets the aftermath from the export alone (fresh stage); the debrief at close adds the rest for later missions.

## 3. Wreck sites in the world

A destroyed thing becomes a **wreck site**: a world entity of a new kind `wreck`, written through the change service like any other change (actor `app` for export-derived ones, `user` for debrief lines).

- `side` and `faction`: whose it was. `grid`, `map`, `area`, `theater` as usual. `status` `destroyed`.
- `from`: the entity it was, when there is one (the truck park, the convoy). That entity also goes to `destroyed` as today.
- `destroyedAt`: game time.
- `how`: `demolition`, `airStrike`, `artillery`, `smallArms`, `fire`, `unknown`.
- `remains`: what is there, as wreck-table keys with counts, e.g. `[{ "what": "fuelTruck", "count": 1 }, { "what": "cargoTruck", "count": 2 }]`.
- `layout`: `site` (scattered within a radius) or `roadside` (along a road).
- `radius`: from the composition that stood there, or a default.

Built (step 2): `world.ts` has the kind `wreck` and fields only for it (`kinds` on a field): `destroyedAt` (a new `time` type), `how`, `layout`, `composition`, `destroyedObjects` and `remains` (a new `list` type), `radius` and `from`. Records keep their values as JSON, so no storage schema step was needed. The mission service writes them when a day ends (debrief or RON), from `wreckSitesFrom` in `wreckSites.ts`: a destroyed objective once (later days of the mission report it destroyed again and are skipped), each vehicle system's losses one site per loss grid. The AI is never offered the kind and `checkProposal` refuses any change to a wreck site. Wreck sites are the truth and stay on the Game Master's side; what the players know of them is in §7.

**Wrecks stay.** No job may remove or restore one; `checkProposal` refuses it the same way it refuses bringing back something destroyed. The enemy may build something new nearby as a new entity.

## 4. The wreck table (data)

Built (step 1): `src/shared/compositions/wrecks.json`. Keys are kinds of thing, not classnames, so a debrief line ("a fuel truck") and an export line (`vn_o_wheeled_z157_fuel`) land on the same row. Each thing has its `live` classnames, the `wreck`s it may leave (one picked per thing by the seed), a structure's own ruin (`ruinOf`), its footprint (`size`), patches of burned ground (`burn`), `crater`, burned `trees`, and for some `ruinShare`, `merge` (ammunition boxes in one stack count once) or `onWater`. `stages` hold each stage's ground, embers, trees and grass and how long it lasts (`untilHours`: 24, 48, then for good); `craters` the strike and demolition craters and their decal; `roadside` how far off the road a wreck is set (12 m from the centre line, at least 5 m from the edge). `unknown` is what a thing the table does not know leaves: burned ground and a crater.

| Thing | Live | Leaves |
|---|---|---|
| fuelTruck | Z-157 fuel | `vn_wheeled_m54_fuel_wreck`, 3 burned patches, 3 trees |
| ammoTruck | Z-157 ammo | `vn_wheeled_z157_01_wreck`, 2 patches, crater |
| repairTruck | Z-157 repair | `vn_wheeled_m54_repair_wreck` |
| gunTruck | Z-157 MG 01/02 | `vn_wheeled_m54_mg_01/02_wreck` |
| cargoTruck | Z-157 01/02 | `vn_wheeled_z157_01_wreck`, `vn_wheeled_m54_01_wreck` |
| lightVehicle | (none yet) | `vn_wheeled_lr2a_01_wreck`, `vn_wheeled_lr2a_mg_wreck` |
| apc | BTR-40 | `vn_armor_btr50pk_01/02/03_wreck` |
| tank | T-54B | `vn_armor_ot54_wreck` |
| boat | every enemy boat | `land_vn_boat_07/08_wreck`, at the bank |
| bicycle | (none yet) | `Land_vn_bicycle_01_wreck` |
| gun | static guns, AA guns, mortar | burned ground, crater |
| hut | huts, hootch, slum houses | own ruin, else a hut ruin |
| structure | boathouse, wooden shelter, shed, market shelter, tower, platforms | own ruin, else the wooden shelter ruin |
| shelter | tarp shelters (SOG and Unsung) | a ruin one time in three, else burned ground |
| bunker | bunkers | crater |
| cache | ammunition boxes, Unsung caches | 2 patches, crater, 2 trees |

Wreck classnames are the author's list (SOG PF): the ones already in the library plus `vn_armor_btr50pk_01/03_wreck`, `vn_wheeled_m54_fuel_wreck`, `vn_wheeled_m54_repair_wreck`, `vn_wheeled_lr2a_01_wreck`, `vn_wheeled_lr2a_mg_wreck`, `land_vn_boat_07/08_wreck` and `Land_vn_bicycle_01_wreck`. Several are stand-ins that look close enough (US M54 hulks for NVA Z-157 trucks, BTR-50 hulks for BTR-40s): the planner and the players never see the classname, only the shape on the ground. Where a row lists several wrecks, each thing picks one from the site's seed, so two trucks at one site need not look the same.

- `ruinOf` gives a structure its own ruin where one exists. A thing in the row with no `ruinOf` entry takes one of the row's `wreck` list.
- Shelters are tarps on poles and mostly burn away: `ruinShare` 0.3 means about one in three leaves a ruin, the rest only burned ground.
- `onWater` (boats): the wreck is placed at the waterway's edge, half in the bank, instead of being pushed off a road.
- `lightVehicle` and `bicycle` have no live classes yet; they are there for the debrief ("we shot up a jeep", "a bicycle porter") and for later factions.
- `vn_air_ah1g_01_wreck` is kept for later: our own aircraft lost (the debrief's "any aircraft hit"), alongside the crash compositions. Not in this plan.

A test fails when a vehicle or structure classname in the faction assets, a system's classname settings or an intact composition has no row (the same idea as the role test for classname settings), so the table cannot fall behind. Classes with no row fall back to `unknown` (burned ground and a crater) in the meantime.

## 5. Building the objects

New pure module `src/shared/aftermath.ts`:

`aftermathObjects(site, gameTime, table, map) → [classname, [x, y, z], direction][]`

The result goes into the mission as a Generic Composition (`scenery`), with `clearRadius` from the layout as for any composition.

- **Same look every time.** The scatter is drawn from a random generator seeded by the wreck site's id, so the site looks the same in every mission. Only the stage changes what lies on the ground.
- **Stage** from game days since `destroyedAt`, one day each: `fresh` (the first day: a RON's next day, or a mission the day after) adds embers and smouldering trees; `cold` (the second day) swaps in burned ground and burned trees; `old` (from the third day on) thins the burned ground and adds a little grass. Wrecks, ruins and craters stay in every stage.
- **Part of a site destroyed.** When some of a standing site was destroyed (one truck of three at a truck park), the site keeps its composition with those objects left out, and their wrecks are placed where they stood, with burned ground and trees as usual. The composition itself is not swapped for anything. When the whole site is destroyed, only the wreck site is placed.
- **Site layout.** Each thing is placed loosely within the site's radius, wrecks spaced so they do not overlap. A burned patch goes under each wreck (more for `burn` above 1). Craters when the row says so or `how` is `airStrike` / `artillery`; for demolition only where the row asks for one. Burned trees go round the edge, `trees` per thing. A structure with a `ruinOf` entry becomes its own ruin; the composition's other objects (crates, fires, tarps) are left out.
- **Roadside layout** (convoy and route losses). Each wreck uses `offRoadSpot` with a short distance (10–15 m, in the table, not 40) on the side clear of water and buildings, turned roughly along the road with a little jitter, as if pushed off. Burned ground under it, no trees, no crater unless `how` says strike. Nothing lies inside the road's width, so later convoys and routes are never blocked. Convoy wrecks without their own grid are spaced along the route from the loss grids we have (the convoy's `vehicleSpacing`).
- Sites keep the rules every composition follows today: off roads, waterways and buildings (`siteClearOf`), and never moved once placed by hand.

## 6. The debrief

The debrief on After Action becomes a short structured interview, the kind a recon team or SEAL platoon gave the S-2 on return, followed by free notes. Questions are **data**, per profile, in `guidance/<profile>.json` under `debrief` (shared ones in a common file), each with an id, the question, an answer kind (`count`, `choice`, `grid`, `text`, `list`), whether it is optional, and where the answer goes. Almost all are optional: a quick debrief stays quick. Answers the game already knows are pre-filled from the export (the after action report's fields).

**Answers are the team's own account.** They may be wrong, and that is fine: they are what the unit believes. Only the destroyed list (below) also writes the truth, because it is how the user records what happened in the game.

### 6.1 Every debrief

1. **Insertion.** How did you go in, and where? Was the landing zone or insertion point quiet, watched or hot?
2. **Route.** Which way did you move? Terrain, vegetation, water crossings, obstacles. (A link to draw it on the Operations Map.)
3. **Enemy seen** (repeatable, SALUTE): size, activity, location, unit or uniform, time, equipment. Each becomes a spot report on the S-2 Shop.
4. **Trails, roads and waterways.** Width, surface, signs of use (fresh prints, bicycle or truck tracks), direction of travel, commo wire, rest stops.
5. **Installations found.** Bunkers, camps, caches, gun positions: grid, size, occupied or empty.
6. **What did you destroy?** (repeatable): what (from the wreck table's labels: truck, fuel truck, ammunition truck, tank, sampan, hut, bunker, cache, gun, other), how many, where (a grid; a player task's grid; or "along the road at"), how (demolition, air strike, artillery, small arms, fire). Never a pick-list of the mission's enemy placements: the player sees only their own tasks.
7. **What did you bring back?** Prisoners, documents, weapons, equipment.
8. **Enemy casualties.** Confirmed (body count) and probable.
9. **Our losses.** People (the present debrief's people statuses) and equipment lost or left behind, especially radios, codes, weapons.
10. **Detection.** Were you detected? When and how did you know? Trackers, dogs, signal shots?
11. **Contact.** How did it start, how strong was the enemy's reaction, how fast did it come?
12. **Civilians.** Who did you meet, how did they act, could they have reported you?
13. **Extraction.** Method and place, cold or hot, any aircraft hit.
14. **Support.** Air or artillery used, and how well it worked; radio contact and relay.
15. **Weather and light.** Moon, rain, visibility, and what difference they made.
16. **Assessment.** Did you do what you were sent to do? The team leader's own words.
17. **Recommendations.** Lessons, and whether the area is worth going back to.

### 6.2 MACV-SOG (recon team)

- **Landing zone report.** Is the LZ usable again: size, obstacles, approaches, LZ watchers?
- **Trail watcher system.** Signal shots, gongs, watchers on high ground: where?
- **Road watch.** Traffic counts: trucks or porters per hour, direction, loaded or empty, lights at night.
- **Wire.** Telephone lines found, traced, tapped: where they ran and which way.
- **Pursuit.** Were you followed? How many, for how long, did they break off?
- **Enemy units.** Regulars or local forces, uniforms, unit markings, new weapons.
- **Air.** Was the forward air controller or radio relay there when needed?

### 6.3 SEAL Teams (platoon or squad)

- **Insertion craft and water.** Boat or helicopter, insertion point, tide state, depth, mud.
- **Waterway traffic.** Sampans and junks seen: number, direction, cargo, at what hour.
- **Boats.** Sampans searched, captured or destroyed, and what they carried.
- **Structures.** Hootches and bunkers searched or destroyed; rice or supply caches destroyed (how much).
- **Detainees.** Taken, questioned on the spot, what they said; any names of local cadre.
- **Booby traps.** Found, tripped or disarmed: where and what kind.
- **Village.** Mood of the hamlet, warnings given, the scout's or informant's performance.
- **Summary card.** Confirmed killed, probable, captured, weapons, documents, structures destroyed, boats destroyed. (Most of it pre-filled from the questions above.)

### 6.4 Where the answers go

| Answer | Goes to |
|---|---|
| Whole debrief | The game master's evaluation (`evaluateResults`), the digest, the unit journal |
| Enemy seen, installations, trails, wire, traffic, LZ report | BLUFOR beliefs with grids, so they show on the S-2 Shop and the Operations Map; the BLUFOR TOC (`findOpportunities`) for follow-up leads |
| What did you destroy | Wreck sites (§3), and a BLUFOR belief "destroyed at grid" for the team's own picture |
| Brought back, casualties, losses | As today (people statuses), plus the after action report |
| Detection, contact, pursuit | Evaluation only (it tells the game master what the enemy now knows) |

None of this reaches the enemy commander. What the enemy learns still comes from the export (its own contacts and losses), through the game master.

## 7. Who sees what

- **Game Master** screens show wreck sites as the truth (Aggressor list, Theaters & Areas, Mission Builder's scenery).
- **Players** see only what their own debrief and reports say: a spot report "two trucks destroyed" and its note on the Operations Map. A convoy destroyed by something the team never knew of shows nothing on their side until a report or a mission brings them there.
- **The enemy commander** knows wrecks of its own losses (they are its own forces), within its usual view.
- **The mission planner** sees wreck sites as world entities, with their age and remains, and may place one as scenery or send the team to photograph it (a battle damage assessment; the photograph target is the main wreck's classname).

## 8. What changes elsewhere

- `prompts.json`: the "A site keeps its look..." passage loses the part about picking a destroyed composition. A destroyed site is now its wreck site, which the app builds; the planner only decides whether to put it in. The emptied-not-destroyed case (Generic Composition with the same composition) stays.
- `catalog.json`: the hand-made `destroyed` cards are no longer offered to the planner. They stay in the library for the Composition Library screen and for hand placement in the Mission Builder. `abandoned` ones (the casualty collection point, the abandoned camps) are still offered, since nothing builds those.
- `draftToMission`: an instruction naming a wreck site gets its objects from `aftermathObjects` instead of a composition file.
- `nextDay`: adds the day's fresh aftermath as scenery at each site the day destroyed.
- `checkProposal`: refuses removing or restoring a wreck site.
- After Action: the new debrief form; the guide step text if the button changes.

## 9. Build order

1. **Wreck table and builder.** `wrecks.json`, `aftermath.ts`, tests (same layout for the same seed, stages, nothing on a road, table covers every live class).
2. **Wreck sites from the export.** Built. The `wreck` entity kind and fields, wreck sites written when a day ends (destroyed objectives, convoy, mounted QRF, boat route, logistics route), and on a RON the next day's scenery for the mission's own wreck sites, laid out again each day so it ages.
3. **The planner uses them.** Built. Prompt change (new Wreckage passage), destroyed cards withdrawn from the planner and refused in a draft, wreck sites and partly destroyed sites shown to the planner, `draftToMission` building wreckage as a Generic Composition or a Photograph whose target is the main wreck, partly destroyed sites, and wreckage made on the spot for a destroyed entity with no wreck site.
4. **The debrief.** Built. Common questions in `guidance/debrief.json`, each profile's under `debrief` in `guidance/<profile>.json`; `debrief.ts` cleans the answers, makes the pre-fill (the team's own destroyed targets, what it turned in, the enemy it killed: never anything else of the results, a test checks), turns sightings, places and things destroyed into spot reports, and things destroyed into wreck sites (a wreck kept from the results is told how and given any the results missed; a thing at a site that still stands marks that many of its objects; anything else is a wreck site of its own). The answers are kept on the closed mission as question and answer (`Mission.debriefAnswers`) and given to the evaluation and digest whole, and to the journal less those marked `gameMasterOnly`. The form is panel 3 of After Action (`DebriefForm.tsx`). The Mission Builder's own debrief is unchanged: notes only.
5. **Our own losses (later).** Aircraft wrecks (`vn_air_ah1g_01_wreck`, the crash compositions) from the debrief's "any aircraft hit".

## 10. Decisions

- Each stage lasts one game day: fresh on day one, cold on day two, old from day three.
- The debrief questions in §6 are agreed as written.
- A partly destroyed site keeps its composition with the destroyed objects left out and their wrecks where they stood (§5).
- Wrecks stay for the rest of the campaign; the enemy does not salvage them.
- Wreck classnames as listed in §4, from the author.

Nothing is open. A part-destroyed site needs `draftToMission` to drop objects from a composition by index, and the wreck site to remember which ones (`remains` gains the composition id and object indexes); that is part of build step 2.
