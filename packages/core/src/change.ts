// SPDX-License-Identifier: MPL-2.0
import type { AssessmentScope } from '@eft/contracts'
import { canonicalJson } from './baseline.js'

export type Classification =
  | 'automatic-after-consent'
  | 'assisted'
  | 'manual'
  | 'investigation-required'
  | 'unsupported'
  | 'conflicting'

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
export const booleanKeys = ['compilerOptions.strict', 'angularCompilerOptions.strictTemplates'] as const
/** The closed vocabulary. There is no update, delete, move, replace, install or run. */
export type Effect =
  | {
      readonly kind: 'insert-boolean'
      readonly path: string
      readonly key: (typeof booleanKeys)[number]
      readonly value: true
      readonly beforeDigest: string
    }
  | { readonly kind: 'create-document'; readonly path: string; readonly contentDigest: string }

export interface Candidate {
  readonly target: ChangeTarget
  readonly observed: Observed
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
  /** Compatible, but its file already has an operation here. It needs a new plan after that one. */
  readonly deferred: boolean
}
export interface ChangeConflict {
  readonly reason: 'distinct-effects' | 'missing-prerequisite' | 'dependency-cycle'
  readonly operationIds: readonly string[]
  readonly paths: readonly string[]
}
export interface ChangeSet {
  readonly intents: readonly Intent[]
  readonly operations: readonly Operation[]
  readonly conflicts: readonly ChangeConflict[]
}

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
  if (providers > 1) return 'assisted'
  if (!editable) return 'manual'
  return qualified ? 'automatic-after-consent' : 'assisted'
}

const digest = /^sha256:[a-f0-9]{64}$/u
// Case and Unicode form do not separate files on every supported platform.
const fold = (text: string): string => text.normalize('NFC').toUpperCase().toLowerCase()
function safePath(path: string): boolean {
  return (
    path.length <= 4096 &&
    !/[\p{Cc}\\:]/u.test(path) &&
    path.split('/').every(safeSegment)
  )
}
// Some filesystems ignore case, trailing dots and spaces or format characters, and keep short names.
function safeSegment(part: string): boolean {
  const name = fold(part)
  return (
    name !== '' && !/[. ]$/u.test(name) && !/\p{Cf}/u.test(name) && name !== '.git' && !/^git~\d+$/u.test(name)
  )
}
function checked(effect: Effect): Effect {
  if (!safePath(effect.path)) throw Error('invalid-effect')
  if (effect.kind === 'insert-boolean') {
    const { kind, path, key, value, beforeDigest } = effect
    if (!booleanKeys.includes(key) || value !== true || !digest.test(beforeDigest) || !path.endsWith('.json'))
      throw Error('invalid-effect')
    return { kind, path, key, value, beforeDigest }
  }
  if (effect.kind !== 'create-document') throw Error('invalid-effect')
  const { kind, path, contentDigest } = effect
  if (!digest.test(contentDigest) || !path.endsWith('.md')) throw Error('invalid-effect')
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
  for (const { target, observed, effect, requires = [] } of candidates) {
    let classification = classify(observed)
    if (!classification) continue
    // Only one understood provider on an editable file leads to an operation.
    const eligible =
      (classification === 'automatic-after-consent' || classification === 'assisted') &&
      observed.providers === 1 &&
      observed.editable
    let id: string | null = null
    if (eligible && effect) {
      id = await operationId(effect)
      const draft = drafts.get(id) ?? { effect: checked(effect), requires: new Set(), targets: new Map() }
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
  const files = new Map<string, string[]>()
  for (const [id, draft] of drafts) {
    const key = fold(draft.effect.path)
    files.set(key, [...(files.get(key) ?? []), id])
  }
  // One operation per file. Inserts of different keys over the same bytes are planned one at a time.
  const deferred = new Set<string>()
  for (const key of [...files.keys()].sort(byText)) {
    const ids = files.get(key) ?? []
    if (ids.length < 2) continue
    const effects = ids.map((id) => drafts.get(id)!.effect)
    const inserts = effects.flatMap((e) => (e.kind === 'insert-boolean' ? [e] : []))
    const compatible =
      inserts.length === effects.length &&
      new Set(inserts.map((e) => e.path)).size === 1 &&
      new Set(inserts.map((e) => e.beforeDigest)).size === 1 &&
      new Set(inserts.map((e) => e.key)).size === inserts.length
    if (!compatible) {
      reject('distinct-effects', ids)
      continue
    }
    const keyOf = (id: string): string => canonicalJson(drafts.get(id)!.effect)
    const ordered = [...ids].sort((a, b) => byText(keyOf(a), keyOf(b)))
    const first = ordered.find((id) => !ordered.some((other) => drafts.get(id)!.requires.has(other)))
    if (!first) {
      reject('dependency-cycle', ids)
      continue
    }
    for (const id of ids) if (id !== first) deferred.add(id)
  }

  // Place operations whose prerequisites are placed, smallest path and ID first.
  const pending = [...drafts.keys()]
    .filter((id) => !rejected.has(id) && !deferred.has(id))
    .sort((a, b) => byText(drafts.get(a)!.effect.path, drafts.get(b)!.effect.path) || byText(a, b))
  const placed: string[] = []
  for (;;) {
    const next = pending.findIndex((id) => [...drafts.get(id)!.requires].every((r) => placed.includes(r)))
    if (next < 0) break
    placed.push(...pending.splice(next, 1))
  }
  // What is left depends, directly or not, on something absent, rejected or circular.
  const unreachable = (id: string, seen = new Set<string>()): boolean => {
    // A deferred prerequisite is absent from this plan.
    if (!drafts.has(id) || rejected.has(id) || deferred.has(id)) return true
    if (seen.has(id)) return false
    seen.add(id)
    return [...drafts.get(id)!.requires].some((r) => unreachable(r, seen))
  }
  const missing = pending.filter((id) => unreachable(id))
  const circular = pending.filter((id) => !missing.includes(id))
  if (missing.length) reject('missing-prerequisite', missing)
  if (circular.length) reject('dependency-cycle', circular)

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
