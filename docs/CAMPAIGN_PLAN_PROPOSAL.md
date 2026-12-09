# Campaign plans, and campaigns driven by an agent

A proposal, 8 December 2026. All five build steps are built: 1 (the campaign plan, by hand), 2 (road watch from the debrief, Eldest Son), 3 (`draftPlan`, words to a plan), 4 (the agent interface) and 5 (the follow-on during a RON); see *As built* at the end.

## Why

Today a campaign grows out of play. The game master AI moves the world on, the staff offer leads or taskings from the
intel, and the team chooses (SEAL Teams) or is assigned (MACV-SOG) one at a time. That stays, and it stays the default.

This proposal adds a **second way** of running a campaign: describe it in plain words, for example

> A 4–6 session campaign where a MACV-SOG recon team goes into Oscar Eight to watch vehicle traffic on a main supply
> route. They RON and are given a follow-on wiretap. In another session they place Eldest Son rounds in an NVA cache.
> Whenever they are detected, reinforcements come, and extra AA appears because air support will come to help them.

and have the app (or a Claude agent using the app) turn it into a **campaign plan** that the app's own AI jobs then work
to. A campaign with no plan runs exactly as it does today.

It is two parts, built in this order:

1. **The campaign plan**: an optional, per-campaign list of what should happen, with standing directions for this
   campaign only. Useful by hand, with no agent at all.
2. **An agent interface**: a way for a Claude agent outside the app to create a campaign, give it a plan and run it,
   through the same calls the window uses.

## What exists today, and why it is not enough

The levers a game master has now are all soft or app-wide:

- notes on a mission (`Mission.guidance`, the single mission's notes);
- the author's rules in `rules.json`, which hold for **every** campaign, so "reinforcements whenever detected in this
  campaign" cannot be said there without saying it for all;
- the enemy's orders from higher (`opfor.orders`) and enemy goals;
- leads and taskings written by hand on the Briefing screens.

None of these says "the second session is a wiretap". There is no order of events, no length in sessions, and no
setting a campaign can change for itself.

## Part 1: the campaign plan

### What a plan holds

- **Length**: a number of sessions, as a range (`4–6`). It sits beside the end date (`campaign.endDate`), not in place
  of it: the campaign is over when either says so. "Session" means one play session, which is one mission day (a
  cycle), so a mission of two days with a RON uses two.
- **Steps**, in order. Each step is one tasking the team should be given:
  - the mission type (from `missionTypes` in `guidance/<profile>.json`);
  - what it is about, in words ("vehicle traffic on the main supply route through the valley"), and optionally a map
    and an area or grid;
  - **when**: a session number, "after step N", or "after step N, during its RON" (see *Follow-on during a RON*
    below), or open (the game master puts it in when it fits);
  - **if it fails**: left to the game master, as now (the user, 8 December 2026). The staff are handed what is left
    (`unfinishedFromTheLastMission`) and the game master decides whether to follow it up or go on to the next step.
- **Open stretches**: a plan need not fix every session. Sessions with no step are run as today, from the intel. This
  is how a plan mixes with the normal flow: "session 3 is Eldest Son, the rest as it comes".
- **Standing directions for this campaign**: rules in the same shape as `rules.json` (text, role, scope, and an
  optional `enforce` block), held in the campaign and added to the app-wide rules for it alone. "Whenever the team is
  detected, reinforcements respond" is one.
- **System settings for this campaign**: overrides of the author's `settings` in `guidance/systems.json`, per system,
  laid on top of the profile's. "Extra AA appears when the team is detected" is
  `staticDefense: { spawnMode: "detected" }` (see *The example*, below).
- **Optional seeds for the world**: what must exist for the steps to make sense (a supply route with traffic, a phone
  line, a cache), handed to `setupCampaign` and `advanceWorld` so the target is in the world before the tasking is.

### Where it lives and who sees it

- In the campaign file (`setting` `campaign.plan`, JSON; checked by a `cleanPlan` in a new `src/shared/campaignPlan.ts`,
  in the style of `cleanEndDate`). It travels with the file.
- Edited on Campaign Setup in Dev mode, and in the wizard as an optional step **Campaign plan**.
- **It is the game master's side**: it says what is coming and what the enemy will do. Never on a player screen, a
  board, the guide's text or a player-safe view; players learn each step only as its tasking reaches them.
- **Never in the enemy commander's view.** The enemy does not know the players' next mission. Where a step needs the
  enemy to do something (traffic on a route), it reaches the commander the way everything else does: as world entities
  and, if wanted, the enemy's orders from higher.

### How the AI jobs use it

- **`findOpportunities`** (the staff) is given the step that is due as `theCampaignPlan` (the step's type, subject,
  map and area; never the plan's later steps). For MACV-SOG it issues that step as the tasking. For SEAL Teams the
  step's lead is one of those offered among others (the user, 8 December 2026), and the staff are told to give it the
  best intel, so the team is likely but not forced to choose it (in keeping with `seal-choice-of-leads`). A step the
  team passes over stays due for a later session.
- **`draftMission`** (the planner) is given the step's own words beside the tasking, so the plan's intent ("watch
  traffic", not "destroy the convoy") reaches the layout.
- **`setupCampaign`, `advanceWorld`** are given the seeds and the due step, so they put the target in the world in
  time, placing with the map tools as now.
- **`writeOpord`** gets nothing new: it works from the tasking, as now.
- **The app** works out which step is due from the plan and the closed missions (a `stepDue(plan, missions)`), stores
  nothing about progress, and marks a step done when the tasking built from it closes complete (`taskingOutcome`).
  A briefing item built from a step carries the step's id (`MissionItem.planStep`), so this is never guessed.

### Follow-on during a RON

The example wants a new task given overnight. Today `nextDay` builds the next day from the same instructions, with the
enemy's reaction added; a new tasking cannot arrive mid-mission. Two ways:

- **Simple (first)**: the follow-on is the next session's mission, set "after step N".
- **Later**: a step may be marked "during step N's RON". At `remainOvernight` the staff issue it to the team in the
  field, the planner adds its instructions to the next day beside the carried ones, and the order gets a short
  FRAGO. This needs `nextDay` to take added instructions and a FRAGO form per profile under `order` in
  `guidance/<profile>.json`. It is worth having without a plan too (a game master's own follow-on).

### Turning words into a plan

An AI job **`draftPlan`** (game master): given the user's paragraph, the profile, the maps, the mission types the
enemy can be given (`missionTypesFor`), the systems and their guidance, it answers a plan. The app checks it
(`cleanPlan`: types known and fielded, maps the campaign's, settings in the registry's allowed values, rules' `enforce`
blocks valid) and **shows it for the user to change and accept**; it is never applied on its own. Anything it cannot
place (a mission type the app does not have, a system the enemy does not field) is listed as "not possible yet",
never quietly dropped. Usual schema limits apply (`SCHEMA_LIMITS`); steps are a list of plain objects with required
fields.

## Part 2: the agent interface

A Claude agent (Claude Code, or any MCP client) should be able to do what a game master does in the window:

- list campaigns, create one (profile, maps, enemy, team, people), set its plan;
- run the game master's stages (`buildWorld`, `prepareMission`, `remainOvernight`, `closeCycle`) and read what the app
  reports;
- read the Game Master views;
- decide proposals held under Approvals.

**Game master only** (the user, 8 December 2026). The agent never does the team's part: it never chooses a lead or a
patrol, answers a call-out, sets who goes or who is in support, writes `rw_import.txt`, pastes or reads results, or
fills in a debrief. Those stay with the players, in the window or on the boards. This is enforced, not asked: the
server does not offer those calls at all, and a chain it starts stops where the team must act (`choose`, `callOut`,
the party), as it does in the window, waiting for the players.

**How**: a small MCP server started by the app (or by a `--agent` entry beside the e2e one), whose tools are the
calls in `src/shared/apiChannels.ts`, already used by the preload and the e2e runner through `makeApi`. No second
copy of the campaign logic. It listens on the local machine only.

**Rules it keeps**, the same as every other path:

- every write goes through the change service; the agent's own changes are actor `agent` in the history;
- the model never writes to a campaign: a plan the agent drafts is a proposal the user accepts, and the app's AI jobs
  work as now;
- the spending limit per cycle holds; the agent's own model use is the agent's, not counted there;
- it never acts for the team (above);
- it never runs `--scheduled`, never publishes boards without the Game Master's setting, and never writes into RW_2.

An agent mainly adds convenience over Part 1: talk the plan through, ask questions, start the game master's stages.
The same paragraph pasted into `draftPlan` in the window gives the same plan.

## The example, against what the app does today

| Asked for | Today | What this proposal does |
|---|---|---|
| MACV-SOG, Oscar Eight, 4–6 sessions | Profile and map exist; the end is a date | Plan length in sessions |
| Watch vehicle traffic on a supply route | Road watch type and convoys exist, but no task in the game confirms it, so `needsTask` flags it and it closes unfinished | Road watch completed from the debrief (below) |
| RON, then a follow-on wiretap | RONs and wiretaps exist; no new task overnight | "After step N" first; RON follow-on later |
| Eldest Son into an NVA cache | RW_2's module exists; the app neither writes nor reads it | Eldest Son mission (below) |
| Reinforcements whenever detected | Works: Reinforcements fire on detection; rule `sog-reinforcements-at-objectives` | A standing direction to cover every objective (`cover`) |
| Extra AA when detected | Works in RW_2 (below); SOG's guns are set to `timer` | Campaign setting `staticDefense.spawnMode: detected` |

### AA when the team is detected

RW_2's Static Defense in `detected` mode (`fn_sdWatch.sqf`) spawns every gun once **the crew side as a whole** knows
about a player well enough (`detectionThreshold`), so a patrol, tracker or sentry spotting the team sets it off, not
only the gun crews. The one limit is that the spotted player must be within `triggerRadius` (800 m by default) of one
of the guns, below `triggerHeight`. Guns appear nearest the team first, and one with a player within `safetyRadius`
(200 m) is skipped. So "AA comes up when the team is detected" needs no change in RW_2: the campaign sets
`spawnMode: detected`, and, if detection farther away should count, a larger `triggerRadius`. The rule
`static-defense-detected-apart` (each gun 300 m from every objective) already applies in that mode.

### Road watch, completed from the debrief

The game reports no task for watching a road, so a road watch can never be confirmed today. Like the prisoner snatch,
let the team's debrief complete it: a question for road watch missions ("vehicles seen: how many, what kind, which
way, when") in `guidance/<profile>.json` `debrief`, and `taskingOutcome` taking a road watch as complete when the
team reports traffic. The game master evaluation can compare the report with the convoys actually sent. `needsTask`
exempts it as it does the snatch (`RuleHistory`). If RW_2 later reports what a team saw of a convoy, that wins.

### Eldest Son

RW_2's Eldest Son is a settings section (one module per mission, placed in Eden): players plant rigged rounds on a
dead enemy soldier or into a container, the first plant completes the result, and the supply chance is exported and
can be sent back. To make it a mission:

- a mission type `eldest-son` in both profiles' guidance (the user, 8 December 2026: both, but more likely for
  MACV-SOG; the SEAL profile's guidance and a profile note in `guidance/systems.json` say it is less often given),
  with a cache as its target, so the planner puts a cache composition and its guards down without destroying it (as the author's guidance
  in `guidance/systems.json` already says);
- the app writes the `eldestSon` section in the import (until now only `weather`, `ron`, `sensorSystem` and
  `emplacedMunitions` are written), carrying the campaign's last exported supply chance;
- the result read into the after action report (a plant made) and the tasking's outcome, and the supply chance kept
  in the campaign and given to the game master and the enemy commander (the enemy learns its ammunition is bad when
  rounds go off; `enemyKnows` covers it);
- the base mission must hold the module; the mission check warns when the registry or the last export shows it is
  missing.

## Build order

1. **Campaign plan, by hand**: `campaignPlan.ts` (shape, `cleanPlan`, `stepDue`), storage, the Campaign Setup editor,
   per-campaign rules and system settings merged where rules and author settings are read today, and the plan handed
   to the staff, planner and world jobs. Tests: a campaign with no plan builds the same requests as before; the plan
   never reaches the enemy commander, a player view or a board; a step's tasking marks it done.
2. **Road watch from the debrief** and **Eldest Son** (both useful with no plan).
3. **`draftPlan`**: words to a plan, checked and shown for review.
4. **The agent interface** over `apiChannels.ts`.
5. **RON follow-on** (FRAGO and added instructions in `nextDay`).

## Decisions (the user, 8 December 2026)

1. A failed step is left to the game master, as now.
2. For SEAL Teams a planned lead is offered among others.
3. Eldest Son for both profiles, more likely for MACV-SOG.
4. The agent is game master only: it never chooses missions, who goes, or anything else that is the team's to do.

## As built (step 1, 8 December 2026)

Where the build differs from the design above:

- **Order and sessions only.** Steps are taken in list order, and a step may name the earliest session it can come
  in; there is no "after step N". The RON follow-on is still later work.
- **A step is settled when its mission closes, finished or not.** The game cannot confirm a road watch yet, so
  waiting for "complete" would stall a plan at its first road watch. One that went out and was not finished is handed
  to the staff as `lastStepNotFinished`, and the game master decides on a follow-up (decision 1). A SEAL lead for a step
  that is passed over, or goes stale, comes due again.
- **The editor is a Game Master screen, Campaign Plan**, not on Campaign Setup: the plan says what is coming and what
  the enemy will do. The wizard step waits for `draftPlan`.
- **Directions are game master rules only.** A TOC rule would reach the players' order, and an enemy commander's
  would tell the enemy what is coming. Their app checks are limited to those that judge a mission on its own
  (`forbidSystems`, `alone`, `cover`, `near`, `maxCount`).
- **The enemy commander is given nothing of the plan.** The game master keeps the world ready for it.

## As built (step 2, 8 December 2026)

- **The road watch question is common, not per profile**: `trafficWatched` in `guidance/debrief.json`, SALUTE rows,
  asked only after a mission built to a road watch (`missionTypes`). SOG's existing free-text `roadWatch` question
  stays as it was, asked on every SOG mission. Traffic reported completes the tasking; with none, the mission is
  judged as before, so a road watch that also had a task the game confirmed is not made worse. The type now needs a
  Convoy or a Logistics Route among the enemy's systems (SOG never fields a Boat Route), and the planner is told to give the watched
  route traffic (`road-watch-traffic`).
- **Eldest Son is judged on rounds planted** (`itemsPlanted`, added up over the mission's days), not the result's
  status. RW_2 does not report where a round went, so one left on enemy dead completes it as well as one in the
  cache. The cache is a Generic objective, which has nothing to complete, so the after action report shows it
  "Not done" beside the line on rounds planted.
- **The supply chance is carried, not shown**: kept from each export and sent back with the side and ceiling. It is
  not yet given to the game master or the enemy commander, and the detonations are not read at all; both wait for a
  need.
- **The module warning** looks at the exports only: an Eldest Son mission is warned about until one export has carried
  the result.

## As built (step 3, 8 December 2026)

- **On the Campaign Plan screen, not yet in the wizard.** The user writes their description under *Draft From Your
  Words*; the draft is shown with its summary, steps and a *Not possible yet* list, and *Use This Draft* puts it in the
  editor below, unsaved. A new campaign gets its plan there once it is made; a wizard step is still to come.
- **The draft is kept until it is looked over** (`setting` `campaign.planDraft`), since the call is paid for and takes a
  while. Nothing but the screen reads it; saving a plan or *Discard Draft* clears it.
- **Directions carry only `forbidSystems`** as an app check from the model; the other checks are set by hand.
- **Grids are left empty** unless the words give one: the job has no map tools.
- **A redraft** is given the plan so far with ids and statuses, and the steps whose story has begun (done, gone out to,
  in hand) are kept exactly as stored, so no lead or tasking loses its step.
- **Static Defense's detected mode** changed in RW_2 since this proposal was written (3751a2e): only a crew-side unit
  within 2 km of a gun trips it, so "AA when the team is detected" holds near the guns, not anywhere on the map.

## As built (step 4, 8 December 2026)

- **The agent opens the app itself** (the user's choice), as the campaign tests do: a third Electron entry with no
  window, started by Claude Code from the project's `.mcp.json`. It takes the app's single-instance lock for each tool
  call, so it never works beside the window on the same campaigns, yet never keeps the app or the hourly scheduled run
  out between calls (Claude Code keeps it started all session).
- **No network listener and no MCP library.** A small launcher (`scripts/agent.cjs`) speaks the protocol on stdin and
  stdout and relays it to the app over a named pipe, since Electron's main process on Windows cannot read stdin.
- **28 tools** (29 with step 5's `give_follow_on`), each a call of the app's own API: campaigns, the world (edits recorded as the agent's), the briefing,
  the enemy's assets, the plan and its drafts, building the world, getting a mission ready (it stops where the team
  must act), the game master's AI jobs one by one, Approvals, autonomy and the spending limit, the end date, the enemy's
  orders, the Campaign Record and the journal. The team's calls are not there at all.
- **Not offered either**: closing a mission (it carries the team's debrief) and the night out (the team's report), so
  the after-mission chain stays the team's, on After Action; publishing boards; and approving everything at once
  (decide one by one, or settle as running straight through does).

## As built (step 5, 8 December 2026)

- **Three sources, one check** (the user's choice: the plan, the game master by hand, and the staff now and then). A
  plan step marked *during the night out of the step before* is given when the team's mission went out to that step
  and remains overnight, once the step's own session and map allow; otherwise it comes as the next session's, as in
  step 1. A step due must be given: if the staff give nothing, or their version of it cannot be held, the step goes as
  the plan has it. The staff (`followOn`, the BLUFOR
  TOC) give one about one night out in four, within 3 km of the team's tasks (`followOn` in each profile's guidance;
  both numbers are a starting point to change; the distance is measured from the team's tasks, or its own tasking's
  grid when it has none, and never from a plan step's own grid). They hear what the team has done on the days so far.
  Whichever gives it, `prepareFollowOn` checks it.
- **An order, not a lead.** It is issued accepted and is never chosen, counted against room or taken for the
  mission's own tasking (it is not "ordinary", like a call-out). The team does not answer it; a task it does not do is
  judged unfinished.
- **Judged on its own tasks.** The app marks every player task new on the follow-on's day as the follow-on's,
  whoever placed it, so the game master can place it by hand. At the close the mission's own tasking is judged on the
  rest and each follow-on on its own, each by its own type (a road watch from the debrief, Eldest Son from the
  rounds, a snatch from the prisoners). A follow-on with no task placed when its day goes to the game is withdrawn
  then, and one with no task at the close is withdrawn unplayed; neither settles its plan step. One held for the game
  master and approved after the night's draft says a task is still wanted.
- **Heard of with its FRAGO.** The team's lists, the Operations Map, its board and Discord show a follow-on only once
  its FRAGO is written (`followOnHeard`); before that, and when it is withdrawn unplayed, it is the game master's.
- **The FRAGO** is a form of its own per profile (`order.frago`), written from the order and the follow-on's task
  only, kept beside the order (`Mission.fragos`), shown to the team in the S-3 Shop and on its board.
- **The night's chain** is: the day accounted for, the night's world turn, the staff asked (once a night), the next
  day drafted with the follow-on's objective, then the FRAGO. A follow-on the planner placed nothing for gets no
  FRAGO; the Mission Builder says so.
- **Not done yet**: Discord does not announce a FRAGO, and the unit's journal is not given it.
