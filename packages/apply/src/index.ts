// SPDX-License-Identifier: MPL-2.0
import { rederivePlan, type ChangePlanner } from '@eft/assessment'
import { insertedBytes, type ChangePlan, type Consent, type ConsentDesk } from '@eft/core'
import { openJournal, type OperationState } from '@eft/infrastructure/journal'
import { checkFilesystem, openTarget, type Step, type Target } from '@eft/infrastructure/writer'

/** Until M16 the executor only runs where a person has declared the tree disposable. */
export const disposableMarker = '.eft-disposable-copy'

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
}
export interface ApplyReport {
  readonly attempt: string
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
  const fresh = await rederivePlan(planner, presented, { root, eftVersion })
  const operations = desk.redeem(consent, fresh)
  const journal = openJournal(request.journal, root)
  if (journal.unresolved().length) throw Error('unresolved-attempt')
  const prepared: Prepared[] = []
  const keep = new Set<string>()
  try {
    const marker = openTarget(root, disposableMarker)
    try {
      marker.read()
    } catch (error) {
      throw Error('not-a-disposable-copy', { cause: error })
    } finally {
      marker.close(false)
    }
    // Everything is checked and locked before the first change.
    for (const { id, effect } of operations) {
      if (effect.kind !== 'insert-boolean') throw Error('unsupported-operation')
      const { path, beforeDigest, afterDigest } = effect
      const target = openTarget(root, path)
      try {
        const before = target.read()
        const after = await insertedBytes(effect, before)
        prepared.push({ id, path, before, after, beforeDigest, afterDigest, target })
      } catch (error) {
        target.close(false)
        throw error
      }
    }
    const attempt = await journal.begin(
      fresh.semanticId,
      prepared.map(({ id, path, before, beforeDigest, afterDigest }) => ({
        id,
        path,
        original: before,
        beforeDigest,
        afterDigest
      }))
    )
    const report: Applied[] = []
    let stopped = false
    for (const [index, { id, path, before, after, target }] of prepared.entries()) {
      const names = attempt.operations[index]!
      let state: Applied['state'] = 'not-started'
      let reason: string | null = null
      let original: string | null = null
      let moved = false
      if (!stopped) {
        try {
          attempt.mark(id, 'prepared')
          const outcome = target.replace(before, after, names, (step) => {
            moved ||= step === 'staged'
            at?.(step, path)
          })
          if (outcome === 'replaced') state = 'completed'
          else {
            state = outcome === 'changed' ? 'failed' : 'indeterminate'
            reason = outcome
          }
          if (outcome !== 'changed') original = path.slice(0, path.lastIndexOf('/') + 1) + names.aside
        } catch (error) {
          // Once staging is done, the original may already have moved.
          state = moved ? 'indeterminate' : 'failed'
          reason = (error as NodeJS.ErrnoException).code ?? 'interrupted'
        }
        stopped = state !== 'completed'
      }
      if (state === 'indeterminate') keep.add(path)
      report.push({ id, path, state, reason, original })
      try {
        attempt.mark(id, state)
      } catch {
        // The record stays unfinished, which is reported as unresolved next time.
        keep.add(path)
        stopped = true
      }
    }
    return { attempt: attempt.id, operations: report }
  } finally {
    for (const { path, target } of prepared) target.close(keep.has(path))
  }
}
