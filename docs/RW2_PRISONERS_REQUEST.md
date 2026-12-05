# Request to RW_2: report enemy soldiers brought back to base as prisoners

**Built in RW_2 0.9.19 (December 2026) and read by RWBM** (`prisonersFrom` in `src/shared/afterAction.ts`). The user's answers to the questions below: prisoners are enemies only, and a man who dies in base afterwards stays reported. HVT and POW captives stay out of it, so RWBM counts an HVT brought back toward a snatch itself (`prisonersTaken`).

From the Recondo Wars Backend Manager (RWBM), December 2026. This adds a new fixed result to the export. A session
where nobody brings an enemy back plays and exports exactly as today.

## Why

The user wants a mission type called a **prisoner snatch**: the team takes any enemy soldier alive and brings him back
to base, for example a man picked off from a Foot Patrol. It is not the HVT or POW objective. Those stay as they are.

RWBM only counts a tasking as done when the export confirms it. Today nothing in the export can confirm a snatch:

- HVT and POW report their own captives (`fn_objectiveCaptive.sqf`: state `extracted` once the captive is handcuffed
  and inside a Home Base turn-in cylinder). That covers only the people those objectives spawn.
- Foot Patrol leaves a handcuffed man in the world and drops him from the patrol (`fn_fpCache.sqf`, around lines
  25 and 108). Nothing is reported about him.
- Logistics Route counts `captured` the first time a carrier is handcuffed (`fn_lrTick.sqf`, around line 332). That
  is the moment of capture, not the man reaching base.

## What we ask

### 1. Watch for any enemy brought into a base, handcuffed and alive

A man counts once he is all of these at the same time:

- alive, and handcuffed by ACE (`ace_captives_isHandcuffed`)
- on a side hostile to the players (not civilian; see question 2)
- not a captive of an HVT or POW objective (those report already)
- inside a Home Base's **exclusion cylinder** (`exclusionRadius`, default 500 m; the user's choice of 4 December 2026, since the turn-in point at the module is not something players can see)

Count each man once. Credit the group that brought him in the way `fn_objectiveCaptive.sqf` does: the escort, then
the vehicle's commander, then the nearest player within 25 m.

### 2. Report them in a new fixed result, `prisoners`

One row per man, in the order they were brought in:

| Field | Type | Meaning |
| --- | --- | --- |
| `class` | text | The unit's classname |
| `side` | text | `east`, `guer` or `west`, as `str side group` gives it when he was taken |
| `from` | text | The instruction ID of the RW_2 system that spawned him (a Foot Patrol, Area Patrol, Logistics Route...), or `""` when he came from none, such as a unit placed in Eden |
| `takenGrid` | text | Where he was first handcuffed, as an 8-digit grid, or `""` if not known |
| `base` | text | The ID of the Home Base he was brought into |
| `broughtAt` | number | Mission time in seconds when he crossed into the area |
| `by` | text | The crediting group's callsign, or `""` |

Like `sensors`, it is a fixed result that RWBM reads by its ID. With no prisoners, either leave the result out or send
an empty list. RWBM treats both the same.

Please put **no player names or Steam UIDs** in it. A group callsign is enough, as the HVT and POW `extractedBy` do now.

### 3. Tag spawned units with their instruction ID

`from` needs each spawner to mark its units, for example `_unit setVariable ["RW_from", _id]`, in the Foot Patrol,
Area Patrol, Logistics Route, Generic, Static Defense, Reinforcements, Mounted QRF, Convoy and camp spawners. If that
is too much at first, `""` everywhere is still useful: RWBM can judge a snatch from the count alone.

## Questions for the RW_2 side

1. **Settled: the exclusion cylinder counts as "back at base".** HVT and POW extraction uses the smaller turn-in
   cylinder; the user chose the larger one for prisoners because the module's centre is not visible to players. A man
   counts the first time he is handcuffed and alive inside it, using `RW_fnc_hbContains` with the exclusion radius.
   `RW_hb_areas` already holds it (`[id, position, turn-in radius, exclusion radius, height]`, `fn_hbCreate.sqf`), so
   the check is the one `fn_objectiveCaptive.sqf` makes with the fourth element in place of the third.
2. **Civilians.** Should a detained civilian (for example a Bad Civi) be reported too, with side `civ`? RWBM can use it
   for a suspect brought in for questioning, but it is not needed for the snatch.
3. **A man who dies in base afterwards.** RWBM suggests he stays reported: he was brought back alive.

## What RWBM does with it

Until then a prisoner snatch is judged by the team's own debrief ("Enemy prisoners brought back to base alive"). Once
the registry lists `prisoners` among the fixed results, the export confirms it as well, and the after action report
lists them.
