// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
import { audit, evaluate, fixture } from './fixture.js'

const angularChecks = ['angular.compatibility', 'angular.template-type-safety']
const dependencies = { '@angular/core': '20.1.0', typescript: '5.8.3' }

test('Nx Angular executor selects both checks only for its owner', async () => {
  const report = await audit(
    fixture({
      'nx.json': {},
      'package.json': { dependencies },
      'apps/web/project.json': {
        targets: {
          build: {
            executor: '@nx/angular:application',
            options: { tsConfig: 'apps/web/tsconfig.app.json' }
          }
        }
      },
      'apps/web/tsconfig.app.json': { angularCompilerOptions: { strictTemplates: true } },
      'apps/api/project.json': { targets: { build: { executor: '@nx/js:tsc' } } },
      'apps/api/tsconfig.json': {}
    })
  )
  const web = report.workspace?.projects.find((p) => p.relativePath === 'apps/web')
  expect(web?.technologies.find((t) => t.id === 'angular')).toMatchObject({
    source: 'apps/web/project.json',
    declaredVersion: { value: '20.1.0', source: 'package.json' }
  })
  const results = report.run?.results.filter(
    (e) => e.scope.kind === 'project' && angularChecks.includes(e.capabilityId)
  )
  expect(results?.map((e) => e.capabilityId)).toEqual(angularChecks)
  for (const entry of results ?? []) expect(entry.scope).toMatchObject({ projectId: 'project:apps/web' })
  expect(
    results?.[0]?.result.evidence.some(
      (e) => e.payload?.name === 'typescript' && e.payload.compatible === true
    )
  ).toBe(true)
  expect(
    results?.[1]?.result.evidence.some(
      (e) =>
        e.source === 'apps/web/tsconfig.app.json' &&
        e.payload?.key === 'strictTemplates' &&
        e.payload.value === true
    )
  ).toBe(true)
  expect(
    report.workspace?.projects
      .find((p) => p.relativePath === 'apps/api')
      ?.technologies.some((t) => t.id === 'angular')
  ).toBe(false)
})

test.each(['@nx/angular:unknown', '@nx/angular:application-extra', null])(
  'inconclusive Nx executor %s preserves uncertainty',
  async (executor) => {
    const report = await audit(
      fixture({
        'nx.json': {},
        'package.json': { dependencies },
        'app/project.json': { targets: { build: { executor } } },
        'app/tsconfig.json': {}
      })
    )
    expect(
      report.run?.resolutions
        .filter((r) => r.scope.kind === 'project' && angularChecks.includes(r.capabilityId))
        .map((r) => r.reason)
    ).toEqual(['applicability-unknown', 'applicability-unknown'])
  }
)

test.each([
  ['direct', {}, { strictNullChecks: false, strictPropertyInitialization: true }],
  ['inherited', { strict: true, strictPropertyInitialization: true }, { strictNullChecks: false }],
  ['implicit null default', {}, { strictPropertyInitialization: true }],
  ['exact optional', { strictNullChecks: false }, { exactOptionalPropertyTypes: true }]
] as const)('invalid strict configuration %s preserves declarations only', async (_, base, options) => {
  const entry = await evaluate(
    'quality.type-safety',
    {
      'tsconfig.base.json': { compilerOptions: base },
      'app/tsconfig.json': { extends: '../tsconfig.base.json', compilerOptions: options }
    },
    'app'
  )
  expect(entry.result.assessment).toMatchObject({ status: 'partial', assurance: 'unknown' })
  expect(entry.result.assessment.limitations).toContain('requires-strict-null-checks')
  expect(entry.result.evidence.some((e) => e.description === 'effective-compiler-option')).toBe(false)
  for (const [key, value] of Object.entries({ ...base, ...options })) {
    expect(entry.result.evidence.find((e) => e.payload?.key === key)).toMatchObject({
      type: 'configuration',
      description: 'declared-compiler-option',
      payload: { value, origin: Object.hasOwn(options, key) ? 'app/tsconfig.json' : 'tsconfig.base.json' }
    })
  }
})

test.each([
  { strict: true, strictPropertyInitialization: true },
  { strict: true, strictNullChecks: false },
  { strictNullChecks: true, strictPropertyInitialization: true }
])('valid strict group %j', async (compilerOptions) => {
  const entry = await evaluate('quality.type-safety', { 'tsconfig.json': { compilerOptions } })
  expect(entry.result.assessment.assurance).toBe('verified')
})

test.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true]
] as const)(
  'property initialization with strictNullChecks=%s and inherited strict=%s',
  async (strictNullChecks, inherited) => {
    const entry = await evaluate(
      'quality.type-safety',
      {
        ...(inherited ? { 'tsconfig.base.json': { compilerOptions: { strict: true } } } : {}),
        'app/tsconfig.json': inherited
          ? { extends: '../tsconfig.base.json', compilerOptions: { strictNullChecks } }
          : { compilerOptions: { strict: true, strictNullChecks } }
      },
      'app'
    )
    expect(entry.result.assessment).toMatchObject({
      assurance: 'verified',
      status: 'completed',
      executionOutcome: 'not-run'
    })
    const options = entry.result.evidence.filter((e) => e.description === 'effective-compiler-option')
    expect(options.find((e) => e.payload?.key === 'strictPropertyInitialization')?.payload).toMatchObject({
      value: strictNullChecks,
      fromGroup: true,
      origin: inherited ? 'tsconfig.base.json' : 'app/tsconfig.json'
    })
    expect(options.find((e) => e.payload?.key === 'noImplicitAny')?.payload?.value).toBe(true)
  }
)

test('explicitly disabled property initialization overrides strict with null checks enabled', async () => {
  const entry = await evaluate('quality.type-safety', {
    'tsconfig.json': { compilerOptions: { strict: true, strictPropertyInitialization: false } }
  })
  expect(
    entry.result.evidence.find((e) => e.payload?.key === 'strictPropertyInitialization')?.payload
  ).toMatchObject({
    value: false,
    fromGroup: false
  })
})
