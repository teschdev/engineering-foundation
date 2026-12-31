// SPDX-License-Identifier: MPL-2.0
import { rederive, type ChangePlanner } from '@eft/assessment'
import {
  documentTemplates,
  insertedBytes,
  loadedBytes,
  type ChangePlan,
  type Consent,
  type ConsentDesk,
  type Preview
} from '@eft/core'
import { openJournal, type OperationState } from '@eft/infrastructure/journal'
export { removeAttempts, surveyRecord, type Survey } from './clean.js'
export {
  checkWritable,
  discardInstall,
  inspectInstall,
  inspectUninstall,
  installResolved,
  prepareInstall,
  uninstall,
  type Installed,
  type Npm,
  type NpmAnswer,
  type NpmCall,
  type Resolution,
  type Uninstalled
} from './install.js'
import {
  checkFilesystem,
  openTarget,
  rootIdentity,
  type Step,
  type Target
} from '@eft/infrastructure/writer'
import { noteOf } from './note.js'
import { checkRecord } from './record.js'

export { repositoryOf, checkRecord } from './record.js'
export { earlierState, type Earlier } from './earlier.js'
export { verify, type Answer, type Verification, type Verified, type VerifyServices } from './verify.js'

/**
 * Says why applying would be refused, before anyone is asked to consent. It may create the
 * record folder, which is outside the tree. The executor checks everything again.
 */
export function preflight(root: string, record: string): void {
  checkFilesystem(root)
  checkRecord(root, record)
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
  /** Whether the file may have been written. The original is then in the record. */
  readonly written: boolean
  /** A lock remains beside the file and has to be removed by a person. */
  readonly locked: boolean
  /** The file did not exist before, so there is no original to keep. */
  readonly created: boolean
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
  /** Null for a file that does not exist yet. */
  readonly before: Uint8Array | null
  readonly after: Uint8Array
  readonly beforeDigest?: string
  readonly afterDigest: string
  readonly target: Target
}

/** What a new file holds: the template its preview showed, which the plan was checked against. */
function content(preview: Preview): Uint8Array {
  if (!('template' in preview)) throw Error('unsupported-operation')
  return new TextEncoder().encode(documentTemplates[preview.template])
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
  // Before anything is created, the lock files included.
  checkRecord(root, request.journal)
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
      // A package is installed by its own steps, before the files that need it are planned again.
      if (effect.kind === 'add-dependency') throw Error('unsupported-operation')
      const { path } = effect
      const target = openTarget(root, path, anchor)
      try {
        if (effect.kind === 'create-document') {
          if (target.has(path.slice(path.lastIndexOf('/') + 1))) throw Error('destination-exists')
          const after = content(fresh.content.operations.find((o) => o.id === id)!.preview)
          prepared.push({ id, path, before: null, after, afterDigest: effect.contentDigest, target })
        } else {
          const { beforeDigest, afterDigest } = effect
          const before = target.read()
          const after =
            effect.kind === 'load-config'
              ? await loadedBytes(effect, before)
              : await insertedBytes(effect, before)
          prepared.push({ id, path, before, after, beforeDigest, afterDigest, target })
        }
      } catch (error) {
        target.close(false)
        throw error
      }
    }
    // Again, now that the folders are open: reading the project took a while.
    checkFilesystem(root)
    const attempt = await journal.begin(
      fresh.semanticId,
      prepared.map(({ id, path, before, after, beforeDigest, afterDigest }) => ({
        id,
        path,
        ...(before ? { original: before, beforeDigest: beforeDigest! } : { created: true }),
        intended: after,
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
    for (const { id, path, before, after, target } of prepared) {
      let state: Applied['state'] = 'not-started'
      let reason: string | null = recorded ? null : 'record-failed'
      let written = false
      if (!stopped && !mark(id, 'prepared')) reason = 'record-failed'
      else if (!stopped) {
        let begun = false
        try {
          checkFilesystem(root)
          if (!target.inPlace()) throw Error('moved')
          const step = (value: Step): void => {
            begun = true
            at?.(value, path)
          }
          const outcome = before ? target.replace(before, after, step) : target.create(after, step, true)
          // Neither a file that changed nor one that appeared was written.
          written = outcome !== 'changed' && outcome !== 'occupied'
          if (before === null && outcome === 'occupied') {
            state = 'failed'
            reason = outcome
          } else if (outcome !== 'replaced' && outcome !== 'created') {
            state = outcome === 'changed' ? 'failed' : 'indeterminate'
            reason = outcome
          } else if (target.inPlace()) state = 'completed'
          else {
            state = 'indeterminate'
            reason = 'moved'
          }
        } catch (error) {
          // Once the writing has begun, nothing is claimed about the file.
          written = begun
          state = begun ? 'indeterminate' : 'failed'
          reason = (error as NodeJS.ErrnoException).code ?? (error as Error).message
        }
      }
      stopped ||= state !== 'completed'
      if (state === 'indeterminate') keep.add(path)
      if (!mark(id, state)) {
        stopped = true
        reason ??= 'record-failed'
      } else if (before === null && state === 'completed')
        // The record now says it was created, so the proof of it is not needed any more.
        target.settle()
      report.push({ id, path, state, reason, written, created: before === null })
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
