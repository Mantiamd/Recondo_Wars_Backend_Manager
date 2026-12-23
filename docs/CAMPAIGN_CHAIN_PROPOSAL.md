# Proposal: the campaign chain (find, fix, finish)

Built: all five steps (18 December 2026). Its six questions were settled the same day (section 13). From the user's direction of 18 December 2026, after the Co Chien campaign: "everything is very
scatterbrained and not really connecting… everyone is kinda lost." It says how a campaign would run toward one goal,
with each mission's result opening the next, and at most two leads on offer.

**Marks**, as in the other proposals:
- **[code]** read in this app or in RW_2's source or registry
- **[decided]** the user's decision
- **[proposed]** this proposal's suggestion, for the user to accept or change

## 1. The problem

What the players of Co Chien saw [code: the campaign file, 18 December 2026]:
- **No goal they were told.** The background brief says higher wants the detachment to "find the local Viet Cong
  apparatus, and then go after it directly". The campaign plan names a session 4 raid on the district leadership or
  the supply network's main node, but the plan is the game master's and never reaches a player view (tests hold it
  so).
- **Too many leads, on different threads.** Four leads on day one: a tax post (twice), the sampan crossing and the
  finance man's house. Four more after mission 2: a source meet, another tax post, a snatch of a search party and the
  crossing again. Two of the first four were still open beside them (SEAL `maxActive` is 5).
- **A result opened nothing.** Mission 2 found the finance man's house. The next round offered no raid on it, because
  the staff saw in the true world that he had moved. Fixed on 18 December (9b7decb: leads follow what the unit knows),
  but nothing ties a lead to what the team brought back.
- **The staff can invent a yield.** SEAL Teams have the intel sources "Captured documents" and "POW interrogation",
  and the staff may file under them whether or not the team captured anything. MACV-SOG has neither source.
- **The plan's steps wait for the clock, not for results.** A step is settled when its mission closes, finished or
  not, and the next comes due by session number (`planProgress`).

## 2. How a campaign should play out [decided 18 December 2026]

1. **One goal, and the players are told it.** For example: "The VC tax network in Co Chien feeds the local guerrillas.
   Find the man who runs it and take him."
2. **Three stages.**
   - **Find:** missions that gather intel on the goal (ambush a tax party for its papers, snatch a courier, meet a
     source).
   - **Fix:** missions that confirm where the target is (recon the place, photograph it, find out if he is there).
   - **Finish:** the final mission (raid it, capture him).
3. **Each result opens the next step.** After a mission the team gets one clear report: what it found and what it
   means.
4. **A failure gives another way to the same piece.** No papers from the ambush: meet the trader instead. The house is
   empty: that is the news, and the team goes back to finding where he went.
5. **Two leads at most, both toward the goal.** The next step, and at most a second way to reach it. The user: "I
   think there should be 2 leads and no more… before had about 4 leads but it made it all feel unconnected to the same
   ending."
6. **Every order and report says how it connects.** The board shows the goal, what is known and what is still missing.

The Co Chien story told that way:
- **Mission 1, ambush a tax party.** The team takes the collector's ledger and turns it in. Report: "The ledger shows
  the money going to a house in Ap Trung Hoa."
- **Mission 2, recon the house.** The team photographs guards at the door. Report: "Confirmed: the finance man sleeps
  there."
- **Mission 3, raid the house.** The team captures him. The goal is done.

## 3. The goal: the campaign objective [proposed]

A new record, `campaign.objective` in the campaign's `setting` table:
- **`entity`**: the world entity that is the target: a character (an HVT such as Tu Lanh) or a site (a cache, a
  landing, a camp). The truth stays on the entity. Where he is now is wherever the world says.
- **`words`**: the goal in the players' words, written once: "Find the district finance cadre who runs the canal tax,
  and take him alive." Never the entity's grid or the game master's notes.
- **`finish`**: the mission type and target kind that finish it, from the recipes: a raid on `namedManAlive` or
  `namedManEither`, a raid on a `site`, a cache search.

Who sees what:
- **The players** see `words` only: on the board, in the S-3 Shop and in every order. It is not the campaign plan, and
  the plan stays the game master's.
- **The game master's jobs** see the whole objective.
- **The staff** see `words`, the stage and the chain so far (section 4), never the entity's true place.
- **The enemy commander** is never told the team's objective. He learns he is hunted only through his own beliefs, as
  now.

Who picks it [decided 18 December]: the game master AI proposes it when it lays out the world (from the people and
sites it made), and the user can change it on the Campaign Plan screen. A plan whose last step is a raid sets `finish`
from that step.

How many yields the find stage needs is set per campaign [decided 18 December]: `yieldsNeeded` on the objective,
default 1, shown on the Campaign Plan screen.

## 4. The chain [proposed]

Like the plan's progress, **the chain is never stored. It is worked out** from the leads, their missions and what each
brought back.

### 4.1 Each lead belongs to a stage

A lead or tasking gains `stage`: `find`, `fix` or `finish` (a new column, the next schema step). The types and kinds
each stage may use, as data in `guidance/<profile>.json`:

| Stage | SEAL Teams | MACV-SOG |
|---|---|---|
| Find | Ambush (party, with its ledger), prisoner snatch, source meet, river interdiction (boats, ledger in cargo), cache search | Prisoner snatch, wiretap, road watch, area recon |
| Fix | Area recon, listening post, at the place the find pointed to | Area recon, at the place the find pointed to |
| Finish | The objective's `finish`: a raid on the man or the site | The objective's `finish`: a raid, Target Acquisition on a site |

### 4.2 What passes each stage

The app judges these itself. A stage passing is **not** the same as the recipe's judge: an ambush is complete only
when every man is killed [decided 16 December], but the find passes as soon as the ledger comes home.
- **Find passes** once the campaign's `yieldsNeeded` yields have come home (section 3; default 1). A yield is one the
  game confirms on any of the mission's days:
  - documents turned in at an Intel Turn-In: a turn-in visit's `items` holding a recipe's document class, such as
    `rw_inv_ledger` [code: `afterAction.ts` reads `turnIns` → `items` as class and count; the class says what it is,
    not which party it came from];
  - a prisoner brought home: the `prisoners` result or the debrief [code: `prisonersFrom`, the snatch judge];
  - a source met: the `sourceMet` judge [code];
  - for MACV-SOG, a line tapped (the wiretap's `tapped`) or a report confirmed by a recon photo [code].
- **Fix passes** on the team's own report that the place is occupied, confirmed by a recon photo within 300 m of the
  objective's place [code: `photosConfirm`, the `photoConfirmed` judge]. It is the team's word, borne out by its
  photo. The app never announces "he is there" (a photo never writes a report for the team [decided 15 December]).
- **Finish passes** on the objective's recipe judge [code: `judges.ts`]. Then the campaign's goal is done.

### 4.3 A yield becomes the next lead's report

When a find passes, **the app files the report the yield gives**, as it files the Covey report after a strike [code:
`strikeReport`]:
- **Its source** comes from what came home: "Captured documents" for a ledger, "POW interrogation" for a prisoner,
  the source's own network for a meet. MACV-SOG gains the first two sources (it has neither today).
- **It points at** the objective's place as the world has it then (the truth, since the documents or the prisoner
  would know). The last yield the find needs gives the 1 km square. An earlier one, when `yieldsNeeded` is more than
  1, gives only a wider area: the 2 x 2 block of squares around it, as the mortar hunt's area is given [code:
  `blockOf`]. Never more than the square.
- **Its words** [decided 18 December] are written by the game master AI: what the documents, the prisoner or the
  source would plausibly give, in character. The app fixes the source, the grade and the area, and refuses words that
  give more than that area (`blurGrids`, and a check that no other grid or place name beyond the area is given).

The staff are then told the stage is `fix` and must offer it resting on that report (`basis`), in the square it gives.

**The staff may no longer file "Captured documents" or "POW interrogation" themselves**: they leave `staffSources`,
as the sensor source did [code: `staffSources` in `aiWorld.ts`]. Only a real yield writes them.

### 4.4 When a stage fails

- **Find, nothing came home:** the stage stays `find`, and the staff offer another way to the same piece. The
  follow-up already works this way [code: `unfinishedFromTheLastMission`].
- **Fix, the place was empty or not confirmed:** the team's debrief says so. The stage goes back to `find`, and the
  staff are told the last fix found nothing.
- **Finish, the man was not there or got away:** the same, back to `find`, with "he has moved" as the news. The goal
  stays.

## 5. Two leads, both toward the goal [decided; details proposed]

- **SEAL Teams: at most two leads**, both of the current stage, two ways to the same next piece. `maxActive` goes from
  5 to 2; `minOnOffer` 2 stays, so the team always has a choice of two.
- **MACV-SOG: one tasking**, as now (`maxActive` 1, assigned one target at a time [decided 2 December; kept 18
  December]).
- **Still outside the count, as now** [code]:
  - a call-out (an emergency, not part of the chain; section 8);
  - a follow-on (given in the field);
  - a lead that replaces an old one (the old one is withdrawn).
- **No extra room for leads on other maps.** Today a team whose leads all lie on other maps gets one more past the
  limit [code: `onMap`]. In a chain, the next step is wherever the chain points, so this goes.
- **The staff are told** the objective's `words`, the stage, the chain so far and the report the next step rests on.
  They answer `stage` on each lead, and the app sets aside a lead not of the current stage, with the reason, as it does
  a lead of the wrong kind [code: `setAside`].

## 6. What the players see [proposed]

- **The Objective panel**, at the top of the board and the S-3 Shop:
  - **The goal:** `words`.
  - **What we know:** one line per stage passed, each with its report ("3 Feb: ledger taken from the tax party points
    to grid square 0202").
  - **What's next:** "Find out if he is there."
- **Every lead says how it connects:** "This is the next step toward the objective: the ledger points here." The staff
  are told to write it, and the stage is shown on the lead card.
- **The order** is given the objective's `words`, the stage and the report the mission rests on, as `theObjective` and
  `whyThisMission`, so paragraph 1 says where this mission sits.
- **The after action report** says when a stage passed: "This gave us: the ledger names a house in grid square 0202."
  Squares only, as every player view [code: `squares.ts`].

## 7. When the target moves [proposed]

This is what went wrong in Co Chien: the man moved between the fix and the finish, and nobody heard.
- **The enemy may move the objective** between missions, through the game master's world turn as any entity
  [code: `advanceWorld`], **once per chain, and only after the team was detected near it** [decided 18 December], so
  it is the enemy reacting, not the game dodging. The app holds it: `checkProposal` refuses a second move, or one
  with no detection near the objective's place in an earlier mission's results [proposed].
- **The players hear it only by finding out.** The finish lead stays where the team last had him (9b7decb). The raid
  finds the place empty or thinly held, the after action report says so, and the stage goes back to `find` with "he
  has moved" as the news.
- **An HVT still never moves within a mission** [decided 16 December]. This is a move between missions, of the world
  entity.

## 8. What is not part of the chain [proposed]

- **Patrols, call-outs and RON days** do not move the chain. A call-out is an emergency that replaces the next mission
  and leaves the chain where it was [code: `takeCallOut` puts a selected lead back on offer].
- **A follow-on** may be the chain's next step when the staff give it during a night out and it is of the next stage.
  Then it counts like a lead.
- **One chain per campaign, shared by every team.** Any team's yield passes the stage. With several teams, both leads
  may go to different teams (the 3 km apart rule still holds [code: `apart`]).

## 9. Which campaigns get it [proposed]

- **A campaign without an objective runs exactly as before.** The tests that hold "a campaign without a plan runs as
  before" stay true.
- **New campaigns:** the wizard has the game master AI propose an objective as it lays out the world, on by default;
  the user may change it or switch it off there [decided 18 December].
- **Old campaigns:** none until one is set on the Campaign Plan screen. Their open leads are left to run out.
- **Single missions:** none.
- **With a campaign plan:** the plan's last step can be the finish, its length paces the chain, and its directions
  still hold. The plan's other steps are passed over while a chain runs, so the two never pull different ways.

## 10. Co Chien now [code: the campaign file, 18 December 2026]

Sessions 1 and 2 are played, and 2 of the plan's 4 remain.
- **The objective:** Tu Lanh, the district finance cadre (the obvious one: the plan says leadership or the main supply
  node, and every thread points at him).
- **Mission 2 counts as a fix:** the team found and photographed his house (the game master counted the photo after
  RW_2's camera check lost it).
- **So the next step is the finish:** raid the house. But he left it on 4 February for the Loc My camp. The raid would
  find his guards gone, the stage would go back to `find`, and there would be no session left for a fix and a finish.

Two ways to finish Co Chien well:
1. **Lengthen the plan to 5 or 6 sessions.** Session 3 raids the empty house. Session 4 is a find (the trader meet:
   the books went south to Loc My), session 5 the fix at Loc My, session 6 the finish.
2. **Keep 4 sessions and offer the two leads the team's picture supports:** the raid on the house, and the trader meet
   (she knows the books went to Loc My). Session 4 is then the finish wherever the chain stands.

Decided 18 December: way 2, the 4 sessions kept.

On switching Co Chien over, its six other open leads would be withdrawn, with the reason "the detachment is now
working one objective", so the board shows only the two.

## 11. What is reused [code]

- `basis` (a lead rests on reports) and `replaces` (a sharper lead withdraws the old one).
- `unfinishedFromTheLastMission`: the follow-up after a failure.
- The recipes: documents on the party's leader or in a boat's cargo, target kinds, judges (`sourceMet`,
  `photoConfirmed`, `prisoners`, `hvtAlive`, `hvtEither`), `markHolds`, and the lead's target marked on save.
- Recon photos: `photosConfirm` and the team's own reports.
- `strikeReport`: an app-filed report with fixed source and grade.
- `staffSources`: sources the staff may not use.
- The campaign plan's steps, length and directions, and the Campaign Plan screen.
- The 18 December rules: leads follow what the unit knows; beliefs keep to the team's own word.

## 12. Tests [proposed]

- **Unit tests** for the chain worked out from leads and results:
  - each stage passing and failing;
  - a ledger turned in on day 2 of a mission;
  - a prisoner from the debrief only;
  - the objective moving.
- **Request tests:** the staff get the stage and the objective's `words` and never its place; the order gets `words`
  and the stage; the enemy commander gets neither.
- **Two leads:** no third is ever offered, and a lead of the wrong stage is set aside.
- **The yield report:** filed once per yield, square only, under the right source; the staff can no longer file those
  sources.
- **End-to-end:** a simulated run takes no recon photos, so a fix could never pass there. The e2e harness would need
  to make the photos for a scripted recon (the E2E session's code), or the chain is tested through a fix in Arma
  runs only.

## 13. Questions settled 18 December 2026

1. **Who picks the objective:** the game master AI proposes it when it lays out the world, and the user can change
   it on the Campaign Plan screen.
2. **MACV-SOG:** keeps one assigned tasking at a time. Only SEAL Teams choose between two.
3. **Yields before the fix:** set per campaign (`yieldsNeeded`, default 1). Earlier yields give a wider area, the
   last the square (section 4.3).
4. **The yield report's words:** the game master AI writes them, under a rule; the app fixes the source, the grade
   and the area, and refuses more.
5. **The enemy moving the objective:** once per chain, and only after the team was detected near it.
6. **New campaigns:** on by default. Old campaigns only when the user sets an objective.

7. **Co Chien:** keeps its 4 sessions. Session 3 offers two leads, the raid on the house and the trader meet; session
   4 is the final raid wherever the chain stands, even without a fresh fix (section 10, way 2).

## 14. Build order [proposed]

1. **The objective:** the record, the game master's proposal of it, the Campaign Plan screen, the Objective panel on
   the board and the S-3 Shop, and the order. **[built 18 December 2026]** Not yet: a plan whose last step is a raid
   setting `finish` from that step, and the game master's jobs being given the objective (`gmObjectiveView`).
2. **Stages on leads, and two leads:** the column, the staff told the stage, the limit, and setting aside a lead of
   the wrong stage. **[built 18 December 2026]** Changed from section 5: the app stamps a lead with the stage it fits
   rather than the staff answering `stage` (SOG's area recon is in find and fix, SEAL's cache search in find and
   finish). Until step 3 a stage passed when a lead of that stage closed complete. Recovery of the fallen and the BDA
   are outside the chain (offered at any stage, no stage of their own). The plan's step is never set aside for its
   stage. The limit holds on the AI's paths, for the whole campaign (the user, 18 December 2026, after step 5: teams
   share what they know, so every team's leads count together, and a chain lead is no team's until one selects it); a lead made by hand on the Briefing screen keeps the guidance's limit
   and (since step 5) gets the stage it fits now. An open lead of a stage passed is withdrawn. A new target (not new words) starts a new chain.
3. **Yields:** working out find, fix and finish from the results, the app-filed yield report, and the sources taken
   from the staff. **[built 18 December 2026]** The user's choices that day: the game master AI places an objective
   that has no grid on its world turn; the app files the yield report at close in words from the guidance (a rewrite
   by the game master AI is not built yet); one mission is one yield however much it brought; cache search, wiretap,
   road watch, recon and a source meet yield when their mission is judged complete, so SOG gained the sources
   captured documents, prisoner interrogation and wiretap transcript. At close a mission built to one lead of the
   stage now keeps a `chainStep`: at find whether it yielded (documents of the recipes turned in, else a prisoner,
   else judged complete), at fix whether a report of the team's confirmed by a recon photo lies within 300 m of the
   objective, at finish whether it was judged complete. A lead marked complete no longer moves the chain by itself.
   The last yield's report points to the objective's 1 km square, an earlier one to the 2 x 2 block around it in words
   with no grid; a yield that came home before the objective had a place is reported once it has one. While the chain runs the staff may not file under captured documents or prisoner interrogation, are
   shown the yield reports past find, and a world turn may not destroy, withdraw or remove the objective.
4. **Failures and the moving target:** back to find, "he has moved", and the enemy's limit. **[built 18 December
   2026]** The user's choices that day: a fix or finish that fails goes back to find only when the objective has
   moved away (more than 300 m from where the chain's last yield report placed it); one that failed with it still
   there stays at its stage for another try, unlike section 4.4. The new find needs one yield. "Near" for the enemy's
   one move per chain is a detection within 1 km of the objective, by the contact's grid or else the detecting unit's,
   on a day of any team's mission issued since the chain began; never while a mission is under way or on a night's
   turn, and the results evaluation is held to the same while the chain runs. Once he has moved, the planner plans a
   fix or finish to the old place without him and its mission never finishes him. The staff are told it has moved,
   never where; the after action report does not say so, unlike section 7 (the team sees the place empty for
   itself).
5. **Switching Co Chien over:** as decided in section 10. **[built 18 December 2026; the switch itself is the user's]**
   The user's choices that day: the game master counts by hand on the Objective panel what the results could not show
   (a yield, fixed, finished or moved, each with a note, and taken back the same way), so Co Chien starts at the finish:
   the rallier's report counted as the yield, mission 2's lost house photo as the fix. A lead of the plan's step that
   matches the objective's finish is the finish at any stage, so the plan's session 4 raid ends the chain wherever it
   stands. Tu Lanh's finish is a raid on a named man (capture or kill). Session 3 offers the house raid and the trader
   meet; leads 2, 3, 6, 7 and 8 are withdrawn with **Withdraw the Rest**. Changed from step 4: "moved" is judged by
   the lead's own 1 km square and the eight around it, not 300 m from the last yield report. Rehearsed on a copy of
   the campaign file through the real add path: both branches (the house found empty, then Loc My; the meet, then
   Loc My) end the chain when the Loc My raid is the plan's step. A raid added by hand on the Briefing screen carries
   no plan step, so at find it gets no stage: there the game master counts a yield and a fix by hand first. Hand
   counts file no yield report, so the staff hear of Loc My only from a report the game master files.
