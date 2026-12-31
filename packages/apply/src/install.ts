// SPDX-License-Identifier: MPL-2.0
/**
 * Adds one development package to a project, and takes it out again. It resolves apart, writes the
 * manifest and lockfile through the writer and installs without a network. npm itself is run by the
 * caller, isolated: this module starts nothing. The rules are those of the writing design.
 */
import {
  lockedPackages,
  manifestFolders,
  packageChanges,
  refuseChanges,
  refuseProject,
  registriesFrom,
  type Effect,
  type Locked,
  type PackageChange,
  type Refusal,
  type Restoration,
  type RestoreDesk
} from '@eft/core'
import {
  createStore,
  hasStore,
  installedTree,
  installMarkers,
  readProjectFile,
  removeStore,
  storeOf,
  type Store
} from '@eft/infrastructure/install'
import { openJournal, type Journal, type OperationState, type Stored } from '@eft/infrastructure/journal'
import { checkFilesystem, openTarget, rootIdentity, type Step, type Target } from '@eft/infrastructure/writer'
import { checkRecord } from './record.js'
import { digest, halfWritten, leftBy, loaded, settleRestorations } from './states.js'

export interface NpmCall {
  readonly directory: string
  readonly cache: string
  readonly userConfig: string
  readonly command: readonly string[]
  readonly network: boolean
}
export type NpmAnswer =
  | { readonly state: 'passed' | 'failed'; readonly output: string }
  | { readonly state: 'unavailable'; readonly reason: string; readonly output: string }
/** Runs a known npm in its sandbox. */
export type Npm = (call: NpmCall) => Promise<NpmAnswer>

const lockfile = 'package-lock.json'
/** A little under what the record keeps of originals. */
const maxRecorded = 8_000_000
const join = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name)
const decode = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(bytes))
const same = (a: Uint8Array | null, b: Uint8Array): boolean =>
  !!a && a.length === b.length && a.every((v, i) => v === b[i])

export interface Installable {
  readonly userConfig: string
  readonly registries: readonly string[]
  readonly lock: Uint8Array
  readonly packages: Locked
  /** The bytes of each manifest, by the path of the file. */
  readonly manifests: ReadonlyMap<string, Uint8Array>
}

/** Whether EFT may install into the project as it is now. It reads only. */
export function inspectInstall(root: string): Installable | { readonly refusal: Refusal } {
  try {
    if (installMarkers(root).otherManager) return { refusal: 'other-package-manager' }
    const lock = readProjectFile(root, lockfile)
    if (!lock) return { refusal: 'no-lockfile' }
    const read = lockedPackages(decode(lock))
    if ('refusal' in read) return read
    const folders = manifestFolders(read.packages)
    if ('refusal' in folders) return folders
    const manifests = new Map<string, Uint8Array>()
    const parsed = new Map<string, unknown>()
    for (const folder of folders) {
      const bytes = readProjectFile(root, join(folder, 'package.json'))
      if (!bytes) return { refusal: 'lockfile-disagrees' }
      manifests.set(join(folder, 'package.json'), bytes)
      parsed.set(folder, decode(bytes))
    }
    let npmrc: Uint8Array | null
    try {
      npmrc = readProjectFile(root, '.npmrc')
    } catch {
      return { refusal: 'registry-unreadable' }
    }
    const root_ = parsed.get('')
    // npm would name the lockfile after whatever folder it runs in.
    if (!(root_ as { name?: unknown } | undefined)?.name) return { refusal: 'unnamed-project' }
    // Found out now, not when the record cannot hold the files.
    const largest = Math.max(...[...manifests.values()].map((bytes) => bytes.length))
    if (lock.length + largest > maxRecorded) return { refusal: 'too-large' }
    const registries = registriesFrom(npmrc && new TextDecoder().decode(npmrc))
    if ('refusal' in registries) return registries
    const refusal = refuseProject({
      packages: read.packages,
      manifests: parsed,
      installed: installedTree(root, folders),
      registries: registries.registries,
      ...installMarkers(root)
    })
    return refusal
      ? { refusal }
      : { ...registries, lock, packages: read.packages, manifests }
  } catch (error) {
    if (error instanceof SyntaxError) return { refusal: 'lockfile-disagrees' }
    throw error
  }
}

interface Change {
  readonly path: string
  readonly before: Uint8Array
  readonly after: Uint8Array
}
/** What installing would do, from a resolution made apart. Nothing of it is in the project yet. */
export interface Resolution {
  readonly name: string
  readonly version: string
  readonly manifest: Change
  readonly lock: Change
  readonly changes: readonly PackageChange[]
  readonly registries: readonly string[]
  readonly userConfig: string
  readonly store: string
}
export type Prepared =
  | { readonly resolution: Resolution }
  | { readonly refusal: Refusal | 'unexpected-change' }
  | { readonly failed: NpmAnswer }

/** Resolutions made here and not yet used. One cannot be made up, or installed twice. */
const made = new WeakSet<Resolution>()

type Dependency = Extract<Effect, { kind: 'add-dependency' }>
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => [k, sorted(v)])
        )
      : value
/** The manifest says what it said, and the one development package more. */
function onlyAdds(before: Uint8Array, after: Uint8Array, name: string, version: string): boolean {
  const old = decode(before) as { devDependencies?: Record<string, string> }
  const expected = { ...old, devDependencies: { ...old.devDependencies, [name]: version } }
  return JSON.stringify(sorted(decode(after))) === JSON.stringify(sorted(expected))
}

/**
 * Resolves the installation on a copy of the manifests and lockfile. It needs the network, so it
 * is only called after the person agreed to contact the registries.
 */
export async function prepareInstall(
  { root, record, dependency }: { root: string; record: string; dependency: Dependency },
  npm: Npm
): Promise<Prepared> {
  checkFilesystem(root)
  checkRecord(root, record)
  const project = inspectInstall(root)
  if ('refusal' in project) return project
  const { path, name, version } = dependency
  const manifest = project.manifests.get(path)
  if (!manifest) return { refusal: 'lockfile-disagrees' }
  // Made before the record folder, when that does not exist yet.
  openJournal(record, root)
  const store = createStore(record, new Map([...project.manifests, [lockfile, project.lock]]))
  let kept = false
  try {
    const run = (command: readonly string[]): Promise<NpmAnswer> =>
      npm({
        directory: store.work,
        cache: store.cache,
        userConfig: project.userConfig,
        command,
        network: true
      })
    // First what is locked now, so that the cache holds every version that undo would need.
    const earlier = await run(['install'])
    if (earlier.state !== 'passed') return { failed: earlier }
    for (const [file, bytes] of project.manifests)
      if (!same(readProjectFile(store.work, file), bytes)) return { refusal: 'unexpected-change' }
    // One that npm would write again could not be put back and installed from as it was.
    if (!same(readProjectFile(store.work, lockfile), project.lock)) return { refusal: 'lockfile-disagrees' }
    const folder = path === 'package.json' ? '' : path.slice(0, -'/package.json'.length)
    const added = await run([
      'install',
      '--save-dev',
      '--save-exact',
      `${name}@${version}`,
      ...(folder ? [`--workspace=${folder}`] : [])
    ])
    if (added.state !== 'passed') return { failed: added }
    for (const [file, bytes] of project.manifests)
      if (file !== path && !same(readProjectFile(store.work, file), bytes))
        return { refusal: 'unexpected-change' }
    const after = readProjectFile(store.work, path)
    const lock = readProjectFile(store.work, lockfile)
    if (!after || !lock || !onlyAdds(manifest, after, name, version)) return { refusal: 'unexpected-change' }
    const resolved = lockedPackages(decode(lock))
    if ('refusal' in resolved) return resolved
    const refusal = refuseChanges(project.packages, resolved.packages, project.registries)
    if (refusal) return { refusal }
    const resolution: Resolution = Object.freeze({
      name,
      version,
      manifest: { path, before: manifest, after },
      lock: { path: lockfile, before: project.lock, after: lock },
      changes: packageChanges(project.packages, resolved.packages),
      registries: project.registries,
      userConfig: project.userConfig,
      store: store.id
    })
    made.add(resolution)
    kept = true
    return { resolution }
  } finally {
    if (!kept) removeStore(record, store.id)
  }
}

/**
 * That the files a unit writes after installing can be written: found out before anything is
 * installed. It changes nothing but the lock it takes and gives back.
 */
export function checkWritable(root: string, files: readonly { path: string; exists: boolean }[]): void {
  checkFilesystem(root)
  const anchor = rootIdentity(root)
  for (const { path, exists } of files) {
    const target = openTarget(root, path, anchor)
    try {
      if (exists) target.read()
      else if (target.has(path.slice(path.lastIndexOf('/') + 1))) throw Error('destination-exists')
    } finally {
      target.close(false)
    }
  }
}

/** A resolution the person did not accept. */
export function discardInstall(record: string, resolution: Resolution): void {
  if (made.delete(resolution)) removeStore(record, resolution.store)
}

export interface Installed {
  readonly attempt: string
  /** 'failed' changed nothing. 'indeterminate' may have, and undo puts it back. */
  readonly state: 'installed' | 'failed' | 'indeterminate'
  readonly reason: string | null
  /** What npm printed, when it did not finish. */
  readonly output: string
  readonly recorded: boolean
}
export interface InstallServices {
  readonly npm: Npm
  /** Lets a test stop the work between two steps. */
  readonly at?: (step: Step | 'installing' | 'installed', path: string) => void
}

/** Writes a file the writer holds, when it does not already hold the content. */
function write(
  target: Target,
  wanted: Uint8Array,
  path: string,
  at: InstallServices['at']
): string | null {
  const found = target.read()
  if (same(found, wanted)) return null
  const outcome = target.replace(found, wanted, (step) => at?.(step, path))
  return outcome === 'replaced' && target.inPlace() ? null : outcome
}

/** npm installs what the manifest and lockfile say, and both have to say what was agreed afterwards. */
async function offline(
  root: string,
  store: Store,
  userConfig: string,
  files: readonly { path: string; content: Uint8Array }[],
  npm: Npm
): Promise<{ reason: string | null; output: string }> {
  const run = await npm({
    directory: root,
    cache: store.cache,
    userConfig,
    command: ['install'],
    network: false
  })
  if (run.state !== 'passed')
    return { reason: run.state === 'unavailable' ? run.reason : 'npm-failed', output: run.output }
  if (!files.every(({ path, content }) => same(readProjectFile(root, path), content)))
    return { reason: 'altered-by-installation', output: run.output }
  const now = inspectInstall(root)
  // The lockfile grew by what was added: its size was settled before, and says nothing here.
  return { reason: 'refusal' in now && now.refusal !== 'too-large' ? now.refusal : null, output: run.output }
}

/**
 * Installs what was resolved and shown. It refuses by throwing as long as nothing has been
 * changed. The files are recorded as prepared until the packages are in place, so that a stop
 * in between leaves an attempt that undo settles.
 */
export async function installResolved(
  request: { root: string; record: string; resolution: Resolution },
  services: InstallServices
): Promise<Installed> {
  if (!made.delete(request.resolution)) throw Error('consent-unknown-or-spent')
  let begun = false
  try {
    return await installing(request, services, () => (begun = true))
  } catch (error) {
    // Refused before the record names them: nothing will ever need these packages.
    if (!begun) removeStore(request.record, request.resolution.store)
    throw error
  }
}

async function installing(
  { root, record, resolution }: { root: string; record: string; resolution: Resolution },
  services: InstallServices,
  begin: () => void
): Promise<Installed> {
  const { manifest, lock, userConfig } = resolution
  checkFilesystem(root)
  const anchor = rootIdentity(root)
  checkRecord(root, record)
  const store = storeOf(record, resolution.store)
  if (!hasStore(store)) throw Error('stale-or-altered-plan')
  const journal = openJournal(record, root)
  if (journal.unresolved().length) throw Error('unresolved-attempt')
  const project = inspectInstall(root)
  if ('refusal' in project) throw Error(project.refusal)
  const targets: Target[] = []
  try {
    for (const { path, before } of [manifest, lock]) {
      const target = openTarget(root, path, anchor)
      targets.push(target)
      if (!same(target.read(), before)) throw Error('stale-or-altered-plan')
    }
    const changes = await Promise.all(
      [manifest, lock].map(async ({ path, before, after }, index) => ({
        id: ['manifest', 'lockfile'][index]!,
        path,
        original: before,
        beforeDigest: await digest(before),
        intended: after,
        afterDigest: await digest(after)
      }))
    )
    const attempt = await journal.begin('install:' + store.id, changes)
    begin()
    let recorded = true
    const mark = (state: OperationState): void => {
      for (const { id } of changes)
        try {
          attempt.mark(id, state)
        } catch {
          recorded = false
        }
    }
    const answer = (state: Installed['state'], reason: string | null, output = ''): Installed => ({
      attempt: attempt.id,
      state,
      reason,
      output,
      recorded
    })
    mark('prepared')
    if (!recorded) return answer('failed', 'record-failed')
    let written = 0
    try {
      for (const [index, { path, after }] of [manifest, lock].entries()) {
        const problem = write(targets[index]!, after, path, services.at)
        if (problem) {
          if (!written && problem === 'changed') {
            mark('failed')
            return answer('failed', problem)
          }
          mark('indeterminate')
          return answer('indeterminate', problem)
        }
        written++
      }
      services.at?.('installing', manifest.path)
      const { reason, output } = await offline(
        root,
        store,
        userConfig,
        [manifest, lock].map(({ path, after }) => ({ path, content: after })),
        services.npm
      )
      services.at?.('installed', manifest.path)
      mark(reason ? 'indeterminate' : 'completed')
      return answer(reason ? 'indeterminate' : 'installed', reason, reason ? output : '')
    } catch (error) {
      mark('indeterminate')
      return answer('indeterminate', (error as NodeJS.ErrnoException).code ?? (error as Error).message)
    }
  } finally {
    for (const target of targets) target.close(false)
  }
}

export interface InstallSubject {
  readonly root: string
  readonly journal: string
  readonly attempt: string
}
export interface Uninstalled {
  readonly path: string
  readonly state: 'restored' | 'failed' | 'indeterminate'
  readonly reason: string | null
  readonly output: string
  readonly recorded: boolean
}

interface Looked {
  readonly journal: Journal
  readonly stored: Stored
  readonly store: Store
}
function look({ root, journal: directory, attempt }: InstallSubject): Looked {
  checkFilesystem(root)
  checkRecord(root, directory)
  const journal = openJournal(directory, root)
  const stored = journal.open(attempt)
  if (stored.installation === null || stored.operations.length !== 2) throw Error('nothing-to-restore')
  if (!stored.operations.some((o) => ['pending', 'prepared', 'completed', 'indeterminate'].includes(o.state)))
    throw Error('nothing-to-restore')
  return { journal, stored, store: storeOf(directory, stored.installation) }
}

/** Whether a configuration still loads rules that need one of the packages that would go. */
function needed(root: string, folders: readonly string[]): boolean {
  return folders.some((folder) =>
    ['eslint.eft.mjs', 'eslint.eft.cjs'].some((name) => {
      const path = join(folder, name)
      return !!readProjectFile(root, path) && loaded(root, path)
    })
  )
}

/** Each file, with what it holds now and what it is put back to. It throws when a person changed one. */
async function judge(
  { journal, stored }: Looked,
  targets: readonly Target[],
  attempt: string
): Promise<{ id: string; path: string; original: Uint8Array; found: Uint8Array }[]> {
  const files = []
  for (const [index, operation] of stored.operations.entries()) {
    const original = await stored.original(operation.id)
    const found = targets[index]!.read()
    const current = await digest(found)
    if (current !== operation.beforeDigest && current !== operation.afterDigest) {
      const intended = await stored.intended(operation.id)
      // Left by the installation, or by an earlier undo of it, stopped while writing.
      let ours = !!intended && halfWritten(found, original, intended)
      for (const id of ours ? [] : journal.attempts()) {
        let other: Stored
        try {
          other = journal.open(id)
        } catch {
          continue
        }
        if (other.restorationOf === attempt && (await leftBy(other, operation.path, original, found))) {
          ours = true
          break
        }
      }
      if (!ours) throw Error('altered-since')
    }
    files.push({ id: operation.id, path: operation.path, original, found })
  }
  return files
}

/**
 * The offline install removes what the lockfile does not name. A package that neither lockfile of
 * this installation names is the person's, put there since, and nothing is undone over it.
 */
async function nothingOfTheirs(root: string, { stored }: Looked): Promise<void> {
  const lock = stored.operations.find((o) => o.path === lockfile)
  if (!lock) throw Error('journal-damaged')
  const named: Locked[] = []
  for (const bytes of [await stored.original(lock.id), await stored.intended(lock.id)]) {
    const read = bytes && lockedPackages(decode(bytes))
    if (!read || 'refusal' in read) throw Error('journal-damaged')
    named.push(read.packages)
  }
  const folders = manifestFolders(named[0]!)
  if ('refusal' in folders) throw Error(folders.refusal)
  const { packages, links } = installedTree(root, folders)
  const unnamed =
    [...packages.keys()].some((at) => !named.some((lock) => lock[at])) ||
    [...links].some((at) => !named.some((lock) => lock[at]?.['link'] === true))
  if (unnamed) throw Error('unnamed-package')
}

/** Holds the two files of an installation while `work` runs. */
async function holding<T>(
  subject: InstallSubject,
  work: (looked: Looked, targets: readonly Target[]) => Promise<T>
): Promise<T> {
  const anchor = rootIdentity(subject.root)
  const targets: Target[] = []
  try {
    for (const { path } of look(subject).stored.operations)
      targets.push(openTarget(subject.root, path, anchor))
    // Read again now that the files are locked.
    return await work(look(subject), targets)
  } finally {
    for (const target of targets) target.close(false)
  }
}

const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/** What undoing an installation would meet, for a person to consent to. It changes nothing. */
export async function inspectUninstall(subject: InstallSubject): Promise<{ path: string }> {
  return holding(subject, async (looked, targets) => {
    const files = await judge(looked, targets, subject.attempt)
    if (needed(subject.root, ['', ...files.map(({ path }) => folderOf(path))])) throw Error('still-loaded')
    await nothingOfTheirs(subject.root, looked)
    return { path: files[0]!.path }
  })
}

/**
 * Puts the manifest and lockfile back and installs what they say, without a network, from the
 * cache kept with the installation. A stop part way leaves an attempt that the same call settles.
 */
export async function uninstall(
  subject: InstallSubject,
  consent: Restoration,
  services: InstallServices & { readonly desk: RestoreDesk }
): Promise<Uninstalled> {
  const granted = services.desk.redeem(consent)
  if (granted.attempt !== subject.attempt || granted.found !== 'installed')
    throw Error('consent-for-another-restoration')
  return holding(subject, async (looked, targets) => {
    const { journal, stored, store } = looked
    const files = await judge(looked, targets, subject.attempt)
    await nothingOfTheirs(subject.root, looked)
    const path = files[0]!.path
    if (needed(subject.root, ['', ...files.map((file) => folderOf(file.path))])) throw Error('still-loaded')
    const registries = registriesFrom(
      new TextDecoder().decode(readProjectFile(subject.root, '.npmrc') ?? new Uint8Array())
    )
    if ('refusal' in registries) throw Error(registries.refusal)
    const attempt = await journal.begin(
      'restore:' + subject.attempt,
      await Promise.all(
        files.map(async ({ id, path: file, original, found }) => ({
          id,
          path: file,
          original: found,
          beforeDigest: await digest(found),
          afterDigest: await digest(original)
        }))
      )
    )
    let recorded = true
    const mark = (in_: Stored['mark'], state: OperationState): void => {
      for (const { id } of files)
        try {
          in_(id, state)
        } catch {
          recorded = false
        }
    }
    const answer = (state: Uninstalled['state'], reason: string | null, output = ''): Uninstalled => ({
      path,
      state,
      reason,
      output,
      recorded
    })
    mark(attempt.mark, 'prepared')
    try {
      for (const [index, { path: file, original }] of files.entries()) {
        const problem = write(targets[index]!, original, file, services.at)
        if (problem) {
          mark(attempt.mark, 'indeterminate')
          return answer('indeterminate', problem)
        }
      }
      services.at?.('installing', path)
      const { reason, output } = await offline(
        subject.root,
        store,
        registries.userConfig,
        files.map(({ path: file, original }) => ({ path: file, content: original })),
        services.npm
      )
      if (reason) {
        mark(attempt.mark, 'indeterminate')
        return answer('indeterminate', reason, output)
      }
      mark(attempt.mark, 'completed')
      mark(stored.mark, 'restored')
      for (const file of files)
        recorded = settleRestorations(journal, subject.attempt, file.path) && recorded
      return answer('restored', null)
    } catch (error) {
      mark(attempt.mark, 'indeterminate')
      return answer('indeterminate', (error as NodeJS.ErrnoException).code ?? (error as Error).message)
    }
  })
}
