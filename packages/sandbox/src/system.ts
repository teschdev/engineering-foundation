// SPDX-License-Identifier: MPL-2.0
import { existsSync, lstatSync, readlinkSync } from 'node:fs'

/** The system as a sandbox sees it, read only, with nothing of the person in it. */
export function systemArguments(network: boolean, exists: (path: string) => boolean = existsSync): string[] {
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
  // Only resolving keeps the network of the machine.
  const apart = network
    ? ['--unshare-user', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try']
    : ['--unshare-all', '--unshare-user']
  return [
    ...apart,
    ...['--disable-userns', '--cap-drop', 'ALL'],
    ...['--die-with-parent', '--new-session'],
    ...['--clearenv', '--setenv', 'PATH', '/opt/node/bin:/usr/bin:/bin', '--setenv', 'HOME', '/tmp/home'],
    ...['--setenv', 'CI', '1', '--setenv', 'NG_CLI_ANALYTICS', 'false'],
    ...['--ro-bind', '/usr', '/usr', ...system],
    ...['--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/tmp/home'],
    ...hidden
  ]
}
