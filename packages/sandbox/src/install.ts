// SPDX-License-Identifier: MPL-2.0
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

/** The package managers of the usual distributions, at their fixed paths. */
const managers = [
  ['/usr/bin/apt-get', 'install'],
  ['/usr/bin/dnf', 'install'],
  ['/usr/bin/zypper', 'install'],
  ['/usr/bin/pacman', '-S']
] as const

/** The command that installs bubblewrap here, or null when it is not one of these systems. */
export function installCommand(exists: (path: string) => boolean = existsSync): string[] | null {
  const manager = managers.find(([path]) => exists(path))
  if (!manager || !exists('/usr/bin/sudo')) return null
  return ['/usr/bin/sudo', ...manager, 'bubblewrap']
}

/**
 * Runs it at the person's terminal, where sudo asks for the password and the package manager for
 * its own confirmation. It is only called after the person said yes to the command shown.
 */
export function install(command: readonly string[]): boolean {
  const [program, ...args] = command
  const env: Record<string, string> = { PATH: '/usr/sbin:/usr/bin:/sbin:/bin' }
  for (const name of ['TERM', 'LANG']) if (process.env[name]) env[name] = process.env[name]
  return spawnSync(program!, args, { stdio: 'inherit', env }).status === 0
}
