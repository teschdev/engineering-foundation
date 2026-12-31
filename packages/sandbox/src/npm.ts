// SPDX-License-Identifier: MPL-2.0
/**
 * Runs an npm that EFT knows, inside bubblewrap, for the two halves of an installation: resolving on
 * a copy of the manifests with a network, and installing into the project without one. No script of
 * any package runs, nothing is fetched from Git, and npm reads no configuration of the person or of
 * the project. The rules are those of the writing design, under "Installation".
 */
import { existsSync, lstatSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { discard } from './copy.js'
import { keyringFilter } from './filter.js'
import { askWhy, sandboxProgram, start, type Bounds, type Stop, type Unavailable } from './process.js'
import { systemArguments } from './system.js'

/** Where the npm of this Node is. Never found through `PATH`: a project can put its own program there. */
export const npmDirectories = (node = process.execPath): string[] => [
  join(dirname(node), '..', 'lib', 'node_modules', 'npm'),
  '/usr/lib/node_modules/npm',
  '/usr/share/nodejs/npm'
]

export interface Npm {
  readonly directory: string
  readonly version: string
}

/** Releases whose flags were checked. Before 11.10, npm has no way to refuse a dependency from Git. */
export function knownNpm(version: string): boolean {
  const [major, minor] = version.split('.').map(Number)
  return (major === 11 && minor! >= 10) || major === 12
}

/** The first npm found beside this Node, whether or not its release is one EFT knows. */
export function findNpm(directories = npmDirectories()): Npm | null {
  for (const directory of directories) {
    try {
      const { version } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
        version?: unknown
      }
      if (typeof version === 'string' && existsSync(join(directory, 'bin', 'npm-cli.js')))
        return { directory, version }
    } catch {
      // Not there, or not an npm.
    }
  }
  return null
}

/** Given on every run, so that no setting of anyone changes what an installation does. */
export const npmFlags = [
  '--ignore-scripts',
  '--allow-git=none',
  '--allow-remote=none',
  '--include=dev',
  '--package-lock=true',
  '--global=false',
  '--dry-run=false',
  '--audit=false',
  '--fund=false',
  '--update-notifier=false'
] as const

export type NpmRun =
  | { readonly state: 'passed' | 'failed'; readonly output: string }
  | {
      readonly state: 'unavailable'
      readonly reason: Unavailable | 'npm-unknown' | 'npmrc-is-a-link'
      readonly output: string
    }

export interface NpmRequest {
  /** Bound writable at `/work`: the copy that is resolved, or the project that is installed into. */
  readonly directory: string
  /** Packages are downloaded to it while resolving, and installed from it. */
  readonly cache: string
  /** The person's registry lines, and nothing else. */
  readonly userConfig: string
  /** What to do, as `['install']`. */
  readonly command: readonly string[]
  /** Without it npm is offline and the sandbox has no network. */
  readonly network: boolean
}

const unavailable = (
  reason: Extract<NpmRun, { state: 'unavailable' }>['reason'],
  output = ''
): NpmRun => ({ state: 'unavailable', reason, output })

/** The files a name lookup needs. Certificates are the ones Node carries. */
const resolving = ['/etc/resolv.conf', '/etc/hosts', '/etc/nsswitch.conf']

/** Everything the sandbox of an npm run is made of. */
export function npmArguments(
  request: Pick<NpmRequest, 'directory' | 'cache' | 'network'>,
  files: { readonly user: string; readonly global: string; readonly empty: string },
  npm: Npm,
  node = process.execPath,
  exists: (path: string) => boolean = existsSync
): string[] {
  const builtin = join(npm.directory, 'npmrc')
  return [
    ...systemArguments(request.network, exists),
    ...(request.network
      ? resolving.flatMap((path) => (exists(path) ? ['--ro-bind', path, path] : []))
      : []),
    ...['--ro-bind', node, '/opt/node/bin/node', '--ro-bind', npm.directory, '/opt/npm'],
    ...(exists(builtin) ? ['--ro-bind', files.empty, '/opt/npm/npmrc'] : []),
    ...['--dir', '/tmp/config', '--ro-bind', files.user, '/tmp/config/user'],
    ...['--ro-bind', files.global, '/tmp/config/global'],
    ...['--bind', request.cache, '/cache', '--bind', request.directory, '/work', '--chdir', '/work'],
    // A repository is not npm's to write, wherever its configuration would lead another program.
    ...(exists(join(request.directory, '.git'))
      ? ['--ro-bind', join(request.directory, '.git'), '/work/.git']
      : []),
    // npm always reads the project's own file. Where there is none, nothing is mounted: the mount point
    // would be left behind in the project.
    ...(exists(join(request.directory, '.npmrc')) ? ['--ro-bind', files.empty, '/work/.npmrc'] : []),
    ...['--seccomp', '3', '/opt/node/bin/node', '/opt/npm/bin/npm-cli.js'],
    ...['--userconfig=/tmp/config/user', '--globalconfig=/tmp/config/global', '--cache=/cache'],
    ...npmFlags,
    ...(request.network ? [] : ['--offline'])
  ]
}

const projectConfig = (directory: string): 'link' | 'file' | 'none' => {
  const found = lstatSync(join(directory, '.npmrc'), { throwIfNoEntry: false })
  return !found ? 'none' : found.isFile() ? 'file' : 'link'
}

export async function runNpm(
  request: NpmRequest,
  { npm = findNpm(), timeoutMs = 600_000 }: { npm?: Npm | null; timeoutMs?: number } = {}
): Promise<NpmRun> {
  const found = sandboxProgram()
  if ('reason' in found) return unavailable(found.reason)
  if (!npm || !knownNpm(npm.version)) return unavailable('npm-unknown', npm?.version ?? '')
  const stop: Stop = {}
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
  const interrupted = (signal: NodeJS.Signals): void => {
    stop.signal = signal
    stop.end?.()
  }
  for (const signal of signals) process.on(signal, interrupted)
  const scratch = mkdtempSync(join(tmpdir(), 'eft-npm-'))
  try {
    const filter = join(scratch, 'filter')
    writeFileSync(filter, keyringFilter(process.arch as 'x64' | 'arm64'))
    const files = { user: join(scratch, 'user'), global: join(scratch, 'global'), empty: join(scratch, 'empty') }
    writeFileSync(files.user, request.userConfig)
    writeFileSync(files.global, '')
    writeFileSync(files.empty, '')
    // Looked at just before npm starts: a link there would lead its reading elsewhere.
    if (projectConfig(request.directory) === 'link') return unavailable('npmrc-is-a-link')
    const sandbox = npmArguments(request, files, npm)
    const bounded: Bounds = { timeoutMs, outputBytes: 64 * 1024 }
    const run = (command: readonly string[], limit: Bounds): ReturnType<typeof start> =>
      start(found.bwrap, [...sandbox, ...command], filter, limit, null, stop)
    // Nothing of the project is used here, so that a failure is the sandbox's and not npm's.
    const probe = await run(['--version'], { ...bounded, timeoutMs: 30_000 }).catch(() => null)
    if (stop.signal) return unavailable('interrupted')
    if (probe?.code !== 0) return unavailable(askWhy(found.bwrap, probe?.output ?? ''), probe?.output)
    const ended = await run(request.command, bounded)
    if (stop.signal) return unavailable('interrupted')
    if (ended.timedOut) return unavailable('timed-out', ended.output)
    if (ended.code === null || ended.code > 128) return unavailable('build-killed', ended.output)
    return { state: ended.code === 0 ? 'passed' : 'failed', output: ended.output }
  } finally {
    await discard(scratch).catch(() => undefined)
    for (const signal of signals) process.removeListener(signal, interrupted)
  }
}
