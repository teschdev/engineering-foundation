// SPDX-License-Identifier: MPL-2.0
/**
 * A limit on the memory and the processes of a build, from a control group that systemd makes for the
 * person. It needs no privilege, and it exists only where a systemd user session is running.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { totalmem } from 'node:os'

/** Fixed paths, as for bubblewrap. */
const systemdRun = '/usr/bin/systemd-run'
const emptied = ['/usr/bin/env', '-i'] as const

export interface Cap {
  readonly memoryBytes: number
  /** Processes and threads together. */
  readonly processes: number
}

const gib = 1024 ** 3
/** Half of the machine, or 2 GiB if that is more, which an Angular build commonly needs. */
export const buildCap = (total = totalmem()): Cap => ({
  memoryBytes: Math.max(2 * gib, Math.floor(total / 2 / gib) * gib),
  processes: 1024
})

export interface Started {
  readonly program: string
  readonly args: readonly string[]
  readonly env: Record<string, string>
}

/**
 * How `program` is started. With a cap, `systemd-run` needs to reach the person's session, so it gets
 * where that is, and nothing else; the program it starts gets an empty environment again.
 */
export function capped(
  cap: Cap | null,
  program: string,
  args: readonly string[],
  uid = process.getuid?.()
): Started {
  if (!cap) return { program, args, env: {} }
  return {
    program: systemdRun,
    args: [
      ...['--user', '--scope', '--quiet', '--collect'],
      `--property=MemoryMax=${cap.memoryBytes}`,
      // Otherwise what is over the limit moves to swap and the machine slows down all the same.
      '--property=MemorySwapMax=0',
      `--property=TasksMax=${cap.processes}`,
      '--',
      ...emptied,
      program,
      ...args
    ],
    env: { XDG_RUNTIME_DIR: `/run/user/${uid}` }
  }
}

/** What the group of the shell that reads it allows. Without swap accounting the last file is not there. */
const readGroup =
  'group=/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)\n' +
  'cat "$group/memory.max" "$group/pids.max" "$group/memory.swap.max"'

/**
 * The cap, when this machine applies it, or null. A systemd that accepts a property can still not
 * apply it, when the controller is not handed to the person, so it is read back from inside.
 */
export async function availableCap(cap: Cap = buildCap()): Promise<Cap | null> {
  if (!existsSync(systemdRun)) return null
  const { program, args, env } = capped(cap, '/bin/sh', ['-c', readGroup])
  const output = await new Promise<string>((resolve) => {
    const child = spawn(program, [...args], { env, stdio: ['ignore', 'pipe', 'ignore'], timeout: 15_000 })
    let text = ''
    child.stdout!.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')))
    child.on('error', () => resolve(''))
    child.on('close', (code) => resolve(code === 0 ? text : ''))
  })
  return output === `${cap.memoryBytes}\n${cap.processes}\n0\n` ? cap : null
}
