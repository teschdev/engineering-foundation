// SPDX-License-Identifier: MPL-2.0
/// <reference types="node" />
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { join, sep } from 'node:path'
import { mounts } from './journal.js'

/**
 * Changes one existing file the way the M12 qualification allows: stage, set the original aside,
 * verify it, publish without overwriting. No passive command imports this module.
 */
export type Outcome = 'replaced' | 'changed' | 'occupied' | 'late-write'
export type Step = 'staged' | 'aside' | 'published'
export interface Names {
  readonly staged: string
  readonly aside: string
}
export interface Target {
  /** `twins` are names this attempt may have left pointing at the same file. */
  read(twins?: readonly string[]): Uint8Array
  /** Removes those of the names that are the target itself, which leaves it with one. */
  release(twins: readonly string[]): void
  /** `at` is called between steps. What it throws stands for the process stopping there. */
  replace(expected: Uint8Array, next: Uint8Array, names: Names, at?: (step: Step) => void): Outcome
  /**
   * Puts content where there is no file, without overwriting. The permissions are those of
   * `like` when it is still there, and otherwise the narrowest.
   */
  create(content: Uint8Array, like: string, staged: string): 'created' | 'occupied'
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
/** Whether the root holds a plain file of this name. */
export function hasMarker(root: string, name: string): boolean {
  try {
    return lstatSync(join(realpathSync.native(root), name)).isFile()
  } catch (error) {
    if (code(error) === 'ENOENT') return false
    throw error
  }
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
  /** The names among these that are a second name of the target. */
  function linked(twins: readonly string[]): string[] {
    if (!has(name)) return []
    const target = lstatSync(within(name), { bigint: true })
    return twins.filter((twin) => has(twin) && lstatSync(within(twin), { bigint: true }).ino === target.ino)
  }
  function inspect(twins: readonly string[] = []): { bytes: Uint8Array; mode: number; gid: number } {
    const found = lstatSync(within(name))
    if (
      !found.isFile() ||
      found.nlink !== 1 + linked(twins).length ||
      found.uid !== process.getuid?.() ||
      found.gid !== process.getgid?.() ||
      !(found.mode & 0o200)
    )
      throw Error('unsafe-target')
    return { bytes: readFileSync(within(name)), mode: found.mode & 0o7777, gid: found.gid }
  }
  const same = (file: string, expected: Uint8Array): boolean => readFileSync(within(file)).equals(expected)
  const remove = (file: string): void => {
    try {
      unlinkSync(within(file))
    } catch (error) {
      if (code(error) !== 'ENOENT') throw error
    }
  }
  /** A new private file holding all of the content, with these permissions and this group. */
  function stage(file: string, content: Uint8Array, mode: number, gid: number): void {
    // A name left by anything else is never written through or over.
    const handle = openSync(within(file), 'wx', 0o600)
    try {
      try {
        // A setgid folder hands new files its own group, which would move who may read them.
        if (fstatSync(handle).gid !== gid) throw Error('group-would-change')
        // Writes everything or throws. A single write call may stop short on a full disk.
        writeFileSync(handle, content)
        fchmodSync(handle, mode)
        fsyncSync(handle)
      } finally {
        closeSync(handle)
      }
    } catch (error) {
      remove(file)
      throw error
    }
  }
  return {
    read: (twins): Uint8Array => inspect(twins).bytes,
    release(twins): void {
      for (const twin of linked(twins)) remove(twin)
    },
    replace(expected, next, names, at = (): void => {}): Outcome {
      const found = inspect()
      if (!Buffer.from(expected).equals(found.bytes)) return 'changed'
      stage(names.staged, next, found.mode, found.gid)
      at('staged')
      try {
        if (has(names.aside)) throw Error('aside-name-taken')
        renameSync(within(name), within(names.aside))
      } catch (error) {
        remove(names.staged)
        throw error
      }
      at('aside')
      const untouched = same(names.aside, expected)
      try {
        // Publish ours, or set the original back. Neither replaces what is there now.
        linkSync(within(untouched ? names.staged : names.aside), within(name))
      } catch (error) {
        if (code(error) !== 'EEXIST') throw error
        remove(names.staged)
        return 'occupied'
      }
      remove(names.staged)
      if (!untouched) {
        remove(names.aside)
        fsyncSync(parent)
        return 'changed'
      }
      at('published')
      fsyncSync(parent)
      return same(names.aside, expected) ? 'replaced' : 'late-write'
    },
    create(content, like, staged): 'created' | 'occupied' {
      let mode = 0o600
      if (has(like)) {
        const kept = lstatSync(within(like))
        if (kept.isFile() && kept.uid === process.getuid?.()) mode = kept.mode & 0o777
      }
      stage(staged, content, mode, process.getgid!())
      try {
        linkSync(within(staged), within(name))
      } catch (error) {
        if (code(error) !== 'EEXIST') throw error
        return 'occupied'
      } finally {
        remove(staged)
      }
      fsyncSync(parent)
      return 'created'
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
