// SPDX-License-Identifier: MPL-2.0
import { test, expect, vi } from 'vitest'
import { parse, run } from '../../packages/cli/src/index.js'
test.each([
  'bad',
  'audit --layer',
  'audit --layer 01',
  'audit --project=',
  'audit --format xml',
  'audit --help --bad',
  'audit --no-color --no-color',
  'audit --format json --format json',
  'audit a b',
  'audit --unknown',
  'plan --layer 1',
  'detect --policy community',
  'plan --policy custom',
  'audit --layer 1 --capability quality.lint',
  'audit --capability bogus',
  'audit --version'
])('reject %s before I/O', async (line) => {
  const domain = vi.fn()
  const out = vi.fn()
  const error = vi.fn()
  expect(await run(line.split(' '), { cwd: '/', version: '1', out, error, domain, render: vi.fn() })).toBe(2)
  expect(domain).not.toHaveBeenCalled()
  expect(out).not.toHaveBeenCalled()
  expect(error).toHaveBeenCalledOnce()
})
test('path terminator, unicode, order and limits', () => {
  expect(parse(['audit', '--format=json', '--', '-ação aqui'], '/tmp', '1')).toMatchObject({
    format: 'json',
    request: { root: '/tmp/-ação aqui' }
  })
  expect(parse(['audit', '.', '--layer', '1'], '/tmp', '1')).toEqual(
    parse(['audit', '--layer=1'], '/tmp', '1')
  )
  expect(() => parse(['audit', 'é'.repeat(9000)], '/', '1')).toThrow()
})
test('metadata never reads target and pipe failure propagates', async () => {
  const io = { cwd: '/', version: '0.1.0', domain: vi.fn(), render: vi.fn(), out: vi.fn(), error: vi.fn() }
  for (const args of [
    [],
    ['--help'],
    ['--version'],
    ['detect', '--help'],
    ['audit', '--help'],
    ['plan', '--help']
  ])
    expect(await run(args, io)).toBe(0)
  expect(io.domain).not.toHaveBeenCalled()
  io.out.mockRejectedValue(new Error('secret'))
  expect(await run([], io)).toBe(1)
  expect(io.error.mock.calls.flat().join()).not.toContain('secret')
})

test.each(['absent/..', '/tmp/demo/absent/..'])('preserves %s until physical validation', dir => {
  expect(parse(['audit', dir], '/tmp/demo', '1')).toMatchObject({
    request: { root: '/tmp/demo/absent/..' }
  })
})
