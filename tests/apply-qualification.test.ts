// SPDX-License-Identifier: MPL-2.0
// M12 qualification: what Node alone guarantees on Linux. No product code writes anything.
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  symlinkSync,
  writeFileSync,
  writeSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'

const created: string[] = []
afterEach(() => {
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

/** The candidate replacement: set the original aside, verify it, then publish without overwriting. */
function replace(
  target: string,
  expected: string,
  next: string,
  between: () => void = () => {}
): 'replaced' | 'changed' | 'occupied' {
  const staged = file(target + '.staged', next)
  const aside = target + '.aside'
  if (existsSync(aside)) throw Error('unresolved-attempt')
  renameSync(target, aside)
  if (read(aside) !== expected) {
    linkSync(aside, target)
    return 'changed'
  }
  between()
  try {
    linkSync(staged, target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    return 'occupied'
  }
  return 'replaced'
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
  test('setting aside notices an edit made before it and puts it back', () => {
    const target = file(join(temporary(), 'config'), 'their edit')
    expect(replace(target, 'checked', 'ours')).toBe('changed')
    expect(read(target)).toBe('their edit')
  })
  test('a file saved while the original is aside is kept, not overwritten', () => {
    const target = file(join(temporary(), 'config'), 'checked')
    expect(replace(target, 'checked', 'ours', () => file(target, 'their save'))).toBe('occupied')
    expect([read(target), read(target + '.aside')]).toEqual(['their save', 'checked'])
  })
  test('a writer holding the old file loses nothing: the bytes stay aside', () => {
    const target = file(join(temporary(), 'config'), 'checked')
    const handle = openSync(target, 'r+')
    try {
      expect(replace(target, 'checked', 'ours', () => writeSync(handle, 'LATE ', 0))).toBe('replaced')
    } finally {
      closeSync(handle)
    }
    // Comparing the aside file again after publication reveals the late write.
    expect([read(target), read(target + '.aside')]).toEqual(['ours', 'LATE ed'])
  })
  test('the cost: for a moment there is no file, and a crash then leaves the original aside', () => {
    const target = file(join(temporary(), 'config'), 'checked')
    expect(() =>
      replace(target, 'checked', 'ours', () => {
        expect(existsSync(target)).toBe(false)
        throw Error('crash')
      })
    ).toThrow('crash')
    expect([existsSync(target), read(target + '.aside')]).toEqual([false, 'checked'])
  })
  test('the permission bits can be carried over', () => {
    const root = temporary()
    const target = file(join(root, 'config'), 'a')
    chmodSync(target, 0o640)
    const staged = file(join(root, 'staged'), 'b')
    chmodSync(staged, statSync(target).mode & 0o7777)
    renameSync(staged, target)
    expect(statSync(target).mode & 0o777).toBe(0o640)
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
  test('a link as a component or as the file is refused or replaced, never followed', () => {
    const root = temporary()
    const outside = temporary()
    const sentinel = file(join(outside, 'sentinel'), 'safe')
    symlinkSync(outside, join(root, 'dir'))
    expect(() => directory(join(root, 'dir'))).toThrow(/ENOTDIR|ELOOP/u)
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
