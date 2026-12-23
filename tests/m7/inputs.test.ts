// SPDX-License-Identifier: MPL-2.0
import { test, expect } from 'vitest'
import { writeFileSync } from 'node:fs'
import { declarative } from '../../packages/infrastructure/src/formats.js'
import { snapshot } from '../../packages/infrastructure/src/index.js'
import { literalConfig } from '../../packages/adapter-typescript/src/literals.js'
import { source } from '../../packages/adapter-typescript/src/graph.js'
import { locked } from '../../packages/adapter-javascript/src/index.js'
import { parse } from '../../packages/cli/src/index.js'
import { safeText } from '../../packages/reporting/src/index.js'
import { fixture } from '../m4/fixture.js'

function cases(seed: number, count: number, check: (n: number) => void): void {
  let state = seed
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    try {
      check(state)
    } catch (cause) {
      throw Error('seed=' + seed + ' case=' + i + ' value=' + state, { cause })
    }
  }
}
function document(text: string, file = 'tsconfig.json'): object {
  return declarative(text, file, new Set())
}
test('seed 070201 JSONC decoded duplicate names and truncation', () => {
  cases(0x070201, 1000, (n) => {
    const valid = '{"a' + n + '":[' + n + '],/*ok*/}'
    expect(document(valid)).toEqual({ ['a' + n]: [n] })
    expect(() => document(valid.slice(0, -1))).toThrow()
    expect(() => document('{"a' + n + '":0,"\\u0061' + n + '":1}')).toThrow()
  })
})
test('seed 070202 YAML maps and aliases', () => {
  cases(0x070202, 1000, (n) => {
    const key = 'k' + n
    expect(document(key + ': ' + n, 'a.yaml')).toEqual({ [key]: n })
    expect(() => document(key + ': &x 1\nother: *x', 'a.yaml')).toThrow()
    expect(() => document(key + ': 1\n"' + key + '": 2', 'a.yaml')).toThrow()
  })
})
test('seed 070203 preserve raw components and reject duplicate options', () => {
  cases(0x070203, 1000, (n) => {
    const path = 'p' + n + '/../a'
    const parsed = parse(['detect', path], '/work', '0.1.0')
    expect(parsed).toMatchObject({ request: { root: '/work/' + path } })
    expect(() => parse(['detect', '--format=json', path, '--format=human'], '/work', '0.1.0')).toThrow()
  })
})
test('seed 070204 malformed peer suffix cannot establish resolution', () => {
  cases(0x070204, 1000, (n) => {
    const version = '1.0.0(peer@1.2.' + (n % 100000) + ')'
    function resolve(value: string): unknown {
      const data = { lockfileVersion: '9.0', importers: { '.': { dependencies: { x: { version: value } } } } }
      return locked(new Map([['pnpm-lock.yaml', data]]), new Set(), '.', 'x', new Set())?.value
    }
    expect(resolve(version)).toBe('1.0.0')
    expect(resolve(version.slice(0, -1))).toBeUndefined()
  })
})
test('seed 070205 AST literal settings and dynamic expressions', () => {
  cases(0x070205, 500, (n) => {
    const text = 'export default {x:' + n + '}'
    expect(literalConfig('x.ts', text)).toEqual({ x: n })
    expect(literalConfig('x.ts', text.replace(String(n), 'read(' + n + ')'))).toBeUndefined()
    expect(source('x.ts', text.slice(0, -1))).toBeUndefined()
  })
})
test('seed 070303 terminal and credential markers', () => {
  const markers = [
    '\x1b]8;;',
    '\r',
    '\b',
    '\u202e',
    '\u2066',
    '\x9b',
    '\n',
    'https://user:pass@host',
    'token='
  ]
  cases(0x070303, 1000, (n) => {
    expect(() => safeText('prefix' + markers[n % markers.length] + n)).toThrow()
    expect(safeText('p' + n)).toBe('p' + n)
  })
})
test.each(['__proto__', 'constructor', 'prototype'])('block unsafe key %s across formats', (key) => {
  expect(() => document('{"nested":{"' + key + '":{"polluted":1}}}')).toThrow()
  expect(() => document('nested: {' + key + ': 1}', 'a.yml')).toThrow()
  expect(literalConfig('x.js', 'module.exports={' + key + ':1}')).toBeUndefined()
  expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false)
})
test('depth parity, YAML ambiguity, unsafe numbers and encoding', () => {
  for (const n of [63, 64, 65]) {
    const nested = '{"x":'.repeat(n) + '0' + '}'.repeat(n)
    for (const file of ['a.yaml', 'a.json']) {
      if (n > 64) expect(() => document(nested, file)).toThrow()
      else expect(document(nested, file)).toBeDefined()
    }
  }
  for (const text of ['x: !custom value', 'x: 1\n---\ny: 2', '<<: {x: 1}', 'x: .inf', 'x: .nan', '[a,b]: 3'])
    expect(() => document(text, 'a.yaml')).toThrow()
  for (const n of ['1e400', '9007199254740993']) {
    expect(() => document('{"x":' + n + '}')).toThrow()
    expect(literalConfig('x.ts', 'export default {x:' + n + '}')).toBeUndefined()
  }
  const root = fixture({ 'angular.json': '\uFEFF{\r\n//ok\r\n}' })
  writeFileSync(root + '/package.json', Buffer.from([123, 34, 255, 34, 58, 49, 125]))
  const data = snapshot(root, ['angular.json', 'package.json'], [])
  expect(data.files.has('angular.json')).toBe(true)
  expect(data.blocked.has('package.json')).toBe(true)
})
test('a wide YAML map preserves distinct keys and rejects a late nested duplicate', () => {
  const text = Array.from({ length: 8000 }, (_, i) => 'k' + i + ': ' + i).join('\n')
  expect(Object.keys(document(text, 'a.yaml'))).toHaveLength(8000)
  expect(() => document(text + '\nx: {a: 1, "a": 2}', 'a.yaml')).toThrow()
})
