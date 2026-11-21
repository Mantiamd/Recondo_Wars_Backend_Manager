// A small turning hourglass shown beside anything the app is still working on: the AI writing, a map importing,
// a connection being tested. It inherits the text colour and size, and stands still for anyone who has asked their
// system for reduced motion.
export function Hourglass() {
  return (
    <svg className="hourglass" viewBox="0 0 16 16" width="1em" height="1em" aria-hidden="true" focusable="false">
      <path d="M4 1.5h8M4 14.5h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" fill="none" />
      <path d="M5 1.5c0 3.2 3 4.3 3 6.5s-3 3.3-3 6.5M11 1.5c0 3.2-3 4.3-3 6.5s3 3.3 3 6.5" stroke="currentColor" strokeWidth="1.2" fill="none" />
      <path className="hourglass-sand" d="M6.2 4.2h3.6L8 6.6zM8 9.8l2.4 3.4H5.6z" fill="currentColor" />
    </svg>
  )
}

// A busy label: the hourglass and the words beside it.
export function Busy({ children }: { children: string }) {
  return (
    <span className="busy">
      <Hourglass />
      {children}
    </span>
  )
}
