// SPDX-License-Identifier: MPL-2.0
import { afterEach, beforeEach, expect, test } from 'vitest'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { discover } from '../packages/discovery/src/index.js'
import { limits } from '../packages/infrastructure/src/index.js'
import { engine, implementation } from './core/fixtures.js'

let sandbox: string
let root: string
beforeEach(() => {
  sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'eft-m3-')))
  root = join(sandbox, 'target')
  mkdirSync(root)
})
afterEach(() => rmSync(sandbox, { recursive: true, force: true }))

function put(path: string, value: unknown): void {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}
function workspace(): NonNullable<ReturnType<typeof discover>['workspace']> {
  const result = discover(root)
  if (!result.workspace) throw Error(result.limitations.join(','))
  return result.workspace
}

test('empty and missing roots are explicit', () => {
  expect(discover(root)).toEqual({ limitations: ['unrecognized-workspace'] })
  expect(discover(join(root, 'missing')).limitations).toContain('invalid-root')
})

test('standalone JavaScript project and scoped tooling', () => {
  put('package.json', { name: 'demo', devDependencies: { eslint: '9.0.1', vitest: '^4' } })
  expect(workspace().projects[0]).toMatchObject({ relativePath: '.', name: 'demo' })
  expect(workspace().technologies.map(t => t.id)).toEqual(['eslint', 'javascript', 'vitest'])
})

test('standalone TS, no compiler execution or version inference', () => {
  put('tsconfig.json', { extends: '../other', compilerOptions: { plugins: [{ name: 'outside' }] } })
  expect(workspace().projects[0]?.technologies).toMatchObject([{ id: 'typescript',
    declaredVersion: { state: 'unknown' }, installedVersion: { state: 'unknown' } }])
})

test('deduplicated npm, Angular and Nx contexts pass M2 runtime validation', async () => {
  put('package.json', { workspaces: ['apps/*', 'libs/*'], dependencies: { '@angular/core': '^20.0.0' } })
  put('apps/ui/package.json', { name: 'web' })
  put('apps/ui/tsconfig.json', {})
  put('apps/ui/project.json', { projectType: 'application' })
  put('libs/shared/project.json', { projectType: 'library' })
  put('nx.json', {})
  put('ignored/package.json', {})
  const projects = { shared: { root: 'libs/shared', projectType: 'library' },
    ui: { root: 'apps/ui', projectType: 'application' } }
  put('angular.json', { projects })
  const first = workspace()
  expect(first.projects.map(p => [p.name, p.kind])).toEqual([['ui', 'application'], ['shared', 'library']])
  expect(first.projects[0]?.technologies.map(t => t.id)).toEqual(['angular', 'javascript', 'typescript'])
  expect(first.projects[1]?.technologies[0]?.declaredVersion).toMatchObject({ value: '^20.0.0' })
  put('angular.json', { projects: { ui: projects.ui, shared: projects.shared } })
  expect(workspace()).toEqual(first)
  const run = await engine(implementation()).run({ workspace: first, scopes: first.projects.map(p =>
    ({ kind: 'project', projectId: p.id, workspaceId: first.id })) })
  expect(run.diagnostics).toEqual([])
  expect(run.results).toHaveLength(2)
})

test.each([2, 3])('npm lock v%i keeps three distinct sources', lockfileVersion => {
  put('package.json', { dependencies: { '@angular/core': '^19.0.0' } })
  put('package-lock.json', { lockfileVersion, packages: { 'node_modules/@angular/core': { version: '19.2.0' } } })
  put('node_modules/@angular/core/package.json', { name: '@angular/core', version: '19.1.0' })
  expect(workspace().technologies[0]).toMatchObject({
    declaredVersion: { state: 'known', value: '^19.0.0', source: 'package.json' },
    resolvedVersion: { state: 'known', value: '19.2.0', source: 'package-lock.json#packages/node_modules/@angular/core' },
    installedVersion: { state: 'known', value: '19.1.0', source: 'node_modules/@angular/core/package.json' }
  })
})

test('pnpm v9 selects importer and strips peer suffix', () => {
  put('pnpm-workspace.yaml', "packages:\n  - 'packages/*'\n")
  put('packages/a/package.json', { devDependencies: { typescript: '~5.9' } })
  put('other/package.json', {})
  put('pnpm-lock.yaml', "lockfileVersion: '9.0'\nimporters:\n  packages/a:\n    devDependencies:\n      typescript:\n        version: 5.9.3(peer@1.0.0)\n")
  expect(workspace().projects).toHaveLength(1)
  expect(workspace().projects[0]?.technologies[1]?.resolvedVersion).toEqual({
    state: 'known', value: '5.9.3', source: 'pnpm-lock.yaml#importers/packages/a/typescript' })
})

test('conflicting declarations, locks and mismatched installed package stay unknown', () => {
  put('package.json', { dependencies: { typescript: '5' }, devDependencies: { typescript: '4' } })
  put('package-lock.json', { lockfileVersion: 3 })
  put('pnpm-lock.yaml', "lockfileVersion: '9.0'")
  put('node_modules/typescript/package.json', { name: 'other', version: '5.9.3' })
  expect(discover(root).limitations).toEqual(['ambiguous-declaration', 'ambiguous-lock', 'installed-name-mismatch'])
  const unknown = { state: 'unknown' }
  expect(workspace().technologies[1]).toMatchObject({
    declaredVersion: unknown, installedVersion: unknown, resolvedVersion: unknown })
})

test('no code execution, mutation or leakage through diagnostics and version fields', () => {
  const marker = join(sandbox, 'executed')
  const code = "require('node:fs').writeFileSync(" + JSON.stringify(marker) + ", 'executed')"
  put('eslint.config.cjs', code)
  put('package.json', { scripts: { prepare: 'node eslint.config.cjs' },
    dependencies: { typescript: 'https://TOKEN_SENTINEL@host/private' } })
  put('tsconfig.json', code)
  put('.env', 'TOKEN_SENTINEL')
  const contents = (): string[][] => readdirSync(root).sort().map(name => [name, readFileSync(join(root, name), 'utf8')])
  const before = contents()
  const result = discover(root)
  expect(result.limitations).toEqual(['unreadable-or-invalid', 'unsupported-version'])
  expect(JSON.stringify(result)).not.toContain('TOKEN_SENTINEL')
  expect(JSON.stringify(result)).not.toContain(sandbox)
  expect(existsSync(marker)).toBe(false)
  expect(contents()).toEqual(before)
})

test('links, hard links, traversal and cycles cannot supply evidence', () => {
  put('../outside/package.json', { name: 'external' })
  put('inside/package.json', { name: 'local' })
  symlinkSync(join(sandbox, 'outside'), join(root, 'external'), 'junction')
  symlinkSync(root, join(root, 'cycle'), 'junction')
  symlinkSync(join(root, 'inside'), join(root, 'alias'), 'junction')
  linkSync(join(sandbox, 'outside/package.json'), join(root, 'package.json'))
  put('angular.json', { projects: { bad: { root: '../outside' }, absolute: { root: sandbox },
    link: { root: 'external' } } })
  expect(discover(root).limitations).toEqual(['unavailable-project-root', 'unsafe-file', 'unsafe-path'])
  expect(workspace().projects.map(p => p.relativePath)).toEqual(['inside'])
  expect(discover(join(root, 'external')).workspace).toBeUndefined()
})

test('blocked installed dependency cannot inherit a hoisted version', () => {
  put('node_modules/typescript/package.json', { name: 'typescript', version: '5.0.0' })
  put('app/tsconfig.json', {})
  put('../outside/typescript/package.json', { name: 'typescript', version: '6.0.0' })
  symlinkSync(join(sandbox, 'outside'), join(root, 'app/node_modules'), 'junction')
  expect(workspace().projects[0]?.technologies[0]?.installedVersion.state).toBe('unknown')
  expect(discover(root).limitations).toContain('unsafe-path')
})

test.each(['a: &a [1]\nb: *a', '!!js/function "bad"', 'packages: ['])('rejects unsafe YAML %s', text => {
  put('pnpm-workspace.yaml', text)
  expect(discover(root).limitations).toContain('unreadable-or-invalid')
})

test('ambiguous project declarations are stable and incomplete', () => {
  put('angular.json', { projects: { a: { root: '', projectType: 'application' },
    b: { root: '.', projectType: 'library' } } })
  expect(discover(root).limitations).toContain('ambiguous-project')
  expect(workspace().projects).toMatchObject([{ kind: 'unknown' }])
})

test('depth, per-file and total bytes are bounded', () => {
  put('deep/'.repeat(limits.depth + 1) + 'package.json', {})
  put('package.json', ' '.repeat(limits.file + 1))
  const padded = '{}'.padEnd(limits.file)
  for (let i = 0; i <= limits.total / limits.file; i++) put('p' + i + '/package.json', padded)
  expect(discover(root).limitations).toEqual(['depth-limit', 'file-limit', 'total-limit'])
  expect(workspace().projects).toHaveLength(limits.total / limits.file)
})

test('entry overflow discards partial results', () => {
  put('package.json', {})
  for (let i = 0; i < limits.entries; i++) put('entry' + i, '')
  expect(discover(root)).toEqual({ limitations: ['entry-limit', 'unrecognized-workspace'] })
}, 20000)

test('a symlink at the installed manifest itself blocks fallback to root', () => {
  put('node_modules/typescript/package.json', { name: 'typescript', version: '5.9.3' })
  put('apps/web/package.json', { dependencies: { typescript: '^5' } })
  put('../hidden.json', { name: 'typescript', version: '6.0.0' })
  mkdirSync(join(root, 'apps/web/node_modules/typescript'), { recursive: true })
  symlinkSync(join(sandbox, 'hidden.json'), join(root, 'apps/web/node_modules/typescript/package.json'))
  expect(workspace().projects[0]?.technologies[1]?.installedVersion).toEqual({ state: 'unknown' })
  expect(discover(root).limitations).toContain('unsafe-path')
})

test('nearest installed dependency wins over workspace root', () => {
  put('node_modules/typescript/package.json', { name: 'typescript', version: '5.9.3' })
  put('apps/node_modules/typescript/package.json', { name: 'typescript', version: '5.8.1' })
  put('apps/ui/tsconfig.json', { extends: '../base' })
  expect(workspace().projects[0]?.technologies[0]?.installedVersion).toEqual({
    state: 'known', value: '5.8.1', source: 'apps/node_modules/typescript/package.json' })
  expect(discover(root).limitations).toContain('unresolved-ts-config')
})

test('unsupported locks and workspace syntax do not supply versions or match unrelated projects', () => {
  put('package.json', { workspaces: ['**/*'], dependencies: { typescript: '^5' } })
  put('package-lock.json', { lockfileVersion: 1, packages: { 'node_modules/typescript': { version: '5.0.0' } } })
  put('other/package.json', {})
  expect(workspace().projects).toEqual([])
  expect(workspace().technologies[1]?.resolvedVersion).toEqual({ state: 'unknown' })
  expect(discover(root).limitations).toEqual(['unsupported-lock', 'unsupported-workspaces'])
})

function nestedNpm(): void {
  put('apps/web/package.json', { dependencies: { typescript: '~5.8.0' } })
  put('package-lock.json', { lockfileVersion: 3, packages: {
    'apps/node_modules/typescript': { version: '5.8.3' },
    'node_modules/typescript': { version: '5.9.3' }
  } })
}

test('npm resolves the intermediate ancestor and reports its exact source', () => {
  nestedNpm()
  expect(workspace().projects[0]?.technologies[1]?.resolvedVersion).toEqual({
    state: 'known', value: '5.8.3', source: 'package-lock.json#packages/apps/node_modules/typescript' })
})

test('a project lock takes precedence over the workspace lock', () => {
  nestedNpm()
  put('apps/web/package-lock.json', { lockfileVersion: 2, packages: {
    'node_modules/typescript': { version: '5.8.2' }
  } })
  expect(workspace().projects[0]?.technologies[1]?.resolvedVersion).toEqual({
    state: 'known', value: '5.8.2', source: 'apps/web/package-lock.json#packages/node_modules/typescript' })
})

test.each(['{', '{}', '{"lockfileVersion":3,"packages":{}}'])('incomplete nested lock blocks fallback %s', lock => {
  nestedNpm()
  put('apps/package-lock.json', lock)
  expect(workspace().projects[0]?.technologies[1]?.resolvedVersion.state).toBe('unknown')
  expect(discover(root).limitations.length).toBeGreaterThan(0)
})

test.each(['5.9.3(peer@1.0.0', '5.9.3()', '5.9.3(peer@1.0.0)junk', '5.9.3(peer@bad)'])(
  'malformed pnpm reference stays unknown %s', reference => {
    put('package.json', { dependencies: { typescript: '^5' } })
    put('pnpm-lock.yaml', { lockfileVersion: '9.0', importers: {
      '.': { dependencies: { typescript: { version: reference } } }
    } })
    expect(workspace().technologies[1]?.resolvedVersion.state).toBe('unknown')
    expect(discover(root).limitations).toContain('unsupported-version')
  })

test('parent traversal requires a real directory even when the final canonical path agrees', () => {
  put('package.json', {})
  mkdirSync(join(root, 'child'))
  symlinkSync('child', join(root, 'alias'))
  for (const segment of ['missing', 'package.json', 'alias']) {
    expect(discover(root + '/' + segment + '/..').limitations, segment).toContain('invalid-root')
  }
  expect(discover(root + '/child/..')).toEqual(discover(root))
})
