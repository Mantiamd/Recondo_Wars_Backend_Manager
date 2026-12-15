import type { Registry, RegistrySetting, RegistrySystem, SettingValue } from './registry'

// Builds the registry of what RW_2 can do by reading the mod's own source text. The mod is regular enough to read
// without running it:
//   - fn_init*.sqf registers each import instruction type and its handler,
//   - each system has one fn_xxParseSettings.sqf whose `_spec` lists [key, Eden variable, default, allowed values],
//   - shared groups of settings (intel drops, smell, garrison, ...) are merged in from fn_*Settings.sqf,
//   - config.cpp gives each Eden module its name, description and a label and tooltip per setting,
//   - mission-wide modules read a named section with RW_fnc_getSettings.
// This code only reads text handed to it. tests/registry.test.ts feeds it the mod's files and compares the result
// with the stored registry.json, so a change in the mod shows up as a failing test until the registry is rebuilt.

export interface ModSource {
  // Function files by name without path, e.g. "fn_cpParseSettings.sqf".
  functions: Record<string, string>
  config: string
}

// --- Reading SQF values ------------------------------------------------------------------------------------------

type Raw = SettingValue | { expr: string } | Raw[]

function stripComments(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; ) {
    const c = text[i]!
    if (c === '"' || c === "'") {
      const end = endOfString(text, i)
      out += text.slice(i, end)
      i = end
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 2
    } else {
      out += c
      i++
    }
  }
  return out
}

// The index just past a string literal starting at `start`. A doubled quote inside the string is a literal quote.
function endOfString(text: string, start: number): number {
  const quote = text[start]!
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] !== quote) continue
    if (text[i + 1] === quote) i++
    else return i + 1
  }
  return text.length
}

// The index of the bracket that closes the one at `open`.
function closing(text: string, open: number): number {
  const pairs: Record<string, string> = { '[': ']', '(': ')', '{': '}' }
  const stack: string[] = []
  for (let i = open; i < text.length; i++) {
    const c = text[i]!
    if (c === '"' || c === "'") i = endOfString(text, i) - 1
    else if (pairs[c]) stack.push(pairs[c])
    else if (c === stack[stack.length - 1]) {
      stack.pop()
      if (stack.length === 0) return i
    }
  }
  return -1
}

function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = []
  let from = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '"' || c === "'") i = endOfString(text, i) - 1
    else if (c === '[' || c === '(' || c === '{') {
      const end = closing(text, i)
      if (end === -1) break
      i = end
    } else if (c === separator) {
      parts.push(text.slice(from, i))
      from = i + 1
    }
  }
  parts.push(text.slice(from))
  return parts
}

type Lookup = (name: string) => Raw | undefined

function readValue(source: string, lookup: Lookup): Raw {
  const text = source.trim()
  if (text.startsWith('[') && closing(text, 0) === text.length - 1) {
    const inner = text.slice(1, -1)
    return inner.trim() === '' ? [] : splitTopLevel(inner, ',').map((part) => readValue(part, lookup))
  }
  if ((text.startsWith('"') || text.startsWith("'")) && endOfString(text, 0) === text.length) {
    const quote = text[0]!
    return text.slice(1, -1).split(quote + quote).join(quote)
  }
  if (/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) return Number(text)
  if (text === 'true') return true
  if (text === 'false') return false
  if (/^_\w+$/.test(text)) return lookup(text) ?? { expr: text }
  return { expr: text.replace(/\s+/g, ' ') }
}

// A file's `private _name = value;` assignments, read on demand.
function locals(code: string, outer: Lookup = () => undefined): Lookup {
  const seen = new Set<string>()
  const lookup: Lookup = (name) => {
    if (seen.has(name)) return undefined
    const match = new RegExp(`private\\s+${name}\\s*=\\s*`).exec(code)
    if (!match) return outer(name)
    seen.add(name)
    const start = match.index + match[0].length
    const value = splitTopLevel(code.slice(start), ';')[0]!
    const read = readValue(value, lookup)
    seen.delete(name)
    return read
  }
  return lookup
}

const isExpr = (v: Raw): v is { expr: string } => typeof v === 'object' && !Array.isArray(v)

// A setting's default as stored: plain values as they are, anything computed in the mod as "(computed) ...".
function plain(value: Raw): SettingValue {
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'string' ? v : JSON.stringify(plain(v))))
  if (isExpr(value)) return `(computed) ${value.expr}`
  return value
}

function settingType(value: Raw): RegistrySetting['type'] {
  if (Array.isArray(value)) return 'list'
  if (typeof value === 'boolean') return 'bool'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'string') return 'text'
  return 'unknown'
}

// --- Settings specs ----------------------------------------------------------------------------------------------

type SpecSetting = Omit<RegistrySetting, 'label' | 'help'>

interface Spec {
  settings: SpecSetting[]
  // Keys the code reads from an import instruction besides the spec (id, grid, composition, ...).
  fields: string[]
}

const SHARED_CALL = /(\[[^;]*?\])\s*call\s+RW_fnc_(\w+Settings)\b/g
const NOT_A_GROUP = new Set(['readSettings', 'getSettings'])

// The import keys a parser reads: through getOrDefault, or through a local helper that takes the import key and
// the Eden variable, as Civilian Activity reads its fields and fishing spots (["fields", "Fields"] call _fnc_entries).
function fieldsRead(code: string): string[] {
  return [
    ...[...code.matchAll(/getOrDefault\s*\[\s*"(\w+)"/g)].map((m) => m[1]!),
    ...[...code.matchAll(/\[\s*"(\w+)"\s*,\s*"\w+"\s*\]\s*call\s+_fnc_entries\b/g)].map((m) => m[1]!)
  ]
}

function readSpec(source: ModSource, fn: string, args: Raw[] = [], seen: string[] = []): Spec {
  const text = source.functions[`fn_${fn}.sqf`]
  if (text === undefined || seen.includes(fn)) return { settings: [], fields: [] }
  const code = stripComments(text)

  // What the caller passed in, by parameter name, so a shared group shows the defaults this system gives it.
  const passed = new Map<string, Raw>()
  const params = /params\s*(\[)/.exec(code)
  if (params) {
    const open = params.index + params[0].length - 1
    const list = readValue(code.slice(open, closing(code, open) + 1), () => undefined)
    if (Array.isArray(list)) {
      list.forEach((param, i) => {
        const name = Array.isArray(param) ? param[0] : param
        const fallback = Array.isArray(param) ? param[1] : undefined
        const given = args[i]
        if (typeof name !== 'string') return
        if (given !== undefined && !isExpr(given)) passed.set(name, given)
        else if (fallback !== undefined) passed.set(name, fallback)
      })
    }
  }
  const lookup = locals(code, (name) => passed.get(name))

  const settings: SpecSetting[] = []
  // The spec is usually a variable; a few small systems write it straight into the call that reads it.
  const inline = /(\[[^;]*\])\s*call\s+RW_fnc_readSettings\b/s.exec(code)
  const inlineArgs = inline ? readValue(inline[1]!, lookup) : undefined
  const spec = lookup('_spec') ?? (Array.isArray(inlineArgs) ? inlineArgs[1] : undefined)
  if (Array.isArray(spec)) {
    for (const entry of spec) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || typeof entry[1] !== 'string' || entry[2] === undefined) continue
      const allowed: string[] = Array.isArray(entry[3]) ? entry[3].flatMap((v) => (typeof v === 'string' ? [v] : [])) : []
      settings.push({
        key: entry[0],
        eden: entry[1],
        type: settingType(entry[2]),
        default: plain(entry[2]),
        ...(allowed.length > 0 ? { allowed } : {})
      })
    }
  }

  const fields = fieldsRead(code)
  for (const call of code.matchAll(SHARED_CALL)) {
    const group = call[2]!
    if (NOT_A_GROUP.has(group) || group === fn) continue
    const given = readValue(call[1]!, lookup)
    const shared = readSpec(source, group, Array.isArray(given) ? given : [], [...seen, fn])
    for (const setting of shared.settings) {
      if (!settings.some((s) => s.key === setting.key)) settings.push({ ...setting, group })
    }
    fields.push(...shared.fields)
  }
  return { settings, fields }
}

// --- Eden module descriptions ------------------------------------------------------------------------------------

interface Described {
  label: string
  help: string
}

interface ModuleInfo {
  className: string
  label: string
  category: string
  fn: string
  description: string
  attributes: Map<string, Described>
}

const configString = (text: string | undefined): string => {
  if (text === undefined) return ''
  const t = text.trim()
  const quoted = /^QUOTE\((.*)\)$/s.exec(t)
  if (quoted) return quoted[1]!.trim()
  return t.startsWith('"') ? t.slice(1, endOfString(t, 0) - 1).split('""').join('"') : t
}

// Every attribute described in a stretch of config: the RW_A_* shorthand and full `class Name: Control { ... }`.
function attributesIn(config: string, into = new Map<string, Described>()): Map<string, Described> {
  for (const match of config.matchAll(/RW_A_(?:BOOL|NUM|STR|SIDE)\(/g)) {
    const open = match.index + match[0].length - 1
    const args = splitTopLevel(config.slice(open + 1, closing(config, open)), ',')
    if (args.length >= 3 && !into.has(args[0]!.trim())) into.set(args[0]!.trim(), { label: args[1]!.trim(), help: configString(args[2]) })
  }
  // RW_A_AIR(TIP): the air trigger radius, a number attribute whose help each module writes itself.
  for (const match of config.matchAll(/RW_A_AIR\(/g)) {
    const open = match.index + match[0].length - 1
    const tip = config.slice(open + 1, closing(config, open))
    if (tip.trim() !== 'TIP' && !into.has('AirTriggerRadius')) into.set('AirTriggerRadius', { label: 'Air trigger radius', help: configString(tip) })
  }
  for (const match of config.matchAll(/class\s+(\w+)\s*:\s*\w+\s*\{/g)) {
    const open = match.index + match[0].length - 1
    const body = config.slice(open, closing(config, open))
    const label = /displayName\s*=\s*([^;]+);/.exec(body)
    if (!/property\s*=/.test(body) || !label || into.has(match[1]!)) continue
    const help = /tooltip\s*=\s*("(?:[^"]|"")*"|[^;]+);/.exec(body)
    into.set(match[1]!, { label: configString(label[1]), help: configString(help?.[1]) })
  }
  return into
}

function readModules(config: string): { modules: ModuleInfo[]; shared: Map<string, Described> } {
  const modules: ModuleInfo[] = []
  for (const match of config.matchAll(/class\s+(RW_Core_\w+)\s*:\s*Module_F\s*\{/g)) {
    const open = match.index + match[0].length - 1
    const body = config.slice(open, closing(config, open))
    const fn = /function\s*=\s*"RW_fnc_(\w+)"/.exec(body)
    if (!fn) continue
    const descriptions = [...body.matchAll(/description\s*=\s*("(?:[^"]|"")*")/g)].map((m) => configString(m[1])).filter((d) => d !== '')
    modules.push({
      className: match[1]!,
      label: configString(/displayName\s*=\s*([^;]+);/.exec(body)?.[1]),
      category: configString(/category\s*=\s*([^;]+);/.exec(body)?.[1]),
      fn: fn[1]!,
      description: descriptions[descriptions.length - 1] ?? '',
      attributes: attributesIn(body)
    })
  }
  // Groups of attributes shared between modules are written once as macros above the classes.
  const head = config.slice(0, config.indexOf('class CfgPatches'))
  return { modules, shared: attributesIn(head.split('\\\n').join(' ')) }
}

// --- Putting it together -----------------------------------------------------------------------------------------

const firstComment = (text: string | undefined): string =>
  (/^\s*\/\*([\s\S]*?)\*\//.exec(text ?? '')?.[1] ?? '')
    .split('\n')
    .map((l) => l.trim())
    .join(' ')
    .trim()

const parserIn = (text: string | undefined): string | undefined => /RW_fnc_(\w+ParseSettings)\b/.exec(stripComments(text ?? ''))?.[1]

export function buildRegistry(source: ModSource): Registry {
  const { modules, shared } = readModules(source.config)
  const moduleByParser = new Map<string, ModuleInfo>()
  for (const module of modules) {
    const parser = parserIn(source.functions[`fn_${module.fn}.sqf`])
    if (parser && !moduleByParser.has(parser)) moduleByParser.set(parser, module)
  }

  const describe = (id: string, kind: RegistrySystem['kind'], parser: string | undefined, module: ModuleInfo | undefined, extraFields: string[], importNotes: string): RegistrySystem => {
    const spec = parser ? readSpec(source, parser) : { settings: [], fields: [] }
    const keys = new Set(spec.settings.map((s) => s.key))
    return {
      id,
      kind,
      label: module?.label || id,
      category: module?.category.replace(/^RW_/, '') ?? '',
      module: module?.className ?? '',
      description: module?.description ?? '',
      importNotes,
      fields: [...new Set([...extraFields, ...spec.fields])].filter((f) => !keys.has(f)).sort(),
      settings: spec.settings.map((s) => {
        const described = module?.attributes.get(s.eden) ?? shared.get(s.eden)
        return { ...s, label: described?.label ?? '', help: described?.help ?? '' }
      })
    }
  }

  const systems: RegistrySystem[] = []
  const fixedResultIds = new Set<string>()
  for (const [name, text] of Object.entries(source.functions)) {
    const code = stripComments(text)
    for (const m of code.matchAll(/\[\s*"(\w+)"\s*,\s*RW_fnc_(\w+)\s*\]\s*call\s+RW_fnc_registerInstruction/g)) {
      const handler = source.functions[`fn_${m[2]}.sqf`]
      const parser = parserIn(handler)
      systems.push(describe(m[1]!, 'instruction', parser, parser ? moduleByParser.get(parser) : undefined, fieldsRead(stripComments(handler ?? '')), firstComment(handler)))
    }
    for (const m of code.matchAll(/\[\s*"(\w+)"\s*\]\s*call\s+RW_fnc_getSettings/g)) {
      // A mission-wide module either has its own settings parser or lists its settings in the module itself.
      const parser = parserIn(text) ?? name.slice(3, -4)
      const module = modules.find((mod) => `fn_${mod.fn}.sqf` === name)
      systems.push(describe(m[1]!, 'section', parser, module, [], firstComment(text)))
    }
    for (const m of code.matchAll(/\[\s*"(\w+)"\s*,\s*"[^"]*"\s*\]\s*call\s+RW_fnc_claimId/g)) fixedResultIds.add(m[1]!)
  }

  const formatVersion = /RW_core_formatVersion\s*=\s*(\d+)/.exec(Object.values(source.functions).join('\n'))?.[1]
  return {
    formatVersion: formatVersion ? Number(formatVersion) : 1,
    systems: systems.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id)),
    fixedResultIds: [...fixedResultIds].sort()
  }
}
