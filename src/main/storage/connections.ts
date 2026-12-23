import { DatabaseSync } from 'node:sqlite'

// How every store opens its files. Opening a SQLite file and reading its schema costs far more than most of the
// questions asked of it, and one press of a button asks dozens. So a file stays open for the rest of the piece of work
// that asked for it, and is closed as soon as that work ends (or waits for something): never held between presses, so
// it can be copied, handed over or moved to the Recycle Bin at any other time.
export class Connections {
  private readonly open = new Map<string, { db: DatabaseSync; uses: number }>()

  // `ready` brings the file's schema up to date; it runs on every use, since the file may have been changed meanwhile.
  constructor(private readonly ready: (db: DatabaseSync, file: string) => void) {}

  use<T>(file: string, fn: (db: DatabaseSync) => T): T {
    let held = this.open.get(file)
    if (!held) {
      held = { db: new DatabaseSync(file), uses: 0 }
      this.open.set(file, held)
      // Runs once the work now under way has ended.
      void Promise.resolve().then(() => this.release(file))
    }
    held.uses += 1
    try {
      if (held.uses === 1) this.ready(held.db, file)
      return fn(held.db)
    } finally {
      held.uses -= 1
      // Nothing half written is left for the next to use the file: what was not committed never happened.
      if (held.uses === 0 && held.db.isTransaction) held.db.exec('ROLLBACK')
    }
  }

  // Closes the file now, when nothing is using it: before it is moved or replaced.
  release(file: string): void {
    const held = this.open.get(file)
    if (!held || held.uses > 0) return
    this.open.delete(file)
    held.db.close()
  }
}

// Runs fn so that all it writes is kept, or none of it: none when it throws, or when `keep` says no to what it
// returned. One may run inside another; the inner one's writes then stand or fall with the outer one's too.
export function inTransaction<T>(db: DatabaseSync, fn: () => T, keep: (result: T) => boolean = () => true): T {
  const inner = db.isTransaction
  const undo = () => {
    // SQLite ends the transaction itself on some failures (a full disk); there is then nothing left to undo.
    if (!db.isTransaction) return
    db.exec(inner ? 'ROLLBACK TO step; RELEASE step' : 'ROLLBACK')
  }
  db.exec(inner ? 'SAVEPOINT step' : 'BEGIN')
  let result: T
  try {
    result = fn()
  } catch (e) {
    undo()
    throw e
  }
  if (!keep(result)) {
    undo()
    return result
  }
  try {
    db.exec(inner ? 'RELEASE step' : 'COMMIT')
  } catch (e) {
    undo()
    throw e
  }
  return result
}

// Runs the schema steps a file has not had yet, each with its version in one transaction.
export function migrateTo(db: DatabaseSync, migrations: readonly string[], newer: string): void {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (version > migrations.length) throw new Error(newer)
  for (let step = version; step < migrations.length; step++) {
    inTransaction(db, () => {
      db.exec(migrations[step]!)
      db.exec(`PRAGMA user_version = ${step + 1}`)
    })
  }
}
