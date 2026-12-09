import { execFile } from 'node:child_process'

// The Windows scheduled task that runs the app with no window every hour while the PC is on (docs/
// PLAYER_ACCESS_PROPOSAL.md section 10.2): it collects the inbox and publishes the boards, then exits. It is the app's,
// not a campaign's, and runs as the signed-in Windows user only (no /RU), since the tokens are sealed to that user;
// the app never asks for a Windows password. Off unless the Game Master turns it on; turning it off deletes the task.

export const TASK_NAME = 'Recondo Wars Backend Manager\\Team boards'
export const SCHEDULED_FLAG = '--scheduled'
// The agent entry (src/main/agent) takes the app's lock for each tool call; the app ignores that, as it does the hourly task.
export const AGENT_FLAG = '--agent'
// The longest command Task Scheduler takes in /TR.
const TR_LIMIT = 261

export type Run = (file: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>

export const runFile: Run = (file, args) =>
  new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 20_000 }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? ((error as { code: number }).code) : 1) : 0
      resolve({ code, stdout: String(stdout), stderr: String(stderr) })
    })
  })

const quote = (s: string) => `"${s}"`

export class TaskScheduler {
  constructor(
    // The program to start and what to give it: the exe alone when packaged, electron.exe and the app's folder in dev.
    private readonly command: { exe: string; args: string[] },
    private readonly run: Run = runFile,
    private readonly platform: string = process.platform
  ) {}

  // The command line the task runs.
  commandLine(): string {
    return [quote(this.command.exe), ...this.command.args.map(quote), SCHEDULED_FLAG].join(' ')
  }

  async isOn(): Promise<boolean> {
    if (this.platform !== 'win32') return false
    return (await this.run('schtasks', ['/Query', '/TN', TASK_NAME])).code === 0
  }

  // When the task last ran and how it ended, read from Task Scheduler. The labels are Windows' English ones; on
  // Windows in another language the details are left out rather than guessed.
  async details(): Promise<{ lastRun?: string; result?: number } | undefined> {
    if (this.platform !== 'win32') return undefined
    const out = await this.run('schtasks', ['/Query', '/TN', TASK_NAME, '/V', '/FO', 'LIST'])
    if (out.code !== 0) return undefined
    const lastRun = out.stdout.match(/^Last Run Time:\s*(.+)$/m)?.[1]?.trim()
    const result = out.stdout.match(/^Last Result:\s*(-?\d+)/m)?.[1]
    return { ...(lastRun ? { lastRun } : {}), ...(result !== undefined ? { result: Number(result) } : {}) }
  }

  async set(on: boolean): Promise<{ ok: true; on: boolean; message: string } | { ok: false; message: string }> {
    if (this.platform !== 'win32') return { ok: false, message: 'The scheduled run is for Windows only.' }
    if (!on) {
      if (!(await this.isOn())) return { ok: true, on: false, message: 'There was no scheduled run to remove.' }
      const removed = await this.run('schtasks', ['/Delete', '/F', '/TN', TASK_NAME])
      return removed.code === 0 ? { ok: true, on: false, message: 'The scheduled run is removed.' } : { ok: false, message: `Windows did not remove the task: ${removed.stderr.trim() || removed.stdout.trim()}` }
    }
    const line = this.commandLine()
    if (line.length > TR_LIMIT) return { ok: false, message: `The app's path is too long for Task Scheduler (${line.length} characters, ${TR_LIMIT} at most). Move the app to a shorter folder.` }
    const made = await this.run('schtasks', ['/Create', '/F', '/SC', 'HOURLY', '/TN', TASK_NAME, '/TR', line])
    return made.code === 0
      ? { ok: true, on: true, message: 'Every hour while this PC is on and you are signed in to Windows, the app collects the inbox and publishes the boards, with no window.' }
      : { ok: false, message: `Windows did not make the task: ${made.stderr.trim() || made.stdout.trim()}` }
  }
}
