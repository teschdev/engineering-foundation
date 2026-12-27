// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { createChangePlanner, exportChangePlan } from '../packages/assessment/src/index.js'
import { checkPlan, type ChangePlan } from '../packages/core/src/index.js'

const schema = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8'))
const planner = createChangePlanner(schema, () => new Date('2026-01-01T00:00:00.000Z'))
const config = '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-planner-'))
  created.push(directory)
  return directory
}
type Files = Record<string, string | object>
function project(files: Files = {}, typescript = '5.9.3'): string {
  const root = temporary()
  const all: Files = {
    'package.json': { name: 'sample', devDependencies: { typescript } },
    'node_modules/typescript/package.json': { name: 'typescript', version: typescript },
    'tsconfig.json': config,
    'src/index.ts': 'export const value = 1\n',
    ...files
  }
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content))
  }
  return root
}
async function plan(root: string): Promise<ChangePlan> {
  return (await planner.plan({ root, eftVersion: '0.1.0' })).plan
}
const strict = (p: ChangePlan): readonly string[] =>
  p.content.intents
    .filter((i) => i.target.capabilityId === 'quality.type-safety' && i.target.scope.kind === 'project')
    .map((i) => i.classification)
const paths = (p: ChangePlan): readonly string[] => p.content.operations.map((o) => o.effect.path)
function listing(root: string): string[] {
  return (readdirSync(root, { recursive: true }) as string[])
    .sort()
    .map((p) => p + ' ' + statSync(join(root, p)).mtimeMs)
}

describe('planning from a real project', () => {
  test('an absent strict setting becomes one proposed insertion and nothing is touched', async () => {
    const root = project()
    const before = listing(root)
    const result = await plan(root)
    expect(paths(result)).toContain('tsconfig.json')
    expect(result.content.operations.find((o) => o.effect.path === 'tsconfig.json')?.preview).toMatchObject({
      addedLine: '    "strict": true,'
    })
    await expect(checkPlan(result)).resolves.toBeUndefined()
    await exportChangePlan(root, join(temporary(), 'plan.json'), result)
    expect(listing(root)).toEqual(before)
    expect(await plan(root)).toEqual(result)
  })
  test('missing documentation is left to investigate, never created from a passive search', async () => {
    const root = project()
    mkdirSync(join(root, 'docs'))
    const result = await plan(root)
    expect(paths(result)).toEqual(['tsconfig.json'])
    expect(
      result.content.intents.find((i) => i.target.capabilityId === 'documentation.architecture')
    ).toMatchObject({ classification: 'investigation-required', operationId: null })
  })
  test('proposes nothing when already strict or explicitly off', async () => {
    const on = await plan(project({ 'tsconfig.json': { compilerOptions: { strict: true } } }))
    expect(strict(on)).toEqual([])
    const off = await plan(project({ 'tsconfig.json': { compilerOptions: { strict: false } } }))
    expect(strict(off)).toEqual(['conflicting'])
    expect(paths(off)).toEqual([])
  })
  test.each<[string, Files]>([
    [
      'a sibling configuration turns a member off',
      { 'tsconfig.app.json': { extends: './tsconfig.json', compilerOptions: { strictNullChecks: false } } }
    ],
    [
      'another base of an heir turns it off',
      {
        'tsconfig.app.json': { extends: ['./tsconfig.json', './tsconfig.loose.json'] },
        'tsconfig.loose.json': { compilerOptions: { strict: false } }
      }
    ]
  ])('%s', async (_name, files) => {
    const result = await plan(project(files))
    expect(strict(result)).toEqual(['conflicting'])
    expect(paths(result)).toEqual([])
  })
  test.each<[string, Files, string, string]>([
    [
      'inherits from a package',
      { 'tsconfig.json': { extends: '@tsconfig/node24', compilerOptions: {} } },
      '5.9.3',
      'investigation-required'
    ],
    ['uses a newer major', {}, '6.0.3', 'investigation-required'],
    [
      'has comments',
      { 'tsconfig.json': '{\n  // x\n  "compilerOptions": {\n    "a": 1\n  }\n}' },
      '5.9.3',
      'investigation-required'
    ],
    [
      'is used by another directory',
      {
        'tools/tsconfig.build.json': { extends: '../tsconfig.json' },
        'tools/package.json': { name: 'tools' }
      },
      '5.9.3',
      'manual'
    ]
  ])('leaves it to a person when the configuration %s', async (_name, files, version, expected) => {
    const result = await plan(project(files, version))
    expect(strict(result)).toContain(expected)
    expect(paths(result)).toEqual([])
  })
  const angular = (version: string): Files => ({
    'package.json': {
      name: 'sample',
      dependencies: { '@angular/core': version },
      devDependencies: { typescript: '5.9.3' }
    },
    'node_modules/@angular/core/package.json': { name: '@angular/core', version },
    'angular.json': { projects: { sample: { root: '', projectType: 'application' } } },
    'tsconfig.json':
      '{\n  "compilerOptions": {\n    "strict": true\n  },\n  "angularCompilerOptions": {\n    "a": 1\n  }\n}\n',
    'tsconfig.app.json': { extends: './tsconfig.json' }
  })
  test('proposes strict templates for a supported Angular major only', async () => {
    const supported = await plan(project(angular('19.2.0')))
    expect(supported.content.operations.map((o) => o.effect)).toMatchObject([
      { path: 'tsconfig.json', key: 'angularCompilerOptions.strictTemplates' }
    ])
    expect(paths(await plan(project(angular('22.0.0'))))).toEqual([])
  })
})
