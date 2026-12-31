// SPDX-License-Identifier: MPL-2.0
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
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
  const heir = (compilerOptions: object, base: unknown = './tsconfig.json'): object => ({
    extends: base,
    compilerOptions
  })
  test.each<[string, Files]>([
    [
      'a base has another name',
      {
        'tsconfig.app.json': heir({}, ['./tsconfig.json', './config/loose.json']),
        'config/loose.json': { compilerOptions: { strict: false } }
      }
    ],
    [
      'the chain passes through another name',
      {
        'tsconfig.app.json': heir({}, './config/base.json'),
        'config/base.json': heir({ strictNullChecks: false }, '../tsconfig.json')
      }
    ],
    ['a base uses backslashes', { 'tsconfig.app.json': heir({ strict: false }, '.\\tsconfig.json') }],
    ['an heir unsets the option with null', { 'tsconfig.app.json': heir({ strict: null }) }],
    ['a configuration has another naming style', { 'app.tsconfig.json': heir({ strict: false }) }],
    ['a sibling cannot be parsed', { 'tsconfig.app.json': '{"extends":"./tsconfig.json","a":1,"a":2}' }],
    [
      'a build tool names a configuration that is not there',
      { 'project.json': { targets: { build: { options: { tsConfig: 'config/build.json' } } } } }
    ]
  ])('proposes nothing when %s', async (_name, files) => {
    expect(paths(await plan(project(files)))).toEqual([])
  })
  test('repeated bases are evaluated once', async () => {
    const chain: Files = {}
    for (let i = 0; i < 30; i++) {
      const next = i === 29 ? './tsconfig.json' : `./tsconfig.d${i + 1}.json`
      chain[`tsconfig.d${i}.json`] = { extends: [next, next] }
    }
    expect(paths(await plan(project(chain)))).toEqual(['tsconfig.json'])
  }, 20000)
  test('a linked configuration or directory stops the proposal', async () => {
    for (const name of ['app.tsconfig.json', 'linked']) {
      const root = project()
      symlinkSync(temporary(), join(root, name))
      expect(paths(await plan(root))).toEqual([])
    }
  })
  test('a configuration deeper than the walk stops the proposal', async () => {
    const deep = 'a/b/c/d/e/f/g/h/i/j/k/l/m/tsconfig.json'
    expect(paths(await plan(project({ [deep]: heir({ strict: false }) })))).toEqual([])
  })
  test('understands the path tokens of build tools', async () => {
    const tool = (tsConfig: string): object => ({ targets: { build: { options: { tsConfig } } } })
    for (const reference of ['{projectRoot}/tsconfig.app.json', '{workspaceRoot}/tsconfig.app.json']) {
      const result = await plan(project({ 'project.json': tool(reference), 'tsconfig.app.json': heir({}) }))
      expect(paths(result)).toEqual(['tsconfig.json'])
    }
  })
  test('a plain script package below does not borrow the root file', async () => {
    const result = await plan(project({ 'scripts/package.json': { type: 'commonjs' } }))
    expect(paths(result)).toEqual(['tsconfig.json'])
  })
  test('an heir that turns the setting back on does not conflict', async () => {
    const result = await plan(
      project({
        'tsconfig.loose.json': { compilerOptions: { strict: false } },
        'tsconfig.app.json': heir({}, ['./tsconfig.loose.json', './tsconfig.json'])
      })
    )
    expect(paths(result)).toEqual(['tsconfig.json'])
  })
  test('does not fall back to the root file for a project without its own', async () => {
    const result = await plan(
      project({
        'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
        'apps/api/package.json': { name: 'api', devDependencies: { typescript: '5.9.3' } },
        'apps/api/tsconfig.app.json': { compilerOptions: { strict: false } }
      })
    )
    const api = result.content.intents.filter(
      (i) => i.target.scope.kind === 'project' && i.target.scope.projectId === 'project:apps/api'
    )
    expect(api.every((i) => i.operationId === null)).toBe(true)
  })
  test('a project in another ecosystem does not share the file', async () => {
    expect(paths(await plan(project({ 'scripts/pyproject.toml': '' })))).toEqual(['tsconfig.json'])
  })
  test('a lockfile that disagrees with the installed version proves nothing', async () => {
    const lock = { lockfileVersion: 3, packages: { '': {}, 'node_modules/typescript': { version: '6.0.3' } } }
    expect(paths(await plan(project({ 'package-lock.json': lock })))).toEqual([])
  })
  const off = '{\n  "compilerOptions": {\n    "strict": false\n  }\n}\n'
  test('TypeScript 6 with nothing written is already strict', async () => {
    const result = await plan(project({}, '6.0.3'))
    expect(strict(result)).toEqual([])
    expect(paths(result)).toEqual([])
  })
  test('a false written on TypeScript 6 is proposed for replacement', async () => {
    const result = await plan(project({ 'tsconfig.json': off }, '6.0.3'))
    expect(strict(result)).toEqual(['assisted'])
    expect(result.content.operations[0]).toMatchObject({
      effect: { kind: 'replace-boolean', path: 'tsconfig.json' },
      preview: { before: false, addedLine: '"strict": true', line: 3 }
    })
    await expect(checkPlan(result)).resolves.toBeUndefined()
  })
  test('the same false on TypeScript 5 stays a decision someone made', async () => {
    const result = await plan(project({ 'tsconfig.json': off }))
    expect(strict(result)).toEqual(['conflicting'])
    expect(paths(result)).toEqual([])
  })
  test('a base that turns it off keeps it for a person', async () => {
    const files = { 'tsconfig.json': off, 'tsconfig.app.json': heir({ strict: false }) }
    expect(paths(await plan(project(files, '6.0.3')))).toEqual([])
  })
  const solution = (references: unknown, more: Files = {}): Files => ({
    'tsconfig.json': JSON.stringify({ compilerOptions: { a: 1 }, files: [], references }, null, 2),
    'tsconfig.app.json': heir({}),
    'tsconfig.spec.json': heir({}),
    ...more
  })
  const both = [{ path: './tsconfig.app.json' }, { path: 'tsconfig.spec.json' }]
  test('proposes on a solution file that every referenced configuration extends', async () => {
    expect(paths(await plan(project(solution(both))))).toEqual(['tsconfig.json'])
  })
  test.each<[string, Files]>([
    ['there are no references', solution(undefined)],
    ['the references are empty', solution([])],
    ['one does not extend it', solution(both, { 'tsconfig.spec.json': { compilerOptions: {} } })],
    [
      'one is a directory',
      solution([{ path: './app' }], { 'app/tsconfig.json': heir({}, '../tsconfig.json') })
    ],
    [
      'a referenced file points to one that does not extend it',
      solution(both, {
        'tsconfig.app.json': { extends: './tsconfig.json', references: [{ path: './tsconfig.lib.json' }] },
        'tsconfig.lib.json': { compilerOptions: {} }
      })
    ],
    [
      'a build tool uses one that does not extend it',
      solution(both, {
        'angular.json': {
          version: 1,
          projects: { a: { root: '', architect: { x: { options: { tsConfig: 'tsconfig.worker.json' } } } } }
        },
        'tsconfig.worker.json': { include: ['worker'] }
      })
    ],
    ['one is missing', solution([...both, { path: './tsconfig.e2e.json' }])],
    ['one is not a path', solution([...both, {}])],
    ['one points to itself', solution([...both, { path: './tsconfig.json' }])],
    ['one turns the setting off', solution(both, { 'tsconfig.spec.json': heir({ strict: false }) })]
  ])('leaves a solution file alone when %s', async (_name, files) => {
    expect(paths(await plan(project(files)))).toEqual([])
  })
  test('does not call a solution file satisfied when a referenced one misses the setting', async () => {
    const root = JSON.stringify({
      compilerOptions: { strict: true },
      files: [],
      references: [{ path: './tsconfig.app.json' }]
    })
    const result = await plan(
      project({ 'tsconfig.json': root, 'tsconfig.app.json': { compilerOptions: {} } })
    )
    expect(strict(result)).toEqual(['investigation-required'])
  })
  test('proposes on a configuration that has comments', async () => {
    const config = '/* x */\n{\n  "compilerOptions": {\n    // y\n    "a": 1\n  }\n}'
    expect(paths(await plan(project({ 'tsconfig.json': config })))).toEqual(['tsconfig.json'])
  })
  test.each<[string, Files, string, string]>([
    [
      'inherits from a package',
      { 'tsconfig.json': { extends: '@tsconfig/node24', compilerOptions: {} } },
      '5.9.3',
      'investigation-required'
    ],
    ['uses a release that is not covered', {}, '7.0.0', 'investigation-required'],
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
