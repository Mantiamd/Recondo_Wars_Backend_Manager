# Proposal: mission recipes

Built: all 7 steps (section 11). From the mission type worksheet (`docs/MISSION_TYPE_WORKSHEET.md`, the user's decisions of 16 December
2026). It says how the app would hold those decisions as data and check them, so that a lead, a plan and an order can
no longer promise what the game cannot build or judge.

**Marks**, as in the worksheet:
- **[code]** read in this app or in RW_2's source or registry
- **[decided]** the user's decision
- **[proposed]** this proposal's suggestion, for the user to accept or change

## 1. The problem

Today a mission type is a name: `{"label": "Ambush"}` in `guidance/<profile>.json` [code]. The chain works like this:
1. The staff pick a type and write the target in free text [code: `opportunitiesSchema` in `aiWorld.ts`].
2. The planner builds what it can from that text.
3. The order writer repeats the text.
4. At close the mission is judged on whatever player tasks the planner added (`taskingOutcome` in `afterAction.ts`)
   [code].

Nothing ties these together. A lead can promise a tax collector walking with his escort, which RW_2 cannot build, and
an ambush is never judged on the ambush.

## 2. The idea [proposed]

Every mission type gets a **recipe**: the **target kinds** it may be about. Each target kind has five parts:

| Part | Used by |
|---|---|
| What a lead may claim, in words | The staff, when they write a lead |
| The RW_2 systems that build it, and the settings it needs | The planner, and the app's placement |
| The team's task, in words | The order, the after action report |
| How it is judged | The app, at close |
| What the order may say, and must never say | The order writer and the FRAGO |

A lead names its type **and** its target kind. Each step is then checked against the recipe:
1. **The staff** may only offer a type and target kind the enemy can build now, where it can be built.
2. **The planner** must place the kind's system in the lead's squares. The app marks that instruction as the lead's
   target.
3. **The order** gets the kind's words, including what it must never promise.
4. **At close** the app judges the mission by the kind's judge, on the marked instruction.

## 3. The data [proposed]

### 3.1 Target kinds: `src/shared/targetKinds.json` (new)

One entry per kind, shared by both profiles. Words and requirements only. The words must promise no more than RW_2
builds. A Foot Patrol, for example, is the faction's riflemen walking a trail (`footPatrol.unitClassnames` in
`assets/roles.json`) [code], so its words cannot claim porters or an escort.

```json
{
  "party": {
    "label": "A party on the move",
    "forStaff": "A small group of enemy soldiers walking a trail. Never a named man with it.",
    "forPlayers": "An enemy party moving on foot along a trail",
    "orderNever": "Never say a named man, an officer, a courier or porters travel with the party.",
    "needs": ["trail"]
  },
  "namedManAlive": {
    "label": "A named man, to be taken alive",
    "forStaff": "One named man staying at a place: a hamlet, a hut, a camp. Never on the move.",
    "forPlayers": "A named man at a place, to be brought back alive",
    "orderNever": "Never say he travels with a patrol, a convoy or a boat.",
    "needs": ["homeBase"]
  }
}
```

**`needs`** lists what the kind relies on. Without these, the mission could never be completed. A Home Base and an Intel
Turn-In are always assumed (the user, 16 December 2026: any base counts), so `homeBase` and `turnIn` never hold a kind
back; `trail` and `waterway` are checked near the lead's grid (step 2), `wreck` from step 6:

| Need | Why | Checked from |
|---|---|---|
| `homeBase` | RW_2 skips the HVT objective, and the Bright Light and POW, with no Home Base in the mission [code: registry]. A prisoner counts only inside a Home Base [code: `prisoners`] | the friendly bases on the map (`homeBases.ts`) |
| `turnIn` | recon photos count only while an Intel Turn-In exists [code: registry], and only from RW_2 0.9.29 [code] | a base with `hasIntelTurnIn`, and the registry having `reconPhotos` |
| `trail` | a Foot Patrol walks the trail nearest it, within its 100 m search radius [code: registry] | the Map Index, near the lead's grid |
| `waterway` | a Boat Route needs water | the Map Index, near the lead's grid |

**The target kinds** [proposed, from the worksheet's decisions]:
- `site`: a thing to destroy
- `cache`
- `namedManEither`: a named man at a place, capture or kill
- `namedManAlive`: a named man at a place, taken alive
- `party`: a party on the move
- `boats`: boats on a waterway
- `area`: an area to reconnoitre
- `watchPoint`: a spot to watch
- `roadTraffic`
- `anySoldier`: any soldier, for a snatch
- `riggedCache`: for Eldest Son
- `informant`: for a source meet
- `wreck`: for a BDA
- `phoneLine`
- `crashSite`
- `prisonersHeld`: for the POW rescue
- `blackBox`: for the SR-71 recovery
- `mortar`: for the call-out
- `fallen`: for the recovery

**Every kind except `fallen` needs a grid.** The staff's `grid` may be null today [code]. The app would refuse a lead
whose kind needs one and has none [proposed].

### 3.2 The recipe on each mission type: `guidance/<profile>.json`

Each mission type gains `targets`, a list of target kinds with what builds and judges them in this profile. SEAL's
ambush, for example:

```json
{
  "id": "ambush",
  "label": "Ambush",
  "targets": [
    {
      "kind": "party",
      "systems": ["footPatrol"],
      "settings": { "repeat": false },
      "documents": { "items": ["rw_inv_ledger"], "on": "leader" },
      "task": "Kill every man of the party",
      "judges": ["partyKilled"]
    }
  ]
}
```

**How it fits with what exists** [proposed]:
- **`systems` replaces `needsSystems`.** A type is offered when any of its target kinds has a system the enemy fields,
  the campaign may use, and whose `needs` hold on the map. `missionTypesFor` does the first two now [code].
- **`settings` apply to the lead's target instruction only**, laid last: over the author's settings (`systems.json`),
  the campaign plan's settings (`campaignSettings`) and the app's own. The Boat Route's 30-minute repeat, for example,
  is turned off for the target column only; every other boat route keeps it.
- **`documents`** are the bonus papers the target carries: `on: "leader"` puts them on the party's first classname
  (`intelCarriers` at 100%) until RW_2 has `leaderIntelItems` (`docs/RW2_LEADER_INTEL_REQUEST.md`); `on: "cargo"` puts
  them in one boat (`cargoItems`).
- **`judges`** is a list: a target with several (the listening post, the road watch) is complete only when all hold.
- **`sideTasks`** are player-task systems the lead may add as well; one done completes it too (SOG's area recon).
- **`needsRegistry`** (a setting key) offers a kind only once RW_2 has that setting. The moving VIP
  (`docs/RW2_MOVING_VIP_REQUEST.md`) then becomes one more kind on the ambush, with nothing else changed.

### 3.3 What every type's recipe would say

| Profile | Type | Target kinds | Systems | Judge |
|---|---|---|---|---|
| SEAL | Ambush | party | Foot Patrol | `partyKilled` [decided] |
| SEAL | Raid | site, namedManEither, namedManAlive | Destroy, HVT | `task`, `hvtEither`, `hvtAlive` [decided] |
| both | Area recon | area | anything; SOG may add Photograph or Soil Sample | `photoConfirmed` (SOG: or `task`) [decided] |
| SEAL | Cache search | cache | Destroy (cache composition) | `task` [decided] |
| both | Prisoner snatch | anySoldier (SEAL also namedManAlive) | Foot Patrol, Area Patrol, Logistics Route, HVT | `prisoners` [code] |
| both | Eldest Son | riggedCache | Generic (cache composition) | `roundsPlanted` [code] |
| SEAL | River interdiction | boats | Boat Route | `boatsDestroyed` [decided] |
| SEAL | Source meet (renamed) | informant | Kit Carson | `sourceMet` [decided] |
| SEAL | Listening post | watchPoint | a Foot Patrol, Logistics Route or Boat Route passing | `photoConfirmed` + `undetected` [decided] |
| SOG | Road watch | roadTraffic | Convoy, Logistics Route | `photoConfirmed` + `undetected` [decided] |
| SOG | Wiretap | phoneLine | Wiretap | `task` [code] |
| SOG | BDA | wreck | Photograph on a wreck site | `task` [code] |
| SOG | Bright Light | crashSite | Bright Light | `task` [code] |
| SEAL | POW rescue (new) | prisonersHeld | POW | `task`: every surviving prisoner brought back [decided D; the POW's own rule, code: registry] |
| both | SR-71 recovery (new) | blackBox | SR-71 | `task`: the black box turned in [decided D; code: registry] |
| SOG | Target Acquisition (new; named by the user 16 December) | strikeTarget: a bivouac or logistic hide, located and brought under air or artillery | Destroy | `task`: the target destroyed by any means, air, artillery or the team on foot [decided 16 December] |
| SEAL | Mortar hunt | mortar | Mobile Mortar, POO Site | `task` (hunted) [code] |
| both | Recovery | fallen | (the game) | `remainsHome` [code] |
| both | Patrol | none | anything | none [code] |

**River patrol support is removed** from SEAL's types [decided]. A campaign file with an old lead of that type still
reads it and judges it the old way [proposed].

### 3.4 Player tasks no type used

Every system in `playerTasks` (`missionCatalog.json`) [code] must be some type's target, or a side task only. Under
recipes a side task can still be placed, but never as what a lead is about. Checked against the profiles' forbidden
systems [code], six were left over. Four were found writing this proposal and two more by build step 1's test. Settled
16 December 2026 [decided D and after]:

| System | Profiles allowed | Now |
|---|---|---|
| POW | SEAL only | New SEAL type **POW rescue**. Needs `homeBase` |
| SR-71 | both | New type **SR-71 recovery**, both profiles. Needs `turnIn`, since the black box is handed in at an Intel Turn-In [code: registry] |
| Photograph | both | SOG's BDA and area recon use it; for SEAL it stays a side task only |
| Generic | both | Eldest Son only; otherwise a side task |
| Bright Light | SEAL | **Forbidden in SEAL campaigns** (rule `seal-not-used`): a downed aircrew is MACV-SOG's work |
| Destroy | SOG | New SOG type, **Target Acquisition** (the user's name, 16 December 2026): the team locates a bivouac or logistic hide and brings air or artillery onto it; complete when the target is destroyed by any means |

A test fails when a player-task system a profile may use is neither some type's target nor in a new `sideTasksOnly`
list [proposed].

## 4. The steps of the chain [proposed]

### 4.1 The staff: `findOpportunities`, `followOn`, call-outs

- **The request:** each type comes with its target kinds' `forStaff` words, instead of the bare label.
- **The answer:** the leads gain one required string field, `targetKind`. It is checked by the app, not by a schema
  enum, to keep the grammar small. There is room: measured on 16 December, the staff answer has 2 fields with a union
  and 0 optional against limits of 16 and 24. The follow-on and call-out answers have 0 and 0 [code: `schemaComplexity`
  over every job].
- **The check:** `toItem` refuses a lead whose kind is not its type's, whose kind's `needs` fail at its grid (no trail
  near an ambush, no water near an interdiction), or that has no grid when one is needed. The map checks run through
  `MapLookups`, as the planner's do now [code], so the check lives where the map is: `AiService`. The staff are asked
  again once, as `askAgainForWork` does [code].
- **Storage:** `MissionItem` gains `targetKind`, column `target_kind`. This is schema step 21; the last is 20 [code:
  `campaignStore.ts`]. The game master's Briefing form gains a target kind choice.
- **The lead card** in the S-3 Shop shows the kind's `forPlayers` words beside the type, e.g. *"Ambush: an enemy party
  moving on foot along a trail"* [decided C].

### 4.2 The planner: `draftMission`

- **The request:** the planner gets the lead's target kind, its systems and its `task` words.
- **The planner's instruction schema does not change.** It is at the grammar limit (19 fields) [code: CLAUDE.md, its
  test]. After `draftToMission` the app finds the lead's target itself: the first instruction of the kind's systems
  whose grid lies in the lead's square or the eight around it. It skips background villages, scenery and instructions
  marked `followOn`.
- **The mark:** `MissionInstruction.leadTarget` holds the id of the lead, tasking, call-out or follow-on the instruction
  is the target of. It is not a flag, since one mission can hold its own tasking plus follow-ons, each judged apart
  [code: follow-ons]. It is app-side only, never in an AI schema, like `hunted` [code]. It must survive `nextDay`,
  which sends the same instructions under the same IDs [code: CLAUDE.md], and editing in the Mission Builder.
- **Settings:** the recipe's `settings` are laid over the marked instruction (3.2).
- **When no target is found:** the planner is asked again once, saying what is missing [proposed]. If it still misses
  [decided A]: in the player's flow (S-3 Shop) the app stops with a message instead of sending a mission that cannot be
  judged; in the Mission Builder the mission check warns, and the game master can fix it by hand.
- **A named man** keeps today's HVT face and cast code [code]. `namedManAlive` also tells the order "brought back
  alive".

### 4.3 The order: `writeOpord`, `writeFrago`

- **The request:** each task comes with its kind's `forPlayers` and `orderNever` words, beside its square.
- **The task's words** come from the recipe's `task`, not from `playerTasks`. The HVT then reads "Capture or kill …" or
  "Capture … and bring him back alive", as the lead says [decided].
- **The informant of a source meet** is given to the order like a named man on a raid: name, description and file
  photo [decided G]. Today the order never names an informant and never sends his photo (`orderPhotos`) [code]; that
  stays so for a Kit Carson the planner adds as a side element.
- **A rule** in `rules.json` (`order-keeps-to-the-recipe`) tells the order writer never to promise beyond the kind.
  The app cannot check free text reliably, so this stays a rule, not a check.

### 4.4 Judging at close: `MissionService.close`, `taskingOutcome`

- `taskingOutcome` takes the kind's judge name and runs it over **all the mission's days**.
- A kill-type judge is complete when it is met on **any one day**. `nextDay` already leaves a group off the next day
  once a day's results show it wiped out (`kia` reaching `groupSize`, or status `wiped`) [code: `mission.ts`]. The
  judge reuses that same test, so the two can never disagree.
- Today's special cases (snatch, Eldest Son, recovery, road watch) [code] become judges of the same list, so there is
  one way in.
- Each judge writes its line for the after action report and the unfinished list.

## 5. The judges: `src/shared/judges.ts` (new) [proposed]

| Judge | Complete when | Reads |
|---|---|---|
| `task` | the lead's target task confirmed done | as today [code] |
| `hvtAlive` | the HVT's `hvtState` is `extracted` | the HVT row [code: fn_hvSpawn.sqf] |
| `hvtEither` | `extracted`, or `dead` whoever killed him, a death credited to nobody included [decided E] | the HVT row. Today a dead HVT is `failed` in RW_2 and the app reads it as failed [code], though the task says "capture or kill" |
| `partyKilled` | on any one day, `kia` reaches `groupSize` on the marked Foot Patrol, or its status is `wiped` | its row; `repeat` is off, so the counts are one party's [code: fn_fpSpawn.sqf, fn_fpCache.sqf] |
| `boatsDestroyed` | on any one day, `boatsLost` reaches the column's `boatCount` | its row and its sent settings [code: registry]. A boat with a dead crew but an intact hull is not lost [code: fn_brSpawn.sqf] |
| `photoConfirmed` | one of the team's reports inside the lead's 3 km box is confirmed by a recon photo | `reconPhotos.ts` (`photosConfirm`), with the team's spot reports and debrief [code] |
| `undetected` | no day reports the team detected **by the watched traffic itself**, the marked instruction [decided F]. A watched Convoy or Boat Route can never fail it, since they record no detection; a watched Foot Patrol, Area Patrol or Logistics Route can | `playersDetectedIn` in `rules.ts` already reads `detected` and contacts of kind `detected` [code]. Boat Routes and Convoys record only `loss` contacts, never `detected` [code: fn_brSpawn.sqf, fn_cvSpawn.sqf] |
| `sourceMet` | Kit Carson's `heard` has a row (a line bought) | his row, **new reading**. Each row holds the player's name and Steam UID [code: fn_kcReport.sqf], both dropped on reading |
| `prisoners`, `roundsPlanted`, `remainsHome` | as today | as today [code] |

A type with two judges (listening post, road watch) is complete only when both are [decided].

**`needsTask`** (`every-mission-has-a-task`) follows the judge. A judge that needs no player task exempts the mission:
`partyKilled`, `boatsDestroyed`, `photoConfirmed`, `sourceMet`, and today's snatch, road watch, Eldest Son and recovery.
The `RuleHistory` flags `snatch`, `roadWatch` and `recovery` [code] fold into one `judge` field.

**The after action report** shows the lead's target as a task with its outcome, built from the same judge, so the
players see what they were judged on. For example: *"Kill every man of the party in 0418: done"*. As now, it shows
counts and the square only, never a system, classname or exact grid [code: `afterAction.ts`, `squares.ts`].

## 6. BDA: the strike the game master records

The user's decision: BDA is always offered, and the game master may invent the strike [decided]; the flow below was
confirmed on 16 December 2026 [decided B]. The model never
writes to the campaign itself: a change is a proposal, applied only by the app [code: CLAUDE.md]. So:

1. In its world turn (`advanceWorld`), the game master may propose a strike: an enemy site marked `destroyed` with
   the reason "struck from the air". It is applied like any other proposal (`decide`), under its responsibility.
2. The app makes the site's wreck from its last composition (`wreckageFor`) [code]. The AI never makes a wreck site
   [code].
3. The staff learn of the strike as the players would, from a report, and may then offer a BDA on it. The kind `wreck`
   needs a wreck site or a destroyed enemy entity within 300 m of the lead's grid.
4. The Photograph goes on the wreck as today [code].

Nothing is destroyed at planning time, so redoing or voiding a plan leaves nothing behind.

## 7. Old campaigns and single missions [proposed]

- **A lead with no `targetKind`** (every lead today) reads as its type's first target kind when that kind's judge is
  `task`. Otherwise it is judged as before, on its player tasks. A mission under way is never changed.
- **A single mission** has no lead. The wizard's Mission step gains the target kind beside the type, the first kind by
  default. The planner and the order get it the same way.
- **The campaign plan:** a plan step keeps its type. The staff choose the kind when they issue its lead.

## 8. Tests [proposed]

- Every mission type of both profiles has `targets`, except the patrol.
- Every target kind exists in `targetKinds.json`, and every `needs` is one the app checks.
- Every recipe system is in the registry and allowed in that profile (not forbidden by a rule).
- Every `settings` key is a setting of that system in the registry.
- Every judge exists.
- Every player-task system a profile may use is some type's target or in `sideTasksOnly` (3.4).
- The staff, follow-on and call-out schemas stay within `SCHEMA_LIMITS`. The planner's instruction schema is unchanged.
- No `forPlayers` or `orderNever` text, task words or after action line reaches an enemy view, and no recipe system name
  reaches a player view.
- The judges, each against recorded export rows, over two days.
- `leadTarget` survives `nextDay` and a Mission Builder edit.
- `--single <type>` in the e2e runner checks the whole recipe for each target kind: placed, marked, judged.

## 9. Build order [proposed]

1. **Data and tests.** `targetKinds.json`, `targets` on every type, the types in `guidance/index.ts`, the tests in
   section 8. Nothing reads them yet.
2. **The staff.** `targetKind` in the answer and `MissionItem`, `missionTypesFor` and `needs` from the recipes, the
   Briefing form, the S-3 Shop's lead card.
3. **The planner and the lead's target.** The kind in the request, `leadTarget`, the recipe settings, asking again.
4. **The order.** The kind's words, the task words, the rule.
5. **The judges.** `judges.ts`, `taskingOutcome` through it, `needsTask` from it, the after action report lines.
6. **The new readings, the strike and the new types.** Kit Carson's `heard`, `hvtEither`, the BDA strike in
   `advanceWorld`, the informant in the order, POW rescue, SR-71 recovery and SOG's Target Acquisition.
7. **Clean-up.** Remove River patrol support; fold the old `RuleHistory` flags into `judge`.

Each step is committed and tested on its own, and the app works after each.

## 10. Questions settled 16 December 2026

- **A. A plan that misses the lead's target** after asking again: the player's flow stops with a message; the Mission
  Builder warns (4.2).
- **B. The BDA strike:** the game master proposes strikes in its world turn; a BDA is offered only on one recorded (6).
- **C. The lead card** shows the target kind's words to the players (4.1).
- **D. New types:** SEAL POW rescue, and SR-71 recovery for both profiles. SEAL's Photograph stays a side task (3.4).
- **E. A dead HVT** counts for "capture or kill" whoever killed him (5).
- **F. Detection** for the listening post and road watch: only the watched traffic itself (5).
- **G. The informant of a source meet** is named, described and shown in the order with his photo (4.3).

- **SEAL and Bright Light:** never used in a SEAL campaign; added to the rule `seal-not-used` (3.4).
- **SOG and Destroy:** a new SOG type, Target Acquisition, complete when the target is destroyed by any means (3.4).

No questions are open.

## 11. Progress

- **Step 1 built 16 December 2026:** `src/shared/targetKinds.json`, `targets` on every mission type of both profiles
  (River patrol support has none, as it goes in step 7), `src/shared/recipes.ts` (the types, `NEEDS`, `JUDGES`), and
  `tests/recipes.test.ts`. The test lists what is still to come (`RETIRING`, `TYPE_TO_COME`, `SIDE_TASKS_ONLY`), so
  each later step empties those lists. Source meet or extraction is renamed Source meet.
- **Step 2 built 16 December 2026 (the staff):** the staff are given each type with its target kinds in their words
  (`forStaff`, only kinds whose systems the enemy fields), never what builds them. The answer's `targetKind` is read
  leniently (`kindFrom`: by id or label against every kind of the type, so one the enemy cannot field now is refused
  as itself; a type with one kind takes it; an older answer with none takes the first offerable). The app sets aside a
  lead whose kind is not its type's or not offerable now, that has no grid when its kind needs one, or whose `trail` or
  `waterway` is not within 1 km of its grid (`kindMapProblem`, `AiService.kindLookups`: a trail of the Foot Patrol's
  route types; from the grid, water a boat can use that reaches the map's edge). Such a lead takes no room. When the
  team is left with nothing on its map, or too few to choose from, the staff are asked once more and told which leads
  were set aside and why; the second answer is kept only when it offers more. A plan step given as written is never
  refused for its kind's map needs. `MissionItem.targetKind` is schema step 21. Call-outs get their type's first kind from the
  app; follow-ons ask the staff for one, and a plan step given as written takes the first. The Briefing form and the
  Follow-on panel have an **About** choice; the agent's `get_briefing` lists the kinds and `give_follow_on` takes one.
  The S-3 Shop's lead card, the Briefing screen and the board (`BoardItem.about`) show `forPlayers` beside the type.
  A step 1 leak was fixed first (2eccb6e): the staff had been given each type's whole recipe.
  **Not yet:** the planner, the order and the close still work as before (steps 3 to 5), so a lead card may promise
  what is judged only from step 5 (a killed HVT on a "capture or kill" lead still fails until then). The single mission
  wizard has no kind until step 3.

- **Step 3 built 16 December 2026 (the planner and the lead's target):** `src/shared/leadTarget.ts`. The planner is given,
  on each lead, tasking, call-out or follow-on, `whatItIsAbout` (`targetForPlanner`: the kind, the systems to build it
  with that it may draft, where, the team's task and what never to make it), and the words `leadTarget` in
  `prompts.json`. The mission is built to one item only when it is clear: the call-out it answers, else exactly one
  accepted ordinary item of the team's on the map, else exactly one live one; a follow-on on its own day. A patrol, an
  item with no kind and a kind with nothing to place want no target. On every save (`MissionService.saveDraft`, so
  the planner's draft and a hand placement alike) the app marks the target: of the kind's systems, not background or
  scenery, with any point of it (its grid, and a route's start, end, waypoints or stages, since the app moves a route's
  ends) in the lead's 1 km square or the eight around it, the **nearest** to the lead's grid (not the first, as 4.2
  said), for a follow-on among the instructions new that day. It is not marked `followOn`: a player task new that day
  already is, and a target that is no task (an ambush's party) waits for the judges of step 5, so a follow-on with no
  task is still withdrawn and judged as before. The recipe's settings and
  documents are laid over it once, when it is marked, so a later edit stands: on the leader (`intelCarriers` the
  party's first classname, `intelChance` 100, `intelItems`) or in a boat's `cargoItems`. The mark is wanted only on
  day 1 and never again once an earlier day had it, since a party wiped out is left off the next day. When the plan
  misses a target the planner is asked once more (a second full planner call, both in the cost, never past the cycle's
  spending limit), told what it missed (`yourFirstPlanMissed`, `missedTargets` in `prompts.json`); the second plan is
  kept only when it misses less, and the first stands when the second call fails or places nothing. An empty plan is
  not asked again there (the player's flow plans an empty one once more itself). The old check that a call-out plan
  holds the call-out's systems is folded into the same retry. Still missing: a warning in the mission check (`missingText`), a count in
  `MissionView.targetsMissing` (nothing more for players), and `prepareMission` / `generateSingle` stop with a
  message for the game master. `tests/leadTarget.test.ts`.
  The single mission's wizard and its window choose the kind too (**About**, shown when the type has more than one
  the enemy can be given; `singleTypes`, `singleKinds`, `singleKind` in `src/shared/single.ts`): it is kept as
  `Mission.targetKind`, and its target may stand anywhere on the map, as it has no lead's grid. A type none of whose
  kinds can be given is not offered, and a kind no longer offerable falls back to the type's first.
  **Not yet:** the judges (step 5). Other instructions may still carry the ledger by their own
  default chance; the recipe does not take it off them. Other men of the leader's class carry it too (RW_2 matches
  carriers by class). E2E campaign runs can now stop at a missing target, and pay twice on a miss.
- **Step 4 built 16 December 2026 (the order):** the order and the FRAGO are given, on each lead, tasking, follow-on and
  a single mission (`whatTheMissionIsAbout`), the kind's `forPlayers` words as `about`, the recipe's `task` as
  `theTeamsTask` and its `orderNever` as `neverPromise` (`aboutFor` in `aiBrief.ts`), never what builds it. The target
  marked in step 3 is one of the order's tasks even when it is no player task (an ambush's party, a column of boats, a
  source to meet: `inTheOrder` in `photos.ts`), with the recipe's task words (an HVT reads "Capture or kill the named
  man" or "Capture the named man and bring him back alive"); one that is no player task is named by the lead's words
  and placed by the lead's square (`itemGrid`), never by the planner's name or the instruction's grid. A source meet's
  informant is named, described and shown with his file photo [decided G] (`namedInOrder`); an informant the planner
  adds beside the team's task still never is. The rule `order-keeps-to-the-recipe` (BLUFOR TOC) and a line in the
  order writer's instructions keep it to the words. A mark is believed only while it holds (`markHolds` in
  `leadTarget.ts`: its item still the team's, or a single mission's own type and kind as they stand, and of a system
  that builds that kind), and in the order only for an item the order is given; otherwise the instruction counts as
  unmarked, so a lead withdrawn after planning never puts the planner's name or square into the order, and never
  shows an informant. The informant's photo goes wherever the order's photos go (the S-3 Shop, the board, a single
  mission's Discord post). `tests/orderRecipe.test.ts`.
  **Not yet:** the judges (step 5) still decide as before, so an order may now give a task ("Kill every man of the
  party") that the close cannot yet confirm. A follow-on whose target is no player task (an ambush's party) is still
  withdrawn at issue in the real flow, since only a player task marks it `followOn`; the FRAGO request is ready for
  it, and step 5 opens the way. (Both done in step 5.)
- **Step 5, the judges: built (16 December 2026).** `src/shared/judges.ts` decides; `MissionService.close` gathers the
  facts. A mission built to one item with a kind (its call-out, its one accepted lead or tasking, a single mission's
  own type and kind) and each follow-on with a kind are judged by their recipe's judges (`recipeOutcome`): complete
  when every judge is met, or a side task of the recipe was done. The facts: the marked target on each of the mission's
  days that had it (a mark that still holds, `markHolds`) and its row in that day's own export, so a party wiped out on
  day 1 and left off day 2 still counts; the marked target's own player task done (with no mark, every player task, as
  before); a side task done; the team's reports confirmed by a recon photo within the lead's box (`inLeadBox`, or
  anywhere with no grid); the prisoners, rigged rounds and remains brought home as before. A judge that reads the
  target's row (`hvtAlive`, `hvtEither`, `partyKilled`, `boatsDestroyed`, `undetected`, `sourceMet`) is not met without
  a mark. An item with no kind (older leads) or several accepted items are judged as before (`taskingOutcome`).
  Unfinished lines read "Kill every man of the party in grid square 0418: not every man of the party was killed." The
  judged targets are kept on the closed mission (`Mission.judged`, `JudgedLine`) and laid into the after action report
  by `operationReport` (`withJudged`): a target that is a player task with more than `task` to judge gets its judged
  outcome; one that is no player task gets a line of its own, by the lead's words (`blurGrids`) at the lead's square
  (`itemGrid`), never the planner's name or grid, so the app and the boards show the same. `squaredReport` keeps a
  square or a mortar hunt's block as it is. **Follow-ons**: a follow-on counts as placed when an instruction is marked
  its target (`placedFor` in `leadTarget.ts`), so one whose target is no player task (an ambush's party) is no longer
  withdrawn at issue or at close, gets its FRAGO, and the planner stops being asked for it; one judged without a task
  by nothing that reads a mark (a snatch, an area, Eldest Son, the fallen: `playsWithNothingPlaced`) is played with
  nothing placed, while a road watch follow-on with a kind needs the traffic it watches placed, or it is withdrawn. **`needsTask`**: `RuleHistory`
  gains `judgedWithoutTask` (`judgedWithoutTaskOf` over the built-to recipe, the item found as the mark finds it,
  `itemBuiltTo`, so a tasking planned before it is accepted counts), beside the older flags, which step 7
  folds in; the rule's text names the exceptions. `tests/judges.test.ts` (each judge on RW_2-shaped rows, a party
  wiped out on day 1 of two, the report lines, and a follow-on ambush through the service).
  **What changed for the players:** a road watch with a kind is now judged by a report confirmed by a recon photo and
  by not being detected by the traffic, no longer by the debrief's traffic count alone; `task` judges the marked target
  alone, not every player task of the mission; `photoConfirmed` needs RW_2 0.9.29's recon photos; `hvtEither` and
  `sourceMet` are built now (a dead HVT on a "capture or kill" lead is done); an Eldest Son lead with a kind shows its
  cache "Done" once rounds were planted; a road watch follow-on with a kind and no traffic placed is withdrawn. **Not yet:** a follow-on of a type judged without a task with nothing placed still gets no
  FRAGO (as before).
- **Step 6, part 1, the new types: built (16 December 2026).** Kit Carson's `heard`, `hvtEither` and the informant in
  the order were done in steps 4 and 5. Three new types, each judged by `task` as RW_2 completes it [code]: **POW
  rescue** (`pow-rescue`, SEAL; kind `prisonersHeld`, POW, needs `homeBase`; RW_2 marks the site rescued once no
  prisoner is left held and at least one is out, fn_pwSpawn.sqf, so every surviving prisoner brought back), **SR-71
  recovery** (`sr71-recovery`, both; kind `blackBox`, SR-71, needs `turnIn`; recovered when the box is turned in,
  fn_srTurnIn.sqf) and **Target Acquisition** (`target-acquisition`, SOG; kind `strikeTarget`, Destroy; RW_2's Destroy
  is destroyed by any cause, its `Killed` handler, fn_dsSpawn.sqf, so air, artillery or the team on foot all count).
  Rules `target-acquisition-planner` / `-toc`, `pow-rescue-planner` / `-toc`, `sr71-recovery-toc` (rare). Its order is
  never to promise air or artillery. `TYPE_TO_COME` is empty. Tests in `tests/judges.test.ts`.
- **Step 6, part 2, the strike: built (16 December 2026).** `src/shared/strikes.ts`. In a full world turn the game
  master may propose an enemy site or force destroyed (rule `sog-air-strikes`); in a campaign whose profile has
  `strikes` in its guidance (MACV-SOG only, since only it has BDA) that is a strike (`isStrike`): at most one a turn,
  never on a night's turn, never on a site a mission not yet closed is built on (`strikeLimits` in
  `AiService.advanceWorld`; a second is refused, not applied). Every enemy site or force destroyed in a world turn has a
  responsibility of its own, **Enemy sites destroyed between missions** (`autonomy.ts`), so the game master may hold
  them; a campaign that held enemy routine holds these too until it says otherwise (`cleanAutonomy`). When one
  is applied (`AiService.decide`, also through `settle`), the app files the report the team hears (`strikeReport`, the
  words and grade in `guidance/sog.json` `strikes`: a Covey report, B-2, "Air strike", the site's grid, which players
  get as its square, and never what was struck), so the staff can offer a BDA on it. A BDA lead (kind `wreck`) is set
  aside unless a struck site (a wreck site, or an enemy record destroyed) lies within 300 m of its grid on its map
  (`wreckNear`, `KindLookups.wreck`), and the staff are told why; while nothing has been struck the staff and the
  follow-on are not offered BDA at all (`anyStruck`, `onlyOnAStrike`). Leads made by hand and plan steps are not
  checked. The Photograph goes on the wreck as before (`wreckageFor`); a site never in a mission leaves burned ground
  and a crater, the crater its target, and its wreck reads `how: 'unknown'`. In a SEAL campaign a site destroyed between missions is applied as before, with no report.
  `tests/strikes.test.ts`.
- **Step 7, clean-up: built (16 December 2026).** River patrol support is removed from SEAL's types. A campaign file
  with an old lead of that type still reads it (`choiceLabel` falls back to the id in words, "River patrol support")
  and judges it the old way, on its player tasks. The `RuleHistory` flags `snatch`, `roadWatch` and `recovery` are
  folded into `judgedWithoutTask`: `MissionService.builtToRecipe` reads a lead with no kind as its type's first kind
  where the close also judges it without a task (snatch, road watch, Eldest Son, recovery), so such an old lead is
  still exempt from `needsTask`; any other old lead is judged on its player tasks and still needs one. `patrol`
  stays, having no recipe. The close keeps `taskingOutcome` for an item with no kind, as section 7 says. The
  `RETIRING` list in `tests/recipes.test.ts` is gone.
