// What the user is told when the app could not start. Without this the app stayed open with no window and held the
// lock that allows one copy at a time, so starting it again did nothing either.
export interface StartFailureTools {
  // Electron's dialog.showErrorBox: it waits until the user has read it.
  show(title: string, text: string): void
  exit(code: number): void
}

export function startFailed(error: unknown, headless: boolean, dataDir: string, tools: StartFailureTools): void {
  try {
    if (!headless) {
      const reason = error instanceof Error ? error.message : String(error)
      tools.show(
        'Recondo Wars Backend Manager could not start',
        `${reason}\n\nYour campaigns are in ${dataDir} and were not changed. Close any other program that may be using that folder, then start the app again. If it says this again, keep this message: it says what went wrong.`
      )
    }
  } finally {
    // Always: a copy left running with no window keeps the next one from starting.
    tools.exit(1)
  }
}
