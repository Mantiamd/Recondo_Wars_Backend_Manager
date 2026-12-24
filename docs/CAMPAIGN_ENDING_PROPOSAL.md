# Proposal: a proper campaign ending

All five steps of section 14 are built. From the user's decisions of 23 December 2026 (sections 2 and 15). It says how a campaign ends: who decides
it, what the app works out, what the players read, how they are shown the enemy's side, and what stays on the site.

**Marks**, as in the other proposals:
- **[code]** read in this app or in RW_2's documents
- **[decided]** the user's decision
- **[proposed]** this proposal's suggestion, for the user to accept or change

## 1. The problem

Today a campaign stops; it does not end [code]:
- **By date or plan.** Past the end date, or once the plan's sessions are played, Get Mission refuses and call-outs
  stop (`MissionService.endOf`). The only sign is a line of text.
- **By winning.** When the objective is finished the chain goes to `done`, and leads become ordinary again
  (`chainNow` returns nothing). Nothing says the campaign was won.
- **Nothing sums it up.** The journal's last entry is the last mission's.
- **The players never learn the other half.** The app keeps what was really placed, what the enemy noticed and what its
  commander made of it. No player ever sees any of it.
- **The site never marks a campaign finished**, though `OPEN_BOARDS_PROPOSAL.md` says it would.

## 2. The decisions [decided]

1. **Players see the enemy's side only at the end.**
2. **An ended campaign can be reopened.**
3. **Survivors do not carry into another campaign.** There is no sequel: the ending writes nothing to a later campaign.
   The roster, player pages and The Wall already span campaigns and go on as they do now.

## 3. The states of a campaign [proposed]

| State | What it means | How it is left |
|---|---|---|
| **Running** | As today | **End the Campaign** |
| **Ended** | No new events. The outcome and the final chapter are there to read. The enemy's side is still locked | **Release the Enemy's Side**, or **Reopen** |
| **Released** | Ended, and the players may read the enemy's side | **Take It Back**, or **Reopen** |

All four buttons are the game master's, in Dev mode, on Campaign Setup. Each asks first and says what it will do. The
agent entry may read the state but gets no tool for any of them.

## 4. Ending it

### 4.1 When the app suggests it [proposed]

After a mission closes, the app shows one panel to the game master when any of these is true:
- the campaign objective is finished (`chainProgress` is `done`, by results or counted by hand);
- the campaign's clock is past the end date;
- the plan's sessions have all been played.

The panel offers:
- **End the Campaign**
- **Play On**: hides the panel until another of the three comes true. After an end date or the plan's last session,
  missions are given again only once the date or the plan is changed, as now.
- **Set a New Objective** (only when the objective was finished): opens the Campaign Plan screen. A new target starts a
  new chain, as today [code].

The app never ends a campaign by itself. The game master can also end one at any time, with none of the three true.

### 4.2 What End the Campaign does [proposed]

1. Refuses while any team has a mission issued or waiting for its debrief, and names the team. An unissued draft is set
   aside, not played.
2. Collects the inbox once more, so nothing the players sent before the end is lost.
3. Takes a snapshot, kept apart from the 20 that are rotated out.
4. Works out the outcome (section 5).
5. Has the final chapter written (section 6). If the AI is off, over its limit or fails, the campaign still ends, and
   the chapter can be written later or by hand.

### 4.3 What stops, and what still works [proposed]

- **Stops:** Get Mission, world turns, enemy turns, call-outs, new leads and reports, and spot reports, map marks and
  debriefs from the site. The page hides its forms, and one sent too late is counted in the inbox message as "for a
  finished campaign".
- **Still works:** reading everything, editing journal text, and correcting a past result. A correction works the
  outcome out again.

The check belongs in the main process (the change service, the AI jobs, the mission steps and the inbox), not only in
the buttons.

## 5. The outcome

The app works it out from the record; no AI judges who won. It has two halves, and **the enemy's half is locked with
the rest of the enemy's side** [proposed].

**The players' half** (shown as soon as the campaign ends):
- the objective in the players' words, and met or not met; with no objective, "End of tour";
- missions run, and how many of their tasks were done;
- days in the field and nights out;
- enemy killed, prisoners brought in, civilians killed;
- wounded, killed and missing, and which of the fallen were brought home.

All of it comes from the after action reports, the chain, personnel and remains, which players may already read [code].

**The enemy's half** (shown once released):
- each enemy goal with its count and target ("loads delivered: 9 of 12"), and reached or not;
- its forces and sites: standing, destroyed or withdrawn;
- where it stood on the last day.

The game master sees both halves at once and can write a one-line verdict above them. The app suggests one of four:

| | Enemy reached no goal | Enemy reached a goal |
|---|---|---|
| **Objective met** | Mission accomplished | Won, at a price |
| **Objective not met** | Unfinished business | The enemy's campaign |

The verdict gives away the enemy's half, so players see it only after the release. Before that they see "Objective met"
or "Objective not met". A campaign with no objective or no enemy goals gets no suggested verdict.

## 6. The final chapter [proposed]

One last entry in the Unit Journal, in the unit's own voice, like an end-of-tour report: what they were sent to do, how
it went mission by mission, who was lost, and what they still do not know.

- **Its request holds only the players' side:** the background, the journal entries, the after action reports, the
  players' half of the outcome and the fallen. It gets the same test as `writeJournal`.
- **What the team never found out stays open.** That is what makes the enemy's side worth reading.
- It is a new story kind, `ending`, in the players' view. The `story` table takes it without a schema step [code].
- It can be edited or written again, like any entry, and is included in **Copy as Text**.
- The game master gets a matching last entry in the Campaign Record, written from the truth.

## 7. The enemy's side

### 7.1 What it holds [proposed]

A page of its own, **The Other Side**, with one section per mission and one for the whole campaign.

For each mission:

| Part | From [code] |
|---|---|
| A map of what the enemy really had there, beside what the players believed that day | the mission's `instructions` and `spawns`; the players' beliefs, by the day each was learned |
| Where and when the team was spotted, and by whom | the results' `contacts` marked `detected` |
| Which landings and feints the enemy was near enough to notice | `landings[].seenBy` |
| What was there and never touched: no contact, no losses | the results of each placement |
| What the enemy commander thought afterwards | its `turn` entry for that cycle |
| A short account joining the two sides | written by the AI (section 7.4) |

For the campaign: the enemy's half of the outcome, the verdict, the truth behind the background, the enemy's plan as it
changed, and what became of the named characters.

### 7.2 What it cannot show [code]

- **No track of the team.** RW_2 reports where the team was spotted, not where it walked. The page can say "the camp was
  600 m from your landing zone and never saw you". It cannot say "you walked past it at 200 m", unless a player's own
  report or photo places the team there.
- **Only the newest five contacts of each enemy system are kept**, so a long fight shows its end, not all of it.
- **Nothing on whether a patrol passed close by.** It would need a replay recording (`RW2_REPLAY_RECORDER_IDEA.md`).
  This proposal does not depend on one, and the AI must be told not to invent such moments.
- **Older beliefs are dated from their mission**, not from the moment they were learned.

### 7.3 What is never released [proposed]

- Steam UIDs, Discord accounts, and private notes on people or the roster.
- Debrief answers marked for the game master only: a player may have written them in confidence.
- The game master's own words: guidance, director's notes, enemy orders, the campaign plan's notes.
- AI prompts and replies, proposals, and classnames or settings.

Enemy positions are shown at their **exact grid** [decided]. The 1 km square protects a mission still to be played, and here there
is none.

### 7.4 The release [proposed]

1. **Prepare the Enemy's Side** builds the page and has the AI write each mission's account. Nothing is public yet.
2. The game master reads the whole page as players will see it, can edit any text, and can leave out a mission or a
   part of one.
3. **Release the Enemy's Side** says where it will go: Player mode in the app, and the public site if the campaign is
   shown there. One release covers both [decided]. It also says plainly that **the site is open to anyone, and what has been read or copied cannot be
   taken back**.

What is released is a **frozen copy**. A later correction does not change it until the game master prepares and releases
it again, so nothing reaches players that the game master has not read.

**Take It Back** locks it in the app at once and removes it from the site with the next Publish. GitHub may serve the
old page for up to ten minutes more.

## 8. Reopening [decided: allowed; the details are proposed]

**Reopen the Campaign** works at any time, with no limit on how often.

- The world, the clock and the teams go on from where they stopped.
- The outcome is dropped and worked out afresh at the next end.
- The final chapter stays in the journal under its date, and the next ending adds its own.
- If the end date or the plan would end it again at once, the button asks for a new date, no end date, or more sessions.

**If the enemy's side was released**, reopening also locks it again and takes it off the site with the next Publish.
The game master is warned first: *"Your players may have read where the enemy is. Reopening hides it again, but they
will not have forgotten."*

The app then offers a choice each time, since the players may know every position [decided]:
- **Go on as it is.**
- **Let the enemy move first:** one world turn, in which the game master AI relocates what could have moved. Fixed
  places (a village, a tunnel complex, a base) stay where they are.

The players' beliefs are never filled in from the released page. What a player remembers is theirs; the unit's record
holds only what the unit learned in the field.

## 9. The site [proposed]

- The campaign list marks it **Finished**, with its last date, below the running campaigns.
- Its page opens on the ending: the players' outcome, the final chapter, a map with every mission, the journal, and who
  served and who was lost. The team boards stay behind their tabs.
- **The Other Side** is a tab that exists only while released.
- It stays until the game master turns off **Show on the site**, so new members can read it.
- **Discord** gets one headline at the end and one at the release, each with a link and nothing of the content. Both can
  be switched off like the others.

The enemy's side goes in **a file of its own** (`campaigns/<key>-other-side.json`), never in a team board. The board
code and its test ("carries nothing of the enemy or the game master, for any team") stay as they are.

## 10. The strictest rule, and how it stays true

"Three views, kept apart" gains exactly one exception: *a released page of an ended campaign*. To hold it to that
[proposed]:

- One module builds the page (`src/shared/otherSide.ts`), as an allow-list of fields like `board.ts`.
- One function decides whether it may be shown: the campaign is ended **and** released. The app's Player mode and the
  Publish both ask it.
- No other screen, board, order, journal entry or Discord post changes. The enemy's screens stay locked in Player mode
  even after a release.
- The enemy commander is never told that the campaign ended, or how.
- **Restoring a snapshot always comes back locked**, even one taken while released, so an old copy cannot publish the
  enemy's side by itself.
- Never for an E2E campaign. A single mission has no ending: its debrief is one.

## 11. The AI's part and its cost

Two new jobs, with their prompts as data like the rest [proposed]:

| Job | Sees | Writes |
|---|---|---|
| `writeEnding` | the players' side only (a second, game master part sees the truth) | the final chapter, and the record's last entry |
| `writeOtherSide` | one mission at a time: both sides, as the page will show them | that mission's account |

In Co Chien a journal entry has cost about $0.06 and a digest about $0.07 [code: its AI history]. By that measure, an
ending for a four-session campaign should be **about $0.50 in all**: an estimate, not a measurement. It is held to the
campaign's spending limit like every other job.

## 12. What must be stored [proposed]

- The state, the date and reason it ended, the verdict, and whether **Play On** was pressed: settings in the campaign
  file.
- The frozen page: a new table, so one new step in `MIGRATIONS`.
- Ending, releasing, taking back and reopening each leave a dated line in the campaign's history.

## 13. Tests [proposed]

- **The lock:** in every state but Released, a campaign with a prepared page gives nothing of it to Player mode, the site
  files or Discord. Reopened, taken back and restored campaigns are each checked.
- **What is never released** (section 7.3): planted words in each of those fields never reach the page.
- **The final chapter's request** holds no enemy entity, belief, placement or goal.
- **Ended means ended:** each stopped action is refused in the main process, not only hidden.
- **Reopening** goes on from the same clock, and the next ending works its outcome out afresh.
- **The outcome:** each case of the table in section 5, and a campaign with no objective or no goals.

## 14. Build order [proposed]

Each step is useful by itself, and nothing of the enemy's side can reach a player before step 4.

1. **Ending and reopening:** the states, the suggestion, what stops, and the guide. Reopening's choices after a release
   come with step 4. **[built 23 December 2026]** Beyond the text above: ending also waits for anything pending under
   Approvals; if the inbox cannot be read, the game master may end without it; and there is no agent tool to end, play
   on or reopen.
2. **The outcome:** both halves and the verdict, on a new Ending screen. **[built 23 December 2026]** It is worked out
   each time it is read, never stored, so a correction shows at once; only the verdict is kept, and reopening drops it.
   A goal with no target cannot be judged and does not count toward the suggested verdict.
3. **The final chapter:** the journal's last entry and the Campaign Record's. **[built 23 December 2026]** Two jobs rather
   than one job of two parts, `writeEnding` and `writeEndingRecord`, so that each has its own view and its own line in the
   AI Decision History. Both are asked for as soon as a campaign is ended; the Ending screen shows them and can have either
   written again or by hand. A campaign ended again with nothing played since keeps the chapter it has, and with no
   mission played there is none to write. As a journal entry the unit's own is also in the journal on the site. After a
   reopening no job is given an old chapter: it would be told that the story is over.
4. **The Other Side in the app:** prepare, read, release, take back. **[built 23 December 2026]** As described in sections 7,
   8 and 10, with these differences:
   - **A release says what it covers, and for now that is the app alone.** One release is to cover the app and the site
     (section 15), but a page released before step 5 was released on the words "Player mode in this app", so step 5
     must ask again and never publish an older release by itself.
   - **A release belongs to the end it was made at.** After a reopening and a second end the page has to be prepared and
     released again; accounts, changed words and what was left out are kept wherever they still fit.
   - **An imported campaign file is locked too**, not only a restored snapshot.
   - **Reopening asks what the enemy does even when the page was taken back first**: it may have been read all the same.
   - **"Let the enemy move first" when no game time has passed** is a turn of moves only. The enemy commander has no part
     in it, writes nothing and is never told why its forces are elsewhere. When time has passed, the moves are part of the
     ordinary turn. The app itself refuses to move a village, a base, a route or a tunnel. If the AI cannot be reached the
     campaign is open all the same, and the turn is due before the next mission is planned.
   - What is left out of the page is also left out of what the AI is given for a mission's account.
5. **The site:** the Finished mark, the ending page, The Other Side and the headlines. **[built 23 December 2026]** As
   described in section 9, with these differences:
   - **A page released before this step stays off the site** until the game master releases it again, on words that name the
     site. The Other Side says so.
   - **A release covers the site even while the campaign is not shown there**, and says so: turning on Show on the site
     later puts the page there too.
   - The map shows each mission at the 1 km squares its tasks were in, or its area of operations where the task was at no
     one place. Even a task the game confirmed done is given as its square here.
   - The journal on the ending page runs from its background on, oldest first, with the final chapter above it.
   - **The final chapter no longer makes a "Unit journal" headline**: the end is announced once, for the campaign.
   - A release is announced once for each end. Taking the page back and releasing it again posts nothing more.

Steps 1 to 3 give a campaign a proper end. Co Chien is on its fourth and last planned session, so they are the ones it
would need first.

## 15. Questions settled 23 December 2026

1. **Reopening after a release** offers "Let the enemy move first", as a choice each time (section 8).
2. **The released page shows exact grids** (section 7.3).
3. **One release covers the app and the public site together** (section 7.4).
