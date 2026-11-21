import type { AiJob } from './aiJobs'
import type { MissionStatus } from './mission'

// The guide: where a campaign is in its loop and what to do next. It is worked out from the campaign's own state
// every time it is asked for, so it cannot drift from what has actually been done. The Dashboard shows the whole
// list; the bar at the top of every screen shows the next step.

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
  phase: 'Set up the campaign' | 'Before the mission' | 'After the mission'
  title: string
  // What the step is and why, in a sentence or two.
  detail: string
  // The screen it is done on, and what the button there is called.
  screen: string
  button: string
  // An optional step can be passed over; the guide moves on once something after it is done.
  optional: boolean
  state: StepState
}

// What the guide needs to know, gathered from the campaign.
export interface GuideInput {
  cycle: number
  // AI is switched on and a key is saved.
  aiReady: boolean
  people: number
  enemyEntities: number
  // Proposals waiting for a decision, by the job that made them.
  pending: Partial<Record<AiJob, number>>
  // Jobs that have run successfully in the current cycle.
  ran: Partial<Record<AiJob, boolean>>
  mission: {
    status: MissionStatus
    cycle: number
    instructions: number
    errors: number
    hasOrder: boolean
    folderReady: boolean
    results: number
  }
  // Leads or taskings open on the briefing officer's screen.
  openItems: number
  // The profile's words: "tasking" or "lead", and what the order is called.
  item: string
  order: string
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function guideSteps(input: GuideInput): GuideStep[] {
  const { mission, pending, ran } = input
  const waiting = (job: AiJob) => pending[job] ?? 0
  const inPlay = mission.status === 'issued' || mission.status === 'results'
  const drafted = mission.instructions > 0
  const decide = (job: AiJob, what: string) => `${plural(waiting(job), 'proposal')} for ${what} ${waiting(job) === 1 ? 'is' : 'are'} waiting for your decision.`

  // Each step knows whether it is finished. The list is in the order a cycle runs.
  const steps: (Omit<GuideStep, 'state'> & { done: boolean; hidden?: boolean })[] = [
    {
      id: 'ai',
      phase: 'Set up the campaign',
      title: 'Connect the AI',
      detail: 'Paste your Anthropic API key and switch AI on. Without it the app still works, but every step is done by hand.',
      screen: 'settings',
      button: 'Settings',
      optional: true,
      done: input.aiReady
    },
    {
      id: 'roster',
      phase: 'Set up the campaign',
      title: 'Add your team',
      detail: 'Add the team and the people going out, so the order can name them and the debrief can record who came back.',
      screen: 'forces',
      button: 'Task Org. & Roster',
      optional: true,
      done: input.people > 0
    },
    {
      id: 'picture',
      phase: 'Set up the campaign',
      title: 'Set up the enemy picture',
      detail:
        waiting('setupCampaign') > 0
          ? `${decide('setupCampaign', 'the starting picture')} Approve the areas first, then the entities.`
          : 'Ask the AI to read the map and propose named areas and what the enemy has in them, then approve what you want. This is the truth of your campaign’s world. You can also add enemy forces by hand on the Aggressor screen.',
      screen: 'approvals',
      button: waiting('setupCampaign') > 0 ? 'Decide the proposals' : 'Starting picture',
      optional: false,
      done: input.enemyEntities > 0 && waiting('setupCampaign') === 0
    },
    {
      id: 'enemyTurn',
      phase: 'Before the mission',
      title: 'Run the enemy’s turn',
      detail:
        waiting('advanceWorld') > 0
          ? decide('advanceWorld', 'what changed in the world')
          : 'Time has passed since the last mission. The enemy commander decides what its forces do, from what the enemy knows, and the game master proposes what changes.',
      screen: 'approvals',
      button: waiting('advanceWorld') > 0 ? 'Decide the proposals' : 'Between missions, step 1',
      optional: true,
      done: ran.advanceWorld === true && waiting('advanceWorld') === 0,
      // Before the first mission the world has only just been laid out, so there is nothing to react to.
      hidden: input.cycle === 0
    },
    {
      id: 'intel',
      phase: 'Before the mission',
      title: `Get intel reports and a ${input.item}`,
      detail:
        waiting('findOpportunities') > 0
          ? decide('findOpportunities', `reports and ${input.item}s`)
          : `Ask the AI for the reports your sources would now produce and the ${input.item} that follows from them. The mission is then built to that ${input.item}, and the order has intelligence to cite.`,
      screen: 'approvals',
      button: waiting('findOpportunities') > 0 ? 'Decide the proposals' : 'Between missions, step 2',
      optional: true,
      done: (ran.findOpportunities === true || input.openItems > 0) && waiting('findOpportunities') === 0
    },
    {
      id: 'draft',
      phase: 'Before the mission',
      title: 'Draft the mission',
      detail:
        drafted && mission.errors > 0
          ? `The draft has ${plural(mission.errors, 'problem')} to fix before it can be sent. They are listed under Check and send.`
          : `Ask the AI to draft the mission. It works from the open ${input.item} if there is one, from anything you write in the guidance box, or chooses for itself. Then review the instructions and change what you like.`,
      screen: 'operations',
      button: 'Operations',
      optional: false,
      done: inPlay || (drafted && mission.errors === 0)
    },
    {
      id: 'order',
      phase: 'Before the mission',
      title: `Write the ${input.order}`,
      detail: `Ask the AI to write the ${input.order} the team reads before it goes. It is written from your side’s picture only. Copy it out to your players, or show them the S-3 Shop.`,
      screen: 'operations',
      button: 'Operations',
      optional: true,
      done: mission.hasOrder
    },
    {
      id: 'folder',
      phase: 'Before the mission',
      title: 'Point the app at your mission',
      detail: 'Choose the folder that holds mission.sqm, and set the RW Core module’s Campaign ID in Eden to this campaign’s ID. The app checks both.',
      screen: 'operations',
      button: 'Operations',
      optional: false,
      done: inPlay || mission.folderReady
    },
    {
      id: 'issue',
      phase: 'Before the mission',
      title: 'Write rw_import.txt and play',
      detail: 'Write the file into the mission folder, then load the mission in Arma and play it.',
      screen: 'operations',
      button: 'Operations',
      optional: false,
      done: inPlay
    },
    {
      id: 'results',
      phase: 'After the mission',
      title: 'Paste the results',
      detail: 'When the session is over, an admin types #rwexport in Arma’s chat. Copy all the text from the window that opens and paste it into Operations.',
      screen: 'operations',
      button: 'Operations',
      optional: false,
      done: mission.results > 0
    },
    {
      id: 'evaluate',
      phase: 'After the mission',
      title: 'Evaluate the results',
      detail:
        waiting('evaluateResults') > 0
          ? decide('evaluateResults', 'what the mission changed')
          : 'Ask the AI what the results changed in the enemy picture and in what each side believes, then approve what you agree with.',
      screen: waiting('evaluateResults') > 0 ? 'approvals' : 'operations',
      button: waiting('evaluateResults') > 0 ? 'Decide the proposals' : 'Operations',
      optional: true,
      done: ran.evaluateResults === true && waiting('evaluateResults') === 0
    },
    {
      id: 'close',
      phase: 'After the mission',
      title: 'Debrief and close the cycle',
      detail: 'Say who came back in what state and what became of the enemy things the mission stood for, then close the cycle. The clock moves on and the next cycle begins.',
      screen: 'operations',
      button: 'Operations',
      optional: false,
      // Closing opens a new draft, so this step is never left standing as done.
      done: false
    }
  ]

  const shown = steps.filter((s) => !s.hidden)
  // The next step is the first one not finished. An optional step is passed over once any step after it is done.
  const lastDone = shown.reduce((last, s, i) => (s.done ? i : last), -1)
  const next = shown.findIndex((s, i) => !s.done && !(s.optional && i < lastDone))
  return shown.map(({ done, hidden: _hidden, ...step }, i) => ({
    ...step,
    state: done ? 'done' : i === next ? 'next' : i < lastDone ? 'skipped' : 'later'
  }))
}

export const nextStep = (steps: GuideStep[]): GuideStep | undefined => steps.find((s) => s.state === 'next')
