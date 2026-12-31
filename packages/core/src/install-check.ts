// SPDX-License-Identifier: MPL-2.0
/**
 * Whether EFT may install into a project, and what an installation would change. It reads what
 * the caller gathered and touches nothing. Every doubt is a refusal, which leaves the project to
 * a person. The rules are those of the writing design, under "Installation".
 */
export type Refusal =
  | 'other-package-manager'
  | 'no-lockfile'
  | 'lockfile-version'
  | 'lockfile-disagrees'
  | 'not-installed-as-locked'
  | 'unnamed-package'
  | 'patched-packages'
  | 'outside-registry'
  | 'local-dependency-outside'
  | 'registry-needs-credential'
  | 'registry-unreadable'
  | 'install-script'
  | 'production-changes'
  | 'unnamed-project'
  | 'too-large'

export const defaultRegistry = 'https://registry.npmjs.org/'
type Entry = Readonly<Record<string, unknown>>
/** `packages` of a lockfile, by the folder each package is in. */
export type Locked = Readonly<Record<string, Entry>>

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** The entries of a lockfile of version 3, or why it cannot be read as one. */
export function lockedPackages(lock: unknown): { packages: Locked } | { refusal: Refusal } {
  if (!object(lock)) return { refusal: 'no-lockfile' }
  if (lock['lockfileVersion'] !== 3) return { refusal: 'lockfile-version' }
  const packages = lock['packages']
  if (!object(packages) || !object(packages['']) || !Object.values(packages).every(object))
    return { refusal: 'lockfile-disagrees' }
  return { packages: packages as Locked }
}

export interface Registries {
  /** The configuration npm is given: the registry lines and `legacy-peer-deps`, nothing else. */
  readonly userConfig: string
  /** Every registry the consent names. */
  readonly registries: readonly string[]
}

function registry(value: string): string | null {
  try {
    const url = new URL(value)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null
    return url.href.endsWith('/') ? url.href : url.href + '/'
  } catch {
    return null
  }
}

/** What is carried over from the project's `.npmrc`. A credential there stops the installation. */
export function registriesFrom(npmrc: string | null): Registries | { refusal: Refusal } {
  const lines: string[] = []
  const found = new Set<string>()
  let main = defaultRegistry
  for (const line of (npmrc ?? '').split(/\r?\n/u)) {
    const text = line.trim()
    if (!text || text.startsWith('#') || text.startsWith(';')) continue
    const at = text.indexOf('=')
    const key = (at < 0 ? text : text.slice(0, at)).trim()
    const value = at < 0 ? '' : text.slice(at + 1).trim().replace(/^(["'])(.*)\1$/u, '$2')
    if (/(?:^|:)_(?:auth|authToken|password)$|(?:^|:)(?:username|certfile|keyfile)$/u.test(key))
      return { refusal: 'registry-needs-credential' }
    if (key === 'legacy-peer-deps' && /^(true|false)$/u.test(value)) lines.push(`${key}=${value}`)
    if (key !== 'registry' && !/^@[\w.-]+:registry$/u.test(key)) continue
    // A variable would be read from the environment, which npm is not given.
    const url = value.includes('${') ? null : registry(value)
    if (!url) return { refusal: 'registry-unreadable' }
    lines.push(`${key}=${url}`)
    if (key === 'registry') main = url
    else found.add(url)
  }
  return { userConfig: lines.map((line) => line + '\n').join(''), registries: [main, ...found] }
}

const sections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const
const sorted = (value: unknown): string =>
  JSON.stringify(object(value) ? Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)) : [])

/** Folders of the project that hold a manifest the lockfile knows: the root, workspaces, local packages. */
export function manifestFolders(packages: Locked): string[] | { refusal: Refusal } {
  const folders = new Set<string>([''])
  for (const [location, entry] of Object.entries(packages)) {
    const local =
      entry['link'] === true ? entry['resolved'] : location.includes('node_modules/') ? null : location
    if (local === null || local === '') continue
    if (typeof local !== 'string' || local.startsWith('/') || /(^|\/)\.\.(\/|$)|\\/u.test(local))
      return { refusal: 'local-dependency-outside' }
    folders.add(local)
  }
  return [...folders].sort()
}

export interface Installed {
  /** Version of each package found under a `node_modules`, by its folder. */
  readonly packages: ReadonlyMap<string, string>
  /** Folders under a `node_modules` that are links. */
  readonly links: ReadonlySet<string>
}
export interface ProjectState {
  readonly packages: Locked
  /** Each manifest of `manifestFolders`, parsed. */
  readonly manifests: ReadonlyMap<string, unknown>
  readonly installed: Installed
  readonly registries: readonly string[]
  /** Files of other package managers, or of patches, found at the root. */
  readonly otherManager: boolean
  readonly patches: boolean
}

const named = (url: unknown, registries: readonly string[]): boolean =>
  typeof url === 'string' && [...registries, defaultRegistry].some((base) => url.startsWith(base))
/** An address is checked wherever there is one. Only a package inside another may have none. */
const elsewhere = (entry: Entry, registries: readonly string[]): boolean =>
  entry['resolved'] === undefined ? entry['inBundle'] !== true : !named(entry['resolved'], registries)

/** Why nothing may be installed into the project as it is, or null. */
export function refuseProject(state: ProjectState): Refusal | null {
  const { packages, manifests, installed, registries } = state
  const root = manifests.get('')
  if (state.otherManager) return 'other-package-manager'
  const manager = object(root) ? root['packageManager'] : undefined
  if (typeof manager === 'string' && !manager.startsWith('npm@')) return 'other-package-manager'
  if (
    state.patches ||
    [...manifests.values()].some(
      (m) => object(m) && sections.some((s) => object(m[s]) && Object.hasOwn(m[s] as object, 'patch-package'))
    )
  )
    return 'patched-packages'
  for (const [folder, manifest] of manifests) {
    const entry = packages[folder]
    if (!object(manifest) || !entry) return 'lockfile-disagrees'
    if (sections.some((section) => sorted(manifest[section]) !== sorted(entry[section])))
      return 'lockfile-disagrees'
  }
  for (const [location, entry] of Object.entries(packages)) {
    if (!location.includes('node_modules/')) continue
    if (entry['link'] === true) {
      if (!installed.links.has(location)) return 'not-installed-as-locked'
      continue
    }
    if (elsewhere(entry, registries)) return 'outside-registry'
    const version = installed.packages.get(location)
    // An optional package for another system is not installed.
    if (version === undefined ? entry['optional'] !== true && entry['devOptional'] !== true : version !== entry['version'])
      return 'not-installed-as-locked'
  }
  for (const location of installed.packages.keys()) if (!packages[location]) return 'unnamed-package'
  for (const location of installed.links) if (packages[location]?.['link'] !== true) return 'unnamed-package'
  return null
}

export interface PackageChange {
  /** The folder under the root, as `node_modules/a`. */
  readonly location: string
  readonly name: string
  /** Null where there was none. */
  readonly from: string | null
  /** Null where there will be none. */
  readonly to: string | null
}

const nameOf = (location: string): string =>
  location.slice(location.lastIndexOf('node_modules/') + 'node_modules/'.length)
const version = (entry: Entry | undefined): string | null =>
  typeof entry?.['version'] === 'string' ? entry['version'] : null

/** What differs between two lockfiles, by folder. */
export function packageChanges(before: Locked, after: Locked): PackageChange[] {
  const locations = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
  return locations.flatMap((location) => {
    if (!location.includes('node_modules/')) return []
    const from = version(before[location])
    const to = version(after[location])
    return from === to ? [] : [{ location, name: nameOf(location), from, to }]
  })
}

/** Name and version of everything used outside development, wherever it is put. */
const production = (packages: Locked): string =>
  JSON.stringify(
    [
      ...new Set(
        Object.entries(packages).flatMap(([location, entry]) =>
          location.includes('node_modules/') && entry['dev'] !== true && entry['link'] !== true
            ? [`${nameOf(location)}@${version(entry)}`]
            : []
        )
      )
    ].sort()
  )

/** Why the resolved installation may not be offered, or null. */
export function refuseChanges(before: Locked, after: Locked, registries: readonly string[]): Refusal | null {
  if (production(before) !== production(after)) return 'production-changes'
  for (const { location, to } of packageChanges(before, after)) {
    if (to === null) continue
    const entry = after[location]!
    if (entry['hasInstallScript'] === true) return 'install-script'
    if (entry['link'] !== true && elsewhere(entry, registries)) return 'outside-registry'
  }
  // Nothing may come to point elsewhere without its version changing.
  for (const [location, entry] of Object.entries(after)) {
    const old = before[location]
    if (old && version(old) === version(entry) && old['integrity'] !== entry['integrity'])
      return 'outside-registry'
  }
  return null
}
