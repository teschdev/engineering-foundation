// SPDX-License-Identifier: MPL-2.0
/// <reference types="node" />
import {
  closeSync,
  constants,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'

/**
 * The private record of write attempts. It is kept outside the project and is written before
 * anything in the project changes. No passive command imports this module.
 */
export type OperationState =
  | 'pending'
  | 'prepared'
  | 'completed'
  | 'failed'
  | 'not-started'
  | 'indeterminate'
  | 'restored'
  | 'left-as-is'
const settled: readonly OperationState[] = ['completed', 'failed', 'not-started', 'restored', 'left-as-is']
const states: readonly OperationState[] = ['pending', 'prepared', 'indeterminate', ...settled]

export interface JournalOperation {
  readonly id: string
  /** Relative to the project root. */
  readonly path: string
  /** The bytes being replaced, and their digest. Both are absent for a new file. */
  readonly original?: Uint8Array
  readonly beforeDigest?: string
  readonly afterDigest: string
  /** Said of a file that did not exist: undo removes it, so it is never inferred from what is missing. */
  readonly created?: boolean
  /** The bytes about to be written, kept so that a write that stopped half way is recognized. */
  readonly intended?: Uint8Array
}
export interface Recorded {
  readonly id: string
  readonly path: string
  readonly beforeDigest: string | null
  readonly afterDigest: string
  /** File in the attempt holding the original bytes. */
  readonly backup: string | null
  /** File in the attempt holding the bytes about to be written. */
  readonly planned: string | null
  readonly created?: true
}
export interface Attempt {
  readonly id: string
  readonly directory: string
  readonly operations: readonly Recorded[]
  mark(operationId: string, state: OperationState): void
  /** Keeps the note given to begin(). Called once the states are recorded. Never throws. */
  keepNote(): void
}
export interface Unresolved {
  readonly attempt: string
  readonly directory: string
  /** An attempt that cannot be read is unresolved too. */
  readonly reason: 'unfinished' | 'unreadable'
}
/** An attempt read back from disk, to put a file back. */
export interface Stored {
  /** When the attempt was recorded. */
  readonly createdAt: Date
  /** The attempt this one was putting back, or null when it was applying a plan. */
  readonly restorationOf: string | null
  /** The folder of an installation, or null when this attempt installed nothing. */
  readonly installation: string | null
  readonly operations: readonly (Recorded & { readonly state: OperationState })[]
  /** The kept bytes, refused unless they are still the ones recorded. */
  original(operationId: string): Promise<Uint8Array>
  /** The bytes that were about to be written, or null when they were not kept. */
  intended(operationId: string): Promise<Uint8Array | null>
  /** What was kept with the attempt when it began, refused if it has changed. */
  note(): Promise<string | null>
  /** The digest of the file now, 'absent' when no plain file is there, null when it cannot be read. */
  current(operationId: string): Promise<string | null>
  mark(operationId: string, state: OperationState): void
  /** Keeps what a build of the project answered, in place of an earlier answer. */
  keepCheck(text: string): void
}
export interface Journal {
  /** Every attempt kept here, whatever project it is about. */
  attempts(): string[]
  /** Only an attempt on this very project can be read back. */
  open(attempt: string): Stored
  begin(planId: string, operations: readonly JournalOperation[], note?: string): Promise<Attempt>
  /** Attempts on this project that a person has to look at before another one. */
  unresolved(): Unresolved[]
}

const maxOperations = 16
const maxOriginals = 8388608
const maxNote = 9437184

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
/** Stores a file that appears under its name only when it is whole, without overwriting. */
function publish(path: string, content: string): void {
  const partial = join(dirname(path), `.partial-${globalThis.crypto.randomUUID()}`)
  store(partial, content)
  try {
    linkSync(partial, path)
  } finally {
    unlinkSync(partial)
  }
  flush(dirname(path))
}
/** Creates a private file that must not exist yet, and makes it durable. */
function store(path: string, content: string | Uint8Array): void {
  const handle = openSync(path, 'wx', 0o600)
  try {
    try {
      writeFileSync(handle, content)
      fsyncSync(handle)
    } finally {
      closeSync(handle)
    }
  } catch (error) {
    // A half written entry would make the whole record unreadable.
    unlinkSync(path)
    throw error
  }
  flush(dirname(path))
}
const within = (parent: string, child: string): boolean =>
  child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep)

interface Mount {
  readonly device: string
  /** The directory of the filesystem that is visible at the mount point. */
  readonly root: string
  readonly point: string
}
const unescaped = (text: string): string =>
  text.replace(/\\([0-7]{3})/gu, (_, code: string) => String.fromCharCode(parseInt(code, 8)))
export function mounts(table: string): Mount[] {
  return table
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [, , device, root, point] = line.split(' ')
      return { device: device!, root: unescaped(root!), point: unescaped(point!) }
    })
}
/** Where a path really is: a bind mount gives one directory several names. */
function physical(path: string, table: readonly Mount[]): { device: string; path: string } {
  let found: Mount | undefined
  // A later mount on the same point hides the earlier one.
  for (const mount of table)
    if (within(mount.point, path) && (!found || mount.point.length >= found.point.length)) found = mount
  if (!found) throw Error('journal-mount-unknown')
  return { device: found.device, path: join(found.root, path.slice(found.point.length)) }
}
/** Whether two directories share any file, by any name. Both paths must be free of links. */
export function overlaps(directory: string, project: string, mountinfo: string): boolean {
  if (within(project, directory) || within(directory, project)) return true
  const table = mounts(mountinfo)
  const kept = physical(directory, table)
  const meets = (device: string, path: string): boolean =>
    device === kept.device && (within(path, kept.path) || within(kept.path, path))
  const source = physical(project, table)
  // The project itself, and anything mounted somewhere inside it.
  return (
    meets(source.device, source.path) ||
    table.some((mount) => within(project, mount.point) && meets(mount.device, mount.root))
  )
}

const outside = (directory: string, project: string): boolean =>
  !overlaps(directory, project, readFileSync('/proc/self/mountinfo', 'utf8'))

/**
 * The record holds original files. Anywhere inside the repository it could be committed, so it is
 * refused there, before anything is created.
 */
export function checkRecordOutside(directory: string, project: string): void {
  if (!isAbsolute(directory)) throw Error('journal-path-not-absolute')
  let target: string
  try {
    target = join(realpathSync.native(dirname(directory)), basename(directory))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    throw Error('journal-parent-missing', { cause: error })
  }
  if (!outside(target, realpathSync.native(project))) throw Error('journal-inside-project')
}

/** The journal directory is created if its parent exists, and has to be this user's alone. */
function privateDirectory(directory: string, project: string): string {
  if (!isAbsolute(directory)) throw Error('journal-path-not-absolute')
  // Resolved before anything is created, so that nothing is ever made inside the project.
  const target = join(realpathSync.native(dirname(directory)), basename(directory))
  if (!outside(target, project)) throw Error('journal-inside-project')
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

/** The project as it was: its name, and the directory itself, which survives a rename. */
interface Identity {
  readonly project: string
  readonly directory: string
}
function identity(project: string): Identity {
  // The birth time tells apart a new directory that was given a freed inode number.
  const { dev, ino, birthtimeNs } = lstatSync(project, { bigint: true })
  return { project, directory: `${dev}:${ino}:${birthtimeNs}` }
}
interface Intent extends Identity {
  readonly planId: string
  readonly operations: readonly Recorded[]
  readonly noteDigest?: string
}
/** Throws unless the intent and every event on disk are complete and well formed. */
function load(directory: string): { intent: Intent; last: Map<string, OperationState>; next: number } {
  const intent = JSON.parse(readFileSync(join(directory, 'intent.json'), 'utf8')) as Intent
  if (
    typeof intent.project !== 'string' ||
    typeof intent.directory !== 'string' ||
    !Array.isArray(intent.operations) ||
    !intent.operations.length ||
    typeof intent.planId !== 'string' ||
    !intent.operations.every(
      (o) =>
        typeof o?.id === 'string' &&
        typeof o.path === 'string' &&
        // Written as text or as null. A name that was damaged reads as neither.
        [o.beforeDigest, o.backup].every((v) => v === null || typeof v === 'string')
    )
  )
    throw Error('journal-damaged')
  const last = new Map<string, OperationState>(intent.operations.map((o) => [o.id, 'pending']))
  const events = readdirSync(directory)
    .filter((name) => name.startsWith('event-'))
    .sort()
  let next = 0
  for (const name of events) {
    if (!/^event-\d{4}\.json$/u.test(name)) throw Error('journal-damaged')
    const event = JSON.parse(readFileSync(join(directory, name), 'utf8')) as {
      id: string
      state: OperationState
    }
    if (!last.has(event.id) || !states.includes(event.state)) throw Error('journal-damaged')
    last.set(event.id, event.state)
    next = Number(name.slice(6, 10)) + 1
  }
  return { intent, last, next }
}
function stillThere({ project, directory }: Identity): boolean {
  try {
    return identity(project).directory === directory
  } catch {
    return false
  }
}
/** Null means settled, or about an unrelated project. */
function inspect(directory: string, current: Identity): Unresolved['reason'] | null {
  try {
    const { intent, last } = load(directory)
    // A root above or below this one reaches the same files.
    const related =
      intent.directory === current.directory ||
      ((within(intent.project, current.project) || within(current.project, intent.project)) &&
        // A recorded project that is no longer there is not reached through this one.
        stillThere(intent))
    if (!related) return null
    return [...last.values()].every((state) => settled.includes(state)) ? null : 'unfinished'
  } catch {
    return 'unreadable'
  }
}

/** A record being removed is renamed first, so that it is never read half gone. */
const removing = '.removed-'
const attemptName = /^[0-9a-f-]{36}$/u
/** Only these folders are ever swept: anything else in the record folder is left alone. */
const isRemoving = (name: string): boolean =>
  name.startsWith(removing) && attemptName.test(name.slice(removing.length))

export interface Closed {
  readonly id: string
  readonly createdAt: Date
  /** The directory the attempt was about, which may be gone by now. */
  readonly project: string
  readonly paths: readonly string[]
}
export interface Survey {
  /** Attempts with nothing left to do, which can be removed. Oldest first. */
  readonly closed: readonly Closed[]
  /** Attempts that are unfinished, or that an unfinished restoration needs. */
  readonly kept: number
  /** Entries that cannot be read. They are never removed. */
  readonly unreadable: readonly string[]
}

/**
 * The folders of installations that an attempt still refers to, or null when one entry cannot be
 * read, and so nothing may be taken to be unused.
 */
export function keptInstallations(directory: string): Set<string> | null {
  const record = existingRecord(directory)
  const kept = new Set<string>()
  for (const name of readdirSync(record)) {
    try {
      const { planId } = JSON.parse(readFileSync(join(record, name, 'intent.json'), 'utf8')) as Intent
      if (planId.startsWith('install:')) kept.add(planId.slice(8))
    } catch {
      return null
    }
  }
  return kept
}

/** An existing record folder, which has to be this user's alone. Nothing is created. */
function existingRecord(directory: string): string {
  if (!isAbsolute(directory)) throw Error('journal-path-not-absolute')
  if (!lstatSync(directory, { throwIfNoEntry: false })) throw Error('no-record')
  const target = join(realpathSync.native(dirname(directory)), basename(directory))
  const found = lstatSync(target)
  if (!found.isDirectory() || found.uid !== process.getuid?.() || found.mode & 0o077)
    throw Error('journal-not-private')
  return target
}
/** The attempt a folder was putting back, even when the rest of it cannot be read. */
function restores(directory: string): string | undefined {
  try {
    const { planId } = JSON.parse(readFileSync(join(directory, 'intent.json'), 'utf8')) as Intent
    return planId.startsWith('restore:') ? planId.slice(8) : undefined
  } catch {
    return undefined
  }
}

interface Reading extends Survey {
  /** Attempts that an unfinished restoration was putting back. */
  readonly needed: ReadonlySet<string>
}
function read(record: string): Reading {
  const settledAttempts: Closed[] = []
  const needed = new Set<string>()
  const unreadable: string[] = []
  let unfinished = 0
  for (const entry of readdirSync(record, { withFileTypes: true })) {
    if (isRemoving(entry.name)) continue
    const attempt = join(record, entry.name)
    const restored = entry.isDirectory() ? restores(attempt) : undefined
    try {
      if (!entry.isDirectory() || !attemptName.test(entry.name)) throw Error('journal-damaged')
      const { intent, last } = load(attempt)
      if ([...last.values()].every((state) => settled.includes(state)))
        settledAttempts.push({
          id: entry.name,
          createdAt: statSync(join(attempt, 'intent.json')).mtime,
          project: intent.project,
          paths: intent.operations.map((o) => o.path)
        })
      else {
        unfinished++
        if (restored) needed.add(restored)
      }
    } catch {
      unreadable.push(attempt)
      if (restored) needed.add(restored)
    }
  }
  const closed = settledAttempts
    .filter(({ id }) => !needed.has(id))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1))
  return {
    closed,
    kept: unfinished + settledAttempts.length - closed.length,
    unreadable: unreadable.sort(),
    needed
  }
}

/** What a record folder holds, about every directory. It reads only. */
export function surveyRecord(directory: string): Survey {
  const { closed, kept, unreadable } = read(existingRecord(directory))
  return { closed, kept, unreadable }
}

/**
 * Removes the named attempts that are still closed, and finishes a removal that was interrupted.
 * The kept originals go with them. This is a plain deletion, not an erasure of the disk.
 *
 * Everything is renamed first and read again afterwards: a restoration that started meanwhile
 * either shows in that reading, and what it restores is put back, or finds it gone and stops.
 */
export function removeAttempts(directory: string, ids: readonly string[]): { removed: number; left: number } {
  const record = existingRecord(directory)
  // Surveyed again: an attempt may have started since the person was asked.
  const closed = new Set(read(record).closed.map((attempt) => attempt.id))
  const renamed = new Set<string>()
  let left = 0
  for (const id of ids) {
    try {
      if (!closed.has(id)) throw Error('journal-attempt-in-use')
      renameSync(join(record, id), join(record, removing + id))
      renamed.add(id)
    } catch {
      left++
    }
  }
  flush(record)
  // Listed before the reading: what another run renames from here on is left for that run.
  const names = readdirSync(record).filter(isRemoving)
  const { needed } = read(record)
  let removed = 0
  for (const name of names) {
    const id = name.slice(removing.length)
    const path = join(record, name)
    try {
      // Gone when another run dealt with it first.
      if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) continue
      if (needed.has(id)) {
        renameSync(path, join(record, id))
        if (renamed.has(id)) left++
      } else {
        rmSync(path, { recursive: true, force: true })
        if (renamed.has(id)) removed++
      }
    } catch {
      // What could not be deleted stays under its new name, and the next run tries again.
      left++
    }
  }
  flush(record)
  return { removed, left }
}

export function openJournal(
  directory: string,
  projectRoot: string,
  options: { readonly create?: boolean } = {}
): Journal {
  const project = realpathSync.native(projectRoot)
  // A reader makes nothing, not even the record folder.
  if (options.create === false && !lstatSync(directory, { throwIfNoEntry: false }))
    throw Error('nothing-to-verify')
  const journal = privateDirectory(directory, project)
  const opened = lstatSync(journal, { bigint: true })
  /** Checked again before writing: the path may have been moved or replaced since. */
  function stillOutside(): void {
    const found = lstatSync(journal, { bigint: true })
    if (
      realpathSync.native(journal) !== journal ||
      found.ino !== opened.ino ||
      found.dev !== opened.dev ||
      !outside(journal, project)
    )
      throw Error('journal-moved')
  }
  /** Appends one event file per state change. The number is taken from disk each time. */
  function marker(attempt: string, known: readonly Recorded[]): Attempt['mark'] {
    return (operationId, state): void => {
      if (!known.some((o) => o.id === operationId) || !states.includes(state))
        throw Error('journal-unknown-event')
      stillOutside()
      for (;;) {
        const { next } = load(attempt)
        if (next > 9999) throw Error('journal-full')
        const name = `event-${String(next).padStart(4, '0')}.json`
        try {
          publish(join(attempt, name), JSON.stringify({ id: operationId, state }))
          return
        } catch (error) {
          // Another attempt on the record took the number first.
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
      }
    }
  }
  return {
    attempts(): string[] {
      return readdirSync(journal)
        .filter((name) => !isRemoving(name))
        .sort()
    },
    open(id): Stored {
      if (!/^[0-9a-f-]{36}$/u.test(id)) throw Error('journal-unknown-attempt')
      const attempt = join(journal, id)
      const { intent, last } = load(attempt)
      const current = identity(project)
      // A rename keeps the directory. A new one at the same path is another project.
      if (intent.directory !== current.directory) throw Error('journal-other-project')
      return {
        createdAt: statSync(join(attempt, 'intent.json')).mtime,
        restorationOf: intent.planId.startsWith('restore:') ? intent.planId.slice(8) : null,
        installation: intent.planId.startsWith('install:') ? intent.planId.slice(8) : null,
        operations: intent.operations.map((o) => ({ ...o, state: last.get(o.id)! })),
        async original(operationId): Promise<Uint8Array> {
          const found = intent.operations.find((o) => o.id === operationId)
          if (!found?.backup || !/^original-\d+$/u.test(found.backup)) throw Error('journal-no-original')
          const bytes = new Uint8Array(readFileSync(join(attempt, found.backup)))
          if ((await sha256(bytes)) !== found.beforeDigest) throw Error('journal-original-mismatch')
          return bytes
        },
        async intended(operationId): Promise<Uint8Array | null> {
          const found = intent.operations.find((o) => o.id === operationId)
          if (!found?.planned) return null
          if (!/^intended-\d+$/u.test(found.planned)) throw Error('journal-damaged')
          const bytes = new Uint8Array(readFileSync(join(attempt, found.planned)))
          if ((await sha256(bytes)) !== found.afterDigest) throw Error('journal-intended-mismatch')
          return bytes
        },
        async note(): Promise<string | null> {
          if (intent.noteDigest === undefined) return null
          const path = join(attempt, 'note.json')
          const info = statSync(path, { throwIfNoEntry: false })
          if (!info) return null
          if (info.size > maxNote) throw Error('journal-damaged')
          const bytes = new Uint8Array(readFileSync(path))
          if ((await sha256(bytes)) !== intent.noteDigest) throw Error('journal-note-mismatch')
          return new TextDecoder().decode(bytes)
        },
        async current(operationId): Promise<string | null> {
          const found = intent.operations.find((o) => o.id === operationId)
          if (!found) return null
          try {
            const path = join(project, found.path)
            if (!within(project, path)) return null
            // A link on the way, or anything but a plain file, is not the file that was written.
            if (realpathSync.native(path) !== path) return 'absent'
            const info = lstatSync(path)
            if (!info.isFile() || info.size > maxOriginals) return 'absent'
            return await sha256(new Uint8Array(readFileSync(path)))
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code
            return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP' ? 'absent' : null
          }
        },
        mark: marker(attempt, intent.operations),
        keepCheck(text): void {
          stillOutside()
          const partial = join(attempt, 'check.partial')
          rmSync(partial, { force: true })
          store(partial, new TextEncoder().encode(text))
          renameSync(partial, join(attempt, 'check.json'))
          flush(attempt)
        }
      }
    },
    async begin(planId, operations, note): Promise<Attempt> {
      // Everything is copied before the first wait, so that the checks hold for what is kept.
      const wanted = operations.map(({ id, path, original, beforeDigest, afterDigest, intended, created }) => ({
        created,
        id,
        path,
        original: original && new Uint8Array(original),
        intended: intended && new Uint8Array(intended),
        beforeDigest,
        afterDigest
      }))
      if (!wanted.length || wanted.length > maxOperations) throw Error('journal-operation-count')
      if (new Set(wanted.map((o) => o.id)).size !== wanted.length) throw Error('journal-duplicate-operation')
      if (wanted.reduce((total, o) => total + (o.original?.length ?? 0), 0) > maxOriginals)
        throw Error('journal-too-large')
      const kept = note === undefined ? undefined : new TextEncoder().encode(note)
      if (kept && kept.length > maxNote) throw Error('journal-too-large')
      const noteDigest = kept && (await sha256(kept))
      // What is kept has to be what the plan said would be replaced.
      for (const { original, beforeDigest } of wanted)
        if ((original && (await sha256(original))) !== beforeDigest) throw Error('journal-original-mismatch')
      for (const { intended, afterDigest } of wanted)
        if (intended && (await sha256(intended)) !== afterDigest) throw Error('journal-intended-mismatch')
      const id = globalThis.crypto.randomUUID()
      const attempt = join(journal, id)
      const recorded = wanted.map((operation, index): Recorded => ({
        id: operation.id,
        path: operation.path,
        beforeDigest: operation.beforeDigest ?? null,
        afterDigest: operation.afterDigest,
        backup: operation.original ? `original-${index}` : null,
        planned: operation.intended ? `intended-${index}` : null,
        ...(operation.created ? { created: true as const } : {})
      }))
      // No waiting from here on.
      stillOutside()
      // Putting back needs room more than the applied attempt needs its earlier reading.
      const restored = /^restore:([0-9a-f-]{36})$/u.exec(planId)?.[1]
      if (restored) rmSync(join(journal, restored, 'note.json'), { force: true })
      mkdirSync(attempt, { mode: 0o700 })
      try {
        flush(journal)
        for (const [index, { original, intended }] of wanted.entries()) {
          if (original) store(join(attempt, `original-${index}`), original)
          if (intended) store(join(attempt, `intended-${index}`), intended)
        }
        // Written last: an intent on disk means the originals it names are there.
        const intent: Intent = {
          ...identity(project),
          planId,
          operations: recorded,
          ...(noteDigest ? { noteDigest } : {})
        }
        store(join(attempt, 'intent.json'), JSON.stringify(intent))
        // Checked after the intent is on disk, so that a removal running now sees one or the other.
        if (restored && !lstatSync(join(journal, restored, 'intent.json'), { throwIfNoEntry: false }))
          throw Error('nothing-to-restore')
      } catch (error) {
        // Nothing in the project has changed yet, so a half made record is only noise.
        rmSync(attempt, { recursive: true, force: true })
        throw error
      }
      return {
        id,
        directory: attempt,
        operations: recorded,
        mark: marker(attempt, recorded),
        keepNote(): void {
          // Only what allows a fuller check later. It is written last, so that it takes no room
          // the record of the change needs, and failing to keep it changes nothing else.
          try {
            if (!kept) return
            // Under its name only when it is whole.
            store(join(attempt, 'note.partial'), kept)
            renameSync(join(attempt, 'note.partial'), join(attempt, 'note.json'))
            flush(attempt)
          } catch {
            // Verification then says that there is no earlier reading.
          }
        }
      }
    },
    unresolved(): Unresolved[] {
      const found: Unresolved[] = []
      for (const entry of readdirSync(journal, { withFileTypes: true })) {
        if (isRemoving(entry.name)) continue
        const attempt = join(journal, entry.name)
        const reason = entry.isDirectory() ? inspect(attempt, identity(project)) : 'unreadable'
        if (reason) found.push({ attempt: entry.name, directory: attempt, reason })
      }
      return found.sort((a, b) => (a.attempt < b.attempt ? -1 : 1))
    }
  }
}
