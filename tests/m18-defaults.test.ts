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
