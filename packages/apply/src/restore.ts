// SPDX-License-Identifier: MPL-2.0
import type { Restoration, RestoreDesk } from '@eft/core'
import { openJournal, type Journal, type OperationState, type Stored } from '@eft/infrastructure/journal'
import { checkFilesystem, hasMarker, openTarget, rootIdentity, type Step } from '@eft/infrastructure/writer'
import { disposableMarker } from './marker.js'

export interface RestoreSubject {
  readonly root: string
  /** The directory of the private record. */
  readonly journal: string
  readonly attempt: string
  readonly operationId: string
}
export interface RestoreServices {
  readonly desk: RestoreDesk
  /** Lets a test stop the work between two steps. */
  readonly at?: (step: Step, path: string) => void
}
export interface Restored {
  readonly path: string
  readonly state: 'restored' | 'failed' | 'indeterminate'
  readonly reason: string | null
  /** Where the replaced content now is, beside the file. */
  readonly replaced: string | null
  /** False when a record could not be completed. */
  readonly recorded: boolean
  readonly locked: boolean
}

async function digest(bytes: Uint8Array): Promise<string> {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return 'sha256:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

interface Looked {
  readonly journal: Journal
  readonly stored: Stored
  readonly operation: Stored['operations'][number]
}
function look({ root, journal: directory, attempt, operationId }: RestoreSubject): Looked {
  checkFilesystem(root)
  if (!hasMarker(root, disposableMarker)) throw Error('not-a-disposable-copy')
  const journal = openJournal(directory, root)
  const stored = journal.open(attempt)
  const operation = stored.operations.find((o) => o.id === operationId)
  if (!operation?.beforeDigest) throw Error('nothing-to-restore')
  return { journal, stored, operation }
}
/** Anything that is neither what was there nor what EFT wrote belongs to someone else. */
async function state(
  operation: Looked['operation'],
  target: ReturnType<typeof openTarget>
): Promise<Restoration['found']> {
  const name = operation.path.slice(operation.path.lastIndexOf('/') + 1)
  if (!target.has(name)) return 'missing'
  const current = await digest(target.read())
  if (current === operation.beforeDigest) return 'original'
  if (current === operation.afterDigest) return 'applied'
  throw Error('altered-since')
}

/** What restoring would do, for a person to consent to. It changes nothing in the tree. */
export async function inspectRestore(subject: RestoreSubject): Promise<Restoration & { path: string }> {
  const { operation } = look(subject)
  const target = openTarget(subject.root, operation.path, rootIdentity(subject.root))
  try {
    const { attempt, operationId } = subject
    return { attempt, operationId, path: operation.path, found: await state(operation, target) }
  } finally {
    target.close(false)
  }
}

/**
 * Puts one file back as it was before an attempt, from the record. It refuses a file someone
 * else changed, and a locked one: a lock left behind is for a person to remove first.
 */
export async function restore(
  subject: RestoreSubject,
  consent: Restoration,
  services: RestoreServices
): Promise<Restored> {
  const granted = services.desk.redeem(consent)
  if (granted.attempt !== subject.attempt || granted.operationId !== subject.operationId)
    throw Error('consent-for-another-restoration')
  const { journal, stored, operation } = look(subject)
  const { path, beforeDigest, afterDigest } = operation
  const original = await stored.original(operation.id)
  const target = openTarget(subject.root, path, rootIdentity(subject.root))
  let keep = false
  let open = true
  const close = (): boolean => {
    open = false
    return target.close(keep)
  }
  try {
    const found = await state(operation, target)
    if (found !== granted.found) throw Error('altered-since')
    let recorded = true
    const settle = (mark: (id: string, value: OperationState) => void, value: OperationState): void => {
      try {
        mark(operation.id, value)
      } catch {
        recorded = false
      }
    }
    if (found === 'original') {
      stored.mark(operation.id, 'restored')
      return { path, state: 'restored', reason: null, replaced: null, recorded, locked: close() }
    }
    const current = found === 'applied' ? target.read() : undefined
    // The restoration is an attempt like any other, recorded before it changes anything.
    const attempt = await journal.begin('restore:' + subject.attempt, [
      {
        id: operation.id,
        path,
        ...(current ? { original: current, beforeDigest: afterDigest } : {}),
        afterDigest: beforeDigest!
      }
    ])
    const names = attempt.operations[0]!
    const beside = path.slice(0, path.lastIndexOf('/') + 1) + names.aside
    let result: Restored['state'] = 'failed'
    let reason: string | null = null
    let replaced: string | null = null
    let renamed = false
    attempt.mark(operation.id, 'prepared')
    try {
      checkFilesystem(subject.root)
      if (!target.inPlace()) throw Error('moved')
      if (current) {
        const outcome = target.replace(current, original, names, (step) => {
          renamed ||= step !== 'staged'
          services.at?.(step, path)
        })
        if (outcome !== 'changed') replaced = beside
        if (outcome === 'replaced') result = 'restored'
        else {
          result = outcome === 'changed' ? 'failed' : 'indeterminate'
          reason = outcome
        }
      } else {
        // The copy the interrupted attempt set aside still holds the permissions.
        const outcome = target.create(original, operation.aside, names.staged)
        result = outcome === 'created' ? 'restored' : 'failed'
        reason = outcome === 'created' ? null : outcome
      }
      if (result === 'restored' && !target.inPlace()) {
        result = 'indeterminate'
        reason = 'moved'
      }
    } catch (error) {
      const moved = renamed || (!!current && target.has(names.aside))
      result = moved ? 'indeterminate' : 'failed'
      replaced = moved ? beside : null
      reason = (error as NodeJS.ErrnoException).code ?? (error as Error).message
    }
    keep = result === 'indeterminate'
    settle(attempt.mark, result === 'restored' ? 'completed' : result)
    // The earlier attempt is settled for this file only once the file is back.
    if (result === 'restored') settle(stored.mark, 'restored')
    return { path, state: result, reason, replaced, recorded, locked: close() }
  } finally {
    if (open) close()
  }
}
