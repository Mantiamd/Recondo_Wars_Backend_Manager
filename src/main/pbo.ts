// Packs a mission folder into a .pbo, a mission as one file for a dedicated server: for Pack the Mission (packing.ts) and
// the end-to-end test on a server (e2e/server.ts), whose Host Havoc panel lists only .pbo missions. Files are stored
// uncompressed, as Addon Builder does for missions; nothing is binarized.
//
// Layout: a "Vers" header entry with its properties, one entry per file (name with backslashes, then five 32-bit
// little-endian numbers: method, original size, reserved, timestamp, data size), an empty closing entry, the files'
// data in the same order, then a zero byte and the SHA-1 of everything before it.

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export interface PboFile {
  name: string
  data: Buffer
}

export function filesOf(dir: string, base = ''): PboFile[] {
  const out: PboFile[] = []
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    const rel = base ? `${base}\\${name}` : name
    if (statSync(full).isDirectory()) out.push(...filesOf(full, rel))
    else out.push({ name: rel, data: readFileSync(full) })
  }
  return out
}

function entry(name: string, method: number, size: number, timestamp: number, dataSize: number): Buffer {
  const nums = Buffer.alloc(20)
  nums.writeUInt32LE(method, 0)
  nums.writeUInt32LE(size, 4)
  nums.writeUInt32LE(0, 8)
  nums.writeUInt32LE(timestamp, 12)
  nums.writeUInt32LE(dataSize, 16)
  return Buffer.concat([Buffer.from(name + '\0', 'latin1'), nums])
}

export function packPbo(files: PboFile[], properties: Record<string, string> = {}): Buffer {
  const props = Object.entries(properties).map(([k, v]) => `${k}\0${v}\0`).join('') + '\0'
  const parts: Buffer[] = [entry('', 0x56657273, 0, 0, 0), Buffer.from(props, 'latin1')]
  for (const f of files) parts.push(entry(f.name, 0, f.data.length, 0, f.data.length))
  parts.push(entry('', 0, 0, 0, 0))
  for (const f of files) parts.push(f.data)
  const body = Buffer.concat(parts)
  return Buffer.concat([body, Buffer.from([0]), createHash('sha1').update(body).digest()])
}

// Reads a .pbo back into its files (for tests and checking an upload).
export function readPbo(pbo: Buffer): { properties: Record<string, string>; files: PboFile[] } {
  let at = 0
  const cstr = () => {
    const end = pbo.indexOf(0, at)
    const s = pbo.toString('latin1', at, end)
    at = end + 1
    return s
  }
  const heads: { name: string; size: number }[] = []
  const properties: Record<string, string> = {}
  for (;;) {
    const name = cstr()
    const method = pbo.readUInt32LE(at)
    const size = pbo.readUInt32LE(at + 16)
    at += 20
    if (name === '' && method === 0x56657273) {
      for (let k = cstr(); k !== ''; k = cstr()) properties[k] = cstr()
      continue
    }
    if (name === '') break
    heads.push({ name, size })
  }
  const files = heads.map((h) => {
    const data = pbo.subarray(at, at + h.size)
    at += h.size
    return { name: h.name, data: Buffer.from(data) }
  })
  if (pbo[at] !== 0 || !createHash('sha1').update(pbo.subarray(0, at)).digest().equals(pbo.subarray(at + 1, at + 21))) throw new Error('The .pbo checksum does not match.')
  return { properties, files }
}
