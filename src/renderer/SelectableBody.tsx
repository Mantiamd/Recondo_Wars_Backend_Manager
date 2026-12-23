import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'

// The body of a table whose rows are picked by clicking them, made to work from the keyboard too. Tab comes to the chosen
// row (or the first), the arrow keys, Home and End move between rows, Space picks one, and Enter picks it and does what a
// double click does. The rows keep their own `className="selected"`, `onClick` and `onDoubleClick`; one that is not picked
// (the lines opened under another) has the class `detail`.
export function SelectableBody({ children }: { children: ReactNode }) {
  const body = useRef<HTMLTableSectionElement>(null)
  const rows = () => ([...body.current!.children] as HTMLTableRowElement[]).filter((r) => !r.classList.contains('detail'))
  const stopAt = (row: HTMLTableRowElement | undefined) => rows().forEach((r) => (r.tabIndex = r === row ? 0 : -1))

  useLayoutEffect(() => {
    const all = rows()
    const chosen = all.find((r) => r.classList.contains('selected'))
    for (const r of all) {
      if (r === chosen) r.setAttribute('aria-current', 'true')
      else r.removeAttribute('aria-current')
    }
    // Drawn again while the keyboard is on a row: Tab stays with that row.
    stopAt(all.find((r) => r === document.activeElement) ?? chosen ?? all[0])
  })

  const onKeyDown = (e: KeyboardEvent) => {
    const all = rows()
    const at = all.findIndex((r) => r === e.target)
    // A button or box inside a row keeps its own keys.
    if (at < 0 || e.ctrlKey || e.altKey || e.metaKey) return
    const row = all[at]!
    const next = { ArrowDown: all[at + 1], ArrowUp: all[at - 1], Home: all[0], End: all[all.length - 1] }[e.key]
    if (next) {
      stopAt(next)
      next.focus()
    } else if (e.key === 'Enter' || e.key === ' ') {
      row.click()
      if (e.key === 'Enter') row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    } else if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    // The page would scroll.
    e.preventDefault()
  }

  return (
    <tbody ref={body} onKeyDown={onKeyDown}>
      {children}
    </tbody>
  )
}
