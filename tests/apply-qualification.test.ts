// SPDX-License-Identifier: MPL-2.0
// M12 qualification: what Node alone guarantees on Linux. No product code writes anything.
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  writeSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'

const created: string[] = []
const handles: number[] = []
afterEach(() => {
  for (const handle of handles.splice(0)) closeSync(handle)
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-qualify-'))
  created.push(directory)
  return directory
}
function file(path: string, content: string): string {
  writeFileSync(path, content)
  return path
}
const read = (path: string): string => readFileSync(path, 'utf8')
const directory = (path: string): number =>
  openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
const within = (fd: number, name: string): string => `/proc/self/fd/${fd}/${name}`

/** Opens one component at a time, so that no link on the way is followed. */
function walk(root: string, parts: readonly string[]): number {
  let handle = directory(root)
  for (const part of parts) {
    try {
      const next = directory(within(handle, part))
      closeSync(handle)
      handle = next
    } catch (error) {
      closeSync(handle)
      throw error
    }
  }
  return handle
}

type Outcome = 'replaced' | 'refused' | 'changed' | 'occupied' | 'late-write'
interface Steps {
  readonly claimed?: () => void
  /** Throwing here stands for a process that dies right after moving the original. */
  readonly moved?: () => void
  readonly aside?: () => void
  readonly published?: () => void
}
/** The candidate replacement. It works through one directory handle from start to end. */
function replace(parent: number, name: string, expected: Buffer, next: Buffer, steps: Steps = {}): Outcome {
  const target = within(parent, name)
  const lock = within(parent, name + '.eft-lock')
  const id = randomUUID()
  const staged = within(parent, `${name}.${id}.staged`)
  const aside = within(parent, `${name}.${id}.aside`)
  // One attempt per file. A lock left by a crash is for a person to resolve.
  closeSync(openSync(lock, 'wx'))
  let keepLock = false
  try {
    steps.claimed?.()
    const found = lstatSync(target)
    // Refuse what could not be set back: not a plain file of this user with a single name.
    if (!found.isFile() || found.nlink !== 1 || found.uid !== process.getuid?.()) return 'refused'
    if (found.gid !== process.getgid?.()) return 'refused'
    if (!readFileSync(target).equals(expected)) return 'changed'
    const fd = openSync(staged, 'wx', 0o600)
    try {
      // Writes everything or throws. A single write call may stop short on a full disk.
      writeFileSync(fd, next)
      fchmodSync(fd, found.mode & 0o7777)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(target, aside)
    keepLock = true
    steps.moved?.()
    let outcome: Outcome = 'replaced'
    try {
      steps.aside?.()
      if (!readFileSync(aside).equals(expected)) outcome = 'changed'
    } catch {
      outcome = 'changed'
    }
    try {
      // Publish ours, or set the original back. Neither replaces what is there now.
      linkSync(outcome === 'replaced' ? staged : aside, target)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      return 'occupied'
    }
    if (outcome === 'changed') {
      unlinkSync(aside)
      keepLock = false
      return 'changed'
    }
    steps.published?.()
    fsyncSync(parent)
    keepLock = false
    return readFileSync(aside).equals(expected) ? 'replaced' : 'late-write'
  } finally {
    rmSync(staged, { force: true })
    if (!keepLock) rmSync(lock, { force: true })
  }
}

interface Sample {
  root: string
  handle: number
  target: string
  kept: () => string[]
  run: (steps?: Steps, expected?: string, next?: string) => Outcome
}
function sample(content = 'checked'): Sample {
  const root = temporary()
  const target = file(join(root, 'config'), content)
  const handle = directory(root)
  handles.push(handle)
  return {
    root,
    handle,
    target,
    kept: () =>
      readdirSync(root)
        .filter((name) => name.endsWith('.aside'))
        .map((name) => read(join(root, name))),
    run: (steps = {}, expected = 'checked', next = 'ours') =>
      replace(handle, 'config', Buffer.from(expected), Buffer.from(next), steps)
  }
}

describe.skipIf(process.platform !== 'linux')('creation', () => {
  test('publishing with a hard link never replaces what is there, a dangling link included', () => {
    const root = temporary()
    const staged = file(join(root, 'staged'), 'new')
    const taken = file(join(root, 'taken'), 'theirs')
    symlinkSync(join(root, 'nowhere'), join(root, 'link'))
    for (const destination of [taken, join(root, 'link')])
      expect(() => linkSync(staged, destination)).toThrow('EEXIST')
    linkSync(staged, join(root, 'free'))
    expect([read(taken), read(join(root, 'free'))]).toEqual(['theirs', 'new'])
  })
})

describe.skipIf(process.platform !== 'linux')('replacement', () => {
  test('a plain rename overwrites an edit made after the check', () => {
    const root = temporary()
    const target = file(join(root, 'config'), 'checked')
    const staged = file(join(root, 'staged'), 'ours')
    writeFileSync(target, 'their edit')
    renameSync(staged, target)
    expect(read(target)).toBe('ours')
  })
  test('publishes, keeps the original and leaves no second name behind', () => {
    const s = sample()
    chmodSync(s.target, 0o640)
    expect(s.run()).toBe('replaced')
    expect([read(s.target), s.kept()]).toEqual(['ours', ['checked']])
    expect([statSync(s.target).mode & 0o777, statSync(s.target).nlink]).toEqual([0o640, 1])
    expect(s.run({}, 'ours', 'more')).toBe('replaced')
    expect(s.kept().sort()).toEqual(['checked', 'ours'])
  })
  test('compares bytes, not decoded text', () => {
    const s = sample()
    writeFileSync(s.target, Buffer.from([0xfe]))
    expect(s.run({}, '\uFFFD')).toBe('changed')
  })
  test('an edit made before the original is set aside is put back', () => {
    const s = sample()
    expect(s.run({ claimed: () => file(s.target, 'their edit') })).toBe('changed')
    expect([read(s.target), s.kept()]).toEqual(['their edit', []])
  })
  test('a second attempt at the same time is refused before it touches anything', () => {
    const s = sample()
    expect(s.run({ claimed: () => expect(() => s.run()).toThrow('EEXIST') })).toBe('replaced')
    expect([read(s.target), s.kept()]).toEqual(['ours', ['checked']])
  })
  test('a file saved while the original is aside is kept, and the attempt stays open', () => {
    const s = sample()
    expect(s.run({ aside: () => file(s.target, 'their save') })).toBe('occupied')
    expect([read(s.target), s.kept()]).toEqual(['their save', ['checked']])
    expect(() => s.run()).toThrow('EEXIST')
  })
  test('a write through an old handle is noticed, and only while the aside copy is kept', () => {
    const s = sample()
    const writer = openSync(s.target, 'r+')
    try {
      expect(s.run({ published: () => writeSync(writer, 'LATE ', 0) })).toBe('late-write')
    } finally {
      closeSync(writer)
    }
    expect([read(s.target), s.kept()]).toEqual(['ours', ['LATE ed']])
  })
  test('the cost: a death after the move leaves no file, the original aside and the lock', () => {
    const s = sample()
    expect(() =>
      s.run({
        moved: () => {
          throw Error('death')
        }
      })
    ).toThrow('death')
    expect([existsSync(s.target), s.kept()]).toEqual([false, ['checked']])
    expect(() => s.run()).toThrow('EEXIST')
  })
  test('refuses a link or a file with two names before moving anything', () => {
    const linked = sample()
    linkSync(linked.target, join(linked.root, 'other'))
    expect(linked.run()).toBe('refused')
    const pointed = sample()
    renameSync(pointed.target, join(pointed.root, 'real'))
    symlinkSync(join(pointed.root, 'real'), pointed.target)
    expect(pointed.run()).toBe('refused')
    expect(read(join(pointed.root, 'real'))).toBe('checked')
  })
  test('a parent swapped in the middle does not move the work outside', () => {
    const root = temporary()
    const outside = temporary()
    mkdirSync(join(root, 'sub'))
    file(join(root, 'sub/config'), 'checked')
    file(join(outside, 'config'), 'sentinel')
    const handle = walk(root, ['sub'])
    handles.push(handle)
    const swap = (): void => {
      renameSync(join(root, 'sub'), join(root, 'moved'))
      symlinkSync(outside, join(root, 'sub'))
    }
    expect(replace(handle, 'config', Buffer.from('checked'), Buffer.from('ours'), { aside: swap })).toBe(
      'replaced'
    )
    expect([read(join(root, 'moved/config')), read(join(outside, 'config'))]).toEqual(['ours', 'sentinel'])
  })
})

describe.skipIf(process.platform !== 'linux')('containment', () => {
  test('a directory handle keeps writing to the same directory after its path is swapped', () => {
    const root = temporary()
    const outside = temporary()
    mkdirSync(join(root, 'sub'))
    const handle = directory(join(root, 'sub'))
    try {
      renameSync(join(root, 'sub'), join(root, 'moved'))
      symlinkSync(outside, join(root, 'sub'))
      writeFileSync(within(handle, 'new'), 'x', { flag: 'wx' })
    } finally {
      closeSync(handle)
    }
    expect([existsSync(join(root, 'moved/new')), existsSync(join(outside, 'new'))]).toEqual([true, false])
  })
  test('a handle follows its directory even out of the project', () => {
    const root = temporary()
    const outside = temporary()
    mkdirSync(join(root, 'sub'))
    const handle = directory(join(root, 'sub'))
    try {
      renameSync(join(root, 'sub'), join(outside, 'sub'))
      writeFileSync(within(handle, 'new'), 'x', { flag: 'wx' })
    } finally {
      closeSync(handle)
    }
    expect(existsSync(join(outside, 'sub/new'))).toBe(true)
  })
  test('one flag protects one component, so a path has to be opened step by step', () => {
    const root = temporary()
    const outside = temporary()
    mkdirSync(join(outside, 'sub'))
    symlinkSync(outside, join(root, 'dir'))
    // In a single call the middle link is followed.
    closeSync(directory(join(root, 'dir', 'sub')))
    expect(() => walk(root, ['dir', 'sub'])).toThrow(/ENOTDIR|ELOOP/u)
  })
  test('a link as the file is refused or replaced, never followed', () => {
    const root = temporary()
    const sentinel = file(join(temporary(), 'sentinel'), 'safe')
    symlinkSync(sentinel, join(root, 'file'))
    expect(() => openSync(join(root, 'file'), constants.O_RDONLY | constants.O_NOFOLLOW)).toThrow('ELOOP')
    renameSync(file(join(root, 'staged'), 'ours'), join(root, 'file'))
    expect(read(sentinel)).toBe('safe')
  })
  test('mount points are listed by the system, and the filesystem type can be read', () => {
    expect(read('/proc/self/mountinfo').split('\n')[0]?.split(' ').length).toBeGreaterThan(6)
    expect(statfsSync(temporary()).type).toBeGreaterThan(0)
  })
})

describe.skipIf(process.platform !== 'linux')('durability and identity', () => {
  test('files and directories can be flushed', () => {
    const root = temporary()
    const fd = openSync(file(join(root, 'a'), 'x'), 'r+')
    const parent = directory(root)
    try {
      expect(() => [fsyncSync(fd), fsyncSync(parent)]).not.toThrow()
    } finally {
      closeSync(fd)
      closeSync(parent)
    }
  })
  test('a hard link and a swapped file are visible in the metadata', () => {
    const root = temporary()
    const target = file(join(root, 'a'), 'x')
    const before = lstatSync(target, { bigint: true })
    linkSync(target, join(root, 'b'))
    expect(lstatSync(target, { bigint: true }).nlink).toBe(2n)
    renameSync(file(join(root, 'c'), 'x'), target)
    expect(lstatSync(target, { bigint: true }).ino).not.toBe(before.ino)
  })
})
