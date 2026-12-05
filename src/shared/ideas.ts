import type { AiJob } from './aiJobs'
import type { ProfileId } from './profiles'
import { holds, inForceText, type InForce, type RuleContext, type RuleRole, type RuleScope } from './rules'
import data from './ideas.json'

// Ideas for the three AI roles: inspiration the campaign author gathered from their own design notes and reading.
// They are not rules. Rules (rules.json) outrank the AI's judgement and may be checked by the app; ideas are offered
// to it, apart from the rules, as `ideasToDrawOn`, to use, change or leave. So an idea never has an enforce block,
// and nothing here is ever checked against a mission.
//
// An idea for the opforCommander is written from the enemy's side and holds nothing of the Americans' side, since
// it goes into the enemy commander's request.

export interface Idea extends InForce {
  id: string
  scope: RuleScope
  role: RuleRole
  // The jobs of its role it is given to; all of them when left out, except those in ONLY_WHEN_NAMED.
  jobs?: AiJob[]
  // Left out of a single mission (single.ts), which has no campaign behind it.
  campaignOnly?: boolean
  // Where the idea came from, for the author. Not given to the AI.
  from: string
  // Given to the AI as written.
  text: string
}

export const IDEAS = data.ideas as Idea[]

// Jobs given only the ideas that name them. The order writer is told never to invent details, so it gets only
// the few ideas written for it, not the lead writer's.
const ONLY_WHEN_NAMED: readonly AiJob[] = ['writeOpord']

export interface IdeaFilter {
  // The job being asked.
  job?: AiJob
  // The job is for a single mission.
  standAlone?: boolean
  // The date and maps the job is about: an idea with dates or countries is given only where it holds (rules.ts).
  when?: RuleContext
}

// The ideas for a campaign of this profile, overall ones first.
export function ideasFor(profileId: ProfileId, role?: RuleRole, filter: IdeaFilter = {}): Idea[] {
  const { job, standAlone, when } = filter
  const forJob = (i: Idea) => job === undefined || (i.jobs ? i.jobs.includes(job) : !ONLY_WHEN_NAMED.includes(job))
  const applies = IDEAS.filter((i) => (i.scope === 'overall' || i.scope === profileId) && (role === undefined || i.role === role) && forJob(i) && !(standAlone && i.campaignOnly) && holds(i, when))
  return [...applies.filter((i) => i.scope === 'overall'), ...applies.filter((i) => i.scope !== 'overall')]
}

// The idea texts for one role and job, as they are handed to the AI.
export const ideaTexts = (profileId: ProfileId, role: RuleRole, filter?: IdeaFilter): string[] => ideasFor(profileId, role, filter).map((i) => inForceText(i, filter?.when))

// The part of a request that carries the ideas: left out when there are none, so a request without them is as before.
export const ideasView = (ideas: string[] | undefined): { ideasToDrawOn?: string[] } => ((ideas ?? []).length > 0 ? { ideasToDrawOn: ideas } : {})
