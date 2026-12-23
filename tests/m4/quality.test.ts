// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
import { evaluate } from './fixture.js'
const lint = 'quality.lint',
  types = 'quality.type-safety',
  templates = 'angular.template-type-safety',
  unit = 'quality.unit-tests',
  coverage = 'quality.test-coverage'
test.each([
  ['off', 0],
  [0, 0],
  ['error', 1],
  [1, 1]
] as const)('lint severity %s', async (level, enabled) => {
  const entry = await evaluate(lint, { '.eslintrc.json': { rules: { 'no-alert': level } } })
  expect(entry.result.evidence.find((e) => e.description === 'lint-rules')?.payload).toEqual({
    enabled,
    disabled: 1 - enabled
  })
})
test('flat literal overrides are declarative only', async () => {
  const entry = await evaluate(lint, {
    'eslint.config.mjs':
      "export default [{files:['*.ts'],rules:{'@typescript-eslint/no-explicit-any':'error'}}]"
  })
  expect(entry.result.evidence.some((e) => e.payload?.family === 'typescript')).toBe(true)
  expect(entry.result.assessment).toMatchObject({ status: 'partial', assurance: 'configured' })
})
test.each(['export default makeConfig()', 'invalid ! syntax'])('opaque executable %s', async (code) => {
  const entry = await evaluate(lint, { 'eslint.config.js': code })
  expect(entry.result.assessment.assurance).toBe('unknown')
})
const base = {
  'package.json': { dependencies: { '@angular/core': '19.2.0', typescript: '5.7.0' } },
  'angular.json': {
    projects: {
      app: { root: 'app', architect: { build: { options: { tsConfig: 'app/tsconfig.app.json' } } } }
    }
  },
  'tsconfig.json': { compilerOptions: { strict: true }, angularCompilerOptions: { strictTemplates: true } },
  'app/tsconfig.json': { extends: '../tsconfig.json' },
  'app/tsconfig.app.json': {
    extends: './tsconfig',
    compilerOptions: { strict: false, noImplicitAny: true },
    angularCompilerOptions: { strictTemplates: false }
  }
}
test('project strict override has its own scope and individual flags', async () => {
  const entry = await evaluate(types, base, 'app')
  const options = entry.result.evidence.filter((e) => e.source === 'app/tsconfig.app.json')
  expect(options.find((e) => e.payload?.key === 'strictNullChecks')?.payload?.value).toBe(false)
  expect(options.find((e) => e.payload?.key === 'noImplicitAny')?.payload?.value).toBe(true)
  expect(
    entry.result.evidence.find((e) => e.source === 'app/tsconfig.json' && e.payload?.key === 'strict')
      ?.payload
  ).toMatchObject({ origin: 'tsconfig.json', value: true })
  expect(entry.result.assessment.assurance).toBe('verified')
})
test('template build override wins over inherited strictTemplates', async () => {
  const entry = await evaluate(templates, base, 'app')
  expect(entry.result.evidence.find((e) => e.source === 'app/tsconfig.app.json')?.payload?.value).toBe(false)
  expect(entry.result.evidence.find((e) => e.source === 'app/tsconfig.json')?.payload?.value).toBe(true)
  expect(entry.result.assessment.executionOutcome).toBe('not-run')
})
test('TypeScript strict does not imply template safety', async () => {
  const entry = await evaluate(templates, {
    'package.json': base['package.json'],
    'tsconfig.json': { compilerOptions: { strict: true } }
  })
  expect(entry.result.assessment.assurance).toBe('unknown')
})
test('multiple bases require known version and later overrides win', async () => {
  const files = {
    'tsconfig.json': { extends: ['./tsconfig.a', './tsconfig.b'] },
    'tsconfig.a.json': { compilerOptions: { strict: true } },
    'tsconfig.b.json': { compilerOptions: { strict: false } }
  }
  const unknown = await evaluate(types, files)
  expect(unknown.result.assessment.limitations).toContain('unsupported-multiple-bases')
  const known = await evaluate(types, {
    ...files,
    'package.json': base['package.json'],
    'node_modules/typescript/package.json': { name: 'typescript', version: '5.7.0' }
  })
  expect(
    known.result.evidence.find((e) => e.source === 'tsconfig.json' && e.payload?.key === 'strict')?.payload
      ?.value
  ).toBe(false)
})
test.each(['./tsconfig', '../tsconfig', './tsconfig.missing', '@external/config'])(
  'unresolved inheritance %s',
  async (ref) => {
    for (const id of [types, templates]) {
      const entry = await evaluate(id, {
        'package.json': base['package.json'],
        'tsconfig.json': { ...base['tsconfig.json'], extends: ref }
      })
      expect(entry.result.assessment).toMatchObject({ assurance: 'unknown', status: 'partial' })
    }
  }
)
test.each(['vitest', 'jest', 'karma'])('ignored tests in %s', async (runner) => {
  const entry = await evaluate(unit, {
    'package.json': { scripts: { test: runner }, devDependencies: { [runner]: '1.0.0' } },
    'a.spec.ts': "it.skip('ignore',()=>{})"
  })
  expect(entry.result.assessment).toMatchObject({
    executionOutcome: 'not-run',
    availability: 'present',
    assurance: 'configured'
  })
  expect(entry.findings[0]?.code).toBe('skipped-test-syntax')
})
test('no runner inferred from test files alone', async () => {
  const entry = await evaluate(unit, { 'x.spec.ts': 'broken ! #' })
  expect(entry.result.assessment.availability).toBe('unknown')
})
test.each([true, false])('threshold declaration %s', async (enabled) => {
  const entry = await evaluate(coverage, {
    'vitest.config.ts': 'export default {test:{coverage:{enabled:' + enabled + ',thresholds:{lines:70}}}}'
  })
  expect(entry.result.evidence.find((e) => e.description === 'coverage-settings')?.payload).toMatchObject({
    enabled,
    thresholds: ['lines']
  })
  expect(entry.result.assessment.executionOutcome).toBe('not-run')
})
test('historical coverage cannot certify current state', async () => {
  const entry = await evaluate(coverage, {
    'coverage/coverage-summary.json': { total: { lines: { pct: 98 } } },
    'jest.config.json': { collectCoverage: true }
  })
  expect(entry.result.assessment.limitations).toEqual([
    'coverage-freshness-unknown',
    'no-global-threshold-observed'
  ])
  expect(entry.result.assessment.executionOutcome).toBe('not-run')
  expect(entry.result.evidence.find((e) => e.type === 'file')?.payload?.lines).toBe(98)
})

test('vitest run with arguments remains configured, never executed', async () => {
  const entry = await evaluate(unit, {
    'package.json': { devDependencies: { vitest: '4.1.5' }, scripts: { test: 'vitest run' } }
  })
  expect(entry.result.assessment).toMatchObject({ assurance: 'configured', executionOutcome: 'not-run' })
})
test('only disabled rules cannot establish active lint', async () => {
  const entry = await evaluate(lint, { '.eslintrc.json': { rules: { 'no-alert': 'off' } } })
  expect(entry.result.assessment.assurance).toBe('unknown')
})

test('project references do not become implicit inheritance', async () => {
  const entry = await evaluate(types, {
    'tsconfig.json': { references: [{ path: './lib' }] },
    'lib/tsconfig.json': { compilerOptions: { strict: true } }
  })
  expect(entry.result.evidence.some((e) => e.description === 'project-reference')).toBe(true)
  expect(entry.result.evidence.some((e) => e.source === 'tsconfig.json' && e.payload?.key === 'strict')).toBe(
    false
  )
})
