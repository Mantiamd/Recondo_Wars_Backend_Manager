import seal from './seal.json'
import sog from './sog.json'
import type { ProfileId } from '../profiles'

// Briefing guidance: the rules for how a profile's briefing officer (NILO or Ops Officer) develops intel and hands
// out missions. Kept as data, not code, so the rules can be rewritten without touching the app. The same files will
// drive the AI prompts later (AI roadmap step B).
//
//   intelSources  where a report can come from (the report form's choices)
//   missionTypes  what a lead or tasking can be
//   rules         maxActive: open + accepted leads/taskings allowed at once
//                 leadLifetimeCycles: cycles before an untaken lead goes stale (null = never; taskings don't expire)
//   guidance      free-text rules and narrative direction, in order. Empty until the campaign author writes them.

export interface GuidanceChoice {
  id: string
  label: string
}

export interface BriefingGuidance {
  profileId: ProfileId
  // 'placeholder' until real guidance replaces the starter content.
  status: 'placeholder' | 'active'
  summary: string
  intelSources: GuidanceChoice[]
  missionTypes: GuidanceChoice[]
  rules: { maxActive: number; leadLifetimeCycles: number | null }
  guidance: string[]
}

const GUIDANCE: readonly BriefingGuidance[] = [sog as BriefingGuidance, seal as BriefingGuidance]

export function getGuidance(profileId: ProfileId): BriefingGuidance {
  const guidance = GUIDANCE.find((g) => g.profileId === profileId)
  if (!guidance) throw new Error(`No briefing guidance for profile '${profileId}'`)
  return guidance
}

export function choiceLabel(choices: GuidanceChoice[], id: string): string {
  return choices.find((c) => c.id === id)?.label ?? id
}
