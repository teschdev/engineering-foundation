// SPDX-License-Identifier: MPL-2.0
import { booleanKeys, operationId, type Effect, type Observed } from './change.js'

export type BooleanEffect = Extract<Effect, { kind: 'insert-boolean' | 'replace-boolean' }>

export type InsertBlocker =
  | 'too-large'
  | 'not-utf8'
  | 'byte-order-mark'
  | 'not-json'
  | 'too-deep'
  | 'duplicate-key'
  | 'contrary-value'
  | 'inherited-configuration'
  | 'solution-configuration'
  | 'missing-parent-object'
  | 'shared-file'
  | 'unsupported-layout'

/** Only fixed text and positions: no other content of the file is ever repeated. */
export interface InsertPreview {
  readonly path: string
  readonly key: (typeof booleanKeys)[number]
  readonly line: number
  /** `false` when a written value is replaced. */
  readonly before: 'absent' | false
  readonly after: true
  readonly addedLine: string
  readonly risk: string
  /** The projects that use the file, when it is not only the one the setting is for. */
  readonly usedBy?: readonly string[]
}
export interface InsertProposal {
  readonly state: Observed['state']
  readonly editable: boolean
  readonly blocker: InsertBlocker | null
  readonly effect: BooleanEffect | null
  readonly preview: InsertPreview | null
}

export const insertRisk = 'May report compile errors that were not reported before.'
const maxBytes = 262144
// A longer indent is not a style worth copying, and it has to fit in a preview.
export const maxIndent = 64
const maxDepth = 64
// Setting one of these to false keeps part of the group off even with the group flag on.
export const settingMembers: Record<(typeof booleanKeys)[number], readonly string[]> = {
  'compilerOptions.strict': [
    'alwaysStrict',
    'noImplicitAny',
    'noImplicitThis',
    'strictBindCallApply',
    'strictBuiltinIteratorReturn',
    'strictFunctionTypes',
    'strictNullChecks',
    'strictPropertyInitialization',
    'useUnknownInCatchVariables'
  ],
  'angularCompilerOptions.strictTemplates': [
    'strictAttributeTypes',
    'strictContextGenerics',
    'strictDomEventTypes',
    'strictDomLocalRefTypes',
    'strictInputAccessModifiers',
    'strictInputTypes',
    'strictLiteralTypes',
    'strictNullInputTypes',
    'strictOutputEventTypes',
    'strictSafeNavigationTypes'
  ]
}

interface Found {
  /** Offset of the opening brace of each top-level object member. */
  readonly objects: Map<string, number>
  /** Offset of each value of a member of those objects, as `parent.name`. */
  readonly values: Map<string, number>
  readonly duplicate: boolean
  readonly deep: boolean
}
// An unfinished string or comment is taken to the end, so that the scan stays linear.
const tokens = /"(?:[^"\\\r\n]|\\.)*"?|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/gu
// A comma with nothing but the closing bracket after it, which TypeScript accepts. One that
// follows no value is left to fail as JSON.
const trailing = /"(?:[^"\\\r\n]|\\.)*"?|(?<![{[,:][ \t\r\n]*),(?=[ \t\r\n]*[}\]])/gu
/**
 * The text as strict JSON: its comments and trailing commas become spaces, line breaks and
 * positions kept. TypeScript also
 * ends a line at U+2028 and U+2029, so a comment holding one is left to fail as JSON.
 */
function uncomment(text: string): { json: string; comments: [number, number][] } {
  const comments: [number, number][] = []
  const json = text.replace(tokens, (token: string, at: number) => {
    const closed =
      token.startsWith('//') || (token.startsWith('/*') && token.length >= 4 && token.endsWith('*/'))
    if (!closed || /[\u2028\u2029]/u.test(token)) return token
    comments.push([at, at + token.length])
    // By code unit, so that positions stay where they were after an emoji.
    return token.replace(/[^\r\n]/g, ' ')
  })
  return { json: json.replace(trailing, (token: string) => (token === ',' ? ' ' : token)), comments }
}

interface Style {
  /** The end of the line that opens the object: the new line goes there. */
  readonly at: number
  readonly newline: string
  readonly indent: string
  readonly colon: string
}
/** Copies the first member. Null unless it starts its own line, below the opening brace. */
function styleOf(text: string, json: string, comments: [number, number][], open: number): Style | null {
  const gap = json.slice(open + 1).search(/[^ \t\r\n]/u)
  const member = open + 1 + gap
  if (gap < 0 || json[member] !== '"') return null
  const indent = text.slice(text.lastIndexOf('\n', member) + 1, member)
  const colon = /^"(?:[^"\\]|\\.)*"(: ?)(?![ \t\r\n])/u.exec(text.slice(member))?.[1]
  if (!colon || !/^[ \t]+$/u.test(indent) || indent.length > maxIndent) return null
  // A line break inside a comment does not end the line of the brace. The comments are in order,
  // so one index walks them all.
  let next = 0
  for (let at = open + 1; at < member; at++) {
    while (next < comments.length && comments[next]![1] <= at) next++
    if (next < comments.length && comments[next]![0] <= at) continue
    const newline = text.startsWith('\r\n', at) ? '\r\n' : text[at] === '\n' ? '\n' : null
    if (newline) return { at, newline, indent, colon }
  }
  return null
}

/** Positions only. The text has no comments or trailing commas and has already been accepted by JSON.parse. */
function locate(text: string): Found {
  const objects = new Map<string, number>()
  const values = new Map<string, number>()
  let at = 0
  let duplicate = false
  let deep = false
  const space = (): void => {
    while (/[ \t\r\n]/u.test(text[at] ?? '')) at++
  }
  const string = (): string => {
    const start = at
    for (at++; text[at] !== '"'; at++) if (text[at] === '\\') at++
    at++
    return JSON.parse(text.slice(start, at)) as string
  }
  const value = (depth: number, name: string | null): void => {
    space()
    const open = text[at]
    if (open === '"') {
      string()
      return
    }
    if (open !== '{' && open !== '[') {
      while (at < text.length && !/[,}\] \t\r\n]/u.test(text[at]!)) at++
      return
    }
    if (depth >= maxDepth) {
      deep = true
      at = text.length
      return
    }
    if (open === '{' && name !== null) objects.set(name, at)
    const keys = new Set<string>()
    at++
    space()
    while (at < text.length && text[at] !== '}' && text[at] !== ']') {
      let key: string | null = null
      if (open === '{') {
        key = string()
        duplicate ||= keys.has(key)
        keys.add(key)
        space()
        at++ // colon
      }
      if (depth === 1 && name !== null && key !== null) {
        space()
        values.set(name + '.' + key, at)
      }
      value(depth + 1, depth === 0 ? key : null)
      space()
      if (text[at] === ',') at++
      space()
    }
    at++
  }
  value(0, null)
  return { objects, values, duplicate, deep }
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const own = (value: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(value, key) ? value[key] : undefined

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return 'sha256:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}
const stop = (state: Observed['state'], blocker: InsertBlocker | null, editable = false): InsertProposal => ({
  state,
  editable,
  blocker,
  effect: null,
  preview: null
})

interface Insert {
  readonly path: string
  readonly key: (typeof booleanKeys)[number]
  readonly bytes: Uint8Array
  /** The caller found that more than one project uses this file. */
  readonly shared: boolean
  /** Every project that uses a file several use, when the caller knows them all. It is listed to the person. */
  readonly usedBy?: readonly string[]
  /** The caller found that every configuration this solution file points to inherits it. */
  readonly covered?: boolean
  /**
   * A written `false` may be replaced. The caller allows it only for releases where the setting
   * is on by default, so that the `false` is what turns it off.
   */
  readonly replace?: boolean
}

/** The bytes the effect stands for, derived again from the file as it is now. */
export async function insertedBytes(effect: BooleanEffect, bytes: Uint8Array): Promise<Uint8Array> {
  // Who else uses the file is for the planner, which the writer runs again before this.
  const replace = effect.kind === 'replace-boolean'
  const input = { path: effect.path, key: effect.key, bytes, shared: false, covered: true, replace }
  const { proposal, result } = await analyse(input)
  const derived = proposal.effect
  if (
    !result ||
    derived?.kind !== effect.kind ||
    derived.beforeDigest !== effect.beforeDigest ||
    derived.afterDigest !== effect.afterDigest
  )
    throw Error('effect-does-not-match-file')
  return new TextEncoder().encode(result)
}

/**
 * Proposes one absent boolean in a JSON file that may hold comments and trailing commas. It reads and writes nothing.
 * "Absent" means off only up to TypeScript 5 and Angular 21. Newer majors turn these on by
 * default, so the caller must check the version before using this.
 */
export async function proposeBooleanInsert(input: Insert): Promise<InsertProposal> {
  return (await analyse(input)).proposal
}

async function analyse(input: Insert): Promise<{ proposal: InsertProposal; result?: string }> {
  const { path, key, shared } = input
  if (!booleanKeys.includes(key)) throw Error('invalid-effect')
  if (input.bytes.byteLength > maxBytes) return { proposal: stop('unreadable', 'too-large') }
  const bytes = new Uint8Array(input.bytes)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return { proposal: stop('unreadable', 'not-utf8') }
  }
  if (text.startsWith('\uFEFF')) return { proposal: stop('unreadable', 'byte-order-mark') }
  const { json, comments } = uncomment(text)
  let document: unknown
  try {
    document = JSON.parse(json)
  } catch {
    return { proposal: stop('unreadable', 'not-json') }
  }
  if (!record(document)) return { proposal: stop('unknown', 'missing-parent-object') }
  const found = locate(json)
  if (found.deep) return { proposal: stop('unreadable', 'too-deep') }
  if (found.duplicate) return { proposal: stop('unknown', 'duplicate-key') }

  const [parentName, name] = key.split('.') as [string, string]
  const parent = own(document, parentName)
  const options = record(parent) ? parent : {}
  if (parent !== undefined && !record(parent)) return { proposal: stop('contrary', 'contrary-value') }
  const current = own(options, name)
  const replacing = input.replace === true && current === false
  if (
    (current === false && !replacing) ||
    settingMembers[key].some((member) => own(options, member) === false)
  )
    return { proposal: stop('contrary', 'contrary-value') }
  // Angular rejects strict templates together with the full check turned off.
  if (parentName === 'angularCompilerOptions' && own(options, 'fullTemplateTypeCheck') === false)
    return { proposal: stop('contrary', 'contrary-value') }
  const inherits = own(document, 'extends') !== undefined
  const empty = (value: unknown): boolean => Array.isArray(value) && !value.length
  const include = own(document, 'include')
  // Such a file compiles nothing itself, so what it says counts only if the others inherit it.
  const uncovered =
    !input.covered && empty(own(document, 'files')) && (include === undefined || empty(include))
  if (current === true) {
    // A base can still turn a member off under a local group flag.
    if (inherits && !settingMembers[key].every((member) => own(options, member) === true))
      return { proposal: stop('unknown', 'inherited-configuration') }
    if (uncovered) return { proposal: stop('unknown', 'solution-configuration') }
    return { proposal: stop('satisfied', null, !shared) }
  }
  if (current !== undefined && !replacing) return { proposal: stop('contrary', 'contrary-value') }
  // What the file inherits is not visible here, so absence proves nothing.
  if (inherits) return { proposal: stop('unknown', 'inherited-configuration') }
  if (uncovered) return { proposal: stop('unknown', 'solution-configuration') }
  if (replacing) {
    const at = found.values.get(key)
    // Left to a person, as an insertion into a shared file is.
    if (shared) return { proposal: stop('absent', 'shared-file') }
    if (at === undefined || text.slice(at, at + 5) !== 'false')
      return { proposal: stop('contrary', 'unsupported-layout') }
    // Only the word changes.
    const result = text.slice(0, at) + 'true' + text.slice(at + 5)
    return propose('replace-boolean', at, `"${name}": true`, result)
  }
  // Where the caller says the setting is on by default, leaving it out satisfies it.
  if (input.replace && !replacing) return { proposal: stop('satisfied', null, !shared) }
  const open = found.objects.get(parentName)
  if (open === undefined) return { proposal: stop('absent', 'missing-parent-object') }
  if (shared) return { proposal: stop('absent', 'shared-file') }

  // The insertion adds one line and changes no other byte, comments included.
  const style = styleOf(text, json, comments, open)
  if (!style || (text.includes('\r\n') && /(?<!\r)\n/u.test(text)))
    return { proposal: stop('absent', 'unsupported-layout') }
  const { at, newline, indent, colon } = style
  const addedLine = `${indent}"${name}"${colon}true,`
  const result = text.slice(0, at) + newline + addedLine + text.slice(at)
  return propose('insert-boolean', at, addedLine, result, 1)

  /** `at` is where the change is made, and `below` how many lines under it the new text is. */
  async function propose(
    kind: BooleanEffect['kind'],
    at: number,
    addedLine: string,
    result: string,
    below = 0
  ): Promise<{ proposal: InsertProposal; result?: string }> {
    const before = kind === 'replace-boolean' ? false : 'absent'
    const unchanged = before === false ? 'contrary' : 'absent'
    const after = (JSON.parse(uncomment(result).json) as Record<string, Record<string, unknown>>)[parentName]
    if (after?.[name] !== true) return { proposal: stop(unchanged, 'unsupported-layout') }
    // The changed file has to stay one that can be read again.
    const changed = new TextEncoder().encode(result)
    if (changed.byteLength > maxBytes) return { proposal: stop(unchanged, 'too-large') }

    const effect: BooleanEffect = {
      kind,
      path,
      key,
      value: true,
      beforeDigest: await sha256(bytes),
      afterDigest: await sha256(changed)
    }
    await operationId(effect) // rejects an unsafe path
    const preview: InsertPreview = {
      path,
      key,
      // Counted as editors and TypeScript count: a lone CR ends a line too.
      line: text.slice(0, at).split(/\r\n|[\r\n\u2028\u2029]/u).length + below,
      before,
      after: true,
      addedLine,
      risk: insertRisk,
        ...(input.usedBy ? { usedBy: [...input.usedBy] } : {})
    }
    // Either way the protection is not there yet, and a change can put it there.
    return { proposal: { state: 'absent', editable: true, blocker: null, effect, preview }, result }
  }
}
