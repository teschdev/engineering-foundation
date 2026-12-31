// SPDX-License-Identifier: MPL-2.0
import type { AssessmentScope } from '@eft/contracts'
import { canonicalJson } from './baseline.js'

export type Classification =
  'automatic-after-consent' | 'assisted' | 'manual' | 'investigation-required' | 'unsupported' | 'conflicting'

export interface ChangeTarget {
  readonly scope: AssessmentScope
  readonly capabilityId: string
}
/** What a provider established about one desired state. It never supplies missing evidence. */
export interface Observed {
  readonly applicability: 'applicable' | 'not-applicable' | 'unknown'
  readonly state: 'absent' | 'satisfied' | 'contrary' | 'unreadable' | 'unknown'
  readonly providers: number
  /** A plain, unshared file whose effective value the provider fully understands. */
  readonly editable: boolean
  /** The effect has been qualified for writing on this platform and version. */
  readonly qualified: boolean
}
export const moduleStyles = ['esm', 'commonjs'] as const
/** How a configuration written as code takes in another file. */
export type ModuleStyle = (typeof moduleStyles)[number]
/** The closed list of packages EFT may add, each at the version that was tried. */
export const installable = { '@eslint-community/eslint-plugin-eslint-comments': '4.8.1' } as const
export const booleanKeys = ['compilerOptions.strict', 'angularCompilerOptions.strictTemplates'] as const
/**
 * The closed vocabulary. The only replacement is a written `false` by `true` in one of these
 * settings. There is no other update, and no delete, move, install or run.
 */
interface Setting<Kind extends string> {
  readonly kind: Kind
  readonly path: string
  readonly key: (typeof booleanKeys)[number]
  readonly value: true
  readonly beforeDigest: string
  readonly afterDigest: string
}
export type Effect =
  | Setting<'insert-boolean'>
  | Setting<'replace-boolean'>
  | {
      /** One import and one spread of the rules EFT keeps in their own file. */
      readonly kind: 'load-config'
      readonly path: string
      readonly style: ModuleStyle
      readonly importAt: number
      readonly spreadAt: number
      readonly beforeDigest: string
      readonly afterDigest: string
    }
  | {
      /** A development package, at an exact version. The lockfile changes with the manifest. */
      readonly kind: 'add-dependency'
      readonly path: string
      readonly name: keyof typeof installable
      readonly version: string
    }
  | {
      readonly kind: 'create-document'
      readonly path: string
      readonly contentDigest: string
    }

export interface Candidate {
  readonly target: ChangeTarget
  readonly observed: Observed
  /** Validated whatever the observed state: an effect outside the vocabulary fails the whole call. */
  readonly effect?: Effect
  /** Effects that must be planned before this one. They are never added on the caller's behalf. */
  readonly requires?: readonly Effect[]
}
export interface Operation {
  readonly id: string
  readonly effect: Effect
  readonly requires: readonly string[]
  readonly targets: readonly ChangeTarget[]
}
export interface Intent {
  readonly target: ChangeTarget
  readonly classification: Classification
  readonly operationId: string | null
  /** Waits for a later plan: the plan is full, its file already has a change, or a prerequisite waits. */
  readonly deferred: boolean
}
export interface ChangeConflict {
  readonly reason:
    | 'contradictory-observation'
    | 'distinct-effects'
    | 'path-collision'
    | 'missing-prerequisite'
    | 'dependency-cycle'
  readonly operationIds: readonly string[]
  readonly paths: readonly string[]
}
export interface ChangeSet {
  readonly intents: readonly Intent[]
  readonly operations: readonly Operation[]
  readonly conflicts: readonly ChangeConflict[]
}

/** As many as one attempt's record holds. The rest waits for a later plan. */
const maxOperations = 16

/** Returns null when nothing has to change. */
export function classify(observed: Observed): Classification | null {
  const { applicability, state, providers, editable, qualified } = observed
  if (applicability === 'not-applicable') return null
  if (applicability === 'unknown' || state === 'unreadable' || state === 'unknown')
    return 'investigation-required'
  if (state === 'satisfied') return null
  // An explicit contrary setting is a decision someone made. It is preserved.
  if (state === 'contrary') return 'conflicting'
  if (providers < 1) return 'unsupported'
  if (!editable) return 'manual'
  if (providers > 1) return 'assisted'
  return qualified ? 'automatic-after-consent' : 'assisted'
}

const digest = /^sha256:[a-f0-9]{64}$/u
// Case and Unicode form do not separate files on every supported platform.
export const fold = (text: string): string => text.normalize('NFC').toUpperCase().toLowerCase()
function safePath(path: string): boolean {
  return path.length <= 4096 && !/[\p{Cc}\\:]/u.test(path) && path.split('/').every(safeSegment)
}
// Some filesystems ignore case, trailing dots and spaces or format characters, and keep short names.
function safeSegment(part: string): boolean {
  const name = fold(part)
  return (
    name !== '' &&
    !/[. ]$/u.test(name) &&
    !/[\p{Cf}<>"|?*]/u.test(name) &&
    name !== '.git' &&
    !/^git~\d+$/u.test(name) &&
    // Windows device names, with or without an extension.
    !/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/u.test(name)
  )
}
function checked(effect: Effect): Effect {
  if (!safePath(effect.path)) throw Error('invalid-effect')
  if (effect.kind === 'insert-boolean' || effect.kind === 'replace-boolean') {
    const { kind, path, key, value, beforeDigest, afterDigest } = effect
    if (
      !booleanKeys.includes(key) ||
      value !== true ||
      !digest.test(beforeDigest) ||
      !digest.test(afterDigest) ||
      !path.endsWith('.json')
    )
      throw Error('invalid-effect')
    return { kind, path, key, value, beforeDigest, afterDigest }
  }
  if (effect.kind === 'load-config') {
    const { kind, path, style, importAt, spreadAt, beforeDigest, afterDigest } = effect
    if (
      !/(^|\/)eslint\.config\.[mc]?js$/u.test(path) ||
      !moduleStyles.includes(style) ||
      !Number.isSafeInteger(importAt) ||
      !Number.isSafeInteger(spreadAt) ||
      importAt < 0 ||
      spreadAt <= importAt ||
      !digest.test(beforeDigest) ||
      !digest.test(afterDigest)
    )
      throw Error('invalid-effect')
    return { kind, path, style, importAt, spreadAt, beforeDigest, afterDigest }
  }
  if (effect.kind === 'add-dependency') {
    const { kind, path, name, version } = effect
    if (!/(^|\/)package\.json$/u.test(path) || !Object.hasOwn(installable, name) || installable[name] !== version)
      throw Error('invalid-effect')
    return { kind, path, name, version }
  }
  if (effect.kind !== 'create-document') throw Error('invalid-effect')
  const { kind, path, contentDigest } = effect
  if (!digest.test(contentDigest) || !/(\.md|(^|\/)eslint\.eft\.[mc]js)$/u.test(path)) throw Error('invalid-effect')
  return { kind, path, contentDigest }
}
export async function operationId(effect: Effect): Promise<string> {
  const bytes = new TextEncoder().encode('eft-operation-v1\0' + canonicalJson(checked(effect)))
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return 'sha256:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

interface Draft {
  readonly effect: Effect
  readonly requires: Set<string>
  readonly targets: Map<string, ChangeTarget>
}

/** Turns observations into intents and an ordered, conflict-free list of operations. */
export async function composeChanges(candidates: readonly Candidate[]): Promise<ChangeSet> {
  const drafts = new Map<string, Draft>()
  const found: Omit<Intent, 'deferred'>[] = []
  // Effects that another observation says cannot, or need not, be applied.
  const disputed = new Set<string>()
  // Files some observation cannot read or edit. That is true of every effect on them.
  const blocked = new Set<string>()
  // Effects already in place count as met prerequisites.
  const satisfied = new Set<string>()
  // Unless another observation of the same effect disagrees or is unsure.
  const unmet = new Set<string>()
  for (const { target, observed, effect, requires = [] } of candidates) {
    let classification = classify(observed)
    // Only one understood provider on an editable file leads to an operation.
    // A not-applicable target says nothing about the file.
    const eligible =
      (classification === 'automatic-after-consent' || classification === 'assisted') &&
      observed.providers === 1 &&
      observed.editable
    let id: string | null = null
    if (effect && !eligible && observed.applicability !== 'not-applicable') {
      const other = await operationId(effect)
      disputed.add(other)
      if (observed.applicability === 'applicable' && observed.state === 'satisfied') satisfied.add(other)
      else unmet.add(other)
      if (!observed.editable || observed.state === 'unreadable') blocked.add(fold(effect.path))
    }
    if (!classification) continue
    if (eligible && effect) {
      id = await operationId(effect)
      const draft = drafts.get(id) ?? {
        effect: checked(effect),
        requires: new Set(),
        targets: new Map()
      }
      for (const needed of requires) draft.requires.add(await operationId(needed))
      draft.targets.set(canonicalJson(target), target)
      drafts.set(id, draft)
    } else if (eligible) {
      // Nothing can apply it, so it is not offered as a change.
      classification = 'manual'
    }
    found.push({ target, classification, operationId: id })
  }

  const conflicts: ChangeConflict[] = []
  const rejected = new Set<string>()
  function reject(reason: ChangeConflict['reason'], ids: readonly string[]): void {
    const sorted = [...ids].sort(byText)
    conflicts.push({
      reason,
      operationIds: sorted,
      paths: [...new Set(sorted.flatMap((id) => drafts.get(id)?.effect.path ?? []))].sort(byText)
    })
    for (const id of sorted) rejected.add(id)
  }
  const order = [...drafts.keys()].sort(
    (a, b) => byText(drafts.get(a)!.effect.path, drafts.get(b)!.effect.path) || byText(a, b)
  )
  for (const id of order)
    if (disputed.has(id) || blocked.has(fold(drafts.get(id)!.effect.path)))
      reject('contradictory-observation', [id])
  for (const draft of drafts.values())
    for (const needed of draft.requires)
      if (satisfied.has(needed) && !unmet.has(needed) && !drafts.has(needed)) draft.requires.delete(needed)

  const files = new Map<string, string[]>()
  for (const id of order) {
    const key = fold(drafts.get(id)!.effect.path)
    files.set(key, [...(files.get(key) ?? []), id])
  }
  const keys = [...files.keys()].sort(byText)
  for (const key of keys) {
    const ids = files.get(key)!
    if (ids.length < 2) continue
    const effects = ids.map((id) => drafts.get(id)!.effect)
    const inserts = effects.flatMap((e) =>
      e.kind === 'insert-boolean' || e.kind === 'replace-boolean' ? [e] : []
    )
    // Settings of different keys over the same bytes of the same file are compatible.
    const compatible =
      inserts.length === effects.length &&
      new Set(inserts.map((e) => e.path)).size === 1 &&
      new Set(inserts.map((e) => e.beforeDigest)).size === 1 &&
      new Set(inserts.map((e) => e.key)).size === inserts.length
    if (!compatible) reject('distinct-effects', ids)
  }
  // One path cannot be both a file and a directory.
  for (const key of keys) {
    const below = keys.filter((other) => other.startsWith(key + '/'))
    if (below.length)
      reject(
        'path-collision',
        [key, ...below].flatMap((k) => files.get(k)!)
      )
  }

  // Everything an operation depends on, directly or not.
  const needs = new Map<string, Set<string>>()
  for (const id of order) {
    const seen = new Set<string>()
    const queue = [...drafts.get(id)!.requires]
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      if (seen.has(next)) continue
      seen.add(next)
      queue.push(...(drafts.get(next)?.requires ?? []))
    }
    needs.set(id, seen)
  }
  const circular = new Set<string>()
  for (const id of order) {
    if (circular.has(id) || !needs.get(id)!.has(id)) continue
    const cycle = order.filter((other) => needs.get(id)!.has(other) && needs.get(other)!.has(id))
    for (const member of cycle) circular.add(member)
    reject('dependency-cycle', cycle)
  }
  const missing = order.filter(
    (id) => !rejected.has(id) && [...needs.get(id)!].some((r) => !drafts.has(r) || rejected.has(r))
  )
  if (missing.length) reject('missing-prerequisite', missing)

  // Prerequisites first, one operation per file and no more than one attempt holds.
  // What cannot be placed now waits for a later plan.
  const pending = order.filter((id) => !rejected.has(id))
  const placed: string[] = []
  const taken = new Set<string>()
  const deferred = new Set<string>()
  while (pending.length) {
    const next = pending.findIndex((id) =>
      [...drafts.get(id)!.requires].every((r) => placed.includes(r) || deferred.has(r))
    )
    const [id] = pending.splice(next, 1) as [string]
    const draft = drafts.get(id)!
    const file = fold(draft.effect.path)
    const full = placed.length >= maxOperations
    if (full || taken.has(file) || [...draft.requires].some((r) => deferred.has(r))) deferred.add(id)
    else {
      placed.push(id)
      taken.add(file)
    }
  }

  const operations = placed.map((id): Operation => {
    const draft = drafts.get(id)!
    return {
      id,
      effect: draft.effect,
      requires: [...draft.requires].sort(byText),
      targets: [...draft.targets.keys()].sort(byText).map((key) => draft.targets.get(key)!)
    }
  })
  // Rejected intents keep the operation ID, which is how a conflict is traced to them.
  const intents = new Map<string, Intent>()
  for (const intent of found) {
    const id = intent.operationId
    const result: Intent = {
      ...intent,
      classification: id && rejected.has(id) ? 'conflicting' : intent.classification,
      deferred: !!id && deferred.has(id)
    }
    intents.set(canonicalJson(result), result)
  }
  return {
    intents: [...intents.keys()].sort(byText).map((key) => intents.get(key)!),
    operations,
    conflicts: conflicts.sort((a, b) => byText(canonicalJson(a), canonicalJson(b)))
  }
}
