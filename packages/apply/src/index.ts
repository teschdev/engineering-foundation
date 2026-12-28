// SPDX-License-Identifier: MPL-2.0
import { rederive, type ChangePlanner } from '@eft/assessment'
import { insertedBytes, type ChangePlan, type Consent, type ConsentDesk } from '@eft/core'
import { openJournal, type OperationState } from '@eft/infrastructure/journal'
import {
  checkFilesystem,
  hasMarker,
  openTarget,
  rootIdentity,
  type Step,
  type Target
} from '@eft/infrastructure/writer'
import { disposableMarker } from './marker.js'
import { noteOf } from './note.js'

export { disposableMarker }
export { verify, type Answer, type Verification, type Verified, type VerifyServices } from './verify.js'

/**
 * Says why applying would be refused, before anyone is asked to consent. It may create the
 * record folder, which is outside the tree. The executor checks everything again.
 */
export function preflight(root: string, record: string): void {
  checkFilesystem(root)
  if (!hasMarker(root, disposableMarker)) throw Error('not-a-disposable-copy')
  let unresolved: number
  try {
    unresolved = openJournal(record, root).unresolved().length
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    throw Error('journal-parent-missing', { cause: error })
  }
  if (unresolved) throw Error('unresolved-attempt')
}
export {
  inspectRestore,
  listRestorable,
  restore,
  type Listing,
  type Restorable,
  type Restored,
  type RestoreServices,
  type RestoreSubject
} from './restore.js'

export interface ApplyRequest {
  readonly root: string
  readonly eftVersion: string
  /** A directory outside the project for the private record. */
  readonly journal: string
  readonly presented: ChangePlan
  readonly consent: Consent
}
export interface ApplyServices {
  readonly planner: ChangePlanner
  readonly desk: ConsentDesk
  /** Lets a test stop the work between two steps. */
  readonly at?: (step: Step, path: string) => void
}
export interface Applied {
  readonly id: string
  readonly path: string
  readonly state: Exclude<OperationState, 'pending' | 'prepared'>
  readonly reason: string | null
  /** Where the original now is, beside the file. It is kept until a person discards it. */
  readonly original: string | null
  /** A lock remains beside the file and has to be removed by a person. */
  readonly locked: boolean
}
export interface ApplyReport {
  readonly attempt: string
  /** False when the record could not be completed, so that the attempt stays unresolved. */
  readonly recorded: boolean
  readonly operations: readonly Applied[]
}

interface Prepared {
  readonly id: string
  readonly path: string
  readonly before: Uint8Array
  readonly after: Uint8Array
  readonly beforeDigest: string
  readonly afterDigest: string
  readonly target: Target
}

/**
 * Applies the consented operations of a plan, one file at a time, and stops at the first that
 * does not end as planned. It refuses by throwing as long as nothing has been changed; after
 * that it always returns a report.
 */
export async function applyPlan(request: ApplyRequest, services: ApplyServices): Promise<ApplyReport> {
  const { root, eftVersion, presented, consent } = request
  const { planner, desk, at } = services
  checkFilesystem(root)
  const anchor = rootIdentity(root)
  // Before anything is created in the tree, the lock files included.
  if (!hasMarker(root, disposableMarker)) throw Error('not-a-disposable-copy')
  const { baseline, plan: fresh } = await rederive(planner, presented, { root, eftVersion })
  const operations = desk.redeem(consent, fresh)
  const journal = openJournal(request.journal, root)
  if (journal.unresolved().length) throw Error('unresolved-attempt')
  const prepared: Prepared[] = []
  const keep = new Set<string>()
  let closed = false
  try {
    // Everything is checked and locked before the first change.
    for (const { id, effect } of operations) {
      if (effect.kind !== 'insert-boolean') throw Error('unsupported-operation')
      const { path, beforeDigest, afterDigest } = effect
      const target = openTarget(root, path, anchor)
      try {
        const before = target.read()
        const after = await insertedBytes(effect, before)
        prepared.push({ id, path, before, after, beforeDigest, afterDigest, target })
      } catch (error) {
        target.close(false)
        throw error
      }
    }
    // Again, now that the folders are open: reading the project took a while.
    checkFilesystem(root)
    const attempt = await journal.begin(
      fresh.semanticId,
      prepared.map(({ id, path, before, beforeDigest, afterDigest }) => ({
        id,
        path,
        original: before,
        beforeDigest,
        afterDigest
      })),
      // What the project looked like before, and what each change was meant to meet.
      noteOf(baseline, fresh, prepared)
    )
    const report: Omit<Applied, 'locked'>[] = []
    let stopped = false
    let recorded = true
    const mark = (id: string, state: OperationState): boolean => {
      try {
        attempt.mark(id, state)
        return true
      } catch {
        // The record stays unfinished, which is reported as unresolved next time.
        recorded = false
        return false
      }
    }
    for (const [index, { id, path, before, after, target }] of prepared.entries()) {
      const names = attempt.operations[index]!
      const beside = path.slice(0, path.lastIndexOf('/') + 1) + names.aside
      let state: Applied['state'] = 'not-started'
      let reason: string | null = recorded ? null : 'record-failed'
      let original: string | null = null
      if (!stopped && !mark(id, 'prepared')) reason = 'record-failed'
      else if (!stopped) {
        let renamed = false
        try {
          checkFilesystem(root)
          if (!target.inPlace()) throw Error('moved')
          const outcome = target.replace(before, after, names, (step) => {
            renamed ||= step !== 'staged'
            at?.(step, path)
          })
          if (outcome !== 'changed') original = beside
          if (outcome !== 'replaced') {
            state = outcome === 'changed' ? 'failed' : 'indeterminate'
            reason = outcome
          } else if (target.inPlace()) state = 'completed'
          else {
            state = 'indeterminate'
            reason = 'moved'
          }
        } catch (error) {
          // Whether the original moved is asked of the folder, not guessed from the step.
          // Once renamed it stays moved, even if something removed the copy since.
          let moved = true
          try {
            moved = renamed || target.has(names.aside)
          } catch {
            moved = true
          }
          state = moved ? 'indeterminate' : 'failed'
          original = moved ? beside : null
          reason = (error as NodeJS.ErrnoException).code ?? (error as Error).message
        }
      }
      stopped ||= state !== 'completed'
      if (state === 'indeterminate') keep.add(path)
      if (!mark(id, state)) {
        stopped = true
        reason ??= 'record-failed'
      }
      report.push({ id, path, state, reason, original })
    }
    attempt.keepNote()
    closed = true
    const locked = new Set(
      prepared.filter(({ path, target }) => target.close(keep.has(path))).map(({ path }) => path)
    )
    return {
      attempt: attempt.id,
      recorded,
      operations: report.map((entry) => ({ ...entry, locked: locked.has(entry.path) }))
    }
  } finally {
    if (!closed) for (const { path, target } of prepared) target.close(keep.has(path))
  }
}
