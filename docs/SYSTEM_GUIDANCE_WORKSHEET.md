# RW_2 Systems: Guidance Worksheet

Generated 2026-11-21 from `registry.json`, `missionCatalog.json` and `rules.json`. Fill in what you want; leave a field blank to say nothing about it. Plain words are fine — when it is done it will be turned into a data file that the game master and the enemy commander are given.

**How each field is used**

- *What it stands for*, *When to use it*, *When not to use it*, *Game master notes*, *SOG / SEAL only*: given to the game master (mission planning and moving the world on).
- *What the enemy commander knows about it*: the only part the enemy commander is given. Write it as the enemy's own knowledge. For a player objective, that is what the enemy knows of its value and how it might be attacked, guarded or hidden — never anything about a particular mission or team.
- *Hard rules*: become rules in `rules.json`; the ones the app can check itself are enforced in the mission check.

Radio and Smarter AA are left out: the app never uses them.

## Contents

1. [Placed by the AI today](#1-placed-by-the-ai-today) (25)
2. [Other objectives](#2-other-objectives) (3) — the AI may draft these since 2026-11-22
3. [Other enemy and world systems](#3-other-enemy-and-world-systems) (5) — the AI may draft these since 2026-11-22
4. [Core, QOL and ambience](#4-core-qol-and-ambience) (15) — mostly not AI decisions

## 1. Placed by the AI today

### Ambient Sound — `ambientSound`

*Category: Ambience · Module: `RW_Core_AmbientSound` · AI may draft it now: **yes***

**What the mod says it does**

> Plays one 3D wildlife sound when the trigger side enters the area. The sound is placed near the unit that set it off. Monkey calls play when that option is on. Zones can also be created from rw_import.txt with ambientSound instructions.

**Already in the app**

- Placement given to the planner: Where the sound should come from.

**What it stands for in the world** (the real thing it represents)
- Just ambient sound

**When to use it**
- Use in low traffic areas with it triggered by OPFOR AI and only triggers once. This is to simulate the monkey's being spooked by OPFOR walking around. Don't over use it. 

**When not to use it**
- Near villages

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- Use as ambience, dont over use it or use it in all missions. Maybe 1/3 of the missions should have it. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- nothing

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** 
- 

---

### Area Patrol — `areaPatrol`

*Category: Systems · Module: `RW_Core_AreaPatrol` · AI may draft it now: **yes***

**What the mod says it does**

> Spawns a patrol at this module's position when the trigger side comes near, and reports in the export whether it detected the enemy, how many it lost and killed, and the grids of its latest contacts. Patrols can also be created from rw_import.txt with areaPatrol instructions.

**Already in the app**

- Placement given to the planner: The centre of the area the patrol wanders. Any ground.
- Rule `patrols-near-objectives` (Game master, all campaigns): Place every patrol within 1000 metres of an objective in the mission. A patrol exists to guard or screen something; do not scatter patrols across empty ground far from anything the team is going to.

**What it stands for in the world** (the real thing it represents)
- Soldier patrols that are off road,trail,path

**When to use it**
- sporadically within 1km of opfor objectives, assets, and presence

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- within 1km of opfor objectives, assets, and presence. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- enemy commander should use it to up security in high value areas and/or when blufor teams are likely or known to be in the area. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Use parameter Trigger

---

### Booby Trap Area — `boobyTrapArea`

*Category: Systems · Module: `RW_Core_BoobyTrapArea` · AI may draft it now: **yes***

**What the mod says it does**

> An area where booby traps can be placed. When a player of the trigger side comes within the trigger radius, a number of traps between the minimum and maximum is scattered inside the circle. A spot in water, on a steep slope, within 5 m of a building or within 2 m of another trap is skipped. The mines are east mines, so players set them off and east units can walk through them. A detonated or disarmed trap stays gone. Reports in the export how many were placed, detonated and disarmed. Areas can also be created from rw_import.txt with boobyTrapArea instructions.

**Already in the app**

- Placement given to the planner: The centre of the trapped area: a trail junction, a village edge, the approach to a site.
- Rule `sog-no-booby-traps` (Game master, MACV-SOG): Do not use booby traps in a MACV-SOG campaign.

**What it stands for in the world** (the real thing it represents)
- Booty traps, mines, etc. 

**When to use it**
- In areas the opfor commander believes blufor teams might use for travel towards one of it's objectives/assets. 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- Used for terrain denial, around a valuable asset

**MACV-SOG only**
- Don't use in SOG campaigns

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Don't use in SOG campaigns

---

### Brightlight — `brightlight`

*Category: Objectives · Module: `RW_Core_Brightlight` · AI may draft it now: **yes** · **Player objective***

**What the mod says it does**

> Objective. Spawns an aircraft crash site at this module. For jets an empty ejector seat falls under a parachute 100 to 300 meters away and the pilot lies 50 to 100 meters from where it lands; for the C-1A, which has no ejection seats, an empty parachute falls the same way; a helicopter pilot lies 50 to 100 meters from the wreck. The pilot has no headgear, facewear, backpack or weapons and one purple smoke, which he throws 45 minutes after he spawns if still free. He never fights and crawls away from enemy AI that come near. The wreck burns with the vanilla fire and smoke modules, and the fire hurts the wreck and anyone standing in it. Sentries and a patrol may guard the wreck and an outer patrol walks 200 to 400 meters out. Smell hints are off unless turned on. Players handcuff the pilot with ACE and bring him alive to a Home Base. The objective is skipped when the mission has no Home Base. Reports in the export whether the pilot was rescued or killed, by whom and when, and the defenders' detections, losses and kills. A pilot rescued or killed in an earlier cycle does not return. Objectives can also be created from rw_import.txt with brightlight instructions.

**Already in the app**

- Placement given to the planner: Any ground. An objective: a downed aircraft and its crew to recover.
- How the brief puts it to the players: "Find and recover the downed aircrew"

**What it stands for in the world** (the real thing it represents)
- Brightlight was the term used for when a blufor team would be called up to act quickly to rescue a downed aviator or MIA soldier behind enemy lines. 

**When to use it**
- Should be used as a solo objective to an accepted mission. 

**When not to use it**
- Not as a secondary mission or mixed in with other tasks. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- placement deep in forests or jungle. Pair with Area Patrols 1km out and tracker modules. 

**What the enemy commander knows about it** (its value to the enemy, how the Americans might go after it, how it is guarded or hidden)
- The enemy commander knows the Americans will come after it with the intention to save the pilot. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Don't combine with other objectives. 

---

### Camp — `camp`

*Category: Objectives · Module: `RW_Core_Camp` · AI may draft it now: **yes***

**What the mod says it does**

> Spawns a small enemy camp at this module with sentries sitting around the fire. They stand up and fight when they spot the enemy or come under fire or lose one of their own. It can also hide bad civis who draw a pistol at close range, and a hit on one of them stands the sentries up. Players nearing it may smell the smoke first. Reports in the export whether it spawned and was alerted and the sentries' detections, losses and kills. Camps can also be created from rw_import.txt with camp instructions.

**Already in the app**

- Placement given to the planner: Flat ground, away from open view. Use flat_ground to find a site with at least a 15 m radius.

**What it stands for in the world** (the real thing it represents)
- a small camp intended for the units there to rest, eat, and sleep short term. 

**When to use it**
- randomly with 2km of objectives

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- only 1-2 in each missions

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- enemy commander knows his soldiers need a place to sleep, not much value other than far out security measure around objectives. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Only use in SEAL , never in SOG. within 2km of an objective.Within 300m-2km of objectives or assets. Never within 100m of objectives. Use parameter Trigger. 

---

### Civilian Activity — `civilianActivity`

*Category: Systems · Module: `RW_Core_CivilianActivity` · AI may draft it now: **yes***

**What the mod says it does**

> Populates one village with civilians. Place it in the village. Residents sleep inside the homes within the radius and go to work at sunrise as field workers or fishermen or wanderers and go home again at night. A light shows in a house at night while a resident is home. They walk unless combat is within 300 m. Fishermen work the shore within 500 m and boats and cages are placed along it. Wanderers only walk to a village they can reach on foot. They only exist while the trigger side is near. Carts and stalls are placed in each field. Players can ask a resident about the area with an ACE interaction. What he says comes from the live mission: open objectives and OPFOR soldiers nearby with a vague direction and distance. Reports the civilians killed by side and what residents told players in the export. Villages can also be created from rw_import.txt with civilianActivity instructions.

**Already in the app**

- Placement given to the planner: The centre of a village. Brings the village to life with civilians.

**What it stands for in the world** (the real thing it represents)
- Simulates civilians moving about their normal everyday lives. 

**When to use it**
- In and around villages. 

**When not to use it**
- Away from villages and buildings. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- Nothing

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Never in SOG. Within 300m of villages. Use parameter Trigger

---

### Civilian Traffic — `civilianTraffic`

*Category: Ambience · Module: `RW_Core_CivilianTraffic` · AI may draft it now: **yes***

**What the mod says it does**

> Spawns single civilian vehicles on the roads. Random keeps them driving inside the area while the trigger side is near. Route sends each one along a planned road route from a start to an end one way or back again. A vehicle that is shot or taken is left where it is. Reports spawns losses and who killed the drivers in the export. Traffic can also be created from rw_import.txt with civilianTraffic instructions.

**Already in the app**

- Placement given to the planner: On a road or track. Civilian vehicles and bicycles travel from there.

**What it stands for in the world** (the real thing it represents)
- Simulating civilian vehicle traffic in areas with roads and trails. 

**When to use it**
- When there are roads and trails around villages. 

**When not to use it**
- When there are no roads or trails in the area. When there are roads and trails but no villages in the area. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- Only around roads, trails, and villages around. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- nothing 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Never in SOG, within 300m of villages. Use parameter Trigger

---

### Convoy — `convoy`

*Category: Objectives · Module: `RW_Core_Convoy` · AI may draft it now: **yes***

**What the mod says it does**

> Spawns a convoy that drives a planned road route from its start through an optional point of interest to its end, where it is deleted. Day or night holds the next spawn until the light matches, and a convoy already on the road finishes its route. Reports arrivals, losses, enemy kills and the grids of its latest contacts in the export. Convoys can also be created from rw_import.txt with convoy instructions.

**Already in the app**

- Placement given to the planner: On a road or track. The convoy starts there and drives the road network.

**What it stands for in the world** (the real thing it represents)
- Simulates the enemy transporting logistics in and out of the area. 

**When to use it**
- When enemy is transporting supplies and there are main roads on the map. The main roads need to come in from a map end and exit another end of the map. 

**When not to use it**
- When there are no main roads. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- avoid using when the START and END locations can't be put at the edges of the map. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- a way to transport it's supplies through their AO and to the main war effort. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Never when roads don't connect to edges of the map. Use parameter Timer with no delay. 

---

### Destroy — `destroy`

*Category: Objectives · Module: `RW_Core_Destroy` · AI may draft it now: **yes** · **Player objective***

**What the mod says it does**

> Objective. Spawns a site at this module with a target object players must destroy, guarded by sentries and patrols. It can also hide bad civis who draw a pistol at close range. Players nearing it may smell it first. With Booby traps on it also lays a ring of traps just outside the cleared ground and counts how many detonate or are disarmed. Reports in the export whether it was destroyed, by whom and when, and the defenders' detections, losses and kills. A site destroyed in an earlier cycle spawns already destroyed without defenders. Objectives can also be created from rw_import.txt with destroy instructions.

**Already in the app**

- Placement given to the planner: Flat ground. An objective for the players to destroy: an ammunition cache by default.
- How the brief puts it to the players: "Find and destroy the target"

**What it stands for in the world** (the real thing it represents)
- And objective that blufor side would want to destroy. 

**When to use it**
- As an objective for blufor. Use for weapon caches (SEAL), bivouacs (SOG), parked logistics trucks, artillery assets, ammo supply points. 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- pair with area patrols and foot patrols. Select appropriate compositions that would make sense for the SOG/SEAL modes mission sets. match the destroyable asset to a major asset within the composition that it would make sense the blufor would want to destroy. 

**What the enemy commander knows about it** (its value to the enemy, how the Americans might go after it, how it is guarded or hidden)
- it's a valuable asset. 

**MACV-SOG only**
- SOG missions it should be used for NVA bivouac sites, parked logistics trucks, artillery assets. 

**SEAL Teams only**
- SEAL missions it should be used for weapon caches, boat launch sites. 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Use parameter Trigger

---

### Destroy Comms — `destroyComms`

*Category: Objectives · Module: `RW_Core_DestroyComms` · AI may draft it now: **yes** · **Player objective***

**What the mod says it does**

> Objective. Spawns a comms site at this module with a radio tower or radio players must destroy, guarded by sentries and patrols. Once it is destroyed every Reinforcements zone whose trigger radius reaches within the comms radius stops spotting and sends no more waves. Groups already hunting keep hunting. With Booby traps on it also lays a ring of traps just outside the cleared ground and counts how many detonate or are disarmed. Reports in the export whether it was destroyed, by whom and when, which zones it silenced, and the defenders' detections, losses and kills. A site destroyed in an earlier cycle spawns already destroyed and still silences its zones. Objectives can also be created from rw_import.txt with destroyComms instructions.

**Already in the app**

- Placement given to the planner: Flat ground, ideally high. An objective: a radio site to destroy.
- How the brief puts it to the players: "Find and destroy the enemy radio site"

**What it stands for in the world** (the real thing it represents)
- A communications tower used to communicate with surrounding opfor elements. 

**When to use it**
- 

**When not to use it**
- in SOG and SEAL modes. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (its value to the enemy, how the Americans might go after it, how it is guarded or hidden)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Never use in SOG and SEAL missions. This is more for later era additions. 

---

### Foot Patrol — `footPatrol`

*Category: Systems · Module: `RW_Core_FootPatrol` · AI may draft it now: **yes***

**What the mod says it does**

> Spawns a patrol that walks the trail nearest to this module, either out and back or around a loop, and reports in the export whether it detected the enemy, how many it lost and killed, and the grids of its latest contacts. Patrols can also be created from rw_import.txt with footPatrol instructions.

**Already in the app**

- Placement given to the planner: On or within 50 m of a trail or track. It walks out and back along the trail from there.
- Rule `patrols-near-objectives` (Game master, all campaigns): Place every patrol within 1000 metres of an objective in the mission. A patrol exists to guard or screen something; do not scatter patrols across empty ground far from anything the team is going to.

**What it stands for in the world** (the real thing it represents)
- Trails and paths that have operational value such as around objectives and opfor assets. 

**When to use it**
- When trails or roads are present around objectives and opfor assets. 

**When not to use it**
- when no roads or trails are in the area. Not on same roads with convoy module (convoy will run them over)

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- near roads, paths, etc. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- used to secure trails and roads around objectives and assets. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Only when roads, trails, paths. Use parameter Trigger

---

### Generic Objective — `generic`

*Category: Objectives · Module: `RW_Core_GenericObjective` · AI may draft it now: **yes** · **Player objective***

**What the mod says it does**

> Objective. Spawns a site at this module guarded by sentries and patrols, with nothing to complete. Players nearing it may smell it first. With Booby traps on it also lays a ring of traps just outside the cleared ground and counts how many detonate or are disarmed. Reports in the export the defenders' detections, losses and kills, and the backend decides what they mean. An empty composition spawns only the defenders. Objectives can also be created from rw_import.txt with generic instructions.

**Already in the app**

- Placement given to the planner: Flat ground. A general objective site with defenders.
- How the brief puts it to the players: "Reach the objective and carry out the task there"

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- When wanting to use a composition but doesnt directly apply to an objective or that type of objective doesnt exist. 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (its value to the enemy, how the Americans might go after it, how it is guarded or hidden)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Use parameter Trigger

---

### HVT — `hvt`

*Category: Objectives · Module: `RW_Core_HVT` · AI may draft it now: **yes** · **Player objective***

**What the mod says it does**

> Objective. Spawns a site at this module holding a High Value Target guarded by sentries and patrols, plus optional decoy sites without the HVT. One defender can walk between the buildings. It can also hide bad civis at the real site and at every decoy. Players nearing any site may smell it first. With Booby traps on the real site and every decoy also lay a ring of traps just outside the cleared ground and the detonations and disarms count on this objective. A punji toe-popper or tripwire classname inside the composition is planted only on a dry hole and counts the same way. Players restrain the HVT with ACE and bring it alive and handcuffed to a Home Base. The objective is skipped when the mission has no Home Base. Reports in the export whether it was captured or killed, by whom and when, and the defenders' detections, losses and kills. An HVT captured or killed in an earlier cycle does not return. Objectives can also be created from rw_import.txt with hvt instructions.

**Already in the app**

- Placement given to the planner: Flat ground or a village. An objective: a person to capture or kill. The mission must already hold a Home Base for extraction.
- How the brief puts it to the players: "Capture or kill the named individual"

**What it stands for in the world** (the real thing it represents)
- High Value Target. Leaders, commanders, important figures. 

**When to use it**
- As a main objective

**When not to use it**
- As a secondary objective

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- pair with area and foot patrols, reinforcement module, qrf convoy module. 

**What the enemy commander knows about it** (its value to the enemy, how the Americans might go after it, how it is guarded or hidden)
- Americans might go after it, value to the enemy. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never in SOG.U se parameter Trigger

---

### Land Animals — `landAnimals`

*Category: Ambience · Module: `RW_Core_LandAnimals` · AI may draft it now: **yes***

**What the mod says it does**

> Places chickens and goats on farmland and packs of dogs in jungle while a player is near. One module covers the whole map and a second one is ignored. Seagulls and water buffalo stay on Waterway Ambience. Nothing is written to the export. Can also be created from rw_import.txt with a landAnimals instruction.

**Already in the app**

- Placement given to the planner: Any grid on the map. Animals follow the players wherever they are.

**What it stands for in the world** (the real thing it represents)
- Just ambient animals 

**When to use it**
- Mostly in SEAL mode, anywhere. 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- nothing

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Use parameter Trigger.

---

### Mobile Mortar Crews — `mobileMortar`

*Category: Objectives · Module: `RW_Core_MobileMortar` · AI may draft it now: **yes***

**What the mod says it does**

> Objective. Spawns a three-man crew at mission start that walks between firing positions around this module, sets up a mortar, fires a salvo at a target grid, packs the mortar and moves again. Under fire or when they see an enemy close they leave the mortar and fight, then resume after the resume time if at least two crewmen are alive. The objective is complete when the whole crew is dead. It does not spawn sentries or patrols. Reports rounds fired, salvos, the last firing grid, and the crew detections, losses and kills. A crew eliminated in an earlier cycle is not spawned again. Objectives can also be created from rw_import.txt with mobileMortar instructions.

**Already in the app**

- Placement given to the planner: Flat ground within mortar range of its target. Needs targetGrid: what it shells.

**What it stands for in the world** (the real thing it represents)
- A mortar team that fires and then relocates. 

**When to use it**
- When near blufor outposts, bases, etc. 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- pair with 1 area patrol in area. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- asset it is using to create disruption on blufor side. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never in SOG. Use parameter Spawn no delay

---

### Mounted QRF — `mountedQrf`

*Category: Systems · Module: `RW_Core_MountedQRF` · AI may draft it now: **yes***

**What the mod says it does**

> A mounted QRF zone centred on this module. When a unit of the vehicle side inside the radius knows about the trigger side a column spawns on a road and drives toward the spotted group. Passengers get out near that group and assault on foot while the crews stay in the vehicles. The zone triggers once. A failed chance roll disarms it too. Reports whether it triggered and the vehicles sent and lost and the detections and losses and kills. Mounted QRF zones can also be created from rw_import.txt with mountedQrf instructions.

**Already in the app**

- Placement given to the planner: The centre of a zone that roads or tracks reach. Vehicles respond when the players are found inside it.

**What it stands for in the world** (the real thing it represents)
- Quick Reaction Force that is in vehicle form. 

**When to use it**
- when roads are close to the area. 

**When not to use it**
- when no roads are in the area. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- used sparingly near main objectives. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- 

---

### Near Ambush — `nearAmbush`

*Category: Systems · Module: `RW_Core_NearAmbush` · AI may draft it now: **yes***

**What the mod says it does**

> An ambush site. When a player of the trigger side on foot comes near, a prone line of ambushers appears ahead of him, either across his path or alongside it, and holds fire until the players walk into it or fire near it. It signals with a whistle by day or a trip flare at night, then opens fire. If the players leave first it despawns and waits again. Reports in the export whether it sprang, how, and its losses, kills and contacts. Sites can also be created from rw_import.txt with nearAmbush instructions.

**Already in the app**

- Placement given to the planner: On a trail the players are likely to walk.

**What it stands for in the world** (the real thing it represents)
- opfor sets ambush for blufor side. 

**When to use it**
- when the opfor commander believes blufor teams are in the area and probably looking for a HVT or POW. 

**When not to use it**
- When no knowledge of blufor team in area. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- Use in high vegetation area. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- used for when they are confident blufor team will be in a specific area. 

**MACV-SOG only**
- 

**SEAL Teams only**
- Good at a bait: a cache or logistics stash placed as a Generic Composition on the approach to the real objective, with a Booby Trap Area on the paths into it and the Near Ambush covering it. (Added 2026-11-22 from the author's note in conversation.)

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never in SOG

---

### Photograph — `photograph`

*Category: Objectives · Module: `RW_Core_Photograph` · AI may draft it now: **yes** · **Player objective***

**What the mod says it does**

> Objective. Spawns a site at this module with a target object players must photograph with the SOG Prairie Fire camera, guarded by sentries and patrols. Players nearing it may smell it first. The first good photo gives that player a film roll; handing the roll in at an Intel Turn-In completes the objective, whoever carries it there. Reports in the export who took the photo and when, who turned it in and when, and the defenders' detections, losses and kills. A site completed in an earlier cycle spawns without defenders. Objectives can also be created from rw_import.txt with photograph instructions.

**Already in the app**

- Placement given to the planner: Flat ground. An objective for the players to photograph.
- How the brief puts it to the players: "Find and photograph the target"

**What it stands for in the world** (the real thing it represents)
- blufor team using a camera to take photographs of OPFOR assets. 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (its value to the enemy, how the Americans might go after it, how it is guarded or hidden)
- nothing other than his assets are there. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- ~~never in SEAL.~~ Allowed in SEAL since 2026-11-22. Use parameter Trigger

---

### Reinforcements — `reinforcements`

*Category: Systems · Module: `RW_Core_Reinforcements` · AI may draft it now: **yes***

**What the mod says it does**

> A reinforcements zone centred on this module. When a unit of the reinforcement side inside the radius knows about the trigger side a hunting party spawns behind them: a main group that may have a dog and two flank pairs. They follow the footprints of that group and later waves spawn when the hunters spot the trigger side. A group that loses the trail is deleted where it stands. The zone triggers once. Reports in the export whether it triggered and the wave reached and the detections and losses and kills. Reinforcements can also be created from rw_import.txt with reinforcements instructions.

**Already in the app**

- Placement given to the planner: The centre of a zone. Reinforcements respond when the players are found inside it.
- Rule `sog-reinforcements-at-objectives` (Game master, MACV-SOG): Put a reinforcements zone over every objective area, within 500 metres of each objective, so the enemy responds if the blufor team is detected there.

**What it stands for in the world** (the real thing it represents)
- OPFOR quick reaction to blufor team detected. 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- Pair with objectives and tracker modules. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- its their quick reaction force 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- 

---

### Soil Sample — `soilSample`

*Category: Objectives · Module: `RW_Core_SoilSample` · AI may draft it now: **yes** · **Player objective***

**What the mod says it does**

> Objective. An area around this module where players carrying an empty tin can collect soil through the ACE self-interaction menu. Each sample uses up one empty can and gives a full can; handing in enough full cans at an Intel Turn-In completes the objective whoever carries them there. Spawns no site or defenders. Smell hints are off unless turned on. Reports in the export the samples collected and turned in and who completed it and when. A site completed in an earlier cycle cannot be sampled again. Objectives can also be created from rw_import.txt with soilSample instructions.

**Already in the app**

- Placement given to the planner: Any ground. An objective: a soil sample to collect.
- How the brief puts it to the players: "Collect a soil sample"

**What it stands for in the world** (the real thing it represents)
- CIA would often task SOG with collecting samples of dirt and road to better choose ordinance to drop in the area to have the most effect on targets and destroying roads and trails being uses for logistics. 

**When to use it**
- SOG missions where roads and trails are in the area. 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (its value to the enemy, how the Americans might go after it, how it is guarded or hidden)
- nothing

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never SEAL

---

### SR71 Blackbox Recovery — `sr71`

*Category: Objectives · Module: `RW_Core_SR71Recovery` · AI may draft it now: **yes** · **Player objective***

**What the mod says it does**

> Objective. Spawns a crashed SR-71 at this module with its MADAR blackbox thrown 25 to 50 meters from the wreck in a random direction. Sentries and patrols may guard it. Players nearing it may smell it first. Handing the blackbox in at an Intel Turn-In completes the objective whoever carries it there. Reports in the export whether the blackbox was found and who turned it in and when, and the defenders' detections, losses and kills. A site recovered in an earlier cycle spawns the wreck alone. Objectives can also be created from rw_import.txt with sr71 instructions.

**Already in the app**

- Placement given to the planner: Any ground. An objective: a crash site with a black box to recover.
- How the brief puts it to the players: "Find the crash site and recover the black box"

**What it stands for in the world** (the real thing it represents)
- SR-71 crashed and the flight box recorder needs recovered. 

**When to use it**
- rarely

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- pair with area patrols, reinforcement modules, Mounted QRF. 

**What the enemy commander knows about it** (its value to the enemy, how the Americans might go after it, how it is guarded or hidden)
- A blufor plane has been shot down. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Use parameter Trigger

---

### Tracker — `tracker`

*Category: Systems · Module: `RW_Core_Tracker` · AI may draft it now: **yes***

**What the mod says it does**

> A tracker zone centred on this module. When the trigger side enters it a small group of trackers spawns and follows the footprints of the nearest group on foot. Groups moving faster than a walk leave footprints. When the trail runs out the trackers push on and search and give up if they find nothing. A dog may come with them. Reports in the export how many groups spawned and gave up and the detections and losses and kills. Tracker zones can also be created from rw_import.txt with tracker instructions.

**Already in the app**

- Placement given to the planner: The centre of a zone the players will cross. Trackers pick up their trail there.
- Rule `sog-trackers-after-detection` (Game master, MACV-SOG): Use trackers only once the enemy has located a blufor team in an earlier mission. Trackers need a trail to follow and a reason to follow it; until the enemy knows a team has been in its area, leave trackers out.

**What it stands for in the world** (the real thing it represents)
- NVA tracker teams were used to hunt SOG Recon Teams. 

**When to use it**
- When blufor is believed to be in the area or have been spotted previously in area. 

**When not to use it**
- OPFOR has no knowledge of blufor in area or doesnt expect them to be operation in the area. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- Reinforcement module. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- His tool to hunt and kill blufor teams. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never SEAL

---

### Waterway Ambush — `waterwayAmbush`

*Category: Systems · Module: `RW_Core_WaterwayAmbush` · AI may draft it now: **yes***

**What the mod says it does**

> An ambush on a river. Place the module in the water. At mission start the channel is measured and a crouched line is planned on one bank, facing the water. When a boat or a wading player of the trigger side comes near, the line appears and holds fire until they are abreast of it or someone fires near it. It signals with a whistle by day or an illumination flare at night. A B40 gunner fires at the lead boat and the rest open fire. A boat is never stopped by script, so it can still escape. If the players leave first the line despawns and waits again. Reports in the export whether it sprang, how, and its losses, kills and contacts. Sites can also be created from rw_import.txt with waterwayAmbush instructions.

**Already in the app**

- Placement given to the planner: On a river or canal the players are likely to travel by boat.

**What it stands for in the world** (the real thing it represents)
- OPFOR has an ambush set intended to ambush blufor boat patrols. 

**When to use it**
- when terrain has waterways. when opfor commander believes blufor has been using specific waterways a lot. 

**When not to use it**
- no waterways on terrain. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- his forces are set to ambush blufor boats. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never SOG

---

### Wiretap — `wiretap`

*Category: Objectives · Module: `RW_Core_Wiretap` · AI may draft it now: **yes** · **Player objective***

**What the mod says it does**

> Objective. Lays a line of telephone poles along the road or trail nearest this module, optionally guarded by sentries and patrols around the middle pole. Players climb any pole to place a wiretap and come back after the retrieval delay to retrieve it for an intel item to hand in at an Intel Turn-In. Retrieving completes the objective. One tap per line per mission. Reports in the export the pole grids, who tapped and retrieved the line and when, and the defenders' detections, losses and kills. A line retrieved in an earlier cycle spawns without defenders and cannot be tapped again. Objectives can also be created from rw_import.txt with wiretap instructions.

**Already in the app**

- Placement given to the planner: Beside a road or trail. An objective: a telephone line for the players to tap.
- How the brief puts it to the players: "Find the enemy telephone line and tap it"

**What it stands for in the world** (the real thing it represents)
- SOG Recon Teams would tap these lines to record NVA messages. 

**When to use it**
- When NVA bivouacs are in the area. Roads or trails in area. 

**When not to use it**
- No heavy NVA presence in area. No roads or trails in the area. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- pair with foot patrols. 

**What the enemy commander knows about it** (its value to the enemy, how the Americans might go after it, how it is guarded or hidden)
- he uses telephone lines to communicate with his front line assets. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never SEAL

---

### Static Defense — `staticDefense`

*Category: Systems · Module: `RW_Core_StaticDefense` · AI may draft it now: **yes** (since 2026-11-22: the planner gives one grid per gun and the app writes the `sites` list)*

**What the mod says it does**

> Spawns crewed static weapons at the listed grids. Crews never leave their guns and are not frozen by dynamic simulation so AA can engage aircraft at range. Reports in the export each gun's state (pending, manned, silenced, destroyed or skipped) and the crews' detections, losses and kills. Static defenses can also be created from rw_import.txt with staticDefense instructions.

**What it stands for in the world** (the real thing it represents)
- Anti-aircraft guns. That is the point of the system: low-level AA that defends the area against American aircraft.

**When to use it**
- Use nearly every mission. 1-2 guns every grid square within 2 km of objectives. No more than 12 guns in one rw_import.txt.

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- Pair with another within 200m of each other. Use often.
- Which gun: the app picks it, never the AI. Each pair of guns (two within 200 m of each other) is light or heavy by the odds below, one roll for the pair, then each gun is one at random from that list (the faction's Light / Heavy anti-aircraft guns on Enemy Assets). VC and NVA use the same lists and odds.
  - Light: uns_ZPU2_NVA, vn_o_nva_static_dshkm_high_02, vn_o_nva_static_zgu1_01, vn_o_nva_static_zpu4
  - Heavy: uns_S60_NVA, uns_Type74_NVA, uns_ZU23_NVA

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- Used to deter american airpower. 

**MACV-SOG only**
- Change parameter Spawn mode to timer with no delay
- Light gun 50% of the time, heavy gun 50%.

**SEAL Teams only**
- Change parameter. Spawn Mode to Detected.
- Safety radius 200 m (the mod's default, kept on purpose): a gun with any BLUFOR unit within 200 m when the guns appear is not spawned for the rest of the mission. RW_2 counts aircraft overhead too.
- Light gun 90% of the time, heavy gun 10%.

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- use anywhere between 100m - 2km of objectives.
- no more than 12 guns in a mission.
- guns set to appear on detection (Spawn Mode Detected): at least 300m from every objective, so none appears out of thin air in front of the players.

---

## 2. Other objectives

### Boat Route — `boatRoute`

*Category: Objectives · Module: `RW_Core_BoatRoute` · AI may draft it now: **yes** (since 2026-11-22)*

**What the mod says it does**

> Spawns a column of boats that follows an exact route of waypoints along the water from its start through optional pauses to its end, where it is deleted. Boats steer straight between waypoints, so the waypoints must follow the river. Gunners return fire and the column speeds on along its route once shot at. Reports arrivals, losses, stuck columns, enemy kills and the grids of its latest contacts in the export. Boat routes can also be created from rw_import.txt with boatRoute instructions.

**What it stands for in the world** (the real thing it represents)
- opfor boat patrols use to secure waterways. 
**When to use it**
- 

**When not to use it**
- no waterways on terrain. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- avoid over use. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- Used when enemy commander believes blufor is using specific waterways often. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never sog, only on terrains with waterways. Use parameter Trigger

---

### POO Site — `poo`

*Category: Objectives · Module: `RW_Core_POOSite` · AI may draft it now: **yes** (since 2026-11-22)*

**What the mod says it does**

> Objective. Spawns a crewed artillery piece or mortar at this module that fires at a target grid, guarded by sentries and patrols. Players track the gun down and destroy it; killing the crew silences it but does not complete the objective. Reports in the export whether it was destroyed, by whom and when, the rounds fired, the surviving crew, and the defenders' detections, losses and kills. A gun destroyed in an earlier cycle spawns already destroyed without crew or defenders. Objectives can also be created from rw_import.txt with poo instructions.

**What it stands for in the world** (the real thing it represents)
- Mortar tube point of origin. 

**When to use it**
- Near blufor bases and outposts. 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- pair with area patrols. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- is being used to attack blufor bases and outposts. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never sog. 

---

### POW — `pow`

*Category: Objectives · Module: `RW_Core_POW` · AI may draft it now: **yes** (since 2026-11-22)**Player objective***

**What the mod says it does**

> Objective. Spawns a site at this module holding one or more restrained prisoners guarded by sentries and patrols, plus optional decoy sites without prisoners. One defender can walk between the buildings. It can also hide bad civis at the real site and at every decoy. Players nearing any site may smell it first. With Booby traps on the real site and every decoy also lay a ring of traps just outside the cleared ground and the detonations and disarms count on this objective. A punji toe-popper or tripwire classname inside the composition is planted only on a dry hole and counts the same way. Players bring the prisoners alive and still handcuffed to a Home Base. The rescue completes once every surviving prisoner is there and fails if all of them die. The objective is skipped when the mission has no Home Base. Reports in the export each prisoner's state, who extracted or killed them, and the defenders' detections, losses and kills. Prisoners extracted or killed in an earlier cycle do not return. Objectives can also be created from rw_import.txt with pow instructions.

**Already in the app**

- How the brief puts it to the players: "Find and recover the prisoners"

**What it stands for in the world** (the real thing it represents)
- Prisoner of War. 

**When to use it**
- As a main objective. 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- pair with reinforcements module, area patrols, foot patrols

**What the enemy commander knows about it** (its value to the enemy, how the Americans might go after it, how it is guarded or hidden)
- he has captured and holding an american pilot or soldier. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never SOG. Use parameter Trigger

---

## 3. Other enemy and world systems

### Bad Civi — `badCivi`

*Category: Systems · Module: `RW_Core_BadCivi` · AI may draft it now: no*

**What the mod says it does**

> Sync the men who should look unarmed until the trigger side walks up to them. Each one is moved onto the unit side and may draw a pistol when that side comes close. A failed chance is tried again the next time the side leaves and comes back. Men can also be named from rw_import.txt with badCivi instructions. POW, HVT, Destroy and Camp can spawn their own.

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- Never use, intended for manual user placement. 

---

### Intel Turn-In — `intelTurnIn`

*Category: Systems · Module: `RW_Core_IntelTurnIn` · AI may draft it now: no*

**What the mod says it does**

> A place to turn in intel. Sync objects such as a table or an officer to this module; with none synced it spawns the object classname here. Players use the ACE interaction Turn in intel on it to hand over every intel item and magazine they carry. Intel is any class listed in the Intel items of a module that spawns enemy AI. Reports in the export each turn-in with the player and group and the items. Turn-in points can also be created from rw_import.txt with intelTurnIn instructions.

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for manual user placement. 

---

### Kit Carson — `kitCarson`

*Category: Systems · Module: `RW_Core_KitCarson` · AI may draft it now: **yes** (since 2026-11-22)*

**What the mod says it does**

> Informant. Sync one AI unit or leave none synced to spawn the classname here. He is disarmed and switched to civilian and he stays where he is put. The conversation lists what he can tell. Each line is one ACE choice with its own reply and optional payment and class limit and it can require other lines to have been bought first so a payment unlocks a later tip. Items lists each payment classname and the noun he uses when he asks for it. Each line can be bought once per mission session by anyone on the server. A tip records the objective id and grid in the export. The reply is what players read so put the spoken grid in the reply. An optional composition is spawned around him. Informants can also be created from rw_import.txt with kitCarson instructions.

**What it stands for in the world** (the real thing it represents)
- Kit Carson was a program where US recruited local and former VC/NVA as assets. 

**When to use it**
- To drive the narrative of obtaining intel through local sources. Good for begining phases of SEAL mode. 

**When not to use it**
- When blufor already has a lot of intel to work off of. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- pair with area patrols. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- nothing

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never SOG, never within 300m of objectives.Use parameter Trigger

---

### Logistics Route — `logisticsRoute`

*Category: Systems · Module: `RW_Core_LogisticsRoute` · AI may draft it now: **yes** (since 2026-11-22)*

**What the mod says it does**

> Runs a supply route all night. Loads enter at a map edge and change hands through ordered stages of boats and trucks and disguised mules and stashes to a drop point and leave at another map edge. Units exist only while players are near. Each handoff at a drop adds a delivery to the nearest Destroy or Camp. Reports loads sent and delivered and lost and the stage of each loss plus kills and captures and questioning in the export. Logistics routes can also be created from rw_import.txt with logisticsRoute instructions.

**What it stands for in the world** (the real thing it represents)
- A complexed logistics route where the enemy uses it to for bringing in supplies from one region and pushing them out to another. 

**When to use it**
- When terrain has roads and/waterways that touch edge of map/terrain. 

**When not to use it**
- When no roads or waterways give acces to edges of the map. 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- If no waterways, dont use boat options. If no roads touching edge of map, dont use vehicles. Have stops pause at objectives near roads or if objectives not near roads have mules walk to those locations. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- His main way of pushing supplies through his AO. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- 

---


### Covert Disguise — `covertDisguise`

*Category: Systems · Module: `RW_Core_CovertDisguise` · AI may draft it now: no*

**What the mod says it does**

> Place one per mission. A player wearing one of the listed headgear counts as a civilian and enemy AI ignore him. Taking it off drops the disguise. Firing or being recognised up close drops it and the headgear must be put on again after the cooldown. Disguised players still spawn enemy sites but ambushes and detection skip them. If rw_import.txt has a covertDisguise settings section it replaces all of these values.

**What it stands for in the world** (the real thing it represents)
- no

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

## 4. Core, QOL and ambience

### AI Crew — `aiCrew`

*Category: QOL · Module: `RW_Core_AICrew` · AI may draft it now: no*

**What the mod says it does**

> Sync the boats whose drivers may request AI gunners from the ACE self-interaction menu. A floating boat can request crew. The engine must be off unless that check is turned off. Crew fill armed turrets only, including door guns, and they cannot be damaged. Cargo seats stay open. The crew is moved onto the machine that owns the boat so the guns aim and fire. Gunners who leave the boat and walk too far are deleted. Boats can also be named from rw_import.txt with aiCrew instructions.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- no

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

### Area Arsenal — `areaArsenal`

*Category: Core · Module: `RW_Core_AreaArsenal` · AI may draft it now: no*

**What the mod says it does**

> Players inside the area get an ACE self-action that opens the arsenal on the synced object. Sync exactly one ammo box. Its cargo is used, or its virtual arsenal when one was added. An empty classname list allows every player. Arsenals can also be created from rw_import.txt with areaArsenal instructions, which name the box with referenceObject.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- no

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

### Disable ACE Rations — `disableRations`

*Category: Core · Module: `RW_Core_DisableRations` · AI may draft it now: no*

**What the mod says it does**

> Players inside the area do not get hungry or thirsty. This is in addition to the Player Options class exemption, which applies everywhere. Areas can also be created from rw_import.txt with disableRations instructions.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- no

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

### Home Base — `homeBase`

*Category: Core · Module: `RW_Core_HomeBase` · AI may draft it now: no*

**What the mod says it does**

> A base centred on this module. A handcuffed HVT or prisoner inside the turn-in radius is extracted. A radio call inside the exclusion radius still drains the battery and does not send a patrol or hunters, and nobody leaves footprints there for trackers. Sync an object so players can turn intel in there with ACE. Bases can also be created from rw_import.txt with homeBase instructions, which name that object with referenceObject.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- no

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

### JIP — `jip`

*Category: Core · Module: `RW_Core_JIP` · AI may draft it now: no*

**What the mod says it does**

> Players inside the area can teleport to their group leader. A leader goes to a random living member. For the grace window after each connect they can do it from anywhere. The server checks the request before anyone is moved. Areas can also be created from rw_import.txt with jip instructions.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- no

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

### ACE Spectator — `spectator`

*Category: Core · Module: `RW_Core_Spectator` · AI may draft it now: no*

**What the mod says it does**

> Sync exactly one object. Players use it to enter ACE spectator with the camera and vision limits set here. Esc leaves and the previous spectator filters are restored. This is not the camera used when a player dies. Terminals can also be created from rw_import.txt with spectator instructions, which name the object with object.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- no

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

### STABO — `stabo`

*Category: Core · Module: `RW_Core_Stabo` · AI may draft it now: no*

**What the mod says it does**

> Sync the helicopters that can drop a STABO rope. The crew or a player on foot talking to a friendly AI pilot drops the rope. Players clip in at the anchor and other players can attach an unconscious unit or a bodybag. Raising the rope hangs them under the helicopter and then pulls them into the cabin. The crew can pull up early or release them while low. A destroyed helicopter drops everyone still on the rope. Helicopters can also be named from rw_import.txt with stabo instructions.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- no

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

### Waterway Ambience — `waterwayAmbience`

*Category: Ambience · Module: `RW_Core_WaterwayAmbience` · AI may draft it now: **yes** (since 2026-11-22)*

**What the mod says it does**

> Spawns civilian boats that follow an exact route of waypoints, one way or in a loop, and flee when shot at. Water buffalo and seagulls use separate grid squares on the banks while a player is near, and the birds then fly over the water. Reports spawns, losses and who killed the crews in the export. Lanes can also be created from rw_import.txt with waterwayAmbience instructions.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- Yes

**What it stands for in the world** (the real thing it represents)
- Ambient civilian boat traffic. 

**When to use it**
- when waterways are on terrain/map

**When not to use it**
- when no waterways on terrain/map

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
-

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- no

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- never SOG. Use parameter Trigger

---

### AI Tweaks — `aiTweaks`

*Category: Core · Module: `RW_Core_AITweaks` · AI may draft it now: no*

**What the mod says it does**

> Applies skill profiles to AI of the target side, on the server and headless clients. Configure up to three profiles here. If rw_import.txt has an aiTweaks entry for the side, it replaces all three.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- no

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

### Eldest Son — `eldestSon`

*Category: Core · Module: `RW_Core_EldestSon` · AI may draft it now: no*

**What the mod says it does**

> Place one per mission. Players plant rigged rounds on a dead soldier of the target side or into a container outside every Home Base exclusion area. Each round raises the chance that an enemy who appears later detonates the first time he fires a rifle or pistol. The chance is reported and the next import can send it back. If rw_import.txt has an eldestSon settings section it replaces all of these values.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- yes

**What it stands for in the world** (the real thing it represents)
- Codename for method Recon Teams would plant sabotoged ammunition into VC and NVA supplies. 

**When to use it**
- When objective compositions have ammo boxes in them but the objective is not intended to be destroyed. Mostly for caches when the Game Master decides the intent is not to destroy the cache. 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- As alternative to destroying objectives. 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- After completing eldest son it lowers his soldier's moral. 

**MACV-SOG only**
- When completed the enemy moral has dropped. 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- 

---

### Player Options — `playerOptions`

*Category: Core · Module: `RW_Core_PlayerOptions` · AI may draft it now: no*

**What the mod says it does**

> Player restrictions and quality-of-life settings, applied on each player machine. Configure everything here. If rw_import.txt has a playerOptions section, it replaces all of these values; keys it leaves out use the built-in defaults.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- no

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

### Player Persistence — `playerPersistence`

*Category: Core · Module: `RW_Core_PlayerPersistence` · AI may draft it now: no*

**What the mod says it does**

> Place one per mission. Saves position direction and loadout for each player and puts that player back next session or when they rejoin after disconnecting. A player who dies is dropped and comes back with the slot kit. A saved position in the water in the air or inside a vehicle sends them to a Home Base or leaves them at the mission start and still restores the gear. The save is applied only when they are on the same side. Players without a UID are not saved. Logged-in admins wipe a save with #rwwipe and a name or UID or with the ACE action on that player. The wiped player is saved again from the life they are playing if they are still in the session. If rw_import.txt has a playerPersistence settings section it replaces the Eden values. The saved players are reported under the ID players.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- no

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

### Psychological Warfare — `psychWarfare`

*Category: Core · Module: `RW_Core_PsychWarfare` · AI may draft it now: no*

**What the mod says it does**

> Place one per mission. Players leave a death card on a dead soldier of the target side outside every Home Base exclusion area. A body counts once. After the minimum number of cards that side's courage and commanding fall with each further card down to a floor. Aim is unchanged. The planted count is reported and the next import can send it back. If rw_import.txt has a psychWarfare settings section it replaces all of these values.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- yes

**What it stands for in the world** (the real thing it represents)
- SEALs would drop cards on dead VC as a calling card that they were there. 

**When to use it**
- In combination with other objectives. 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- when successful it is bad for his soldier's moral. 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- 

---

### Side Chat Control — `sideChat`

*Category: QOL · Module: `RW_Core_SideChat` · AI may draft it now: no*

**What the mod says it does**

> Place one per mission. A checked box stops that side from sending vanilla text, map markers or voice on that channel. ACRE is not affected. If rw_import.txt has a sideChat settings section it replaces all of these values.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- no

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- 

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- NEVER USE, intended for user manual placement. 

---

### Time, Date & Weather — `weather`

*Category: Core · Module: `RW_Core_Weather` · AI may draft it now: no*

**What the mod says it does**

> Sets the mission weather and optionally the calendar date and time of day. Sync objects to this module to give them an ACE menu that changes the weather. Place one. If rw_import.txt has a weather settings section it replaces these values. The export reports the date, time and weather under the ID 'weather' so the backend can carry them into the next cycle. The synced objects stay an Eden concern.

**Is this ever the AI's decision?** (yes / no; if no, leave the rest blank)
- yes

**What it stands for in the world** (the real thing it represents)
- 

**When to use it**
- Every mission, intended to sync backend time/date with in Arma3 game time/date. 

**When not to use it**
- 

**Game master notes** (placement, numbers, what to pair it with, mistakes to avoid)
- 

**What the enemy commander knows about it** (as a capability of its own forces: what it is for, when it would order it, what it costs)
- no

**MACV-SOG only**
- 

**SEAL Teams only**
- 

**Hard rules** (ones the app should check and refuse or warn about, e.g. "never in SOG", "only after the team is detected", "within 500 m of an objective")
- 

---

## General notes

Anything that applies across systems (how they combine, density, escalation over a campaign, differences between NVA and VC):

- SOG MODE:
	-missions are usually more reconnaissance, reporting, Bomb Damage Assessments (BDA),Photographing NVA assets, soil samples, locating bivouacs&convoys&assets to kills via calling for close air support. 
	-usually up against large numbers of NVA platoons or batallions in the AO.
	-usually inserted at dawn or just before dark (with intent to set up RON)
	-Missions usually lasted 3-5 days. 
- SEAL missions were usually more direct action like HVT, POW, ambushing enemy foot patrols, destroying weapon caches. 
	-usually up against small number of VC in the AO. 
	-usually inserted during dark/night and attempted to hit hard targets just before light. 
	-SEAL teams usually extracted with 24 hours of insertion. 