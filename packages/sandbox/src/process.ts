// SPDX-License-Identifier: MPL-2.0
/** Starting bubblewrap and reading what it printed, for a build and for npm alike. */
import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, openSync, readdirSync, readFileSync } from 'node:fs'
import { hasFilter } from './filter.js'
import { capped, type Cap } from './limits.js'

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

export interface Bounds {
  readonly timeoutMs: number
  /** Only the end of what is printed is kept. */
  readonly outputBytes: number
}
/** How a signal reaches what is running. */
export interface Stop {
  signal?: NodeJS.Signals
  end?: () => void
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

export function askWhy(bwrap: string, said: string): Unavailable {
  const version = spawnSync(bwrap, ['--version'], { env: {}, encoding: 'utf8', timeout: 10_000 })
  let restricted = ''
  try {
    restricted = readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8')
  } catch {
    // A kernel without the setting.
  }
  return whyNot(version.stdout ?? '', restricted, said)
}

export interface Ended {
  readonly code: number | null
  readonly timedOut: boolean
  readonly output: string
}

export function start(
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
export const printable = (text: string): string => text.replace(/(?![\n\t])[\p{Cc}\p{Cf}]/gu, '?')
