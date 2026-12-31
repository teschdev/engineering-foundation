// SPDX-License-Identifier: MPL-2.0
/**
 * What an installation reads of a project, and the folders it works in. They are beside the record,
 * not inside it, and hold the cache that undoing needs. No passive command imports this module.
 */
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import type { Dirent } from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'

const maxBytes = 32 * 1024 * 1024
const code = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code

/** A plain file of the project, reached through no link, or null when there is none. */
export function readProjectFile(root: string, path: string): Uint8Array | null {
  const full = join(root, path)
  if (!full.startsWith(root.endsWith(sep) ? root : root + sep)) throw Error('unsafe-target')
  try {
    if (realpathSync.native(full) !== full) throw Error('unsafe-target')
    const found = lstatSync(full)
    if (!found.isFile() || found.size > maxBytes) throw Error('unsafe-target')
    return new Uint8Array(readFileSync(full))
  } catch (error) {
    if (code(error) === 'ENOENT') return null
    throw error
  }
}

function entries(directory: string): Dirent[] {
  try {
    return readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    if (code(error) === 'ENOENT') return []
    throw error
  }
}

/** What is under each `node_modules`, without following a link. */
export function installedTree(
  root: string,
  folders: readonly string[]
): { packages: Map<string, string>; links: Set<string> } {
  const packages = new Map<string, string>()
  const links = new Set<string>()
  const walk = (modules: string): void => {
    for (const entry of entries(join(root, modules))) {
      if (entry.name.startsWith('.')) continue
      const location = `${modules}/${entry.name}`
      if (entry.isSymbolicLink()) links.add(location)
      else if (!entry.isDirectory()) continue
      else if (entry.name.startsWith('@') && basename(modules) === 'node_modules') walk(location)
      else {
        let version = ''
        try {
          const bytes = readProjectFile(root, `${location}/package.json`)
          const manifest = bytes && (JSON.parse(new TextDecoder().decode(bytes)) as { version?: unknown })
          if (manifest && typeof manifest.version === 'string') version = manifest.version
        } catch {
          // A package that cannot be read matches no lockfile entry.
        }
        packages.set(location, version)
        walk(`${location}/node_modules`)
      }
    }
  }
  for (const folder of folders) walk(folder ? `${folder}/node_modules` : 'node_modules')
  return { packages, links }
}

/** Signs that something but npm, or a patch, decides what is installed. */
export function installMarkers(root: string): { otherManager: boolean; patches: boolean } {
  const there = (path: string): boolean => !!lstatSync(join(root, path), { throwIfNoEntry: false })
  return {
    otherManager: [
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'yarn.lock',
      '.yarnrc.yml',
      '.pnp.cjs',
      'npm-shrinkwrap.json',
      'node_modules/.pnpm'
    ].some(there),
    patches: entries(join(root, 'patches')).some((entry) => entry.name.endsWith('.patch'))
  }
}

export interface Store {
  readonly id: string
  /** Where the manifests and the lockfile are resolved. */
  readonly work: string
  /** Every package the installation and its undo need. */
  readonly cache: string
}
const packagesOf = (record: string): string =>
  join(realpathSync.native(dirname(record)), basename(record) + '.packages')
const storeId = /^[0-9a-f-]{36}$/u

function privateFolder(path: string): void {
  try {
    mkdirSync(path, { mode: 0o700 })
  } catch (error) {
    if (code(error) !== 'EEXIST') throw error
  }
  const found = lstatSync(path)
  if (!found.isDirectory() || found.uid !== process.getuid?.() || found.mode & 0o077)
    throw Error('journal-not-private')
}

export function storeOf(record: string, id: string): Store {
  if (!storeId.test(id)) throw Error('journal-damaged')
  const folder = join(packagesOf(record), id)
  return { id, work: join(folder, 'work'), cache: join(folder, 'cache') }
}

/** A new folder for one installation. The caller checked that the record is outside the project. */
export function createStore(record: string, files: ReadonlyMap<string, Uint8Array>): Store {
  const parent = packagesOf(record)
  privateFolder(parent)
  const id = globalThis.crypto.randomUUID()
  const store = storeOf(record, id)
  for (const folder of [join(parent, id), store.work, store.cache]) privateFolder(folder)
  for (const [path, bytes] of files) {
    const full = join(store.work, path)
    if (!full.startsWith(store.work + sep)) throw Error('unsafe-target')
    mkdirSync(dirname(full), { recursive: true, mode: 0o700 })
    writeFileSync(full, bytes, { flag: 'wx', mode: 0o600 })
  }
  return store
}

export function removeStore(record: string, id: string): void {
  rmSync(dirname(storeOf(record, id).work), { recursive: true, force: true })
}

/** Removes the folders that no record needs any more. */
export function sweepStores(record: string, keep: ReadonlySet<string>): void {
  for (const entry of entries(packagesOf(record)))
    if (storeId.test(entry.name) && !keep.has(entry.name)) removeStore(record, entry.name)
}
