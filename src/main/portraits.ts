import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// The intelligence photos (src/shared/photos.ts): one JPEG per character face (and `<face>_uniform` for a Vietnamese
// face's uniform photo) in resources/portraits, made by
// scripts/make-portraits.cjs from RW_2's test-runner portraits and shipped with the app. Read as data URLs for the
// S-3 Shop and the team boards. The folder is set once at start (src/main/index.ts, the e2e runner); with none set,
// or a face with no file yet, there is simply no photo.

let folder: string | undefined
const cache = new Map<string, string | undefined>()

export function setPortraitFolder(dir: string | undefined): void {
  folder = dir
  cache.clear()
}

export function portraitOf(face: string): string | undefined {
  // A face is a config class name; nothing else is ever read as a path.
  if (!folder || !/^rtbf_cc_[a-z0-9_]+$/i.test(face)) return undefined
  if (!cache.has(face)) {
    const file = join(folder, `${face}.jpg`)
    cache.set(face, existsSync(file) ? `data:image/jpeg;base64,${readFileSync(file).toString('base64')}` : undefined)
  }
  return cache.get(face)
}
