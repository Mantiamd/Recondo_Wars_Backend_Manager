// Button labels are in title case: every word capitalised except short articles, conjunctions and prepositions
// inside the label. Words already styled (S-3, AI, rw_import.txt, #rwexport) are left as they are. Used for labels
// built from words that are lower case elsewhere ("Add world entity" -> "Add World Entity").

const SMALL = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'to', 'of', 'in', 'on', 'at', 'by', 'as', 'from', 'with', 'into', 'via', 'vs'])

export function titleCase(text: string, { atStart = true, atEnd = true }: { atStart?: boolean; atEnd?: boolean } = {}): string {
  const parts = text.split(/(\s+)/)
  const words = parts.map((p, i) => (p.trim() ? i : -1)).filter((i) => i >= 0)
  words.forEach((i, n) => {
    const word = parts[i]!
    const first = n === 0 && atStart
    const last = n === words.length - 1 && atEnd
    const core = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    if (!core || /[._#/]/.test(core) || /\p{Lu}/u.test(core.slice(1)) || /^[\p{Lu}\p{N}]/u.test(core)) return
    if (SMALL.has(core.toLowerCase()) && !first && !last) return
    const at = word.indexOf(core[0]!)
    parts[i] = word.slice(0, at) + word[at]!.toUpperCase() + word.slice(at + 1)
  })
  return parts.join('')
}
