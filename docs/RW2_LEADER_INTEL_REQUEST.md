# Request to RW_2: intel the group leader always carries

**Requested, not built.** From the Recondo Wars Backend Manager (RWBM), 16 December 2026. Two new optional settings for
the Foot Patrol. A Foot Patrol that leaves them empty plays exactly as today.

## Why

The user's ambush missions: the team ambushes a party on a trail, and **the party's leader always carries its
documents** (a ledger, orders, a map). The other men may carry intel by the usual chance. The documents are a bonus:
turned in, they become intel for the next leads.

RW_2 cannot set this up today. `fn_intelDrop.sqf` has one `intelChance`, one `intelCarriers` list and one `intelItems`
list for the whole group, so a man passes or fails the same roll as everyone else. RWBM can make the leader's
classname a carrier at 100%, but:

- the others then get nothing, and
- the other men are picked at random from the same `unitClassnames` list, the leader's classname included
  (`fn_fpCache.sqf`, where the patrol is made), so now and then a second man carries the leader's documents too.

## What we ask

Two new Foot Patrol settings, rolled for the group's leader only (the first man, as the first classname always
leads):

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `leaderIntelItems` | array | `[]` | Item or magazine classnames the leader carries. Empty: the leader is rolled like everyone else, as today. |
| `leaderIntelChance` | number | `100` | Percent chance that he carries them. |

- With `leaderIntelItems` set, the leader gets **every** item in it (not one at random), and he is then left out of the
  ordinary `intelChance` roll, so he never carries more than his own.
- The rest of the group are rolled as today with `intelChance`, `intelCarriers` and `intelItems`.
- A cached patrol already keeps each man's loadout when it goes back to data (`fn_fpCache.sqf`), so his items must
  only be given the first time he spawns, as `fn_fpSpawn.sqf` does now for intel.

## Questions for the RW_2 side

1. **Who is the leader** once the first one is killed? RWBM's suggestion: only the man who spawned as leader carries
   them; nobody else picks them up.
2. **Other systems.** Area Patrol, Logistics Route porters, Boat Route crews and Convoy crews could use the same
   setting later (river interdiction: documents on a boat's crew). Foot Patrol first.

## What RWBM does with it

Once the registry lists `leaderIntelItems` on the Foot Patrol, the app puts the party's documents there for an ambush
target, and gives the rest of the men the usual intel chance. Until then it uses `intelCarriers` with the leader's
classname, as described above.
