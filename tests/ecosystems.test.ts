// SPDX-License-Identifier: MPL-2.0
import { afterEach, beforeEach, expect, test } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { discover } from '../packages/discovery/src/index.js'
import { createAudit } from '../packages/assessment/src/index.js'

let root: string
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'eft-eco-'))) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

function put(path: string, text = 'not parsed {{{'): void {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}

test.each([
  ['composer.json', 'php'], ['pom.xml', 'java'], ['build.gradle.kts', 'java'], ['Cargo.toml', 'rust'],
  ['pyproject.toml', 'python'], ['go.mod', 'go'], ['Gemfile', 'ruby'], ['App.csproj', 'dotnet']
])('%s is recognized by presence, without parsing', (name, id) => {
  put(name)
  const result = discover(root)
  expect(result.limitations).toEqual([])
  expect(result.workspace?.technologies).toMatchObject([{ id, source: name,
    declaredVersion: { state: 'unknown' }, installedVersion: { state: 'unknown' } }])
  expect(result.workspace?.projects).toMatchObject([{ relativePath: '.', metadata: { source: name } }])
})

test('mixed repository keeps each project scoped', () => {
  put('package.json', JSON.stringify({ name: 'web' }))
  put('api/composer.json')
  const projects = discover(root).workspace?.projects
  expect(projects?.map(p => [p.relativePath, p.technologies.map(t => t.id)]))
    .toEqual([['.', ['javascript']], ['api', ['php']]])
})

test('dependency directories beside a manifest are not projects', () => {
  put('composer.json')
  put('vendor/acme/lib/composer.json')
  expect(discover(root).workspace?.projects.map(p => p.relativePath)).toEqual(['.'])
})

test('the same directory name is still walked without that manifest', () => {
  put('vendor/tool/go.mod')
  expect(discover(root).workspace?.projects.map(p => p.relativePath)).toEqual(['vendor/tool'])
})

test('a lookalike or linked manifest proves nothing', () => {
  put('composer.json.bak')
  put('real.txt')
  symlinkSync(join(root, 'real.txt'), join(root, 'go.mod'))
  const result = discover(root)
  expect(result.workspace).toBeUndefined()
  expect(result.limitations).toEqual(['unrecognized-workspace', 'unsafe-path'])
})

test('a marker does not promote a root container or an excluded package', () => {
  put('package.json', JSON.stringify({ workspaces: ['packages/*'] }))
  put('pyproject.toml')
  put('packages/a/package.json', '{}')
  put('examples/x/package.json', '{}')
  put('examples/x/go.mod')
  const workspace = discover(root).workspace
  expect(workspace?.projects.map(p => p.relativePath)).toEqual(['packages/a'])
  expect(workspace?.technologies.map(t => t.id)).toContain('python')
})

test('presence-only projects never push a workspace over the project limit', () => {
  put('package.json', JSON.stringify({ name: 'web' }))
  for (let i = 0; i < 128; i++) put('services/s' + i + '/go.mod')
  const result = discover(root)
  expect(result.limitations).toContain('ecosystem-project-limit')
  expect(result.workspace?.projects.map(p => p.relativePath)).toEqual(['.'])
})

test('an ignored manifest does not hide its neighbour directory', () => {
  put('go.mod/keep.txt')
  put('vendor/tool/composer.json')
  expect(discover(root).workspace?.projects.map(p => p.relativePath)).toEqual(['vendor/tool'])
})

test('a manifest beside TypeScript files keeps strictness unknown', async () => {
  put('requirements.txt')
  put('main.ts', 'export {}')
  const report = await createAudit(JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')))(root)
  const entry = report.run?.resolutions.find(r => r.capabilityId === 'quality.type-safety' && r.scope.kind === 'workspace')
  expect(JSON.stringify(entry)).toContain('insufficient-technology-signals')
})
