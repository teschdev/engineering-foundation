// SPDX-License-Identifier: MPL-2.0
/// <reference types="node" />
import {
  closeSync,
  constants,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'

/**
 * The private record of write attempts. It is kept outside the project and is written before
 * anything in the project changes. No passive command imports this module.
 */
export type OperationState = 'pending' | 'prepared' | 'completed' | 'failed' | 'not-started' | 'indeterminate'
const settled: readonly OperationState[] = ['completed', 'failed', 'not-started']
const states: readonly OperationState[] = ['pending', 'prepared', 'indeterminate', ...settled]

export interface JournalOperation {
  readonly id: string
  /** Relative to the project root. */
  readonly path: string
  /** The bytes being replaced, and their digest. Both are absent for a new file. */
  readonly original?: Uint8Array
  readonly beforeDigest?: string
  readonly afterDigest: string
}
export interface Recorded {
  readonly id: string
  readonly path: string
  readonly beforeDigest: string | null
  readonly afterDigest: string
  /** Names to use beside the target, recorded before any of them exists. */
  readonly staged: string
  readonly aside: string
  /** File in the attempt holding the original bytes. */
  readonly backup: string | null
}
export interface Attempt {
  readonly id: string
  readonly directory: string
  readonly operations: readonly Recorded[]
  mark(operationId: string, state: OperationState): void
}
export interface Unresolved {
  readonly attempt: string
  readonly directory: string
  /** An attempt that cannot be read is unresolved too. */
  readonly reason: 'unfinished' | 'unreadable'
}
export interface Journal {
  begin(planDigest: string, operations: readonly JournalOperation[]): Promise<Attempt>
  /** Attempts on this project that a person has to look at before another one. */
  unresolved(): Unresolved[]
}

const maxOperations = 16
const maxOriginals = 8388608

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return 'sha256:' + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
function flush(directory: string): void {
  const handle = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
  try {
    fsyncSync(handle)
  } finally {
    closeSync(handle)
  }
}
/** Creates a private file that must not exist yet, and makes it durable. */
function store(path: string, content: string | Uint8Array): void {
  const handle = openSync(path, 'wx', 0o600)
  try {
    writeFileSync(handle, content)
    fsyncSync(handle)
  } finally {
    closeSync(handle)
  }
  flush(dirname(path))
}
const within = (parent: string, child: string): boolean =>
  child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep)

/** The journal directory is created if its parent exists, and has to be this user's alone. */
function privateDirectory(directory: string, project: string): string {
  if (!isAbsolute(directory)) throw Error('journal-path-not-absolute')
  // Resolved before anything is created, so that nothing is ever made inside the project.
  const target = join(realpathSync(dirname(directory)), basename(directory))
  if (within(project, target) || within(target, project)) throw Error('journal-inside-project')
  try {
    mkdirSync(target, { mode: 0o700 })
    flush(dirname(target))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const found = lstatSync(target)
  if (!found.isDirectory() || found.uid !== process.getuid?.() || found.mode & 0o077)
    throw Error('journal-not-private')
  return target
}

interface Intent {
  readonly project: string
  readonly planDigest: string
  readonly operations: readonly Recorded[]
}
/** Null means the attempt belongs to another project. */
function inspect(directory: string, project: string): Unresolved['reason'] | null {
  try {
    const intent = JSON.parse(readFileSync(join(directory, 'intent.json'), 'utf8')) as Intent
    if (intent.project !== project) return null
    const last = new Map<string, OperationState>(intent.operations.map((o) => [o.id, 'pending']))
    const events = readdirSync(directory)
      .filter((name) => /^event-\d{4}\.json$/u.test(name))
      .sort()
    for (const name of events) {
      const event = JSON.parse(readFileSync(join(directory, name), 'utf8')) as {
        id: string
        state: OperationState
      }
      if (!last.has(event.id) || !states.includes(event.state)) return 'unreadable'
      last.set(event.id, event.state)
    }
    return [...last.values()].every((state) => settled.includes(state)) ? null : 'unfinished'
  } catch {
    return 'unreadable'
  }
}

export function openJournal(directory: string, projectRoot: string): Journal {
  const project = realpathSync(projectRoot)
  const journal = privateDirectory(directory, project)
  return {
    async begin(planDigest, operations): Promise<Attempt> {
      if (!operations.length || operations.length > maxOperations) throw Error('journal-operation-count')
      if (new Set(operations.map((o) => o.id)).size !== operations.length)
        throw Error('journal-duplicate-operation')
      let total = 0
      const originals: (Uint8Array | undefined)[] = []
      for (const { original, beforeDigest } of operations) {
        const copy = original && new Uint8Array(original)
        total += copy?.length ?? 0
        if (total > maxOriginals) throw Error('journal-too-large')
        // What is kept has to be what the plan said would be replaced.
        if ((copy && (await sha256(copy))) !== beforeDigest) throw Error('journal-original-mismatch')
        originals.push(copy)
      }
      const id = globalThis.crypto.randomUUID()
      const attempt = join(journal, id)
      mkdirSync(attempt, { mode: 0o700 })
      flush(journal)
      const recorded = operations.map((operation, index): Recorded => {
        const name = basename(operation.path)
        const original = originals[index]
        const backup = original ? `original-${index}` : null
        if (original) store(join(attempt, backup!), original)
        return {
          id: operation.id,
          path: operation.path,
          beforeDigest: operation.beforeDigest ?? null,
          afterDigest: operation.afterDigest,
          staged: `${name}.${id}.staged`,
          aside: `${name}.${id}.aside`,
          backup
        }
      })
      // Written last: an intent on disk means the originals it names are there.
      const intent: Intent = { project, planDigest, operations: recorded }
      store(join(attempt, 'intent.json'), JSON.stringify(intent))
      let sequence = 0
      return {
        id,
        directory: attempt,
        operations: recorded,
        mark(operationId, state): void {
          if (!recorded.some((o) => o.id === operationId) || !states.includes(state))
            throw Error('journal-unknown-event')
          const name = `event-${String(sequence++).padStart(4, '0')}.json`
          store(join(attempt, name), JSON.stringify({ id: operationId, state }))
        }
      }
    },
    unresolved(): Unresolved[] {
      const found: Unresolved[] = []
      for (const entry of readdirSync(journal, { withFileTypes: true })) {
        const attempt = join(journal, entry.name)
        const reason = entry.isDirectory() ? inspect(attempt, project) : 'unreadable'
        if (reason) found.push({ attempt: entry.name, directory: attempt, reason })
      }
      return found.sort((a, b) => (a.attempt < b.attempt ? -1 : 1))
    }
  }
}
