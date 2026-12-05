# Request to RW_2: report what aircraft destroyed

**Built in RW_2 0.9.19 (December 2026) and read by RWBM** (`airKillsFrom` in `src/shared/afterAction.ts`). The user's answers to the questions below: civilians counted, player aircraft only, and crashes not counted.

From the Recondo Wars Backend Manager (RWBM), December 2026. This adds one new fixed result to the export. A
session with no aircraft, or where aircraft hit nothing RW_2 placed, plays and exports exactly as today.

## Why

The players call in air support by talking to other players who fly the aircraft. Many missions, MACV-SOG's above
all, are "find it and bring air on it". Today RWBM learns what air support did only from the team's debrief (the
support report, and "how" = air strike on each thing destroyed). The user wants the game to record it too, so that:

- a wreck site left by a strike is laid out as one (craters, burned ground) without anyone having to say so;
- the game master can judge a "find it and strike it" mission from what the game saw, beside the debrief.

The user chose to record **effects only**: what aircraft killed or destroyed among the things RW_2 placed. RWBM does
**not** ask for weapon releases to be logged (a `Fired` handler on player aircraft). A gunship's guns fire thousands of
rounds a minute, and that cost is not worth it.

## What RW_2 does today

- Each system has its own `Killed` handlers for its own counts (`kia`, `vehiclesLost`, losses and contacts). For
  example `fn_fpSpawn.sqf` around line 104 and `fn_cvSpawn.sqf` around line 247. They do not look at the killer.
- `fn_trackContacts.sqf` (around line 29) has **one** mission-wide `EntityKilled` handler,
  `RW_contacts_killHandler`. It works out the shooter: `_instigator`, or `_killer` when that is null, and the
  `effectiveCommander` when the shooter is a vehicle. It uses this to credit `enemyKilled` to the system whose men
  did the killing.

## What we ask

### 1. One more mission-wide `EntityKilled` handler (or a branch in the existing one)

When anything dies or is destroyed, check whether the killing was done from an aircraft:

```sqf
params ["_victim", "_killer", "_instigator"];
private _shooter = [_instigator, _killer] select (isNull _instigator);
private _aircraft = objectParent _shooter;
if (isNull _aircraft && {_shooter isKindOf "Air"}) then { _aircraft = _shooter };
if (isNull _aircraft || {!(_aircraft isKindOf "Air")}) exitWith {};
```

Count it only when the victim belongs to an RW_2 system (see 2). Credit the aircraft's crew by group callsign:
`groupId group effectiveCommander _aircraft`, or the shooter's group.

This runs only when something dies, never on a loop or per frame, so its cost is negligible. Do not add `Fired`
handlers for this.

### 2. Tag what each system spawns with its instruction ID

The handler has to know which instruction a dead man, vehicle or object belongs to. Please set one variable on
everything a system spawns or places, for example `_x setVariable ["RW_from", _id]`: units, vehicles, static guns
and a composition's target objects.

**This is the same tag the prisoner request asks for** (`docs/RW2_PRISONERS_REQUEST.md`, its section 3), so one
change serves both. Victims with no tag (Eden-placed units, terrain buildings) are not counted.

### 3. Report it in a new fixed result, `air`

Kept small whatever the size of the strike: men are counted per instruction, while vehicles and objects (which are
few, and which RWBM turns into wrecks) get one row each.

```
["air", [
  ["men", [                      // one row per instruction that lost men to aircraft
    [["from", "convoy_2_1"], ["count", 4], ["by", ["Hawk 2-1"]]]
  ]],
  ["destroyed", [                // one row per vehicle, gun or target object destroyed by aircraft
    [["from", "convoy_2_1"], ["class", "vn_o_wheeled_z157_01"], ["grid", "04600880"], ["seconds", 5321],
     ["aircraft", "vn_b_air_f4c_cas"], ["by", "Hawk 2-1"]]
  ]]
]]
```

| Field | Meaning |
| --- | --- |
| `from` | The instruction ID from the `RW_from` tag |
| `count` | Men of that instruction killed from aircraft this session |
| `class` | The destroyed vehicle's or object's classname |
| `grid` | Where it was destroyed, as an 8-digit grid (`RW_fnc_posToGrid`) |
| `seconds` | Mission time when it was destroyed (`round time`, as contacts use) |
| `aircraft` | The aircraft's classname |
| `by` | Group callsign(s) of the crew credited, or `""` |

With nothing destroyed from the air, leave the result out or send empty lists. RWBM treats both the same. As with
every result, put **no player names or Steam UIDs** in it.

Each system's own counts (`kia`, `vehiclesLost`, `destroyed` and so on) stay as they are. A truck killed by an
aircraft still counts in the convoy's `vehiclesLost`; `air` only says which of those losses were from the air.

## Questions for the RW_2 side

1. **Civilians.** Civilian Activity and the other civilian systems spawn people too. RWBM suggests counting them the
   same way (tagged, so they appear under their own instruction), since civilians killed by an air strike matter to
   the campaign.
2. **Friendly aircraft only?** RWBM suggests counting any aircraft whose crew is on a player side (the Home Base's
   trigger side), so an enemy helicopter's own losses are not credited to player pilots.
3. **Crashes.** An aircraft that crashes onto a target is the killer of whatever it lands on. RWBM suggests counting a
   kill only when the shooter was alive and in the aircraft when the victim died.

## What RWBM does with it

Once the registry lists `air` among the fixed results:

- wreck sites made from the results take `how` = air strike for the vehicles and objects in `destroyed`;
- the game master's evaluation is told what aircraft destroyed, per instruction, beside the debrief's support report;
- the after action report says what air support destroyed, as counts and kinds of thing. It never names the enemy
  systems the things belonged to.
