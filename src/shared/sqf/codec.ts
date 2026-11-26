// Reader and writer for SQF simple-array text: the subset of SQF that the engine's parseSimpleArray accepts and
// that `str` produces for arrays. RW_2 uses it for rw_import.txt and the #rwexport text.
//
// Accepted: arrays [a, b], numbers (including the 1e+006 style `str` writes), strings in double quotes with ""
// standing for one quote, and true/false (any case). No objects, no comments, no nil.

export type SqfValue = string | number | boolean | SqfValue[]

export class SqfParseError extends Error {
  constructor(
    message: string,
    readonly offset: number,
    readonly line: number,
    readonly column: number
  ) {
    super(`${message} (line ${line}, column ${column})`)
    this.name = 'SqfParseError'
  }
}

const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y

// `nil`: what to read an engine <null> (a value that was nil when `str` wrote it) as. Without it a <null> is an error;
// the Map Index reader gives a marker so it can skip only the entry that holds one.
export function parseSqf(text: string, options: { nil?: SqfValue } = {}): SqfValue {
  let pos = 0

  const fail = (message: string, at = pos): never => {
    const before = text.slice(0, at)
    const line = before.split('\n').length
    const column = at - before.lastIndexOf('\n')
    throw new SqfParseError(message, at, line, column)
  }

  const skipSpace = (): void => {
    while (pos < text.length && /\s/.test(text[pos]!)) pos++
  }

  const value = (): SqfValue => {
    skipSpace()
    const ch = text[pos]
    if (ch === undefined) return fail('Unexpected end of text')
    if (ch === '[') return array()
    if (ch === '"') return string()
    if (/[tTfF]/.test(ch)) return boolean()
    if (/[-.\d]/.test(ch)) return number()
    if (text.startsWith('<null>', pos)) {
      if (options.nil === undefined) return fail('Found <null>: a value was nil when the text was written')
      pos += 6
      return options.nil
    }
    return fail(`Unexpected character '${ch}'`)
  }

  const array = (): SqfValue[] => {
    pos++ // [
    const items: SqfValue[] = []
    skipSpace()
    if (text[pos] === ']') {
      pos++
      return items
    }
    for (;;) {
      items.push(value())
      skipSpace()
      const ch = text[pos]
      if (ch === ',') {
        pos++
        continue
      }
      if (ch === ']') {
        pos++
        return items
      }
      return fail(ch === undefined ? 'Unclosed array' : `Expected ',' or ']' but found '${ch}'`)
    }
  }

  const string = (): string => {
    const start = pos
    pos++ // opening quote
    let out = ''
    for (;;) {
      const next = text.indexOf('"', pos)
      if (next === -1) return fail('Unclosed string', start)
      out += text.slice(pos, next)
      pos = next + 1
      if (text[pos] === '"') {
        out += '"'
        pos++
        continue
      }
      return out
    }
  }

  const boolean = (): boolean => {
    const word = text.slice(pos, pos + 5).toLowerCase()
    if (word.startsWith('true')) {
      pos += 4
      return true
    }
    if (word === 'false') {
      pos += 5
      return false
    }
    return fail('Expected true or false')
  }

  const number = (): number => {
    NUMBER.lastIndex = pos
    const match = NUMBER.exec(text)
    if (!match) return fail('Invalid number')
    pos += match[0].length
    return Number(match[0])
  }

  const result = value()
  skipSpace()
  if (pos < text.length) fail('Unexpected text after the end of the value')
  return result
}

export interface WriteOptions {
  // Indent nested arrays for people to read; the engine doesn't care.
  pretty?: boolean
}

export function writeSqf(value: SqfValue, options: WriteOptions = {}): string {
  const write = (v: SqfValue, depth: number): string => {
    if (typeof v === 'string') return `"${v.replaceAll('"', '""')}"`
    if (typeof v === 'boolean') return v ? 'true' : 'false'
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new Error(`Cannot write ${v} as an SQF number`)
      return String(v)
    }
    if (!Array.isArray(v)) throw new Error(`Cannot write a ${typeof v} as SQF`)
    if (v.length === 0) return '[]'
    if (!options.pretty || v.every((item) => !Array.isArray(item))) {
      return `[${v.map((item) => write(item, depth + 1)).join(', ')}]`
    }
    const pad = '  '.repeat(depth + 1)
    return `[\n${v.map((item) => pad + write(item, depth + 1)).join(',\n')}\n${'  '.repeat(depth)}]`
  }
  return write(value, 0)
}
