// SPDX-License-Identifier: MPL-2.0
/// <reference types="node" />
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeSync
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { mounts } from './journal.js'

/**
 * Changes one file by writing into it, so that it is never absent and keeps its permissions and
 * attributes, creates one where there is none, or removes one that EFT created. What it replaces
 * or removes is in the record first. An edit saved into the file at that instant is lost. No
 * passive command imports this module.
 */
export type Outcome = 'replaced' | 'changed' | 'occupied' | 'late-write'
/** Before the first byte, after the first half, and once the content is durable. */
export type Step = 'ready' | 'partial' | 'written'
export interface Target {
  read(): Uint8Array
  /** `at` is called between steps. What it throws stands for the process stopping there. */
  replace(expected: Uint8Array, next: Uint8Array, at?: (step: Step) => void): Outcome
  /**
   * Puts content where there is no file, without overwriting: it is written beside and then
   * linked to the name, so the file is whole or absent. A new file of the project is `shared`,
   * with the usual mode, and keeps the second name until `settle`; one brought back is readable
   * by its owner alone.
   */
  create(content: Uint8Array, at?: (step: Step) => void, shared?: boolean): 'created' | 'occupied'
  /** Whether the file is the one a creation of EFT linked there and has not settled. */
  own(): boolean
  /** Drops the second name of a created file, or what an interrupted creation of `content` left. */
  settle(content?: Uint8Array): void
  /** Removes the file only while it holds `expected`. */
  discard(expected: Uint8Array, at?: (step: Step) => void): 'removed' | 'changed'
  /** Whether a name beside the target exists, asked of the folder that was opened. */
  has(name: string): boolean
  /** Whether the path of the target still leads to the folder that was opened. */
  inPlace(): boolean
  /** `keepLock` leaves the file closed to further attempts. Returns whether a lock remains. */
  close(keepLock: boolean): boolean
}

const openDirectory = (path: string): number =>
  openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
const code = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code
const identity = (handle: number): string => {
  const { dev, ino } = fstatSync(handle, { bigint: true })
  return `${dev}:${ino}`
}
/** Opens one folder at a time, so that no link on the way is followed. */
function walk(root: string, parts: readonly string[]): { handle: number; root: string } {
  let handle = openDirectory(realpathSync.native(root))
  try {
    const anchor = identity(handle)
    for (const part of parts) {
      const next = openDirectory(`/proc/self/fd/${handle}/${part}`)
      closeSync(handle)
      handle = next
    }
    return { handle, root: anchor }
  } catch (error) {
    closeSync(handle)
    throw error
  }
}
/** The directory itself, so that another one put in its place is noticed. */
export function rootIdentity(root: string): string {
  const { handle, root: anchor } = walk(root, [])
  closeSync(handle)
  return anchor
}
/** A `.git` folder with a `HEAD`, or a `.git` file that points to one. Links are not followed to it. */
function holdsRepository(directory: string): boolean {
  const entry = join(directory, '.git')
  const found = lstatSync(entry, { throwIfNoEntry: false })
  if (!found) return false
  if (found.isDirectory()) return lstatSync(join(entry, 'HEAD'), { throwIfNoEntry: false })?.isFile() === true
  if (!found.isFile() || found.size > 4096) return false
  const pointed = /^gitdir: ([^\r\n]+)\r?\n?$/u.exec(readFileSync(entry, 'utf8'))?.[1]
  return (
    pointed !== undefined &&
    statSync(join(resolve(directory, pointed), 'HEAD'), { throwIfNoEntry: false })?.isFile() === true
  )
}

/**
 * The repository a directory belongs to, found without running git, whose configuration can name
 * programs. The home directory and what is above it do not count: a repository of personal files
 * would make every folder pass. Without a home directory to stop at, it refuses.
 */
export function repositoryOf(root: string): string | null {
  let home: string
  try {
    if (!process.env['HOME']) throw Error('HOME is not set')
    home = realpathSync.native(process.env['HOME'])
  } catch (error) {
    throw Error('home-unknown', { cause: error })
  }
  for (let directory = realpathSync.native(root); directory !== home; directory = dirname(directory)) {
    if (holdsRepository(directory)) return directory
    if (dirname(directory) === directory) break
  }
  return null
}

/** Mounted directories and filesystems other than ext4 are outside what was qualified. */
export function checkFilesystem(root: string): void {
  if (process.platform !== 'linux') throw Error('unsupported-platform')
  const project = realpathSync.native(root)
  const table = readFileSync('/proc/self/mountinfo', 'utf8')
  if (mounts(table).some((mount) => mount.point.startsWith(project + sep)))
    throw Error('mount-inside-project')
  // ext2 and ext3 share the number that statfs reports, so the mount list names the type.
  const device = statSync(project, { bigint: true }).dev
  const major = ((device >> 8n) & 0xfffn) | ((device >> 32n) & ~0xfffn)
  const minor = (device & 0xffn) | ((device >> 12n) & ~0xffn)
  const line = table.split('\n').find((entry) => entry.split(' ')[2] === `${major}:${minor}`)
  if (line?.split(' - ')[1]?.split(' ')[0] !== 'ext4') throw Error('unsupported-filesystem')
}

/** A plain file of this user, reached without following any link. It stays locked until closed. */
export function openTarget(root: string, path: string, anchor: string): Target {
  const parts = path.split('/')
  const name = parts.pop()!
  if (!name || [...parts, name].some((part) => part === '' || part === '.' || part === '..'))
    throw Error('unsafe-target')
  const lock = `${name}.eft-lock`
  const beside = `${name}.eft-new`
  let parent: number
  try {
    const opened = walk(root, parts)
    parent = opened.handle
    if (opened.root !== anchor) {
      closeSync(parent)
      throw Error('project-replaced')
    }
  } catch (error) {
    throw Error('unsafe-target', { cause: error })
  }
  const within = (file: string): string => `/proc/self/fd/${parent}/${file}`
  try {
    closeSync(openSync(within(lock), 'wx', 0o600))
  } catch (error) {
    closeSync(parent)
    throw Error(code(error) === 'EEXIST' ? 'target-locked' : 'unsafe-target', { cause: error })
  }
  function has(file: string): boolean {
    try {
      lstatSync(within(file))
      return true
    } catch (error) {
      if (code(error) === 'ENOENT') return false
      throw error
    }
  }
  const remove = (file: string): void => {
    try {
      unlinkSync(within(file))
    } catch (error) {
      if (code(error) !== 'ENOENT') throw error
    }
  }
  interface Found {
    isFile(): boolean
    readonly nlink: number
    readonly uid: number
    readonly gid: number
    readonly mode: number
  }
  /** Whether the name and the one beside it are one file, which only a creation here leaves. */
  function own(): boolean {
    const [at, second] = [name, beside].map((file) => {
      try {
        return lstatSync(within(file), { bigint: true })
      } catch (error) {
        if (code(error) === 'ENOENT') return null
        throw error
      }
    })
    return !!at && !!second && at.isFile() && at.dev === second.dev && at.ino === second.ino
  }
  function settle(content?: Uint8Array): void {
    if (own()) remove(beside)
    else if (content && has(beside)) {
      const found = readFileSync(within(beside))
      // Only the beginning of what was being created, or all of it, is ours to delete.
      if (Buffer.from(content.subarray(0, found.length)).equals(found)) remove(beside)
    }
  }
  /** A plain file of this user with one name: writing into it reaches nothing else. */
  function sound(found: Found): void {
    if (
      !found.isFile() ||
      (found.nlink !== 1 && !(found.nlink === 2 && own())) ||
      found.uid !== process.getuid?.() ||
      found.gid !== process.getgid?.() ||
      !(found.mode & 0o200)
    )
      throw Error('unsafe-target')
  }
  function inspect(): Uint8Array {
    sound(lstatSync(within(name)))
    return readFileSync(within(name))
  }
  const content = (handle: number): Buffer => readFileSync(`/proc/self/fd/${handle}`)
  /** Whether the name still leads to the file that was opened. */
  function named(handle: number): boolean {
    try {
      const now = lstatSync(within(name), { bigint: true })
      return `${now.dev}:${now.ino}` === identity(handle)
    } catch (error) {
      if (code(error) === 'ENOENT') return false
      throw error
    }
  }
  /** All of the content, or a throw. A single write call may stop short on a full disk. */
  function write(handle: number, bytes: Uint8Array, at: (step: Step) => void): void {
    const half = Math.ceil(bytes.length / 2)
    for (let done = 0; done < bytes.length; ) {
      const until = done < half ? half : bytes.length
      done += writeSync(handle, bytes, done, until - done, done)
      if (done === half && half < bytes.length) at('partial')
    }
    ftruncateSync(handle, bytes.length)
    fsyncSync(handle)
    at('written')
  }
  return {
    read: inspect,
    replace(expected, next, at = (): void => {}): Outcome {
      sound(lstatSync(within(name)))
      const handle = openSync(within(name), constants.O_RDWR | constants.O_NOFOLLOW)
      try {
        sound(fstatSync(handle))
        if (!content(handle).equals(expected)) return 'changed'
        at('ready')
        // Asked again at the last moment. Nothing has been written yet.
        if (!named(handle) || !content(handle).equals(expected)) return 'changed'
        sound(fstatSync(handle))
        write(handle, next, at)
        // Something saved over the name keeps the name. What was written went to the old file.
        if (!named(handle)) return 'occupied'
        return content(handle).equals(next) ? 'replaced' : 'late-write'
      } finally {
        closeSync(handle)
      }
    },
    create(bytes, at = (): void => {}, shared = false): 'created' | 'occupied' {
      if (has(name)) return 'occupied'
      // A file made in such a folder takes its group, and could then never be written or removed.
      const folder = fstatSync(parent)
      if (shared && folder.mode & 0o2000 && folder.gid !== process.getgid?.()) throw Error('unsafe-target')
      // A file brought back is written in place, where an interrupted write is recognized. A new
      // one is written beside: the mask of the person applies to it, as to any file they create.
      let handle: number
      try {
        handle = openSync(within(shared ? beside : name), 'wx', shared ? 0o644 : 0o600)
      } catch (error) {
        if (code(error) !== 'EEXIST') throw Error('unsafe-target', { cause: error })
        if (shared) throw Error('leftover-file', { cause: error })
        return 'occupied'
      }
      try {
        if (!shared) fchmodSync(handle, 0o600)
        at('ready')
        write(handle, bytes, at)
      } finally {
        closeSync(handle)
      }
      if (shared)
        try {
          linkSync(within(beside), within(name))
        } catch (error) {
          if (code(error) !== 'EEXIST') throw error
          remove(beside)
          return 'occupied'
        }
      fsyncSync(parent)
      return 'created'
    },
    own,
    settle,
    discard(expected, at = (): void => {}): 'removed' | 'changed' {
      if (!Buffer.from(inspect()).equals(expected)) return 'changed'
      at('ready')
      // Asked again at the last moment. A save in between these two calls would be lost.
      if (!Buffer.from(inspect()).equals(expected)) return 'changed'
      settle()
      unlinkSync(within(name))
      fsyncSync(parent)
      return 'removed'
    },
    has,
    inPlace(): boolean {
      try {
        const again = walk(root, parts)
        const same = again.root === anchor && identity(again.handle) === identity(parent)
        closeSync(again.handle)
        return same
      } catch {
        return false
      }
    },
    close(keepLock): boolean {
      let locked = keepLock
      try {
        if (!keepLock) remove(lock)
      } catch {
        locked = true
      }
      // Closing a folder opened for reading loses nothing, so it never replaces the result.
      try {
        closeSync(parent)
      } catch {
        return locked
      }
      return locked
    }
  }
}
