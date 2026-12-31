// SPDX-License-Identifier: MPL-2.0
import { spawn } from 'node:child_process'
import {
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
  symlinkSync,
  writeSync
} from 'node:fs'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'

const inside = (root: string, path: string): boolean => path === root || path.startsWith(root + sep)

/** What a copy may take of the disk. A small project can describe far more than it occupies. */
export interface CopyLimits {
  readonly bytes: number
  readonly entries: number
}
const generous: CopyLimits = { bytes: 4 * 1024 ** 3, entries: 500_000 }

/**
 * Reads the file that is there, never what a link put in its place points to. `take` counts what is
 * written, which for a file with holes is far more than it occupies.
 */
function copyFile(from: string, to: string, take: (bytes: number) => void): void {
  const source = openSync(from, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stats = fstatSync(source)
    if (!stats.isFile()) throw Error('special-file')
    const target = openSync(to, 'wx', (stats.mode & 0o777) | 0o600)
    try {
      const chunk = Buffer.alloc(1 << 20)
      for (let size = readSync(source, chunk); size; size = readSync(source, chunk)) {
        take(size)
        for (let done = 0; done < size;) done += writeSync(target, chunk, done, size - done)
      }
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

const versionControl = new Set(['.git', '.hg', '.svn'])

/**
 * A copy, without the folders of a version control at any depth, that shares no file with the original. Names that are one file there are one file here.
 * Anything but files, folders and links, or more than the limits, stops it.
 */
export function copyProject(project: string, destination: string, limits: CopyLimits = generous): void {
  const root = realpathSync.native(project)
  const copied = new Map<string, string>()
  let bytes = 0
  let entries = 0
  const take = (size: number): void => {
    bytes += size
    if (bytes > limits.bytes) throw Error('project-too-large')
  }
  const walk = (from: string, to: string): void => {
    mkdirSync(to, { mode: 0o700 })
    for (const name of readdirSync(from)) {
      // History and settings of a version control stay out: they can hold credentials, and no build needs them.
      if (versionControl.has(name)) continue
      const source = join(from, name)
      const target = join(to, name)
      const stats = lstatSync(source, { bigint: true })
      if (++entries > limits.entries) throw Error('project-too-large')
      if (stats.isDirectory()) walk(source, target)
      else if (stats.isSymbolicLink()) copyLink(root, source, target)
      else if (stats.isFile()) {
        const file = `${stats.dev}:${stats.ino}`
        const first = copied.get(file)
        if (first) linkSync(first, target)
        else {
          copyFile(source, target, take)
          copied.set(file, target)
        }
      } else throw Error('special-file')
    }
  }
  walk(root, destination)
}

/** Puts other content in files of a copy. Never outside it, and only where a plain file is. */
export function replaceInCopy(
  copy: string,
  files: readonly { readonly path: string; readonly content: Uint8Array }[]
): void {
  const root = realpathSync.native(copy)
  for (const { path, content } of files) {
    const target = join(root, path)
    if (realpathSync.native(target) !== target || !inside(root, target)) throw Error('link-outside-project')
    const handle = openSync(target, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      if (!fstatSync(handle).isFile()) throw Error('special-file')
      ftruncateSync(handle)
      for (let done = 0; done < content.length;) done += writeSync(handle, content, done)
    } finally {
      closeSync(handle)
    }
  }
}

/**
 * Deletes a tree a build had its hands on: it may have taken its own permissions away, used names
 * that are not text, or gone deeper than a path can name. The system's tools walk it folder by
 * folder, follow no link and cope with all three. They run in their own process group, so that a
 * Ctrl-C at the terminal does not stop them half way. Fails if anything is left.
 */
export async function discard(path: string): Promise<void> {
  const run = (program: string, args: string[]): Promise<number | null> =>
    new Promise((done) => {
      const child = spawn(program, args, { env: {}, stdio: 'ignore', detached: true })
      child.on('error', () => done(null))
      child.on('close', done)
    })
  await run('/bin/chmod', ['-R', 'u+rwX', '--', path])
  if ((await run('/bin/rm', ['-rf', '--', path])) !== 0) throw Error('copy-not-deleted')
}
