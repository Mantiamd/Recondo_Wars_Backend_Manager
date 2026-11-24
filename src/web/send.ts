import type { TeamBoard } from '../shared/board'
import { signSubmission, type SignInKeys, type Submission, type SubmissionKind } from '../shared/boardCrypto'

// Signs what a player sends with their own key and posts it to the team's inbox (docs/PLAYER_ACCESS_PROPOSAL.md
// section 6.2). Throws with a reason the page can show when the inbox did not take it.
export async function sendToInbox(board: TeamBoard, keys: SignInKeys, kind: SubmissionKind, payload: unknown): Promise<Submission> {
  if (!board.inbox) throw new Error('this board has no inbox')
  const submission = await signSubmission(keys, { kind, boardVersion: board.version, sentAt: new Date().toISOString(), payload })
  const response = await fetch(`${board.inbox}/submit`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(submission) })
  if (response.status === 413) throw new Error('it is too big to send at once')
  if (!response.ok) throw new Error(`the inbox answered ${response.status}`)
  return submission
}
