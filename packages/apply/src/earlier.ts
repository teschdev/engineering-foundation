// SPDX-License-Identifier: MPL-2.0
import { openJournal, type Stored } from '@eft/infrastructure/journal'

/** What the files held before the changes EFT made to them that are still there. */
export interface Earlier {
  /** The newest attempt that has a change in the project, or null when there is none. */
  readonly attempt: string | null
  readonly files: readonly { readonly path: string; readonly content: Uint8Array }[]
  /** Files edited since a change: what they held without it cannot be told. */
  readonly edited: readonly string[]
  keep(result: string): void
}

function applied(journal: ReturnType<typeof openJournal>): [string, Stored][] {
  const found: [string, Stored][] = []
  for (const id of journal.attempts()) {
    try {
      const stored = journal.open(id)
      if (stored.restorationOf === null && stored.installation === null) found.push([id, stored])
    } catch (error) {
      const code = (error as Error).message
      if (code !== 'journal-other-project' && code !== 'journal-unknown-attempt')
        throw Error('journal-damaged', { cause: error })
    }
  }
  return found.sort(([, a], [, b]) => b.createdAt.getTime() - a.createdAt.getTime())
}

/** Reads only the record and the files it names. Writes nothing. */
export async function earlierState(root: string, record: string): Promise<Earlier> {
  const nothing: Earlier = { attempt: null, files: [], edited: [], keep: () => {} }
  let journal: ReturnType<typeof openJournal>
  try {
    journal = openJournal(record, root, { create: false })
  } catch (error) {
    // No record folder yet: nothing has been applied.
    if ((error as Error).message === 'nothing-to-verify') return nothing
    throw error
  }
  if (journal.unresolved().length) throw Error('unresolved-attempt')
  const files = new Map<string, { content: Uint8Array; digest: string }>()
  const edited = new Set<string>()
  let newest: [string, Stored] | null = null
  // Newest first, so that changes to one file are undone in the order they were stacked.
  for (const [id, stored] of applied(journal)) {
    for (const operation of stored.operations) {
      const { path, state, beforeDigest, afterDigest } = operation
      // A file EFT created stays in the copy that is built: nothing loads it without the edit that
      // was reverted, and the build of the application does not read it.
      if (state !== 'completed' || beforeDigest === null) continue
      const holds = files.get(path)?.digest ?? (await stored.current(operation.id))
      // Put back since: the change is not in the project any more.
      if (holds === beforeDigest) continue
      newest ??= [id, stored]
      if (holds !== afterDigest) edited.add(path)
      else files.set(path, { content: await stored.original(operation.id), digest: beforeDigest })
    }
  }
  if (!newest) return nothing
  const [attempt, stored] = newest
  return {
    attempt,
    files: [...files].map(([path, { content }]) => ({ path, content })),
    edited: [...edited],
    keep: (result): void => stored.keepCheck(result)
  }
}
