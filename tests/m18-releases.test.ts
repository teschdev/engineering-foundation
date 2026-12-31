// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
import { releases } from '../packages/assessment/src/releases.js'
import { uncovered } from '../scripts/releases.mjs'
import { evaluate } from './m4/fixture.js'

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

// The job reads one table and the audit has its own limits. Widening only the table must fail here.
const project = (core: string, typescript: string): Record<string, unknown> => ({
  'package.json': { dependencies: { '@angular/core': core, typescript } },
  'tsconfig.json': {},
  'package-lock.json': {
    lockfileVersion: 3,
    packages: {
      '': {},
      'node_modules/@angular/core': { version: core },
      'node_modules/typescript': { version: typescript }
    }
  }
})
const inTable = (technology: keyof typeof releases, version: string): boolean =>
  releases[technology].off.test(version) || releases[technology].on.test(version)

test.each(['5.9.3', '6.0.3', '6.1.0', '7.0.0', '8.0.0'])(
  'the audit reads TypeScript %s exactly when the table covers it',
  async (version) => {
    const entry = await evaluate('quality.type-safety', project('22.0.0', version))
    const read = !entry.result.assessment.limitations.includes('unsupported-typescript-version')
    expect(read).toBe(inTable('typescript', version))
    const byDefault = entry.result.evidence.some((e) => e.payload?.byDefault === true)
    expect(byDefault).toBe(releases.typescript.on.test(version))
  }
)

test.each(['17.0.0', '21.0.0', '22.0.0', '23.0.0', '24.0.0'])(
  'the audit knows Angular %s exactly when the table covers it',
  async (version) => {
    const found = await evaluate('angular.compatibility', project(version, '6.0.3'))
    const known = !found.result.assessment.limitations.includes('unsupported-core')
    expect(known).toBe(inTable('angular', version))
    const templates = await evaluate('angular.template-type-safety', project(version, '6.0.3'))
    const byDefault = templates.result.evidence.some((e) => e.payload?.byDefault === true)
    expect(byDefault).toBe(releases.angular.on.test(version))
  }
)
