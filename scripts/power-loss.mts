// SPDX-License-Identifier: MPL-2.0
// Cuts the power of a virtual machine while `setup apply` and `setup restore` write, starts it again
// and looks at what is left. Linux with qemu, a static busybox, mkfs.ext4 and an Ubuntu "generic"
// kernel, which has the virtual disk and ext4 built in. Reading that kernel takes root.
//
// The cut stops the machine at once: what its system had not yet sent to the disk is gone. What the
// disk had received is kept, so a drive that loses or reorders its own cache is not imitated.
import { execFileSync, spawn } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const repository = resolve(import.meta.dirname, '..')
const work = mkdtempSync(join(tmpdir(), 'eft-power-'))
const run = (
  command: string,
  args: readonly string[],
  options: { cwd?: string; input?: string } = {}
): string => execFileSync(command, args, { encoding: 'utf8', ...options })

const kernels = readdirSync('/boot')
  .filter((name) => /^vmlinuz-.*-generic$/u.test(name))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
const kernel = kernels.at(-1)
if (!kernel) throw Error('No Ubuntu generic kernel in /boot (apt install linux-image-virtual)')
const busybox = realpathSync('/usr/bin/busybox')

/** The read-only disk: Node with the libraries it loads, and the sources. */
function systemDisk(): string {
  const tree = join(work, 'system')
  for (const directory of ['bin', 'data', 'dev', 'proc', 'tmp', 'repo'])
    mkdirSync(join(tree, directory), { recursive: true })
  copyFileSync(busybox, join(tree, 'bin/busybox'))
  copyFileSync(process.execPath, join(tree, 'bin/node'))
  chmodSync(join(tree, 'bin/node'), 0o755)
  for (const line of run('ldd', [process.execPath]).split('\n')) {
    const path = /(\/\S+) \(0x/u.exec(line)?.[1]
    if (!path) continue
    mkdirSync(join(tree, dirname(path)), { recursive: true })
    copyFileSync(path, join(tree, path))
    chmodSync(join(tree, path), 0o755)
  }
  for (const name of ['package.json', 'node_modules', 'packages', 'schemas', 'scripts'])
    cpSync(join(repository, name), join(tree, 'repo', name), { recursive: true, verbatimSymlinks: true })
  const image = join(work, 'system.img')
  run('mkfs.ext4', ['-q', '-F', '-d', tree, image, '600M'])
  return image
}

/** The first program of the machine: it mounts the two disks and starts Node on the second. */
function initramfs(): string {
  const tree = join(work, 'initramfs')
  for (const directory of ['bin', 'dev', 'os']) mkdirSync(join(tree, directory), { recursive: true })
  copyFileSync(busybox, join(tree, 'bin/busybox'))
  chmodSync(join(tree, 'bin/busybox'), 0o755)
  writeFileSync(
    join(tree, 'init'),
    `#!/bin/busybox sh
b=/bin/busybox
$b mount -t devtmpfs dev /dev
$b mount -t ext4 -o ro /dev/vda /os
$b mount -t ext4 /dev/vdb /os/data
$b mount -t proc proc /os/proc
$b mount -t devtmpfs dev /os/dev
$b mount -t tmpfs tmp /os/tmp
$b chroot /os /bin/node /repo/scripts/power-guest.mts
$b umount /os/data
$b poweroff -f
`,
    { mode: 0o755 }
  )
  const image = join(work, 'initramfs.cpio')
  const names = run('find', ['.'], { cwd: tree })
  // No shell: the archive is taken from what cpio writes.
  writeFileSync(
    image,
    execFileSync('cpio', ['-o', '-H', 'newc', '--quiet'], { cwd: tree, input: names, maxBuffer: 2 ** 26 })
  )
  return image
}

const system = systemDisk()
const first = initramfs()
const accel = existsSync('/dev/kvm') ? 'kvm' : 'tcg'

/** Starts the machine. It ends by itself, or has its power cut when it says it is at the step. */
function boot(data: string, words: string): Promise<{ cut: boolean; output: string }> {
  const machine = spawn(
    'qemu-system-x86_64',
    [
      // The programs of a new Ubuntu may need a newer processor than the one qemu imitates by default.
      ...['-accel', accel, '-cpu', 'max', '-m', '1024', '-nographic', '-no-reboot', '-nic', 'none'],
      ...['-kernel', join('/boot', kernel!), '-initrd', first],
      ...['-append', `console=ttyS0 quiet panic=-1 ${words}`],
      ...['-drive', `file=${system},if=virtio,format=raw,readonly=on`],
      ...['-drive', `file=${data},if=virtio,format=raw,cache=writeback`]
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )
  return new Promise((done, fail) => {
    let output = ''
    let cut = false
    const late = setTimeout(() => machine.kill('SIGKILL'), 300000)
    const read = (chunk: Buffer): void => {
      output += chunk.toString()
      if (!cut && /^EFT-CUT\r?$/mu.test(output)) {
        cut = true
        machine.kill('SIGKILL')
      }
    }
    machine.stdout.on('data', read)
    machine.stderr.on('data', read)
    machine.on('error', fail)
    machine.on('close', () => {
      clearTimeout(late)
      done({ cut, output })
    })
  })
}

interface Result {
  found: string
  unresolved: number
  unreadable: number
  restore: string
  then: string
  open: number
  error?: string
}
interface Scenario {
  name: string
  words: string
  /** What the file may hold after the cut. */
  found: readonly string[]
  /** Attempts that a person still has to look at. */
  unresolved: number
  /** What `setup restore` answers afterwards. */
  restore: 'restored' | 'nothing-to-restore'
}
const cut = (run: 'apply' | 'restore', step: string, flush = false): string =>
  `eft.phase=write eft.run=${run} eft.step=${step}${flush ? ' eft.flush=1' : ''}`
const scenarios: readonly Scenario[] = [
  // `setup apply`
  {
    name: 'apply, before the first byte',
    words: cut('apply', 'ready'),
    found: ['before'],
    unresolved: 1,
    restore: 'restored'
  },
  {
    name: 'apply, half written',
    words: cut('apply', 'partial'),
    found: ['before', 'half'],
    unresolved: 1,
    restore: 'restored'
  },
  {
    name: 'apply, half written and on disk',
    words: cut('apply', 'partial', true),
    found: ['half'],
    unresolved: 1,
    restore: 'restored'
  },
  {
    name: 'apply, written',
    words: cut('apply', 'written'),
    found: ['after'],
    unresolved: 1,
    restore: 'restored'
  },
  {
    name: 'apply, finished',
    words: cut('apply', 'done'),
    found: ['after'],
    unresolved: 0,
    restore: 'restored'
  },
  // `setup restore`
  {
    name: 'restore, before the first byte',
    words: cut('restore', 'ready'),
    found: ['after'],
    unresolved: 1,
    restore: 'restored'
  },
  {
    name: 'restore, half written and on disk',
    words: cut('restore', 'partial', true),
    found: ['half'],
    unresolved: 1,
    restore: 'restored'
  },
  {
    name: 'restore, written',
    words: cut('restore', 'written'),
    found: ['before'],
    unresolved: 1,
    restore: 'restored'
  },
  {
    name: 'restore, finished',
    words: cut('restore', 'done'),
    found: ['before'],
    unresolved: 0,
    restore: 'nothing-to-restore'
  }
]

/** What is wrong with what was found after the cut, one line each. */
function wrong(scenario: Scenario, result: Result): string[] {
  const problems: string[] = []
  if (result.error) return [result.error]
  if (!scenario.found.includes(result.found))
    problems.push(`the file holds "${result.found}", not ${scenario.found.join(' or ')}`)
  if (result.unreadable) problems.push('the record cannot be read')
  if (result.unresolved !== scenario.unresolved) problems.push(`${result.unresolved} attempts are unfinished`)
  // A record that lost the step it was at answers something else, even when the file is untouched.
  if (result.restore !== scenario.restore) problems.push(`restoring answered "${result.restore}"`)
  // Whatever happened, the file can be had back as it was, or already is.
  if (result.then !== 'before') problems.push(`after restoring, the file holds "${result.then}"`)
  if (result.open) problems.push('attempts are still unfinished after restoring')
  return problems
}

let failed = 0
try {
  console.log(`Kernel ${kernel}, ${accel}`)
  const only = process.argv[2]
  for (const scenario of scenarios.filter((s) => !only || s.name.includes(only))) {
    const data = join(work, 'data.img')
    rmSync(data, { force: true })
    run('mkfs.ext4', ['-q', '-F', data, '64M'])
    const written = await boot(data, scenario.words)
    if (!written.cut) throw Error(`${scenario.name}: the step was never reached\n${written.output}`)
    const checked = await boot(data, 'eft.phase=check')
    const line = /^EFT-RESULT (.*?)\r?$/mu.exec(checked.output)?.[1]
    if (!line) throw Error(`${scenario.name}: no answer after the restart\n${checked.output}`)
    const problems = wrong(scenario, JSON.parse(line) as Result)
    failed += problems.length ? 1 : 0
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${scenario.name}: ${line}`)
    for (const problem of problems) console.log(`     ${problem}`)
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}
process.exitCode = failed ? 1 : 0
