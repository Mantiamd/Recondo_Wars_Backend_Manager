// Scrolls the open screen to a heading and marks it for a moment, for an answer of Where do I…?. The screen may still
// be loading, so it is looked for until it is there or the time is up. Returns how to stop looking.
export function showHeading(words: string, within = 3000): () => void {
  const until = Date.now() + within
  let timer = 0
  const look = () => {
    const found = [...document.querySelectorAll<HTMLElement>('.workspace h1, .workspace h2, .workspace h3')].find((h) => h.textContent?.toLowerCase().includes(words.toLowerCase()))
    if (!found) {
      if (Date.now() < until) timer = window.setTimeout(look, 100)
      return
    }
    found.scrollIntoView({ block: 'start' })
    found.classList.add('pointed-out')
    timer = window.setTimeout(() => found.classList.remove('pointed-out'), 2500)
  }
  timer = window.setTimeout(look, 0)
  return () => window.clearTimeout(timer)
}
