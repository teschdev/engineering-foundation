// SPDX-License-Identifier: MPL-2.0
import type { Baselines } from '@eft/assessment'
import { canonicalJson, checkBaseline, compareBaselines, type Baseline } from '@eft/core'
import { openJournal, type OperationState, type Stored } from '@eft/infrastructure/journal'
import type { Note, Target } from './note.js'

/** "unknown" means the reading was not enough, never that the answer is no. */
export type Answer = 'yes' | 'no' | 'unknown'
export interface Verified {
  readonly path: string
  /** What the record says happened to this file. */
  readonly recorded: OperationState
  /** The file holds what the plan said it would. */
  readonly file: Answer
  /** The policy the change was meant to meet is met, inheritance included. */
  readonly setting: Answer
  readonly capabilityId: string | null
  readonly scope: Target['scope'] | null
}
export interface Changed {
  readonly capabilityId: string
  readonly scope: Target['scope']
  readonly before: string | null
  readonly after: string | null
}
export interface Verification {
  readonly attempt: string
  readonly operations: readonly Verified[]
  /** Policy decisions that differ from before the change, or null when they cannot be compared. */
  readonly changed: readonly Changed[] | null
  /** Why they cannot be compared. */
  readonly incomparable: string | null
  /** Something was not read, now or before, so a change may go unseen. */
  readonly partial: boolean
}
export interface VerifyServices {
  readonly baselines: Baselines
}
export interface VerifyRequest {
  readonly root: string
  readonly journal: string
  readonly eftVersion: string
  /** The newest attempt on this project that applied a plan, when not given. */
  readonly attempt?: string
}

/** Attempts of other projects, restorations and damaged records are not candidates. */
function newest(journal: ReturnType<typeof openJournal>): [string, Stored] {
  const found: [string, Stored][] = []
  for (const id of journal.attempts()) {
    try {
      const stored = journal.open(id)
      if (stored.restorationOf === null && stored.installation === null) found.push([id, stored])
    } catch (error) {
      // A damaged record may be the newest one, so an older one must not stand in for it.
      const code = (error as Error).message
      if (code !== 'journal-other-project' && code !== 'journal-unknown-attempt')
        throw Error('journal-damaged', { cause: error })
    }
  }
  const last = found.sort(([, a], [, b]) => a.createdAt.getTime() - b.createdAt.getTime()).at(-1)
  if (!last) throw Error('nothing-to-verify')
  return last
}

/** Null when the attempt kept nothing: it was interrupted, or the disk was full. */
async function read(stored: Stored): Promise<Note | null> {
  const text = await stored.note()
  if (text === null) return null
  const note = JSON.parse(text) as Note
  await checkBaseline(note.baseline)
  return note
}

const key = (item: { scope: unknown; capabilityId: string }): string =>
  canonicalJson([item.scope, item.capabilityId])
const complianceOf = (baseline: Baseline): Map<string, string> =>
  new Map(baseline.content.decisions.map((d) => [key(d), d.compliance]))

/**
 * Reads again after a change and answers three things apart, so that none hides another: the
 * bytes, the setting they were meant to turn on, and what else the passive audit now decides.
 * It writes nothing and runs nothing from the project.
 */
export async function verify(request: VerifyRequest, services: VerifyServices): Promise<Verification> {
  const { root, eftVersion } = request
  const journal = openJournal(request.journal, root, { create: false })
  const [attempt, stored] = request.attempt
    ? [request.attempt, journal.open(request.attempt)]
    : newest(journal)
  if (stored.restorationOf !== null) throw Error('nothing-to-verify')
  const note = await read(stored)
  const before = note?.baseline ?? null
  const targets = note?.targets ?? []
  let after: Baseline | null = null
  let incomparable: string | null = before ? null : 'no-earlier-reading'
  try {
    after = await services.baselines.capture({ root, eftVersion })
  } catch (error) {
    incomparable ??= error instanceof Error ? error.message : 'unreadable'
  }
  const compared = before && after && compareBaselines(before, after)
  incomparable ??= compared?.incompatibility ?? null
  const now = after ? complianceOf(after) : new Map<string, string>()
  const operations: Verified[] = []
  for (const operation of stored.operations) {
    const target = targets.find((t) => t.operationId === operation.id)
    const digest = await stored.current(operation.id)
    const compliance = target && now.get(key(target))
    operations.push({
      path: operation.path,
      recorded: operation.state,
      file: digest === null ? 'unknown' : digest === operation.afterDigest ? 'yes' : 'no',
      setting: compliance === 'compliant' ? 'yes' : compliance === 'noncompliant' ? 'no' : 'unknown',
      capabilityId: target?.capabilityId ?? null,
      scope: target?.scope ?? null
    })
  }
  let changed: Changed[] | null = null
  if (before && after && !incomparable) {
    const was = complianceOf(before)
    const scopes = new Map(
      [...before.content.decisions, ...after.content.decisions].map((d) => [key(d), d] as const)
    )
    changed = [...scopes]
      .filter(([id]) => was.get(id) !== now.get(id))
      .map(([id, { scope, capabilityId }]) => ({
        scope,
        capabilityId,
        before: was.get(id) ?? null,
        after: now.get(id) ?? null
      }))
  }
  const partial = [before, after].some((b) => b === null || b.content.coverage.limitations.length > 0)
  return { attempt, operations, changed, incomparable, partial }
}
