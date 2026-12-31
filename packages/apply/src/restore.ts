// SPDX-License-Identifier: MPL-2.0
import type { Restoration, RestoreDesk } from '@eft/core'
import {
  openJournal,
  type Journal,
  type OperationState,
  type Stored,
  type Unresolved
} from '@eft/infrastructure/journal'
import {
  checkFilesystem,
  openTarget,
  rootIdentity,
  type Step,
  type Target
} from '@eft/infrastructure/writer'
import { requireRepository } from './repository.js'

export interface RestoreSubject {
  readonly root: string
  /** The directory of the private record. */
  readonly journal: string
  readonly attempt: string
  readonly operationId: string
}
export interface RestoreServices {
  readonly desk: RestoreDesk
  /** Lets a test act between the judging of the file and the writing of it. */
  readonly checked?: () => void
  /** Lets a test stop the work between two steps. */
  readonly at?: (step: Step, path: string) => void
}
export interface Restored {
  readonly path: string
  /** `left-as-is` settles the record without writing to the file. */
  readonly state: 'restored' | 'left-as-is' | 'failed' | 'indeterminate'
  readonly reason: string | null
  /** Whether content was replaced. It is then in the record. */
  readonly replaced: boolean
  /** False when a record could not be completed. */
  readonly recorded: boolean
  readonly locked: boolean
}
type Operation = Stored['operations'][number]
/** Only these can have changed the file, and only they are ever put back. */
const published: readonly OperationState[] = ['completed', 'prepared', 'indeterminate']
const open: readonly OperationState[] = ['pending', 'prepared', 'indeterminate']

async function digest(bytes: Uint8Array): Promise<string> {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return 'sha256:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

interface Looked {
  readonly root: string
  readonly journal: Journal
  readonly stored: Stored
  readonly operation: Operation
  readonly attempt: string
}
function look({ root, journal: directory, attempt, operationId }: RestoreSubject): Looked {
  checkFilesystem(root)
  requireRepository(root, directory)
  const journal = openJournal(directory, root)
  const stored = journal.open(attempt)
  const operation = stored.operations.find((o) => o.id === operationId)
  if (!operation) throw Error('nothing-to-restore')
  return { root, journal, stored, operation, attempt }
}
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i])
/** Whether a write of `to` over `from`, stopped part way, can have left this. */
export function halfWritten(found: Uint8Array, from: Uint8Array, to: Uint8Array): boolean {
  let head = 0
  while (head < found.length && head < to.length && found[head] === to[head]) head++
  // Longer than before: nothing of `from` is left after what was written.
  if (found.length > from.length) return head === found.length
  if (found.length !== from.length) return false
  let tail = found.length
  while (tail > 0 && found[tail - 1] === from[tail - 1]) tail--
  return tail <= head
}

/** Whether this restoration, stopped part way, can have left the content while writing the original. */
async function leftBy(
  restoration: Stored,
  path: string,
  original: Uint8Array,
  found: Uint8Array
): Promise<boolean> {
  for (const o of restoration.operations) {
    if (o.path !== path || !open.includes(o.state)) continue
    // A restoration with nothing kept was creating the file again, so even an empty file is its own.
    const from = o.backup ? await restoration.original(o.id) : new Uint8Array()
    if (o.backup && same(found, from)) continue
    if (!same(found, original) && halfWritten(found, from, original)) return true
  }
  return false
}

/**
 * Whether the content is what a write the record shows as unfinished would have left: the
 * attempt itself, or a restoration of it. Anything else is someone's edit.
 */
async function interrupted(looked: Looked, found: Uint8Array): Promise<boolean> {
  const { journal, operation, stored, attempt } = looked
  if (!operation.backup) return false
  const original = await stored.original(operation.id)
  if (open.includes(operation.state)) {
    const intended = await stored.intended(operation.id)
    if (intended && found.length && halfWritten(found, original, intended)) return true
  }
  for (const id of journal.attempts()) {
    let other: Stored
    try {
      other = journal.open(id)
    } catch {
      continue
    }
    if (other.restorationOf === attempt && (await leftBy(other, operation.path, original, found))) return true
  }
  return false
}

/**
 * A restoration that left the file half written is not let go of: it is what shows that the
 * content is ours, and the change it was restoring is how the file is put right.
 */
async function holdsHalfWritten(looked: Looked, target: Target): Promise<boolean> {
  const { journal, operation, stored } = looked
  if (stored.restorationOf === null || !target.has(nameOf(operation.path))) return false
  const restored = journal.open(stored.restorationOf)
  const change = restored.operations.find((o) => o.path === operation.path)
  if (!change?.backup) return false
  return leftBy(stored, operation.path, await restored.original(change.id), target.read())
}

interface State {
  readonly found: Restoration['found']
  /** The content that was judged, which is the only content a restoration may write over. */
  readonly bytes?: Uint8Array
}

async function state(looked: Looked, target: Target): Promise<State> {
  const { operation, stored } = looked
  // A restoration is never put back, which would apply the change again. It is only settled.
  if (stored.restorationOf !== null || operation.state === 'pending') {
    if (!open.includes(operation.state)) throw Error('nothing-to-restore')
    if (await holdsHalfWritten(looked, target)) throw Error('restore-the-change-first')
    return { found: 'untouched' }
  }
  if (!published.includes(operation.state)) throw Error('nothing-to-restore')
  if (!operation.beforeDigest) return created(looked, target)
  if (!target.has(nameOf(operation.path))) return { found: 'missing' }
  const bytes = target.read()
  const current = await digest(bytes)
  if (current === operation.beforeDigest) return { found: 'original', bytes }
  if (current === operation.afterDigest) return { found: 'applied', bytes }
  if (await interrupted(looked, bytes)) return { found: 'partial', bytes }
  // Someone else's work. A finished attempt needs nothing; an open one can only be let go.
  if (operation.state === 'completed') throw Error('altered-since')
  return { found: 'altered' }
}

/**
 * Whether an ESLint configuration beside the file of rules still names it. It is read from the
 * project as it is now: the person, a formatter or a later run may have moved the line.
 */
function loaded(root: string, path: string): boolean {
  if (!/^eslint\.eft\.[mc]js$/u.test(nameOf(path))) return false
  const directory = path.slice(0, path.length - nameOf(path).length)
  const anchor = rootIdentity(root)
  return ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].some((extension) => {
    const name = `eslint.config.${extension}`
    const config = openTarget(root, directory + name, anchor)
    try {
      return config.has(name) && Buffer.from(config.read()).includes('eslint.eft')
    } finally {
      config.close(false)
    }
  })
}

/**
 * A file EFT created is removed only while it holds what EFT wrote. When the record does not say
 * the creation finished, the file also has to still be the one EFT linked there: a file of the
 * same content that a person made is left.
 */
async function created(looked: Looked, target: Target): Promise<State> {
  const { operation, stored } = looked
  // Only a record that says so, and still holds what was written, lets a file be removed.
  const intended = operation.created === true ? await stored.intended(operation.id) : null
  if (!intended || operation.beforeDigest !== null || operation.backup !== null)
    throw Error('nothing-to-restore')
  // Not there: nothing was created, or it is already gone.
  if (!target.has(nameOf(operation.path))) return { found: 'original' }
  const bytes = target.read()
  if (same(intended, bytes) && (operation.state === 'completed' || target.own())) {
    if (loaded(looked.root, operation.path)) throw Error('still-loaded')
    return { found: 'created', bytes }
  }
  if (operation.state === 'completed') throw Error('altered-since')
  return { found: 'altered' }
}

/** What restoring would do, for a person to consent to. It changes nothing in the tree. */
export async function inspectRestore(subject: RestoreSubject): Promise<Restoration & { path: string }> {
  const { path } = look(subject).operation
  const target = openTarget(subject.root, path, rootIdentity(subject.root))
  try {
    const { attempt, operationId } = subject
    // Read again now that the file is locked.
    return { attempt, operationId, path, found: (await state(look(subject), target)).found }
  } finally {
    target.close(false)
  }
}

export interface Restorable {
  readonly attempt: string
  readonly operationId: string
  readonly path: string
  readonly createdAt: Date
  /** Null when nothing can be done now, for the reason given. */
  readonly found: Restoration['found'] | null
  readonly blocked: string | null
}

export interface Listing {
  readonly entries: Restorable[]
  /** Records that block another attempt and cannot be settled from this directory. */
  readonly stuck: Unresolved[]
}

/**
 * What a person could restore or settle on this project: what writes first, then newest first.
 * It writes nothing but a lock beside each file while it looks at it.
 */
export async function listRestorable(root: string, record: string): Promise<Listing> {
  checkFilesystem(root)
  requireRepository(root, record)
  const journal = openJournal(record, root)
  const found: Restorable[] = []
  for (const attempt of journal.attempts()) {
    let stored: Stored
    try {
      stored = journal.open(attempt)
    } catch {
      // Another project's, or damaged. The executor reports what blocks this one.
      continue
    }
    for (const operation of stored.operations) {
      const settledOnly = stored.restorationOf !== null || operation.state === 'pending'
      if (!(settledOnly ? open : published).includes(operation.state)) continue
      const { id: operationId, path } = operation
      const entry = { attempt, operationId, path, createdAt: stored.createdAt }
      try {
        const subject = { root, journal: record, attempt, operationId }
        found.push({ ...entry, found: (await inspectRestore(subject)).found, blocked: null })
      } catch (error) {
        found.push({ ...entry, found: null, blocked: (error as Error).message })
      }
    }
  }
  const writes = (entry: Restorable): number =>
    Number(['applied', 'partial', 'missing', 'created'].includes(entry.found ?? ''))
  const stuck = journal.unresolved().filter(({ attempt }) => {
    try {
      journal.open(attempt)
      return false
    } catch {
      return true
    }
  })
  return {
    entries: found.sort((a, b) => writes(b) - writes(a) || b.createdAt.getTime() - a.createdAt.getTime()),
    stuck
  }
}

/** Once the file is settled, earlier tries at putting it back have nothing left to say. */
function settleRestorations(journal: Journal, of: string, path: string): boolean {
  let recorded = true
  let unresolved: Unresolved[]
  try {
    unresolved = journal.unresolved()
  } catch {
    // The file is already written by now, so this is a report and never a refusal.
    return false
  }
  for (const { attempt, reason } of unresolved) {
    if (reason !== 'unfinished') continue
    let stored: Stored
    try {
      stored = journal.open(attempt)
    } catch {
      // It is about another root, above or below this one.
      continue
    }
    try {
      if (stored.restorationOf !== of) continue
      for (const o of stored.operations)
        if (o.path === path && open.includes(o.state)) stored.mark(o.id, 'left-as-is')
    } catch {
      recorded = false
    }
  }
  return recorded
}

/**
 * Puts one file back as it was before an attempt, from the record. It never writes over content
 * that is neither the original nor what that attempt wrote, and it refuses a locked file: a lock
 * left behind is for a person to remove first.
 */
export async function restore(
  subject: RestoreSubject,
  consent: Restoration,
  services: RestoreServices
): Promise<Restored> {
  const granted = services.desk.redeem(consent)
  if (granted.attempt !== subject.attempt || granted.operationId !== subject.operationId)
    throw Error('consent-for-another-restoration')
  const { path } = look(subject).operation
  const target = openTarget(subject.root, path, rootIdentity(subject.root))
  let keep = false
  let closed = false
  const close = (): boolean => {
    closed = true
    return target.close(keep)
  }
  try {
    const looked = look(subject)
    const { journal, stored, operation } = looked
    const { found, bytes } = await state(looked, target)
    services.checked?.()
    if (found !== granted.found) throw Error('altered-since')
    let recorded = true
    const settle = (mark: Stored['mark'], value: OperationState): void => {
      try {
        mark(operation.id, value)
      } catch {
        recorded = false
      }
    }
    const finish = (result: Restored['state'], reason: string | null, replaced: boolean): Restored => {
      if (result === 'restored' || result === 'left-as-is') {
        settle(stored.mark, result)
        recorded = settleRestorations(journal, subject.attempt, path) && recorded
      }
      return { path, state: result, reason, replaced, recorded, locked: close() }
    }
    // What an interrupted creation left beside the file is cleared with the file it was for.
    if (operation.created) target.settle((await stored.intended(operation.id)) ?? undefined)
    if (found === 'altered' || found === 'untouched') return finish('left-as-is', null, false)
    if (found === 'original') return finish('restored', null, false)
    // A created file is put back by removing it.
    const original = operation.beforeDigest ? await stored.original(operation.id) : null
    const current = found === 'missing' ? undefined : bytes
    const wanted = operation.beforeDigest ?? 'absent'
    // The restoration is an attempt like any other, recorded before it changes anything.
    const attempt = await journal.begin('restore:' + subject.attempt, [
      {
        id: operation.id,
        path,
        ...(current ? { original: current, beforeDigest: await digest(current) } : {}),
        afterDigest: wanted
      }
    ])
    let result: Restored['state'] = 'failed'
    let reason: string | null = null
    let replaced = false
    let begun = false
    const step = (value: Step): void => {
      begun = true
      services.at?.(value, path)
    }
    try {
      attempt.mark(operation.id, 'prepared')
      checkFilesystem(subject.root)
      if (!target.inPlace()) throw Error('moved')
      if (original === null) {
        const outcome = target.discard(current!, step)
        replaced = outcome === 'removed'
        result = outcome === 'removed' ? 'restored' : 'failed'
        reason = outcome === 'removed' ? null : outcome
      } else if (current) {
        const outcome = target.replace(current, original, step)
        replaced = outcome !== 'changed'
        if (outcome === 'replaced') result = 'restored'
        else {
          result = outcome === 'changed' ? 'failed' : 'indeterminate'
          reason = outcome
        }
      } else {
        const outcome = target.create(original, step)
        result = outcome === 'created' ? 'restored' : 'failed'
        reason = outcome === 'created' ? null : outcome
      }
      if (result === 'restored' && !target.inPlace()) {
        result = 'indeterminate'
        reason = 'moved'
      }
    } catch (error) {
      // Once the writing has begun, nothing is claimed about the file.
      result = begun ? 'indeterminate' : 'failed'
      replaced = begun && current !== undefined
      reason = (error as NodeJS.ErrnoException).code ?? (error as Error).message
    }
    keep = result === 'indeterminate'
    settle(attempt.mark, result === 'restored' ? 'completed' : (result as OperationState))
    return finish(result, reason, replaced)
  } finally {
    if (!closed) close()
  }
}
