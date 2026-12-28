// SPDX-License-Identifier: MPL-2.0
import { booleanKeys, operationId, type Effect, type Observed } from './change.js'

export type InsertBlocker =
  | 'too-large'
  | 'not-utf8'
  | 'byte-order-mark'
  | 'not-strict-json'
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
  readonly before: 'absent'
  readonly after: true
  readonly addedLine: string
  readonly risk: string
}
export interface InsertProposal {
  readonly state: Observed['state']
  readonly editable: boolean
  readonly blocker: InsertBlocker | null
  readonly effect: Extract<Effect, { kind: 'insert-boolean' }> | null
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
  readonly duplicate: boolean
  readonly deep: boolean
}
/** Positions only. The text has already been accepted by JSON.parse. */
function locate(text: string): Found {
  const objects = new Map<string, number>()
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
      value(depth + 1, depth === 0 ? key : null)
      space()
      if (text[at] === ',') at++
      space()
    }
    at++
  }
  value(0, null)
  return { objects, duplicate, deep }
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
}

/** The bytes the effect stands for, derived again from the file as it is now. */
export async function insertedBytes(
  effect: Extract<Effect, { kind: 'insert-boolean' }>,
  bytes: Uint8Array
): Promise<Uint8Array> {
  const { proposal, result } = await analyse({ path: effect.path, key: effect.key, bytes, shared: false })
  const derived = proposal.effect
  if (!result || derived?.beforeDigest !== effect.beforeDigest || derived.afterDigest !== effect.afterDigest)
    throw Error('effect-does-not-match-file')
  return new TextEncoder().encode(result)
}

/**
 * Proposes one absent boolean in a strict JSON file. It reads nothing and writes nothing.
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
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch {
    return { proposal: stop('unreadable', 'not-strict-json') }
  }
  if (!record(document)) return { proposal: stop('unknown', 'missing-parent-object') }
  const found = locate(text)
  if (found.deep) return { proposal: stop('unreadable', 'too-deep') }
  if (found.duplicate) return { proposal: stop('unknown', 'duplicate-key') }

  const [parentName, name] = key.split('.') as [string, string]
  const parent = own(document, parentName)
  const options = record(parent) ? parent : {}
  if (parent !== undefined && !record(parent)) return { proposal: stop('contrary', 'contrary-value') }
  const current = own(options, name)
  if (current === false || settingMembers[key].some((member) => own(options, member) === false))
    return { proposal: stop('contrary', 'contrary-value') }
  // Angular rejects strict templates together with the full check turned off.
  if (parentName === 'angularCompilerOptions' && own(options, 'fullTemplateTypeCheck') === false)
    return { proposal: stop('contrary', 'contrary-value') }
  const inherits = own(document, 'extends') !== undefined
  if (current === true) {
    // A base can still turn a member off under a local group flag.
    if (inherits && !settingMembers[key].every((member) => own(options, member) === true))
      return { proposal: stop('unknown', 'inherited-configuration') }
    return { proposal: stop('satisfied', null, !shared) }
  }
  if (current !== undefined) return { proposal: stop('contrary', 'contrary-value') }
  // What the file inherits is not visible here, so absence proves nothing.
  if (inherits) return { proposal: stop('unknown', 'inherited-configuration') }
  const empty = (value: unknown): boolean => Array.isArray(value) && !value.length
  const include = own(document, 'include')
  if (empty(own(document, 'files')) && (include === undefined || empty(include)))
    return { proposal: stop('unknown', 'solution-configuration') }
  const open = found.objects.get(parentName)
  if (open === undefined) return { proposal: stop('absent', 'missing-parent-object') }
  if (shared) return { proposal: stop('absent', 'shared-file') }

  // Copy the style of the first member. The insertion adds bytes and changes none.
  const style = /^(\r?\n)([ \t]+)"(?:[^"\\]|\\.)*"(: ?)(?![ \t\r\n])/u.exec(text.slice(open + 1))
  if (!style || style[2]!.length > maxIndent || (text.includes('\r\n') && /(?<!\r)\n/u.test(text)))
    return { proposal: stop('absent', 'unsupported-layout') }
  const [, newline, indent, colon] = style as unknown as [string, string, string, string]
  const addedLine = `${indent}"${name}"${colon}true,`
  const result = text.slice(0, open + 1) + newline + addedLine + text.slice(open + 1)
  const after = (JSON.parse(result) as Record<string, Record<string, unknown>>)[parentName]
  if (after?.[name] !== true) return { proposal: stop('absent', 'unsupported-layout') }

  const effect: InsertProposal['effect'] = {
    kind: 'insert-boolean',
    path,
    key,
    value: true,
    beforeDigest: await sha256(bytes),
    afterDigest: await sha256(new TextEncoder().encode(result))
  }
  await operationId(effect) // rejects an unsafe path
  const preview: InsertPreview = {
    path,
    key,
    line: text.slice(0, open + 1).split('\n').length + 1,
    before: 'absent',
    after: true,
    addedLine,
    risk: insertRisk
  }
  return { proposal: { state: 'absent', editable: true, blocker: null, effect, preview }, result }
}
