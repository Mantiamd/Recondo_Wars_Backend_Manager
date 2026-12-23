import type { TeamBoard } from '../shared/board'
import { signSubmission, type SignInKeys, type Submission, type SubmissionKind } from '../shared/boardCrypto'

// Signs what a player sends with their own key and posts it to the inbox (docs/OPEN_BOARDS_PROPOSAL.md section 7),
// naming the campaign and the board it was sent from. Throws with a reason the page can show when the inbox did not
// take it.
export async function sendToInbox(board: TeamBoard, keys: SignInKeys, kind: SubmissionKind, payload: unknown): Promise<Submission> {
  if (!board.inbox || !board.site) throw new Error('this board has no inbox')
  const submission = await signSubmission(keys, { kind, campaign: board.site, team: board.team.id, boardVersion: board.version, sentAt: new Date().toISOString(), payload })
  const response = await fetch(`${board.inbox}/submit`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(submission) })
  if (response.status === 413) throw new Error('it is too big to send at once')
  if (response.status === 403) throw new Error('your code is not known: sign out and in again, or ask the Game Master for a new one')
  if (response.status === 503) throw new Error('the inbox cannot take anything just now. Keep what you wrote and try again later')
  if (!response.ok) throw new Error(`the inbox answered ${response.status}`)
  return submission
}
