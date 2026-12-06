# Player pages

The user's decisions of 6 December 2026. Each player on the roster has a page: who they are, what they have done, and
what the group says about them. It is kept outside any campaign, so it follows the player from campaign to campaign,
and it can be read in every campaign and on every team board.

## What a page holds

- **From the roster** (`roster.sqlite`, edited on the main menu's Roster screen):
  - the player's **picture**, uploaded in the app like a team patch (a small JPEG);
  - **Roles**: plain tags such as RTO, Medic or Point. They trigger no warnings anywhere;
  - **Notes on the page**: a new field that every player can read.
  - The roster's existing `notes`, and a campaign person's `notes`, stay private and are never published.
- **Worked out by the app** (the service record), per campaign and in total. "Killed" counts the times a person's
  status was set to KIA, not deaths in the game, which wait on the RW_2 request below:
  - missions gone on and days in the field;
  - RON nights;
  - support sorties;
  - times wounded, killed and missing, counted from each campaign's history of status changes (corrected events and
    their corrections left out).
- **Per campaign**: rank, team, position (the campaign person's `role` field, now labelled *Position* so it is not
  confused with the roster's Roles) and status.

**Carry-over**: each campaign's part of a player's record is kept in the roster file (table `service`), updated whenever
the campaign is read, so a record survives a campaign being deleted from this PC. Data still flows one way into
campaigns: the ledger is a copy of what campaigns say, and nothing in it is ever written back into one.

## The Wall

Every player in the group, with the number of times they have been killed across all campaigns. It is shown in the app
and on every board.

## Who sees what

- **Everyone sees everyone's page.**
- Every board carries each player's summary: picture, name, roles, page notes, and the record's counts.
- The mission-by-mission record (mission titles) is on the player's own team's board only, and only for missions the
  team has been told about, keeping the rule that nothing of one team's operations reaches another team's board.
- No page reaches an AI view.
- There are no private notes and no awards.

## `/me`

A Discord slash command that shows the asker their own page privately. The app sends the inbox one short line per
paired Discord account through `/config`: name, team, roles and counts, written from the same summary the boards carry.
Existing setups must deploy the Worker again (Set up the inbox) and set up the commands again; the Connections card flags only the missing command.

## Stats from the game

RW_2 reports nothing per player except RON saves and turn-ins, both keyed by Steam UID. The request for per-player
rows is `docs/RW2_PLAYER_STATS_REQUEST.md`. Until RW_2 adds them, the counts above are the stats.

## Build steps

1. Roster data: picture, roles and page notes; the `service` ledger.
2. The service record (`src/shared/personnel.ts`) and the careers it adds up to.
3. App screens:
   - the Roster screen edits each page;
   - **Personnel** (Team Room) shows the pages and The Wall in a campaign.
4. Boards: `TeamBoard.personnel` and `wall`, shown on the players' page.
5. `/me`.
6. The RW_2 request.
