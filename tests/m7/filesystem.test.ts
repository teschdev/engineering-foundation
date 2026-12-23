// SPDX-License-Identifier: MPL-2.0
import { expect, test, vi, afterEach } from 'vitest'
import {
  linkSync,
  renameSync,
  writeFileSync,
  unlinkSync,
  utimesSync,
  truncateSync,
  symlinkSync
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fixture } from '../m4/fixture.js'
import { snapshot } from '../../packages/infrastructure/src/index.js'

const hooks = vi.hoisted(() => ({
  restricted: false,
  afterRead: (): void => {},
  beforeOpen: (): void => {},
  afterList: (): void => {}
}))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    openSync(...args: Parameters<typeof fs.openSync>): number {
      if (args[0] === '/proc/self/fd') {
        if (hooks.restricted) throw Error('restricted procfs')
      } else hooks.beforeOpen()
      return fs.openSync(...args)
    },
    readSync(fd: number, buffer: Buffer, offset: number, length: number, pos: null): number {
      const n = fs.readSync(fd, buffer, offset, length, pos)
      hooks.afterRead()
      return n
    },
    opendirSync(path: string): import('node:fs').Dir {
      const dir = fs.opendirSync(path)
      const close = dir.closeSync.bind(dir)
      dir.closeSync = (): void => {
        close()
        hooks.afterList()
      }
      return dir
    }
  }
})
afterEach(() => {
  hooks.restricted = false
  hooks.afterRead = hooks.beforeOpen = hooks.afterList = (): void => {}
})
const name = 'package.json'
test.each(['replace', 'remove', 'link', 'rewrite'] as const)('discard bytes after %s', (action) => {
  const root = fixture({ [name]: '{"x":1}' })
  const file = root + '/' + name
  hooks.afterRead = (): void => {
    if (action === 'replace') renameSync(file, file + '.old')
    if (action === 'remove') unlinkSync(file)
    if (action === 'link') linkSync(file, file + '.link')
    if (action === 'rewrite') {
      writeFileSync(file, '{"x":2}')
      utimesSync(file, 1, 1)
    }
  }
  const result = snapshot(root, [name], [])
  expect(result.files.size).toBe(0)
  expect(result.blocked.has(name)).toBe(true)
})
test('detect replacement before open and refuse swapped directory after listing', () => {
  const root = fixture({ [name]: {} })
  hooks.beforeOpen = (): void => {
    renameSync(root + '/' + name, root + '/old')
    writeFileSync(root + '/' + name, '{}')
  }
  expect(snapshot(root, [name], []).files.size).toBe(0)
  hooks.beforeOpen = (): void => {}
  const other = fixture({ [name]: {} })
  hooks.afterList = (): void => {
    renameSync(root, other + '/old')
    symlinkSync(other, root)
  }
  expect(snapshot(root, [name], []).issues.has('unreadable-root')).toBe(true)
})
test('no open on FIFO, sparse input stays bounded, blocked package link has no version', () => {
  const root = fixture({ 'big.json': '', 'node_modules/other/package.json': { version: '1.0.0' } })
  truncateSync(root + '/big.json', 2 ** 30)
  execFileSync('mkfifo', [root + '/' + name])
  symlinkSync('other', root + '/node_modules/linked')
  const opened = vi.fn()
  hooks.beforeOpen = opened
  const data = snapshot(root, [name, 'big.json'], ['linked'])
  expect(data.issues).toEqual(new Set(['unsafe-file', 'unsafe-path', 'file-limit']))
  expect(data.files.size).toBe(0)
  expect(opened).toHaveBeenCalledTimes(1)
})
test('restricted procfs fails before target reads', () => {
  const root = fixture({ [name]: {} })
  hooks.restricted = true
  const target = vi.fn()
  hooks.beforeOpen = target
  expect(snapshot(root, [name], []).issues).toEqual(new Set(['unsupported-platform']))
  expect(target).not.toHaveBeenCalled()
})
test('enforce individual file limit while aggregate budget remains', () => {
  const limit = 1024 ** 2
  const root = fixture({
    'a.json': '{}'.padEnd(limit - 1),
    'b.json': '{}'.padEnd(limit),
    'c.json': '{}'.padEnd(limit + 1)
  })
  const data = snapshot(root, ['a.json', 'b.json', 'c.json'], [])
  expect([...data.files.keys()]).toEqual(['a.json', 'b.json'])
  expect([...data.blocked]).toEqual(['c.json'])
  expect([...data.issues]).toEqual(['file-limit'])
})
