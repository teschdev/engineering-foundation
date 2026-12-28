// SPDX-License-Identifier: MPL-2.0
/// <reference types="node" />
import {
  closeSync,
  constants,
  fchmodSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  statfsSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { sep } from 'node:path'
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
  read(): Uint8Array
  /** `at` is called between steps. What it throws stands for the process stopping there. */
  replace(expected: Uint8Array, next: Uint8Array, names: Names, at?: (step: Step) => void): Outcome
  /** `keepLock` leaves the file closed to further attempts until a person looks at it. */
  close(keepLock: boolean): void
}

const ext4 = 0xef53
const openDirectory = (path: string): number =>
  openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
const code = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code

/** Mounted directories and unknown filesystems are outside what was qualified. */
export function checkFilesystem(root: string): void {
  if (process.platform !== 'linux') throw Error('unsupported-platform')
  const project = realpathSync.native(root)
  const table = mounts(readFileSync('/proc/self/mountinfo', 'utf8'))
  if (table.some((mount) => mount.point.startsWith(project + sep))) throw Error('mount-inside-project')
  if (statfsSync(project).type !== ext4) throw Error('unsupported-filesystem')
}

/** A plain file of this user, reached without following any link. It stays locked until closed. */
export function openTarget(root: string, path: string): Target {
  const parts = path.split('/')
  const name = parts.pop()!
  if (!name || [...parts, name].some((part) => part === '' || part === '.' || part === '..'))
    throw Error('unsafe-target')
  let parent = openDirectory(realpathSync.native(root))
  const within = (file: string): string => `/proc/self/fd/${parent}/${file}`
  const lock = `${name}.eft-lock`
  try {
    for (const part of parts) {
      const next = openDirectory(within(part))
      closeSync(parent)
      parent = next
    }
    closeSync(openSync(within(lock), 'wx', 0o600))
  } catch (error) {
    closeSync(parent)
    throw Error(code(error) === 'EEXIST' ? 'target-locked' : 'unsafe-target', { cause: error })
  }
  function inspect(): { bytes: Uint8Array; mode: number } {
    const found = lstatSync(within(name))
    if (
      !found.isFile() ||
      found.nlink !== 1 ||
      found.uid !== process.getuid?.() ||
      found.gid !== process.getgid?.() ||
      !(found.mode & 0o200)
    )
      throw Error('unsafe-target')
    return { bytes: readFileSync(within(name)), mode: found.mode & 0o7777 }
  }
  const same = (file: string, expected: Uint8Array): boolean => readFileSync(within(file)).equals(expected)
  const remove = (file: string): void => {
    try {
      unlinkSync(within(file))
    } catch (error) {
      if (code(error) !== 'ENOENT') throw error
    }
  }
  return {
    read: () => inspect().bytes,
    replace(expected, next, names, at = (): void => {}): Outcome {
      const found = inspect()
      if (!Buffer.from(expected).equals(found.bytes)) return 'changed'
      // A name left by anything else is never written through or over.
      const handle = openSync(within(names.staged), 'wx', 0o600)
      try {
        // Writes everything or throws. A single write call may stop short on a full disk.
        writeFileSync(handle, next)
        fchmodSync(handle, found.mode)
        fsyncSync(handle)
      } catch (error) {
        remove(names.staged)
        throw error
      } finally {
        closeSync(handle)
      }
      at('staged')
      try {
        lstatSync(within(names.aside))
        throw Error('aside-name-taken')
      } catch (error) {
        if (code(error) !== 'ENOENT') throw error
      }
      renameSync(within(name), within(names.aside))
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
        return 'changed'
      }
      at('published')
      fsyncSync(parent)
      return same(names.aside, expected) ? 'replaced' : 'late-write'
    },
    close(keepLock): void {
      try {
        if (!keepLock) remove(lock)
      } finally {
        closeSync(parent)
      }
    }
  }
}
