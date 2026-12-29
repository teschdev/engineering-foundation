// SPDX-License-Identifier: MPL-2.0
// Each guard of the writer, reached directly: from above, an earlier layer refuses the same case first.
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { checkFilesystem, openTarget, rootIdentity } from '../../packages/infrastructure/src/writer.js'

const created: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
const original = Buffer.from('original\n')
const planned = Buffer.from('planned\n')
function project(): string {
  const base = mkdtempSync(join(tmpdir(), 'eft-writer-'))
  created.push(base)
  mkdirSync(join(base, 'p'))
  writeFileSync(join(base, 'p/c.json'), original)
  return base
}
const open = (base: string, path = 'p/c.json'): ReturnType<typeof openTarget> =>
  openTarget(base, path, rootIdentity(base))
const read = (base: string, path: string): string => readFileSync(join(base, path), 'utf8')

describe.skipIf(process.platform !== 'linux')('the filesystem that is accepted', () => {
  test('refuses one that is not ext4', () => {
    expect(() => checkFilesystem('/proc/self')).toThrow(/unsupported-filesystem|mount-inside-project/u)
    expect(() => checkFilesystem('/proc/self/fd')).toThrow('unsupported-filesystem')
  })
  test('refuses a directory with something mounted inside', () => {
    expect(() => checkFilesystem('/dev')).toThrow('mount-inside-project')
  })
})

describe.skipIf(process.platform !== 'linux')('what may be opened', () => {
  test('refuses a path with dots, even when it leads to a file', () => {
    const base = project()
    expect(() => open(base, 'p/../p/c.json')).toThrow('unsafe-target')
  })
  test('refuses a project that was replaced', () => {
    const base = project()
    expect(() => openTarget(base, 'p/c.json', '0:0')).toThrow('unsafe-target')
  })
  test('refuses a link on the way', () => {
    const base = project()
    symlinkSync(join(base, 'p'), join(base, 'linked'))
    expect(() => open(base, 'linked/c.json')).toThrow('unsafe-target')
  })
  test('refuses a second attempt while the first holds the lock', () => {
    const base = project()
    const first = open(base)
    expect(() => open(base)).toThrow('target-locked')
    first.close(false)
  })
})

describe.skipIf(process.platform !== 'linux')('what may be read and changed', () => {
  const refused = (base: string): void => {
    const target = open(base)
    expect(() => target.read()).toThrow('unsafe-target')
    target.close(false)
  }
  test('refuses a link, a second name and a read only file', () => {
    const link = project()
    renameSync(join(link, 'p/c.json'), join(link, 'p/real'))
    symlinkSync(join(link, 'p/real'), join(link, 'p/c.json'))
    refused(link)
    const twin = project()
    linkSync(join(twin, 'p/c.json'), join(twin, 'other'))
    refused(twin)
    const locked = project()
    chmodSync(join(locked, 'p/c.json'), 0o400)
    refused(locked)
  })
  test.each(['getuid', 'getgid'] as const)('refuses a file of another owner: %s', (who) => {
    const base = project()
    const mine = process[who]!()
    vi.spyOn(process, who).mockReturnValue(mine + 1)
    refused(base)
  })
  test('does nothing at all when the bytes are not the planned ones', () => {
    const base = project()
    const target = open(base)
    const steps: string[] = []
    expect(target.replace(Buffer.from('other\n'), planned, (step) => steps.push(step))).toBe('changed')
    expect(steps).toEqual([])
    expect(read(base, 'p/c.json')).toBe('original\n')
    target.close(false)
  })
  test('checks again just before the first byte', () => {
    const base = project()
    const target = open(base)
    const outcome = target.replace(original, planned, (step) => {
      if (step === 'ready') writeFileSync(join(base, 'p/c.json'), 'theirs\n')
    })
    expect([outcome, read(base, 'p/c.json')]).toEqual(['changed', 'theirs\n'])
    target.close(false)
  })
  test.each(['ready', 'partial'] as const)('never writes over a file saved at the name when %s', (at) => {
    const base = project()
    const target = open(base)
    const outcome = target.replace(original, planned, (step) => {
      if (step !== at) return
      writeFileSync(join(base, 'p/tmp'), 'theirs\n')
      renameSync(join(base, 'p/tmp'), join(base, 'p/c.json'))
    })
    expect(outcome).toBe(at === 'ready' ? 'changed' : 'occupied')
    expect(read(base, 'p/c.json')).toBe('theirs\n')
    target.close(false)
  })
  test('writes nothing into a file that just got a second name', () => {
    const base = project()
    const target = open(base)
    expect(() =>
      target.replace(original, planned, (step) => {
        if (step === 'ready') linkSync(join(base, 'p/c.json'), join(base, 'twin'))
      })
    ).toThrow('unsafe-target')
    expect(read(base, 'twin')).toBe('original\n')
    target.close(false)
  })
  test('leaves nothing of a longer original behind', () => {
    const base = project()
    const target = open(base)
    expect(target.replace(original, Buffer.from('x\n'))).toBe('replaced')
    expect(read(base, 'p/c.json')).toBe('x\n')
    target.close(false)
  })
  test('reports a write that arrived after its own', () => {
    const base = project()
    const target = open(base)
    const outcome = target.replace(original, planned, (step) => {
      if (step === 'written') writeFileSync(join(base, 'p/c.json'), 'later\n')
    })
    expect(outcome).toBe('late-write')
    target.close(false)
  })
  test('creates only where there is no file', () => {
    const base = project()
    const target = open(base)
    expect(target.create(planned)).toBe('occupied')
    expect(read(base, 'p/c.json')).toBe('original\n')
    target.close(false)
  })
  test('sees that another folder took the place of the opened one', () => {
    const base = project()
    const target = open(base)
    expect(target.inPlace()).toBe(true)
    renameSync(join(base, 'p'), join(base, 'moved'))
    mkdirSync(join(base, 'p'))
    expect(target.inPlace()).toBe(false)
    target.close(false)
  })
})
