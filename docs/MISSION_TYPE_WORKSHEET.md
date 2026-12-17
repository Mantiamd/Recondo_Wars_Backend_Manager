# Mission type worksheet

A first draft of a **recipe** for every mission type of both profiles: what a lead may claim, what builds it in RW_2,
what the team's task is, how it is judged, and what the order may promise. Started 16 December 2026. Correct anything
in place; the open questions are at the end of each type.

**Marks.** **[code]** read in this app or in RW_2's source or registry. **[decided]** your decision. **[guess]** my
first guess, for you to correct. **[gap]** nothing can do it yet.

## Building blocks (short)

**Target kinds** (what a lead points at):
- T1 a thing to destroy
- T2 a place or thing to photograph
- T3 ground to sample
- T4 a named man at a place
- T5 prisoners held at a place
- T6 a downed crew or crash
- T7 a phone line
- T8 a party on foot moving on a trail
- T9 boats or vehicles on a route
- T10 a small camp
- T11 a mortar crew on the move
- T12 any enemy soldier taken alive
- T13 an informant to meet
- T14 a village and its people
- T15 our own fallen
- T16 traffic to watch, not hit
- T17 an area with nothing in particular

**Ways of judging**:
- J1 the game confirms a task
- J2 a count from the game
- J3 the team's debrief
- J4 the debrief confirmed by recon photos
- J5 documents turned in
- J6 not judged

**Decided so far** [decided]:
- A named man is only ever at a place. A mission about him is a raid or a snatch.
- An ambush target never has a named man in it, until RW_2 builds the moving VIP (`docs/RW2_MOVING_VIP_REQUEST.md`).
- An ambush is complete only when every man of the party is killed. A man taken alive is not a loss.
- Recon missions are confirmed by recon photos.
- Documents turned in count. They are put on the men to be ambushed.

**What RW_2 offers each profile** [code]:
- **SEAL** may not use Soil Sample, Tracker or Wiretap, nor Bright Light since 16 December 2026.
- **MACV-SOG** may not use Camp, Civilian Activity, Civilian Traffic, Civilian Trail Patrol, HVT, Mobile Mortar, Near
  Ambush, Waterway Ambush, Waterway Ambience, Boat Route, POO Site, POW, Kit Carson or Booby Trap Area.
- **Neither** may use Destroy Comms.

**How things stand today** [code]:
- Most types are only a label (`guidance/<profile>.json`).
- The staff get the type's name and write the target in free text.
- Every mission must carry a player task (`every-mission-has-a-task`), except a snatch, road watch, Eldest Son,
  patrol or recovery.
- A mission is judged on its player tasks (`taskingOutcome`), with the same exceptions.

---

## SEAL Teams

### Ambush
| | |
|---|---|
| Lead may claim | T8: a party on foot that walks a trail, such as a VC squad, a rice-carrying party or a tax escort with no named man [decided] |
| Built from | Foot Patrol, with `repeat` off [guess]. Not Area Patrol, which walks around a point and not along a trail [code]. Not Near Ambush, which is the enemy's ambush on the players [code] |
| Team's task | Kill every man of the party [decided] |
| Judged by | J2: the Foot Patrol's `kia` reaches its `groupSize` [decided; the fields are in fn_fpReport.sqf, code]. A man taken alive is not a loss [decided]. The party never met means not complete, like any task the game did not confirm, and the NILO may follow it up [decided] |
| Documents | A **bonus**, not needed to complete it: documents turned in become intel for new leads [decided]. The **leader always** carries the ledger, and the others have a chance of other intel [decided] |
| Order may promise | The trail and its square, roughly when the party moves, about how many men. **Never** a named man [decided] |
| Today | Label only. Judged on a side objective the planner adds, never on the ambush itself [code] |
| Gaps | **[gap]** A Foot Patrol is not a player task. The app needs a new task, "the party killed", and this type needs an exception to `needsTask`. **[gap]** RW_2 has one intel chance for the whole group (`fn_intelDrop.sqf`) [code] |

Settled 16 December 2026 (questions 1 and 2):
- **Until RW_2 adds a leader setting:** the leader's classname carries the ledger at 100% (`intelCarriers` = his classname,
  `intelItems` = the ledger), and the others get nothing. The other men are picked at random from the same list, his
  classname included [code: fn_fpCache.sqf], so now and then a second man carries a ledger too.
- **Requested from RW_2:** `docs/RW2_LEADER_INTEL_REQUEST.md`, a setting giving the leader his own items. The rest
  then roll the usual chance.
- The ledger must be an item no other enemy group carries, because a turn-in does not say where an item came from
  [code: fn_intelDrop.sqf, the turn-in rows].

### Raid
| | |
|---|---|
| Lead may claim | T1 a thing to destroy (**not a cache**, which is Cache search), T4 a named man at a place [decided]. **Not a camp** [decided] |
| Built from | Destroy, HVT [code: both SEAL-allowed]. A camp may stand near as defenders or scenery, never as the target [decided] |
| Team's task | Destroy the target, or the named man as the lead says: **"capture or kill"** or **"take him alive"** [decided] |
| Judged by | J1 [code]. "Take him alive": complete only when RW_2 reports him `extracted`. "Capture or kill": complete when `extracted` **or** `dead` [decided] |
| Order may promise | The target at its place and square, and for a named man which of the two the team is sent to do |
| Today | Label only [code] |
| Gaps | **[gap]** Today a killed HVT fails the mission: RW_2 sets the objective `failed` when he dies (`fn_hvSpawn.sqf`), and the app reads that as failed (`afterAction.ts`) [code]. Yet the task's words are "Capture or kill the named individual" (`missionCatalog.json`) [code]. The app must count a death as done for a "capture or kill" lead, and word the task by the lead |

Settled 16 December 2026 (questions 3 to 5):
- **No camps** as raid targets.
- **The lead decides**: "capture or kill" or "take him alive".
- **All three types kept, with targets split**:
  - Cache search: caches only.
  - Raid: other things to destroy, and named men.
  - Prisoner snatch: any soldier taken alive from a party.

### Area recon
| | |
|---|---|
| Lead may claim | Suspected enemy activity in an area of one or a few squares (T17, T2) [guess] |
| Built from | Anything the enemy has there: a camp, a patrol, a Logistics Route stop. For SEAL, Photograph if there is a task to give [guess] |
| Team's task | Find out what is there and report it. No objective of its own [guess] |
| Judged by | J4: complete when at least one of the team's spot reports or debrief sightings inside the area is confirmed by a recon photo [decided; the area is the lead's square and the eight around it] |
| Order may promise | The area (its squares) and what the intel suggests. Never what is really there |
| Today | Label only. Gets a side objective [code] |
| Gaps | **[gap]** J4 is new work. Photos already confirm reports at close [code: reconPhotos.ts], but nothing judges a mission by them |

Settled 16 December 2026 (questions 6 and 7):
- **One confirmed report is enough.** One of the team's sightings, places or things inside the area, confirmed by a
  recon photo, completes it.
- **Photos at any time.** Photos stay the only proof, by day or night. The team chooses when to be in position (dawn,
  dusk, a flare). No photo means not complete.
- **Inside the area** is the lead's 1 km square and the eight around it, a 3 km box [decided].

### Cache search
| | |
|---|---|
| Lead may claim | T1: a weapons or rice cache at a suspected place |
| Built from | Destroy, with a cache composition [code: needsSystems destroy] |
| Team's task | Destroy the cache [code] |
| Judged by | J1 [code] |
| Order may promise | The suspected square, and what the cache may hold |
| Today | **Works** [code] |

Settled 16 December 2026 (question 8): kept separate. A cache search is complete only when the cache is destroyed.
Eldest Son stays its own lead type.

### Prisoner snatch
| | |
|---|---|
| Lead may claim | T12: any soldier of a party or patrol, or an HVT when the lead names the man [code: rules prisoner-snatch] |
| Built from | Foot Patrol, Area Patrol, Logistics Route, HVT [code] |
| Team's task | Bring a prisoner back alive [code] |
| Judged by | J2, the `prisoners` result, or J3, the debrief, whichever is more [code] |
| Order may promise | The party or place, its square. A named man only when he is an HVT at a place [decided] |
| Today | **Works** [code] |

### Eldest Son
| | |
|---|---|
| Lead may claim | A cache to rig with doctored rounds [code] |
| Built from | Generic, from a cache composition [code] |
| Team's task | Plant rigged rounds [code] |
| Judged by | J2: rounds planted [code] |
| Today | **Works** [code]. The Eldest Son module is placed in Eden [code] |

### River interdiction
| | |
|---|---|
| Lead may claim | T9: boats moving on a waterway at night [guess] |
| Built from | Boat Route [code]. A Logistics Route boat stage could do it too, but it counts its losses for the whole route, not one boat [code: fn_lrReport.sqf] |
| Team's task | Stop the traffic [guess] |
| Judged by | Every boat of the column destroyed (see below) [decided]. The Boat Route reports `boatsLost`, `kia`, `reachedEnd` and `spawnCount` [code] |
| Order may promise | The waterway and its square, the hours it is used |
| Today | Label only. Gets a side objective [code] |
| Gaps | **[gap]** Same as the ambush: no task for it. A Boat Route repeats every 30 minutes in our settings [code: systems.json], so counts run across several columns, as the Foot Patrol's do |

Settled 16 December 2026 (questions 9 and 10):
- **Complete when every boat of the column is destroyed**: `boatsLost` reaches `boatCount` [decided]. The Boat Route
  reports no crew count, so the crews cannot be judged [code: registry, fn_brReport.sqf]. `boatsLost` counts boats
  destroyed, not boats whose crew is dead [code: fn_brSpawn.sqf]. The target column is sent with `repeat` off,
  overriding our usual 30 minutes, so the count is one column's.
- **Documents are a bonus, in one boat's cargo** (`cargoItems`, placed once in a random boat of the column) [decided].
  Two side effects [code: registry help]:
  - Listing cargo removes every boat's default inventory.
  - A destroyed boat's cargo is usually lost in Arma [guess], so the team gets the documents only by searching a boat
    before it is destroyed. Every boat destroyed completes the mission but loses the documents.

### Source meet or extraction
| | |
|---|---|
| Lead may claim | T13: a friendly agent waiting at a place [guess] |
| Built from | Kit Carson [code: SEAL-allowed]. Extraction dropped (see below) [decided] |
| Team's task | Meet him and get his information [guess] |
| Judged by | J2: any line bought from him (see below) [decided]. Kit Carson's `heard` lists each line bought, with the player's name and Steam UID [code: fn_kcReport.sqf], which the app does not read yet and must strip [code] |
| Order may promise | Where and when the meet is, a recognition signal |
| Today | Label only [code] |

Settled 16 December 2026 (questions 11 and 12):
- **Meet only.** The type becomes **Source meet**, and extraction is dropped for good [decided].
- **Built from Kit Carson** [code: SEAL-allowed]. The app already writes his lines, with tips that point at this
  mission's instructions (`conversationOf` in `answers.ts`) [code].
- **Complete when the team has heard any line from him**, i.e. made the meet [decided]. This needs the app to read
  Kit Carson's `heard` rows, which it does not yet, and to strip the player's Steam UID from them [code: fn_kcReport.sqf].
- **No RW_2 request** for a friendly source to bring out, for now [decided].

### River patrol support
| | |
|---|---|
| Lead may claim | Dropped (see below) |
| Built from | Nothing. RW_2 has no friendly boat patrol to support [code: no such system] |
| Today | Label only, with nothing behind it [code] |

Settled 16 December 2026 (question 13): **dropped.** River interdiction and area recon cover river work.
**Removed** from SEAL's types 16 December 2026 (recipes step 7) [code]. An old lead of this type in a campaign file
still reads, as "River patrol support", and is judged the old way, on its player tasks [code].

### Listening post
| | |
|---|---|
| Lead may claim | T16: movement past a place, such as a trail junction, a crossing or a canal mouth [guess] |
| Built from | A Foot Patrol, Logistics Route or Boat Route that passes the spot [guess] |
| Team's task | Watch and report, without being seen [guess] |
| Judged by | J4, photo-confirmed reports; detected means not complete (see below) [decided] |
| Order may promise | The spot and how long to stay. Never what will pass |
| Today | Label only. Gets a side objective [code] |

Settled 16 December 2026 (questions 14 and 15):
- **Judged like area recon:** complete when one of the team's reports at the spot is confirmed by a recon photo,
  inside the spot's square and the eight around it [decided].
- **Detected means not complete**, even with traffic reported [decided]. Only systems that report `detected` can
  fail it: Foot Patrol, Area Patrol, Logistics Route [code: their reports]. Boat Route and Convoy do not report it
  [code: fn_brReport.sqf, fn_cvReport.sqf], so traffic of those kinds cannot fail the team by seeing it. **[guess]**
  Any of the mission's patrols that detected the team counts, not only the traffic watched.

### POW rescue (new)
| | |
|---|---|
| Lead may claim | Prisoners held by the enemy at a camp, to be freed and brought home (kind `prisonersHeld`) [code: targetKinds.json] |
| Built from | POW [code: SEAL only; forbidden in MACV-SOG by `sog-not-used`]. Needs a Home Base, which the app always assumes [decided] |
| Team's task | Free the prisoners and bring them home [code] |
| Judged by | J1: RW_2 marks the camp `rescued` once no prisoner is left held and at least one is out, so **every prisoner still alive brought home** [decided; code: fn_pwSpawn.sqf]. If none comes out alive it is `failed` |
| Order may promise | The camp's square. Never how many are held, or that any is alive [code] |
| Today | **Built** 16 December 2026 (recipes step 6) [code]. Rare, resting on good intelligence (rule `pow-rescue-toc`); the planner places a POW camp with its guards (rule `pow-rescue-planner`) |

### SR-71 recovery (new, both profiles)
| | |
|---|---|
| Lead may claim | A downed SR-71, its black box to be recovered (kind `blackBox`) [code: targetKinds.json] |
| Built from | SR-71 crash site [code: both profiles allow it]. Needs an Intel Turn-In, which the app always assumes [decided] |
| Team's task | Find the crash site and turn in the black box [code] |
| Judged by | J1: RW_2 sets the objective `recovered` when the box is turned in at an Intel Turn-In [code: fn_srCreate.sqf, fn_srTurnIn.sqf] |
| Order may promise | The crash's square. Never the exact place, never that the recorder survived [code] |
| Today | **Built** 16 December 2026 (recipes step 6) [code]. Rare, by rule `sr71-recovery-toc`. **Only from 1968**, when SR-71s began flying over Vietnam [decided]: rule `sr71-not-before-1968` forbids the system before then, so the type is never offered or planned earlier [code] |

### Mortar hunt (call-out)
| | |
|---|---|
| Lead may claim | T11: a mortar near the base, as a call-out only [code] |
| Built from | Mobile Mortar, POO Site [code] |
| Team's task | Hunted tasks: destroy the crew or the firing point [code] |
| Judged by | J1 [code] |
| Order may promise | A 2 × 2 block of squares [code] |
| Today | **Works** [code] |

### Recovery of the fallen
| | |
|---|---|
| Today | **Works** in the app; it waits on RW_2 putting the remains back [code]. Judged by remains brought home (J2) [code] |

### Patrol (no lead)
| | |
|---|---|
| Today | **Works**. Not judged; the debrief is its report [code] |

---

## MACV-SOG

### Area recon
The same recipe as SEAL's [guess], but SOG cannot use Camp [code]. SOG may use Soil Sample, so a soil sample can be
the task [code].

Settled 16 December 2026 (question 16): the lead **may** add a Photograph or Soil Sample task. Either that task done
**or** one photo-confirmed report completes it. The same night rule as SEAL's.

### Road watch
| | |
|---|---|
| Lead may claim | T16: traffic on a road or trail [code] |
| Built from | Convoy, Logistics Route [code] |
| Team's task | Watch and report the traffic [code] |
| Judged by | J4, photo-confirmed reports; detected means not complete (see below) [decided 16 December]. Today: J3, the debrief's `trafficWatched` [code, your decision of 8 December] |
| Today | Works by the debrief; the new judgment is not built [code] |

Settled 16 December 2026 (question 17), replacing the decision of 8 December:
- **Judged like area recon:** complete when one of the team's traffic reports is confirmed by a recon photo [decided].
  The debrief's `trafficWatched` rows still become spot reports [code], and those can be the reports a photo
  confirms.
- **Detected means not complete**, as for the listening post [decided]. The Logistics Route and the patrols report
  detection; the Convoy does not [code].

### Eldest Son
The same as SEAL's. **Works** [code].

### Wiretap
| | |
|---|---|
| Lead may claim | T7: a phone line along a road or trail [code] |
| Built from | Wiretap [code] |
| Team's task / Judged by | Tap and retrieve: J1 [code] |
| Today | **Works** [code] |

### Prisoner snatch
The same as SEAL's, without the HVT [code: HVT not used by SOG]. **Works.**

### Bomb damage assessment
| | |
|---|---|
| Lead may claim | T2: a target struck from the air, or a site destroyed earlier [code: wreck sites] |
| Built from | Photograph, with its target the main wreck, on a wreck site [code: wreckScenery] |
| Team's task | Photograph the damage [code] |
| Judged by | J1 [code] |
| Order may promise | The target and its square, when it was struck |
| Today | Works when something has been destroyed [code] |
| Gaps | It is offered with no `needsSystems` [code], so the staff may offer a BDA when nothing on the map has been destroyed. The app then makes a wreck on the spot from the entity's last composition [code: wreckageFor], which only works for an entity the world says was destroyed |

Settled 16 December 2026 (question 18): **always offered; the game master may invent the strike** [decided].
When a BDA lead rests on nothing destroyed, the game master records the strike first by marking an enemy site
destroyed. The app then makes its wreck from the site's last composition (`wreckageFor`) [code]. The AI never makes a
wreck site itself [code: APP_ENTITY_KINDS].

**Built** 16 December 2026 (recipes step 6, `strikes.ts`) [code]:
- **The strike.** In a full world turn the game master may strike one enemy site from the air (rule
  `sog-air-strikes`). Never on the night after a team's day, and never on a site a mission still in play is built on.
- **The report.** When the strike is applied, the app files a Covey report, B-2, "Air strike", with the site's
  square and never what was struck.
- **When BDA is offered.** Not at all while nothing has been struck. A BDA lead is kept only within 300 m of a struck
  site.
- **What the team photographs.** A site that was never in a mission leaves burned ground and a crater, and the
  Photograph targets the crater.
- **Approvals.** Strikes have their own heading, "Enemy sites destroyed between missions".

### Target Acquisition (new)
| | |
|---|---|
| Lead may claim | A suspected bivouac or logistic hide, to be located and destroyed (kind `strikeTarget`) [code: targetKinds.json] |
| Built from | Destroy, on a bivouac, truck park or supply composition from the library, guarded and hidden as such a place would be [code: rule `target-acquisition-planner`] |
| Team's task | Locate the target and see it destroyed: by air or artillery the team brings onto it, or by its own hand [decided] |
| Judged by | J1: RW_2's Destroy target is destroyed by any cause (its `Killed` handler), so air, artillery or the team on foot all count [decided; code: fn_dsSpawn.sqf] |
| Order may promise | The suspected square. Never that air or artillery will be on hand, never the target's exact place [code] |
| Today | **Built** 16 December 2026 (recipes step 6) [code]. Named **Target Acquisition** by you, 16 December 2026 [decided] |

### SR-71 recovery (new)
The same as SEAL's (above).

### Bright Light
**Works** [code]: Bright Light, judged by the crew brought back (J1); the aircraft is limited to those RW_2 has wrecks for.

### Recovery of the fallen, Patrol
The same as SEAL's.

---

## Across every type

These would apply to all types once the recipes are in place [guess]:

- **Offered only when buildable.** Every type gets the systems it needs (as `needsSystems` does now for a few), so
  the staff are never offered a type the enemy cannot field.
- **The lead's target is one target kind** from those its recipe allows, so the app can check it.
- **The plan is checked against the lead.** The target kind must be placed, in the lead's square.
- **The order promises only what the recipe allows**, e.g. never a named man on the move.
- **Every type has a way to be judged.** A test fails when one has none, as tests already do for a system with no
  guidance.

## Summary: where each type stands (all questions answered 16 December 2026)

| Type | Status | Questions |
|---|---|---|
| Ambush | Settled: all killed, leader's documents | none |
| Raid | Settled: no camps, lead says alive or not | none |
| Area recon (both) | Settled: one photo-confirmed report | none |
| Cache search | Works, kept separate | none |
| River interdiction | Settled: every boat destroyed | none |
| Source meet | Settled: meet only, Kit Carson | none |
| River patrol support | Removed (step 7) | none |
| POW rescue (SEAL, new) | Built: every surviving prisoner home | none |
| SR-71 recovery (both, new) | Built: black box turned in, from 1968 | none |
| Target Acquisition (SOG, new) | Built: destroyed by any means | none |
| Listening post | Settled: photos, detection fails it | none |
| Road watch | Settled: photos, detection fails it | none |
| BDA | Built: offered once the GM has struck a site, within 300 m of it | none |
| Snatch, Eldest Son, Wiretap, Mortar hunt, Bright Light, Recovery, Patrol | Work | none |
