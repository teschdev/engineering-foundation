// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
import { uncovered } from '../scripts/releases.mjs'

const typescript = ['5.9.3', '6.0.3', '6.1.0', '6.1.0-beta', '7.1.2']

test('the releases of today are covered, TypeScript 7 aside', () => {
  expect(uncovered({ angular: '22.3.4', range: '>=6.0 <6.1', typescript })).toEqual([])
})
test.each([
  ['a new Angular major', '23.0.0', '>=6.0 <6.1', ['Angular 23.0.0']],
  [
    'an Angular that accepts a newer TypeScript',
    '22.9.0',
    '>=6.0 <6.2',
    ['TypeScript 6.1.0, which Angular 22.9.0 accepts']
  ],
  ['a range nothing satisfies', '22.3.4', '>=9', ['no TypeScript release satisfies >=9']]
])('%s is reported', (_name, angular, range, expected) => {
  expect(uncovered({ angular, range, typescript })).toEqual(expected)
})
