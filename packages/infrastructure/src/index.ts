// SPDX-License-Identifier: MPL-2.0
/// <reference types="node" />
import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  opendirSync,
  readSync,
  realpathSync
} from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { declarative, inputKind, type Document } from './formats.js'

export const limits = { entries: 10000, depth: 12, file: 1048576, total: 8388608 } as const
export type { Document } from './formats.js'
export interface Snapshot {
  texts: ReadonlyMap<string, string>
  directories: ReadonlySet<string>
  files: ReadonlyMap<string, Document>
  blocked: ReadonlySet<string>
  issues: ReadonlySet<string>
  /** Regular files recorded by presence only. Their content is never opened. */
  markers: ReadonlySet<string>
  /** Original bytes of TypeScript configuration, which a proposed edit must be bound to. */
  originals: ReadonlyMap<string, Uint8Array>
  /** The bytes of the ESLint configurations a line can be added to. */
  lintConfigs: ReadonlyMap<string, Uint8Array>
  /** Files that look like TypeScript configuration under a name whose content is not read. */
  strays: ReadonlySet<string>
  /** Places that were not walked and may hold a project: what uses a file is then not all known. */
  unseen: ReadonlySet<string>
}
export interface Marker {
  matches: (name: string) => boolean
  /** Dependency or output directories to skip beside this marker. */
  skip: readonly string[]
}
const excluded = new Set([
  'node_modules',
  '.git',
  '.pnpm-store',
  '.angular',
  '.nx',
  '.tox',
  '.mypy_cache',
  '.pytest_cache',
  '__pycache__',
  'dist',
  'build',
  'coverage'
])

export function platformSupported(platform: string, proc: boolean): boolean {
  return platform === 'linux' && proc
}

// No caller-supplied manifest path is resolved against the filesystem.
export function snapshot(
  root: string,
  names: readonly string[],
  dependencies: readonly string[],
  audit = false,
  markers: readonly Marker[] = []
): Snapshot {
  const directories = new Set<string>()
  const files = new Map<string, Document>()
  const issues = new Set<string>()
  const blocked = new Set<string>()
  const texts = new Map<string, string>()
  const present = new Set<string>()
  const originals = new Map<string, Uint8Array>()
  const lintConfigs = new Map<string, Uint8Array>()
  const strays = new Set<string>()
  const unseen = new Set<string>()
  const result = { directories, files, issues, blocked, texts, markers: present, originals, lintConfigs, strays, unseen }
  try {
    const proc = '/proc/self/fd'
    if (process.platform !== 'linux' || !platformSupported(process.platform, lstatSync(proc).isDirectory()))
      throw Error()
    // A visible proc directory alone does not establish usable descriptor links.
    const fd = openSync(proc, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
    try {
      if (realpathSync.native(proc + '/' + fd) !== realpathSync.native(proc)) throw Error()
    } finally {
      closeSync(fd)
    }
  } catch {
    issues.add('unsupported-platform')
    return result
  }
  let base: string
  try {
    if (!root) throw Error()
    // A symlink followed by '..' can disappear even from the final realpath.
    // Validate prefixes in order, without following a link to reach the next one.
    let prefix = root.startsWith(sep) ? '' : '.'
    for (const component of root.split(sep)) {
      if (!component || component === '.') continue
      prefix += sep + component
      if (!lstatSync(prefix).isDirectory()) throw Error()
    }
    base = realpathSync.native(root)
    if (base !== resolve(root) || !lstatSync(base).isDirectory()) throw Error()
  } catch {
    issues.add('invalid-root')
    return result
  }
  let remaining: number = limits.total
  let entries = 0
  function contained(path: string): boolean {
    const real = realpathSync.native(path)
    return real === path && (real === base || real.startsWith(base.endsWith(sep) ? base : base + sep))
  }

  function unchanged(before: BigIntStats, after: BigIntStats): boolean {
    return (
      before.dev === after.dev &&
      before.ino === after.ino &&
      before.nlink === after.nlink &&
      before.mode === after.mode &&
      before.size === after.size &&
      before.mtimeNs === after.mtimeNs &&
      before.ctimeNs === after.ctimeNs
    )
  }

  function read(relative: string): void {
    blocked.add(relative)
    try {
      let path = base
      for (const part of relative.split('/')) {
        if (!/^@?[a-zA-Z0-9._-]+$/.test(part) || part === '.' || part === '..') throw Error()
        path = join(path, part)
        const info = lstatSync(path, { throwIfNoEntry: false })
        if (!info) {
          blocked.delete(relative)
          return
        }
        if (info.isSymbolicLink() || !contained(path)) {
          issues.add('unsafe-path')
          return
        }
      }
      const info = lstatSync(path, { bigint: true })
      if (!info.isFile() || info.nlink !== 1n || !contained(path)) {
        issues.add('unsafe-file')
        return
      }
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        function verifyDescriptor(): void {
          const stat = fstatSync(fd, { bigint: true })
          if (
            !stat.isFile() ||
            stat.nlink !== 1n ||
            !unchanged(info, stat) ||
            !contained(path) ||
            realpathSync.native('/proc/self/fd/' + fd) !== path ||
            !unchanged(stat, lstatSync(path, { bigint: true }))
          )
            throw Error()
        }
        verifyDescriptor()
        if (info.size > limits.file || info.size > remaining) {
          issues.add(info.size > limits.file ? 'file-limit' : 'total-limit')
          return
        }
        remaining -= Number(info.size)
        const bytes = Buffer.alloc(Number(info.size))
        let offset = 0
        while (offset < bytes.length) {
          const count = readSync(fd, bytes, offset, bytes.length - offset, null)
          if (!count) throw Error()
          offset += count
        }
        verifyDescriptor()
        if (/(^|\/)tsconfig[\w.-]*\.json$/.test(relative)) originals.set(relative, bytes)
        if (/(^|\/)eslint\.(config|eft)\.[mc]?js$/.test(relative)) lintConfigs.set(relative, bytes)
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        if (audit && inputKind(relative) === 'text') texts.set(relative, text)
        else files.set(relative, declarative(text, relative, issues))
        blocked.delete(relative)
      } finally {
        closeSync(fd)
      }
    } catch {
      issues.add('unreadable-or-invalid')
    }
  }

  function walk(prefix: string, depth: number): void {
    const path = resolve(base, prefix)
    try {
      if (!contained(path)) throw Error()
      const identity = lstatSync(path, { bigint: true })
      if (!identity.isDirectory()) throw Error()
      const dir = opendirSync(path)
      const children: string[] = []
      try {
        for (let item = dir.readSync(); item; item = dir.readSync()) {
          if (++entries > limits.entries) return
          children.push(item.name)
        }
      } finally {
        dir.closeSync()
      }
      if (!contained(path) || !unchanged(identity, lstatSync(path, { bigint: true }))) throw Error()
      directories.add(prefix.slice(0, -1) || '.')
      function accepted(name: string): boolean {
        if (!/^@?[a-zA-Z0-9._-]+$/.test(name)) return false
        const info = lstatSync(join(base, prefix + name))
        return info.isFile() && info.nlink === 1
      }
      const skipped = new Set(
        markers
          .filter((marker) => children.some((name) => marker.matches(name) && accepted(name)))
          .flatMap((marker) => marker.skip)
      )
      for (const name of children.sort()) {
        if (audit && name === 'coverage') {
          if (depth < limits.depth) read(prefix + 'coverage/coverage-summary.json')
          else issues.add('depth-limit')
        }
        if (excluded.has(name) || skipped.has(name)) {
          const installed = name === 'node_modules' || name.startsWith('.')
          if (!installed && lstatSync(join(base, prefix + name)).isDirectory() && holdsProject(prefix + name))
            unseen.add(prefix + name)
          if (excluded.has(name) || lstatSync(join(base, prefix + name)).isDirectory()) continue
        }
        if (!/^@?[a-zA-Z0-9._-]+$/.test(name)) {
          issues.add('unsupported-name')
          // A directory or a link could hold a project, and so could these files. An asset cannot.
          if (/^(?:tsconfig.*\.json|package\.json)$/i.test(name) || !lstatSync(join(base, prefix + name)).isFile())
            unseen.add(prefix + name)
          continue
        }
        const relative = prefix + name
        const info = lstatSync(join(base, relative))
        if (info.isSymbolicLink()) {
          // A link without an extension may be a directory, which could hold configurations.
          if (/tsconfig.*\.json$/i.test(name) || !/\.[a-z0-9]+$/i.test(name)) strays.add(relative)
          issues.add('unsafe-path')
          blocked.add(relative)
        } else if (info.isDirectory()) {
          if (depth >= limits.depth) issues.add('depth-limit')
          else walk(relative + '/', depth + 1)
          if (entries > limits.entries) return
        } else {
          if (markers.some((marker) => marker.matches(name))) {
            if (info.isFile() && info.nlink === 1) present.add(relative)
            else issues.add('unsafe-file')
          }
          if (/tsconfig.*\.json$/i.test(name) && !inputKind(relative)) strays.add(relative)
          if (names.includes(name) || (audit && inputKind(relative))) read(relative)
        }
      }
      if (children.includes('node_modules')) {
        for (const dependency of dependencies) read(prefix + 'node_modules/' + dependency + '/package.json')
      }
    } catch {
      issues.add(prefix ? 'unreadable-directory' : 'unreadable-root')
    }
  }
  /** A manifest or a TypeScript configuration in a skipped directory, or a configuration one below. */
  function holdsProject(relative: string): boolean {
    const names = (at: string): string[] => {
      const found: string[] = []
      const dir = opendirSync(join(base, at))
      try {
        for (let entry = dir.readSync(); entry && found.length < 1000; entry = dir.readSync())
          found.push(entry.isDirectory() ? entry.name + '/' : entry.name)
      } finally {
        dir.closeSync()
      }
      return found
    }
    const config = (name: string): boolean => /^tsconfig.*\.json$/i.test(name)
    return names(relative).some(
      (name) =>
        config(name) ||
        name === 'package.json' ||
        (name.endsWith('/') && name !== 'node_modules/' && names(relative + '/' + name).some(config))
    )
  }
  walk('', 0)
  // Never expose a subset determined by filesystem enumeration order.
  if (entries > limits.entries)
    return {
      texts: new Map(),
      blocked: new Set(),
      directories: new Set(),
      files: new Map(),
      markers: new Set(),
      originals: new Map(),
      lintConfigs: new Map(),
      strays: new Set(),
      unseen: new Set(),
      issues: new Set(['entry-limit'])
    }
  return result
}
export { parseArtifact, readArtifact, writeOutside } from './external.js'
