// Game time in words ("1 Mar 1968, 0600"). It imports nothing, so the players' page may use it (tests/webBundle.test.ts).

const GAME_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "1 Mar 1968, 0600"
export function formatGameTime(gameTime: string): string {
  const m = GAME_TIME.exec(gameTime)
  return m ? `${formatGameDate(gameTime)}, ${m[4]}${m[5]}` : gameTime
}

// "1 Mar 1968"
export function formatGameDate(gameTime: string): string {
  const m = GAME_TIME.exec(gameTime)
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : gameTime
}
