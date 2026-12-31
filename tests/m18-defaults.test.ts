// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
import { evaluate } from './m4/fixture.js'

const project = (typescript: string, core: string, options = {}, angular = {}): Record<string, unknown> => ({
  'package.json': { dependencies: { '@angular/core': core, typescript } },
  'package-lock.json': {
    lockfileVersion: 3,
    packages: {
      '': {},
      'node_modules/@angular/core': { version: core },
      'node_modules/typescript': { version: typescript }
    }
  },
  'tsconfig.json': { compilerOptions: options, angularCompilerOptions: angular }
})
async function read(
  id: string,
  files: Record<string, unknown>,
  key: string
): Promise<{ flag: Readonly<Record<string, unknown>> | undefined }> {
  const entry = await evaluate(id, files)
  return { flag: entry.result.evidence.find((e) => e.payload?.key === key)?.payload }
}
const types = 'quality.type-safety'
const templates = 'angular.template-type-safety'

test('TypeScript 6 is strict when nothing says otherwise', async () => {
  const found = await read(types, project('6.0.3', '22.0.0'), 'strict')
  expect(found.flag).toMatchObject({ value: true, byDefault: true })
})

test('a written false still turns TypeScript 6 strictness off', async () => {
  const found = await read(types, project('6.0.3', '22.0.0', { strict: false }), 'noImplicitAny')
  expect(found.flag).toMatchObject({ value: false, fromGroup: true })
  expect(found.flag).not.toHaveProperty('byDefault')
})

test('TypeScript 5 with nothing written stays unspecified', async () => {
  const found = await read(types, project('5.9.3', '21.0.0'), 'strict')
  expect(found.flag).toBeUndefined()
})

test('Angular 22 checks templates strictly unless told otherwise', async () => {
  expect((await read(templates, project('6.0.3', '22.0.0'), 'strictTemplates')).flag).toMatchObject({
    value: true,
    byDefault: true
  })
  const off = await read(
    templates,
    project('6.0.3', '22.0.0', {}, { strictTemplates: false }),
    'strictTemplates'
  )
  expect(off.flag).toMatchObject({ value: false })
  expect((await read(templates, project('5.9.3', '21.0.0'), 'strictTemplates')).flag).toBeUndefined()
})

test.each([
  ['6.0.3', true],
  ['5.9.3', false]
])('Angular 22 with TypeScript %s', async (typescript, compatible) => {
  const entry = await evaluate('angular.compatibility', project(typescript, '22.3.4'))
  const pairs = entry.result.evidence.filter(
    (e) => e.description === 'compatibility-pair' && e.payload?.name === 'typescript'
  )
  expect(pairs.length).toBeGreaterThan(0)
  expect(pairs.every((e) => e.payload?.compatible === compatible)).toBe(true)
})

test('a default is not borrowed from the root by a project on an older release', async () => {
  const lock = (ts: string, core: string): Record<string, unknown> => ({
    'node_modules/typescript': { version: ts },
    'node_modules/@angular/core': { version: core }
  })
  const files = {
    ...project('6.0.3', '22.0.0'),
    'package.json': { workspaces: ['packages/*'], dependencies: { '@angular/core': '22.0.0' } },
    'package-lock.json': {
      lockfileVersion: 3,
      packages: {
        '': {},
        ...lock('6.0.3', '22.0.0'),
        'packages/old': {},
        'packages/old/node_modules/typescript': { version: '5.9.3' },
        'packages/old/node_modules/@angular/core': { version: '21.0.0' }
      }
    },
    'packages/old/package.json': { dependencies: { '@angular/core': '21.0.0', typescript: '5.9.3' } },
    'packages/old/tsconfig.json': {}
  }
  for (const [id, key] of [
    [types, 'strict'],
    [templates, 'strictTemplates']
  ] as const) {
    const entry = await evaluate(id, files)
    const old = entry.result.evidence.filter(
      (e) => e.payload?.key === key && e.source === 'packages/old/tsconfig.json'
    )
    expect(old).toEqual([])
  }
})

test('an installed release that disagrees with the lockfile gives no default', async () => {
  const files = {
    ...project('5.9.3', '21.0.0'),
    'node_modules/typescript/package.json': { name: 'typescript', version: '6.0.3' },
    'node_modules/@angular/core/package.json': { name: '@angular/core', version: '22.0.0' }
  }
  expect((await read(types, files, 'strict')).flag).toBeUndefined()
  expect((await read(templates, files, 'strictTemplates')).flag).toBeUndefined()
})

test('TypeScript 6 reads several bases', async () => {
  const files = {
    ...project('6.0.3', '22.0.0'),
    'tsconfig.json': { extends: ['./tsconfig.a.json'] },
    'tsconfig.a.json': {}
  }
  expect((await read(types, files, 'strict')).flag).toMatchObject({ value: true })
})

test('a configuration in no detected project follows the root release', async () => {
  const entry = await evaluate(types, {
    ...project('6.0.3', '22.0.0'),
    'angular.json': {
      version: 1,
      projects: {
        app: {
          root: 'projects/app',
          architect: {
            build: { builder: '@angular/build:application', options: { tsConfig: 'tsconfig.app.json' } }
          }
        }
      }
    },
    'tsconfig.app.json': { extends: './tsconfig.json' }
  })
  const outside = entry.result.evidence.filter(
    (e) => e.payload?.key === 'strict' && e.source === 'tsconfig.app.json'
  )
  expect(outside.length).toBeGreaterThan(0)
})
