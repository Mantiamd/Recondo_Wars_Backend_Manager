# Request to RW_2: report what each player did

**Not built yet.** From the Recondo Wars Backend Manager (RWBM), December 2026. This adds a new fixed result to the
export. A session with the module switched off plays and exports exactly as today.

## Why

The user wants a page for every player (`docs/PLAYER_PAGES_PROPOSAL.md`), read by the whole group in the app, on the
team boards and through `/me` in Discord. RWBM already works out each player's missions, days in the field, RON
nights, support sorties, and the times they were wounded, killed or missing, from its own records.

What happened to each player in the game itself never reaches RWBM. Today the export has only two kinds of row per
player:

- the RON saves (`ron` result, `players` rows), which RWBM carries back untouched;
- the Intel Turn-In visits (`fn_itTurnIn.sqf`, the `player` name and `uid`), counted per point rather than per player.

## What we ask

### 1. A new fixed result, `players`

One row per player who was in a BLUFOR slot at any time in the session. Each row is written when the export is.

| Field | Type | Meaning |
|---|---|---|
| `name` | string | The player's profile name (`name player`), as last seen |
| `uid` | string | `getPlayerUID` |
| `group` | string | `groupId` of their group, as last seen |
| `minutes` | number | Minutes in a BLUFOR slot this session |
| `distance` | number | Metres moved on foot, whole metres |
| `vehicleDistance` | number | Metres moved in a vehicle they drove or crewed |
| `shots` | number | Rounds fired (the `Fired` event handler, counting each round once) |
| `kills` | number | Enemy men they killed (`Killed` event handler, `instigator` the player) |
| `civilianKills` | number | Civilians they killed, the same way |
| `downed` | number | Times they went unconscious (ACE) |
| `deaths` | number | Times they died |
| `treated` | number | Times they treated another player (ACE medical actions given to someone else) |
| `photographs` | number | Photographs they took that a task accepted |
| `turnIns` | number | Intel Turn-In visits they made |

### 2. Keep it in the export only

None of this is needed in game. RWBM reads it after the session as it reads the other fixed results.

## How RWBM will use it

- **Players matched by name.** RWBM matches each row to a roster member by the profile name, and the user can pair any
  that do not match by name.
- **The Steam UID stays in the roster file.** If kept at all, it goes in `roster.sqlite`, like Discord ids. It never
  goes in a campaign file, a board, a history event or an AI view (the same rule as the sensors' planter UID).
- **Counts are added to each page's record.** Per campaign and in total, beside what RWBM works out today.
- **No AI job is given it**, and it reaches the boards only as counts.

## Questions for RW_2

1. Does ACE give a clean hook for "treated another player", or should that count be left out?
2. Should time spent as a spectator or in a JIP queue count towards `minutes`?
3. Is the `Fired` event handler too costly on a full server? If it is, `shots` can be left out.
