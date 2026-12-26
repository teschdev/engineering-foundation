// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict'
import test from 'node:test'

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)

// Input is an already decoded synthetic JSON value. No target code or I/O.
function phpunitEntry(manifest) {
  if (!record(manifest)) return 'unknown'
  if (!Object.hasOwn(manifest, 'require-dev')) return 'no direct entry'
  const section = manifest['require-dev']
  if (!record(section)) return 'unknown'
  if (!Object.hasOwn(section, 'phpunit/phpunit')) return 'no direct entry'
  const value = section['phpunit/phpunit']
  return typeof value === 'string' && value.trim() ? 'nonempty declaration' : 'unknown'
}

for (const [name, input, expected] of [
  ['direct entry', { 'require-dev': { 'phpunit/phpunit': '^11' } }, 'nonempty declaration'],
  ['script alone', { scripts: { test: 'phpunit' } }, 'no direct entry'],
  ['different package', { 'require-dev': { 'example/phpunit': '*' } }, 'no direct entry'],
  ['missing observation', undefined, 'unknown'],
  ['malformed section', { 'require-dev': [] }, 'unknown'],
  ['empty constraint', { 'require-dev': { 'phpunit/phpunit': ' ' } }, 'unknown']
]) {
  test(name, () => assert.equal(phpunitEntry(input), expected))
}
