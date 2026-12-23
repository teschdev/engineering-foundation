// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
import { symlinkSync, linkSync } from 'node:fs'
import { inventory } from '../../packages/discovery/src/index.js'
import { platformSupported } from '../../packages/infrastructure/src/index.js'
import { resolveConfig } from '../../packages/adapter-typescript/src/index.js'
import { fixture, audit } from './fixture.js'

test('strict manifests, JSONC comments and trailing commas, escaped duplicate keys', () => {
  const data = inventory(
    fixture({
      'package.json': '{"name":"x",}',
      'tsconfig.json': '{/* comment */"compilerOptions":{"strict":true,},}',
      'tsconfig.a.json': '{"strict":false,"str\\u0069ct":true}',
      'angular.json': '{// line\n"projects":{},}'
    })
  )
  expect([...data.files.keys()]).toEqual(['angular.json', 'tsconfig.json'])
  expect(data.issues.has('ambiguous-key')).toBe(true)
  expect(data.blocked.has('package.json')).toBe(true)
})
test('parser rejects excessive depth before constructing objects', () => {
  expect(
    inventory(fixture({ 'tsconfig.json': '{"a":'.repeat(80) + '1' + '}'.repeat(80) })).issues.has(
      'configuration-depth'
    )
  ).toBe(true)
})
test.each([
  ['win32', true],
  ['darwin', true],
  ['linux', false]
] as const)('fails closed without linux procfs %s', (platform, proc) => {
  expect(platformSupported(platform, proc)).toBe(false)
})
test('links to external sources and linked configs are blocked', () => {
  const outside = fixture({ 'secret.ts': 'secret', 'tsconfig.json': {} })
  const root = fixture({ 'package.json': {} })
  symlinkSync(outside + '/secret.ts', root + '/secret.ts')
  linkSync(outside + '/tsconfig.json', root + '/tsconfig.json')
  const data = inventory(root)
  expect(data.texts.size).toBe(0)
  expect(data.files.has('tsconfig.json')).toBe(false)
})
test.each([
  ['../tsconfig.json', 'blocked-base'],
  ['shared', 'blocked-base'],
  ['./tsconfig', 'inheritance-cycle'],
  ['./tsconfig.missing', 'configuration-unavailable']
])('inheritance rejects %s', (ref, issue) => {
  const data = inventory(fixture({ 'tsconfig.json': { extends: ref } }))
  expect(
    resolveConfig(
      { ...data, root: '.', workspace: true, owns: () => true, technologies: [] },
      'tsconfig.json',
      'compilerOptions'
    ).issues
  ).toContain(issue)
})
test('real inventory reaches the engine with independent failures', async () => {
  const check = {
    id: 'test.read',
    layer: 'verification',
    adapter: 'fixture',
    name: 'Read',
    description: 'Read data'
  } as const
  const report = await audit(fixture({ 'package.json': {} }), [
    {
      ...check,
      inspect(): void {
        throw Error('PRIVATE')
      }
    },
    {
      ...check,
      id: 'test.other',
      inspect(view, out): void {
        if (view.files.has('package.json')) out.fact('package.json', 'manifest')
      }
    }
  ])
  expect(report.run?.results).toHaveLength(2)
  expect(report.run?.diagnostics.map((d) => d.code)).toEqual(['execution-error', 'execution-error'])
  expect(JSON.stringify(report)).not.toContain('PRIVATE')
})
