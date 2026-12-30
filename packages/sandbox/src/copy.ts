// SPDX-License-Identifier: MPL-2.0
import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeSync
} from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'

const inside = (root: string, path: string): boolean => path === root || path.startsWith(root + sep)

/** Reads the file that is there, never what a link put in its place points to. */
function copyFile(from: string, to: string): void {
  const source = openSync(from, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stats = fstatSync(source)
    if (!stats.isFile()) throw Error('special-file')
    const target = openSync(to, 'wx', (stats.mode & 0o777) | 0o600)
    try {
      const chunk = Buffer.alloc(1 << 20)
      for (let size = readSync(source, chunk); size; size = readSync(source, chunk))
        for (let done = 0; done < size; ) done += writeSync(target, chunk, done, size - done)
    } finally {
      closeSync(target)
    }
  } finally {
    closeSync(source)
  }
}

/** A link is made again, never followed, and only if it stays within the project. */
function copyLink(root: string, from: string, to: string): void {
  const link = readlinkSync(from)
  if (isAbsolute(link) || !inside(root, resolve(dirname(from), link))) throw Error('link-outside-project')
  try {
    if (!inside(root, realpathSync.native(from))) throw Error('link-outside-project')
  } catch (error) {
    // A link to nothing leads nowhere.
    const { code } = error as NodeJS.ErrnoException
    if (code !== 'ENOENT' && code !== 'ELOOP') throw error
  }
  symlinkSync(link, to)
}

/** A copy that shares no file with the original. Anything but files, folders and links stops it. */
export function copyProject(project: string, destination: string): void {
  const root = realpathSync.native(project)
  const walk = (from: string, to: string): void => {
    mkdirSync(to, { mode: 0o700 })
    for (const name of readdirSync(from)) {
      const source = join(from, name)
      const target = join(to, name)
      const stats = lstatSync(source)
      if (stats.isDirectory()) walk(source, target)
      else if (stats.isSymbolicLink()) copyLink(root, source, target)
      else if (stats.isFile()) copyFile(source, target)
      else throw Error('special-file')
    }
  }
  walk(root, destination)
}

/** Deletes a tree a build had its hands on: it may have taken its own permissions away. */
export function discard(path: string): void {
  const open = (directory: string): void => {
    chmodSync(directory, 0o700)
    for (const entry of readdirSync(directory, { withFileTypes: true }))
      if (entry.isDirectory()) open(join(directory, entry.name))
  }
  try {
    if (lstatSync(path).isDirectory()) open(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  rmSync(path, { recursive: true, force: true })
}
