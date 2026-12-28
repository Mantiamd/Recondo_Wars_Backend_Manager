import { SIGN_TEXT, type EndSign } from './ending'
import type { MissionStatus } from './mission'

// The guide: where a campaign is in its loop and what to do next. It is worked out from the campaign's own state
// every time it is asked for, so it cannot drift from what has actually been done. The Dashboard shows the whole
// list; the bar at the top of every screen shows the next step.
//
// The steps are the player's own (decision B19): the game master's work runs behind them and is never a step.
// Nothing here says what the enemy has, so the guide is shown in Player mode too.

export type StepState =
  // Finished.
  | 'done'
  // The one to do next.
  | 'next'
  // Not reached yet.
  | 'later'
  // Passed over: an optional step the user went on without.
  | 'skipped'

export interface GuideStep {
  id: string
  phase: 'Set up the campaign' | 'The mission' | 'After the mission'
  title: string
  // What the step is and why, in a sentence or two.
  detail: string
  // The screen it is done on, and the exact words on the button to press there.
  screen: string
  press: string
  // An optional step can be passed over; the guide moves on once something after it is done.
  optional: boolean
  state: StepState
}

// What the guide needs to know, gathered from the campaign.
export interface GuideInput {
  // AI is switched on and a key is saved.
  aiReady: boolean
  people: number
  // The campaign's world has been laid out: the enemy has something in it.
  worldReady: boolean
  mission: {
    status: MissionStatus
    cycle: number
    instructions: number
    errors: number
    hasOrder: boolean
    // The mission folder is chosen and its RW Core module carries this campaign's ID. Optional: the file can be
    // saved anywhere instead.
    folderReady: boolean
    results: number
  }
  // Taskings or leads issued and not yet answered by the team.
  openItems: number
  // Leads only: what the team has to choose from for its next mission (MissionView.choice).
  choice?: { live: number; selected: boolean; wanted: number }
  // The team chose to go on patrol with no lead or tasking behind it, and it is not planned yet.
  patrol?: boolean
  // A call-out for the team (MissionView.callOut), not planned yet: waiting to be answered or left, or answered.
  callOut?: 'waiting' | 'answered'
  // The profile's words: who briefs ("Ops Officer", "NILO"), whether it issues taskings or offers leads, what one
  // is called, and what the order is called.
  briefer: string
  flow: 'tasking' | 'leads'
  item: string
  order: string
  // Player Access: the team boards on the web, once publishing is set up (repository and token) and the campaign is
  // shown on the site. auto: the app publishes on its own; upToDate: nothing players would see has changed since the last Publish.
  boards?: { configured: boolean; upToDate: boolean; auto: boolean }
  // The worst line of the Connections card (connections.ts): red adds a step pointing at the Dashboard's card.
  connections?: 'ok' | 'warn' | 'bad'
  // The campaign has ended: there is nothing left to do in it. summary: what the menu calls the screen of how it came out.
  ended?: { summary: string }
  // What says the campaign could end now (ending.ts), and whether no new mission is given until it is ended or changed.
  couldEnd?: { why: EndSign['why'][]; over: boolean }
}

// The words on the buttons the steps name, in title case like every button. The screens use these same constants,
// so the two cannot drift apart.
export const BUTTONS = {
  saveKey: 'Save Key',
  roster: 'Add Person',
  bringIn: 'Bring In from the Roster',
  world: 'Build the Campaign World',
  folder: 'Choose Folder…',
  mission: (briefer: string) => `Report to the ${briefer} for the Next Mission`,
  // Leads (SEAL Teams): once the team has selected a lead in the S-3 Shop.
  plan: 'Plan the Selected Lead',
  // A patrol with no lead or tasking behind it: chosen in the S-3 Shop instead of a lead or tasking, and put back.
  patrol: 'Go on Patrol Instead',
  planPatrol: 'Plan the Patrol',
  // A call-out (the user, 2026-12-04): an emergency that replaces the planned mission, answered or left in the S-3 Shop.
  answerCallOut: 'Answer the Call-Out',
  notTonight: 'Not Tonight',
  planCallOut: 'Plan the Call-Out',
  noPatrol: (flow: 'tasking' | 'leads') => (flow === 'leads' ? 'Back to the Leads' : 'Back to a Tasking'),
  issue: 'Write rw_import.txt',
  saveAs: 'Save rw_import.txt As…',
  saveCopy: 'Save a Copy of rw_import.txt…',
  accept: (flow: 'tasking' | 'leads') => (flow === 'leads' ? 'Select Lead' : 'Accept'),
  results: 'Save Results',
  resultsFromLog: 'Read the Server Log…',
  ron: 'Remain Overnight',
  close: (cycle: number) => `Close Cycle ${cycle}`,
  publish: 'Publish Boards',
  fix: 'Fix on Player Access',
  // The game master's, in Dev mode, on Campaign Setup.
  endCampaign: 'End the Campaign',
  playOn: 'Play On',
  reopen: 'Reopen the Campaign',
  // On an ended campaign, to the screen of how it came out, by its name in the menu (the profile's summaries).
  readEnding: (summary: string) => `Read the ${summary}`
}

export function guideSteps(input: GuideInput): GuideStep[] {
  // An ended campaign has no next step.
  if (input.ended)
    return [
      {
        id: 'ended',
        phase: 'After the mission',
        title: 'The campaign has ended',
        detail: `How it came out and the final chapter are on the ${input.ended.summary} screen, and everything in it can still be read. The game master can reopen it in Dev mode, at the foot of Campaign Setup.`,
        screen: 'ending',
        press: BUTTONS.readEnding(input.ended.summary),
        optional: true,
        state: 'done'
      }
    ]
  const { mission } = input
  const inPlay = mission.status === 'issued' || mission.status === 'results'
  const drafted = mission.instructions > 0
  // Without the AI a mission built by hand needs no order to count as ready.
  const missionReady = drafted && mission.errors === 0 && (mission.hasOrder || !input.aiReady)
  // Leads: the team selects its lead in the S-3 Shop before the mission is planned, so there is no accepting after.
  const callOut = drafted ? undefined : input.callOut
  const patrol = !drafted && !callOut && input.patrol === true
  const choosing = !patrol && !callOut && !drafted && input.choice !== undefined && input.choice.live > 0 && input.choice.wanted === 0 && !input.choice.selected
  const planSelected = !patrol && !callOut && !drafted && input.choice?.selected === true

  // Each step knows whether it is finished. The list is in the order a cycle runs.
  // aside: a step that is offered but never made the next one, because nothing waits on it.
  const steps: (Omit<GuideStep, 'state'> & { done: boolean; aside?: boolean })[] = [
    {
      id: 'ai',
      phase: 'Set up the campaign',
      title: 'Connect the AI',
      detail: 'Paste your Anthropic API key in step 1 of Campaign Setup and switch AI on (the same settings are on the main menu, for every campaign). The AI runs the campaign behind the scenes: the enemy, the intelligence, the missions and the orders.',
      screen: 'setup',
      press: BUTTONS.saveKey,
      optional: true,
      done: input.aiReady
    },
    {
      id: 'roster',
      phase: 'Set up the campaign',
      title: 'Add your team',
      detail: 'Bring your team in from the roster (Bring in from the roster), or add the team and its people by hand, so the order can name them and the debrief can record who came back. You can change it at any time under Team Room → Task Organization.',
      screen: 'setup',
      press: BUTTONS.roster,
      optional: true,
      done: input.people > 0
    },
    {
      id: 'world',
      phase: 'Set up the campaign',
      title: 'Build the campaign world',
      detail: 'The game master reads the map and lays out the campaign: named areas and what the enemy has in them. You are not shown it; finding out is the campaign.',
      screen: 'setup',
      press: BUTTONS.world,
      optional: false,
      done: input.worldReady
    },
    {
      id: 'folder',
      phase: 'Set up the campaign',
      title: 'Point the app at your Arma mission',
      detail: 'Set the RW Core module’s Campaign ID in Eden to this campaign’s ID. If you choose the folder that holds mission.sqm, the app checks the ID and writes rw_import.txt straight into it; you can skip this and save the file anywhere instead, for example to send to whoever hosts the mission.',
      screen: 'setup',
      press: BUTTONS.folder,
      optional: true,
      // The file can always be saved anywhere instead, so the guide never holds the player here.
      aside: true,
      done: inPlay || mission.folderReady
    },
    ...(input.couldEnd && input.couldEnd.why.length > 0
      ? [
          {
            id: 'end',
            phase: 'The mission' as const,
            title: 'End the campaign, or play on',
            detail: `${input.couldEnd.why.map((why) => SIGN_TEXT[why]).join(' ')} The game master ends it or plays on in Dev mode, at the foot of Campaign Setup.`,
            screen: 'setup',
            press: BUTTONS.endCampaign,
            optional: !input.couldEnd.over,
            // Holds the player up only when no new mission is given anyway.
            aside: !input.couldEnd.over || drafted || inPlay,
            done: false
          }
        ]
      : []),
    {
      id: 'mission',
      phase: 'The mission',
      title: 'Get the next mission',
      detail:
        drafted && mission.errors > 0
          ? 'A mission was planned, but something in it has to be fixed before it can be sent to the game. That needs Dev mode: Game Master → Mission Builder, which shows the enemy’s placements.'
          : callOut === 'waiting'
            ? `A call-out has come in: an emergency that takes the place of the mission you were going to get. Answer it, or say “${BUTTONS.notTonight}” and another unit goes.`
          : callOut === 'answered'
            ? `The team is answering the call-out. Have it planned (who goes can be said now or on After Action); you get the ${input.order} to read. It takes a few minutes.`
          : patrol
            ? `The team is going on patrol, with no ${input.item} behind it. Have the patrol planned; you get the ${input.order} to read. It takes a few minutes.`
          : choosing
            ? `The ${input.briefer}’s leads are in. Weigh the intel behind each (who reported it, how sure, how long ago) and select the one to run. Then press “${BUTTONS.plan}” to have it planned; you get the ${input.order} to read.`
            : planSelected
              ? `The lead is selected. Have it planned; you get the ${input.order} to read. It takes a few minutes.`
              : input.flow === 'leads'
                ? `Choose the team going out (who goes can be said now or on After Action), then report to the ${input.briefer}. Behind the scenes time moves on and the reports come in; the ${input.briefer} offers leads, and you select the one to run. It takes a few minutes.`
                : `Choose the team going out (who goes can be said now or on After Action), then report to the ${input.briefer}. Behind the scenes time moves on, the reports come in and the mission is planned; you get the ${input.order} to read. It takes a few minutes.`,
      screen: 'blufor',
      press: callOut === 'waiting' ? BUTTONS.answerCallOut : callOut === 'answered' ? BUTTONS.planCallOut : patrol ? BUTTONS.planPatrol : choosing ? BUTTONS.accept('leads') : planSelected ? BUTTONS.plan : BUTTONS.mission(input.briefer),
      optional: false,
      done: inPlay || missionReady
    },
    {
      id: 'issue',
      phase: 'The mission',
      title: 'Send it to the game',
      detail: mission.folderReady
        ? `Write the mission into your Arma mission folder, or press “${BUTTONS.saveAs}” to save it anywhere else, for example to send to whoever hosts the mission.`
        : 'Save rw_import.txt anywhere you like, then put it into the Arma mission folder under that name, or send it to whoever hosts the mission.',
      screen: 'blufor',
      // Without a mission folder there is no "Write" button: the file is saved wherever the player chooses.
      press: mission.folderReady ? BUTTONS.issue : BUTTONS.saveAs,
      optional: false,
      done: inPlay
    },
    ...(input.boards?.configured
      ? [
          {
            id: 'boards',
            phase: 'The mission' as const,
            title: 'Publish the team boards',
            detail: input.boards.auto
              ? 'The app publishes the team boards on its own while it is open, a few minutes after anything players should see has changed. Players see it within about ten minutes. You can also publish at once from the Dashboard.'
              : 'Your players read their team’s board on the web. Publish after anything they should see has changed, such as a new order or after action report; they see it within about ten minutes.',
            screen: 'dashboard',
            press: BUTTONS.publish,
            optional: true,
            // Never holds the player up: the boards are for the other players.
            aside: true,
            done: input.boards.upToDate || input.boards.auto
          }
        ]
      : []),
    ...(input.connections === 'bad'
      ? [
          {
            id: 'connections',
            phase: 'The mission' as const,
            title: 'Something on the team boards stopped working',
            detail: `The Team boards card on the Dashboard shows what, in red, and what to do. Press ${BUTTONS.fix} there in Dev mode. The campaign carries on meanwhile.`,
            screen: 'dashboard',
            press: BUTTONS.fix,
            optional: true,
            // Never holds the player up.
            aside: true,
            done: false
          }
        ]
      : []),
    // Leads are selected in the S-3 Shop before the mission is planned (the mission step), so only a tasking is
    // accepted here.
    ...(input.flow === 'leads'
      ? []
      : [
          {
            id: 'accept',
            phase: 'The mission' as const,
            title: `Accept the ${input.item} from the ${input.briefer}, then play`,
            detail: `Before you play, read the ${input.item} the ${input.briefer} has issued and accept it. Then load the mission in Arma and play it.`,
            screen: 'blufor-briefer',
            press: BUTTONS.accept(input.flow),
            optional: false,
            done: inPlay && input.openItems === 0
          }
        ]),
    {
      id: 'results',
      phase: 'After the mission',
      title: 'Paste the results',
      detail: 'When the session is over, an admin types #rwexport in Arma’s chat. Copy all the text from the window that opens and paste it in. Or, with RW_2 0.9.20 or later, press “Read the Server Log…” and choose the host’s RPT file: the app reads the newest results from it.',
      screen: 'after',
      press: BUTTONS.results,
      optional: false,
      done: mission.results > 0
    },
    {
      id: 'close',
      phase: 'After the mission',
      title: 'Remain overnight, or return to base',
      detail: `If the team stays out, press “${BUTTONS.ron}”: the enemy acts on what it learned and the next day of the same mission is made ready. If the team comes home, debrief and close the cycle: you get the after action report and the next mission can be asked for. In MACV-SOG, list the targets you passed to air either way, hit or not: the team is sent back to assess the damage.`,
      screen: 'after',
      press: BUTTONS.close(mission.cycle),
      optional: false,
      // Closing opens a new draft, so this step is never left standing as done.
      done: false
    }
  ]

  // The next step is the first one not finished. An optional step is passed over once any step after it is done.
  const lastDone = steps.reduce((last, s, i) => (s.done ? i : last), -1)
  const next = steps.findIndex((s, i) => !s.done && !s.aside && !(s.optional && i < lastDone))
  return steps.map(({ done, aside: _aside, ...step }, i) => ({
    ...step,
    state: done ? 'done' : i === next ? 'next' : i < lastDone ? 'skipped' : 'later'
  }))
}

export const nextStep = (steps: GuideStep[]): GuideStep | undefined => steps.find((s) => s.state === 'next')
