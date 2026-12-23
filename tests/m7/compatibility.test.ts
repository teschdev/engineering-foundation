// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
import { audit, fixture } from '../m4/fixture.js'

test.each([
  ['17.3.0', '5.4.5', '18.19.1', 'module'],
  ['18.2.0', '5.5.4', '20.11.1', 'standalone'],
  ['19.2.0', '5.8.3', '22.0.0', 'ssr'],
  ['20.3.0', '5.9.3', '24.0.0', 'zoneless'],
  ['21.0.0', '5.9.3', '24.24.0', 'standalone']
] as const)('recognize %s with pinned declared pairs', async (angular, ts, node, style) => {
  const root = fixture({
    'package.json': {
      dependencies: {
        '@angular/core': angular,
        typescript: ts,
        rxjs: '7.8.2',
        ...(style === 'module' ? { 'zone.js': '0.14.0' } : {})
      }
    },
    '.node-version': node,
    'tsconfig.json': { compilerOptions: { strict: true }, angularCompilerOptions: { strictTemplates: true } },
    'angular.json': {
      projects: {
        app: {
          root: '',
          projectType: 'application',
          architect: {
            build: {
              builder: '@angular-devkit/build-angular:application',
              options: { tsConfig: 'tsconfig.json', ssr: style === 'ssr' }
            }
          }
        }
      }
    },
    'src/main.ts':
      style === 'module'
        ? '@NgModule({}) class Example {}'
        : 'const state = signal(0); bootstrapApplication(App,' +
          (style === 'zoneless' ? '{providers:[provideZonelessChangeDetection()]}' : '{}') +
          ')'
  })
  const { run } = await audit(root)
  const result = run?.results.find(
    (r) => r.scope.kind === 'workspace' && r.capabilityId === 'angular.compatibility'
  )
  const pairs = result?.result.evidence.filter((e) => e.description === 'compatibility-pair')
  expect(pairs?.map((e) => e.payload?.name).sort()).toEqual(['node', 'rxjs', 'typescript'])
  for (const pair of pairs ?? [])
    expect(pair.payload).toMatchObject({ compatible: true, origin: 'declaredVersion' })
  expect(result?.result.assessment.executionOutcome).toBe('not-run')
})
