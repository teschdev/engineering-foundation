// SPDX-License-Identifier: MPL-2.0
/**
 * Runs code of a project inside bubblewrap, on a copy that is thrown away. It is the only module
 * that starts a process, and no passive command imports it. There is no way to run without the
 * sandbox. The rules are those of the security model, under "Compilation check".
 */
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyProject, discard, replaceInCopy } from './copy.js'
import { keyringFilter } from './filter.js'
import { availableCap, buildCap, capped, type Cap } from './limits.js'
import {
  askWhy,
  bubblewrapPaths,
  sandboxProgram,
  start,
  whyNot,
  type Bounds,
  type Machine,
  type Stop,
  type Unavailable
} from './process.js'
import { systemArguments } from './system.js'

export { copyProject, keyringFilter, replaceInCopy, whyNot, bubblewrapPaths, sandboxProgram, systemArguments }
export type { Machine, Unavailable }
export { availableCap, buildCap, capped, type Cap }
export { install, installCommand } from './install.js'
export {
  findNpm,
  knownNpm,
  npmArguments,
  npmDirectories,
  npmFlags,
  runNpm,
  type Npm,
  type NpmRequest,
  type NpmRun
} from './npm.js'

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

/** Everything the sandbox of a build is made of. `copy` is the only thing of the person's that is in it. */
export function sandboxArguments(
  copy: string,
  node: string,
  exists: (path: string) => boolean = existsSync
): string[] {
  return [
    ...systemArguments(false, exists),
    ...['--ro-bind', node, '/opt/node/bin/node', '--bind', copy, '/work', '--chdir', '/work'],
    ...['--seccomp', '3', '/opt/node/bin/node']
  ]
}

export interface Limits {
  readonly timeoutMs?: number
  /** Only the end of what is printed is kept. */
  readonly outputBytes?: number
  /** Files of the copy that hold something else than in the project. */
  readonly replace?: readonly { readonly path: string; readonly content: Uint8Array }[]
  /** Memory and processes of the build, as `availableCap` found the machine to apply them. */
  readonly cap?: Cap | null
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
