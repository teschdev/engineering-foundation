// SPDX-License-Identifier: MPL-2.0
/**
 * Runs code of a project inside bubblewrap, on a copy that is thrown away. It is the only module
 * that starts a process, and no passive command imports it. There is no way to run without the
 * sandbox. The rules are those of the security model, under "Compilation check".
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyProject, discard, replaceInCopy } from './copy.js'
import { hasFilter, keyringFilter } from './filter.js'
import { availableCap, buildCap, capped, type Cap } from './limits.js'

export { copyProject, keyringFilter, replaceInCopy }
export { availableCap, buildCap, capped, type Cap }
export { install, installCommand } from './install.js'

/** Never found through `PATH`: a project can put its own program there. */
export const bubblewrapPaths = ['/usr/bin/bwrap', '/bin/bwrap'] as const

export type Unavailable =
  | 'unsupported-platform'
  | 'unsupported-architecture'
  | 'runs-as-root'
  | 'bubblewrap-missing'
  | 'sandbox-cannot-start'
  | 'bubblewrap-too-old'
  | 'user-namespaces-restricted'
  | 'special-file'
  | 'link-outside-project'
  | 'project-too-large'
  | 'timed-out'
  | 'interrupted'
  | 'build-killed'

export type Run = (
  | { readonly state: 'passed' | 'failed'; readonly output: string }
  /** Nothing is known about the build. */
  | { readonly state: 'unavailable'; readonly reason: Unavailable; readonly output: string }
) & {
  /** A folder with a copy of the project that could not be deleted and needs a person. */
  readonly leftover?: string
  /** The signal that interrupted the run. The caller ends the process with it. */
  readonly signal?: NodeJS.Signals
}

export interface Machine {
  readonly platform: string
  readonly arch: string
  readonly uid: number
  exists(path: string): boolean
}
const here = (): Machine => ({
  platform: process.platform,
  arch: process.arch,
  uid: process.getuid?.() ?? -1,
  exists: existsSync
})

/** Why nothing can be run on this machine, or the program that would run it. */
export function sandboxProgram(machine: Machine = here()): { bwrap: string } | { reason: Unavailable } {
  if (machine.platform !== 'linux') return { reason: 'unsupported-platform' }
  if (!hasFilter(machine.arch)) return { reason: 'unsupported-architecture' }
  // As root the read-only directories are not a protection worth relying on.
  if (machine.uid <= 0) return { reason: 'runs-as-root' }
  const bwrap = bubblewrapPaths.find((path) => machine.exists(path))
  return bwrap ? { bwrap } : { reason: 'bubblewrap-missing' }
}

/**
 * Why a sandbox that did not start did not, as far as it can be told: `version` is what
 * `bwrap --version` printed, `restricted` what the AppArmor setting for user namespaces holds, and
 * `said` what bubblewrap printed. The setting stays on where a profile lets bubblewrap through, so the
 * restriction is blamed only when a permission was refused.
 */
export function whyNot(version: string, restricted: string, said: string): Unavailable {
  const found = /^bubblewrap (\d{1,4})\.(\d{1,4})/u.exec(version)
  if (found && Number(found[1]) === 0 && Number(found[2]) < 8) return 'bubblewrap-too-old'
  if (restricted.trim() === '1' && /^bwrap: .*(?:not permitted|Permission denied)/mu.test(said))
    return 'user-namespaces-restricted'
  return 'sandbox-cannot-start'
}

function askWhy(bwrap: string, said: string): Unavailable {
  const version = spawnSync(bwrap, ['--version'], { env: {}, encoding: 'utf8', timeout: 10_000 })
  let restricted = ''
  try {
    restricted = readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8')
  } catch {
    // A kernel without the setting.
  }
  return whyNot(version.stdout ?? '', restricted, said)
}

/** Everything the sandbox is made of. `copy` is the only thing of the person's that is in it. */
export function sandboxArguments(copy: string, node: string, exists = existsSync): string[] {
  const system = ['/bin', '/sbin', '/lib', '/lib32', '/lib64'].flatMap((path) => {
    if (!existsSync(path)) return []
    return lstatSync(path).isSymbolicLink()
      ? ['--symlink', readlinkSync(path), path]
      : ['--ro-bind', path, path]
  })
  // Settings of a Node installed under /usr can hold registry tokens.
  const settings = [
    '/usr/etc/npmrc',
    '/usr/local/etc/npmrc',
    '/usr/lib/node_modules/npm/npmrc',
    '/usr/local/lib/node_modules/npm/npmrc',
    '/usr/share/nodejs/npm/npmrc'
  ]
  const hidden = [...settings, '/proc/keys'].flatMap((path) =>
    exists(path) ? ['--ro-bind', '/dev/null', path] : []
  )
  return [
    ...['--unshare-all', '--unshare-user', '--disable-userns', '--cap-drop', 'ALL'],
    ...['--die-with-parent', '--new-session'],
    ...['--clearenv', '--setenv', 'PATH', '/opt/node/bin:/usr/bin:/bin', '--setenv', 'HOME', '/tmp/home'],
    ...['--setenv', 'CI', '1', '--setenv', 'NG_CLI_ANALYTICS', 'false'],
    ...['--ro-bind', '/usr', '/usr', ...system],
    ...['--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/tmp/home'],
    ...hidden,
    ...['--ro-bind', node, '/opt/node/bin/node', '--bind', copy, '/work', '--chdir', '/work'],
    ...['--seccomp', '3', '/opt/node/bin/node']
  ]
}

interface Ended {
  readonly code: number | null
  readonly timedOut: boolean
  readonly output: string
}

function start(
  bwrap: string,
  args: readonly string[],
  filter: string,
  limits: Bounds,
  cap: Cap | null,
  stop: Stop
): Promise<Ended> {
  const program = openSync(filter, 'r')
  const nothing = openSync('/dev/null', 'r+')
  return new Promise<Ended>((resolve, reject) => {
    // An empty environment for bubblewrap itself: the first process inside is bubblewrap, and what
    // it was started with can be read there.
    const started = capped(cap, bwrap, args)
    const child = spawn(started.program, [...started.args], {
      env: started.env,
      stdio: descriptors(program, nothing)
    })
    stop.end = (): void => void child.kill('SIGKILL')
    let kept = Buffer.alloc(0)
    const keep = (chunk: Buffer): void => {
      kept = Buffer.concat([kept, chunk]).subarray(-limits.outputBytes)
    }
    child.stdout!.on('data', keep)
    child.stderr!.on('data', keep)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, limits.timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, timedOut, output: printable(kept.toString('utf8')) })
    })
  }).finally(() => {
    closeSync(program)
    closeSync(nothing)
  })
}

/**
 * What the sandbox is started with. A shell or an editor can leave files open that this process
 * inherited and would pass on, so every other open number is pointed at nothing.
 */
function descriptors(program: number, nothing: number): ('ignore' | 'pipe' | number)[] {
  const stdio: ('ignore' | 'pipe' | number)[] = ['ignore', 'pipe', 'pipe', program]
  for (const name of readdirSync('/proc/self/fd')) {
    const open = Number(name)
    if (open <= 3) continue
    while (stdio.length < open) stdio.push('ignore')
    stdio[open] = nothing
  }
  return stdio
}

/** What a build prints is its own to choose, so none of it may drive the terminal. */
const printable = (text: string): string => text.replace(/(?![\n\t])[\p{Cc}\p{Cf}]/gu, '?')

export interface Limits {
  readonly timeoutMs?: number
  /** Only the end of what is printed is kept. */
  readonly outputBytes?: number
  /** Files of the copy that hold something else than in the project. */
  readonly replace?: readonly { readonly path: string; readonly content: Uint8Array }[]
  /** Memory and processes of the build, as `availableCap` found the machine to apply them. */
  readonly cap?: Cap | null
}
type Bounds = Required<Omit<Limits, 'replace' | 'cap'>>
/** How a signal reaches the build that is running. */
interface Stop {
  signal?: NodeJS.Signals
  end?: () => void
}

const unavailable = (reason: Unavailable, output = ''): Run => ({ state: 'unavailable', reason, output })

/**
 * Runs `node <args>` in a new copy of the project. A link or special file that could not be copied
 * safely, or a sandbox that does not start, means that nothing of the project is run.
 */
export async function runIsolated(
  project: string,
  args: readonly string[],
  limits: Limits = {}
): Promise<Run> {
  const found = sandboxProgram()
  if ('reason' in found) return unavailable(found.reason)
  const { replace = [], cap = null, ...given } = limits
  const bounded = { timeoutMs: 600_000, outputBytes: 64 * 1024, ...given }
  // Listened to until the copy is gone: interrupted, the build is ended and the copy still goes.
  const stop: Stop = {}
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
  const interrupted = (signal: NodeJS.Signals): void => {
    stop.signal = signal
    stop.end?.()
  }
  for (const signal of signals) process.on(signal, interrupted)
  let result: Run | undefined
  let leftover: string | undefined
  try {
    const scratch = mkdtempSync(join(tmpdir(), 'eft-check-'))
    try {
      result = await inScratch(scratch, found.bwrap, project, args, replace, bounded, cap, stop)
    } finally {
      // A copy that stays is said, and does not take the place of the answer.
      try {
        await discard(scratch)
      } catch {
        leftover = scratch
      }
    }
  } finally {
    // A signal that has arrived is only delivered on a later turn of the event loop.
    await new Promise((done) => setTimeout(done, 10))
    for (const signal of signals) process.removeListener(signal, interrupted)
  }
  if (stop.signal) result = { ...unavailable('interrupted', result.output), signal: stop.signal }
  return leftover ? { ...result, leftover } : result
}

async function inScratch(
  scratch: string,
  bwrap: string,
  project: string,
  args: readonly string[],
  replace: NonNullable<Limits['replace']>,
  bounded: Bounds,
  cap: Cap | null,
  stop: Stop
): Promise<Run> {
  const filter = join(scratch, 'filter')
  writeFileSync(filter, keyringFilter(process.arch as 'x64' | 'arm64'))
  const copy = join(scratch, 'copy')
  try {
    copyProject(project, copy)
    replaceInCopy(copy, replace)
  } catch (error) {
    const reason = error instanceof Error ? error.message : ''
    if (reason !== 'special-file' && reason !== 'link-outside-project' && reason !== 'project-too-large')
      throw error
    return unavailable(reason)
  }
  const sandbox = sandboxArguments(copy, process.execPath)
  // Nothing of the project runs here, so that a failure is the sandbox's and not the build's.
  const quick = { ...bounded, timeoutMs: Math.min(bounded.timeoutMs, 30_000) }
  const empty = await start(bwrap, [...sandbox, '-e', ''], filter, quick, cap, stop).catch(() => null)
  if (empty?.code !== 0 && !stop.signal) return unavailable(askWhy(bwrap, empty?.output ?? ''), empty?.output)
  if (stop.signal) return unavailable('interrupted')
  const ended = await start(bwrap, [...sandbox, ...args], filter, bounded, cap, stop)
  if (stop.signal) return unavailable('interrupted')
  if (ended.timedOut) return unavailable('timed-out', ended.output)
  // bubblewrap answers 128 and the number of the signal when the build was ended by one.
  if (ended.code === null || ended.code > 128) return unavailable('build-killed', ended.output)
  return { state: ended.code === 0 ? 'passed' : 'failed', output: ended.output }
}
