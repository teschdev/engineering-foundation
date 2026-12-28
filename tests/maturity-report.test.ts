// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { execute } from '../packages/application/src/index.js'
import { parse, run } from '../packages/cli/src/index.js'
import { render, validator } from '../packages/reporting/src/index.js'

const read = (path: string): object => JSON.parse(readFileSync(path, 'utf8')) as object
const domain = read('schemas/v1/domain.schema.json')
const validate = validator(domain, read('schemas/v1/report.schema.json'))
const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'eft-maturity-'))
  created.push(root)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}
const sample = {
  'package.json': JSON.stringify({
    name: 'sample',
    scripts: { test: 'vitest run' },
    devDependencies: { typescript: '5.9.3', vitest: '4.0.0' }
  }),
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, strictBindCallApply: false } }),
  'src/index.ts': 'export const value = 1\n',
  'android/build.gradle': '// generated\n'
}
async function report(root: string): Promise<string> {
  const { request } = parse(['report', root], '/', '1.0.0') as { request: Parameters<typeof execute>[0] }
  return render(await execute(request, { schema: domain }), 'summary', '1.0.0', validate)
}

describe.skipIf(process.platform !== 'linux')('maturity report', () => {
  test('is one page by layer, with files, exceptions and what is unknown', async () => {
    const root = project(sample)
    const state = (): string[] =>
      (readdirSync(root, { recursive: true }) as string[])
        .sort()
        .map((path) => path + ' ' + statSync(join(root, path)).mtimeMs)
    const before = state()
    const text = await report(root)
    expect(text).toContain('1. Code and architecture')
    expect(text).toContain('Has      TypeScript Strictness (tsconfig.json); off: strictBindCallApply')
    expect(text).toMatch(/Has {6}Unit Testing \(package\.json/u)
    expect(text).toMatch(/Unknown {2}.*Test Coverage/u)
    expect(text).not.toMatch(/score|%/iu)
    expect(text.split('\n').length).toBeLessThanOrEqual(60)
    expect(state()).toEqual(before)
  })
  test('gives a folder with nothing found one line, not a section', async () => {
    const text = await report(project(sample))
    expect(text).toContain('Also detected, nothing observed: android')
    expect(text).not.toContain('(android)')
  })
  test('shows a setting that fails the policy as a gap', async () => {
    const root = project({ ...sample, 'tsconfig.json': '{"compilerOptions":{"strict":false}}' })
    expect(await report(root)).toMatch(/Gap {6}TypeScript Strictness \(tsconfig\.json\)/u)
  })
  test('says found, not has, when the audit could not judge', async () => {
    const root = project({ ...sample, 'tsconfig.app.json': '{"extends":"@nope/base/tsconfig.json"}' })
    const text = await report(root)
    expect(text).toMatch(/Found {4}TypeScript Strictness/u)
    expect(text).not.toMatch(/Has {6}TypeScript Strictness/u)
  })
  test('names the absence of cycles, and cites no file the audit did not tie to one', async () => {
    expect(await report(project(sample))).toContain('Has      No circular dependencies')
    const root = project({
      ...sample,
      'src/a.ts': "import { b } from './b'\nexport const a = b\n",
      'src/b.ts': "import { a } from './a'\nexport const b = a\n"
    })
    // The audit records that there is a cycle, not which files form it.
    expect((await report(root)).split('\n')).toContain('   Gap      Circular Dependencies')
  })
  test('shows the root tooling of a monorepo and a nested project that has findings', async () => {
    const root = project({
      'package.json': JSON.stringify({
        name: 'root',
        private: true,
        workspaces: ['packages/*'],
        scripts: { test: 'vitest run' },
        devDependencies: { typescript: '5.9.3', vitest: '4.0.0' }
      }),
      'tsconfig.json': '{"compilerOptions":{"strict":true}}',
      'packages/api/package.json': JSON.stringify({ name: 'api', scripts: { lint: 'eslint .' } })
    })
    const text = await report(root)
    expect(text).toMatch(/Workspace\n[\s\S]*TypeScript Strictness/u)
    expect(text).toMatch(/Workspace\n[\s\S]*Unit Testing/u)
    expect(text).toContain('api (packages/api)')
  })
  test('shows a cycle and keeps member files out of the workspace of a monorepo', async () => {
    const root = project({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
      'tsconfig.json': '{"compilerOptions":{"strict":true}}',
      'scripts/x.ts': "import { y } from './y'\nexport const x = y\n",
      'scripts/y.ts': "import { x } from './x'\nexport const y = x\n",
      'packages/a/package.json': JSON.stringify({ name: 'a', devDependencies: { typescript: '5.9.3' } }),
      'packages/a/tsconfig.json': '{"compilerOptions":{"strict":false}}'
    })
    const [workspace, member] = (await report(root)).split('a (packages/a)')
    expect(workspace).toContain('Gap      Circular Dependencies')
    expect(workspace).not.toContain('packages/a/tsconfig.json')
    expect(member).toContain('Gap      TypeScript Strictness (packages/a/tsconfig.json)')
  })
  test('does not repeat in the workspace what belongs to a member', async () => {
    const root = project({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
      'packages/a/package.json': JSON.stringify({
        name: 'a',
        scripts: { test: 'vitest run' },
        devDependencies: { typescript: '5.9.3', vitest: '4.0.0' }
      }),
      'packages/a/tsconfig.json': '{"compilerOptions":{"strict":true}}',
      'packages/a/x.ts': "import { y } from './y'\nexport const x = y\n",
      'packages/a/y.ts': "import { x } from './x'\nexport const y = x\n",
      'packages/a/x.test.ts': "import { test } from 'vitest'\ntest.skip('x', () => {})\n"
    })
    const [workspace, member] = (await report(root)).split('a (packages/a)')
    expect(workspace).not.toMatch(/^ {3}(Gap|Found)|risk:/mu)
    expect(member).toContain('Gap      Circular Dependencies')
    expect(member).toContain('risk: skipped-test-syntax')
  })
  test('names only the offending file of a gap in a single project', async () => {
    const root = project({
      ...sample,
      'tsconfig.spec.json': '{"compilerOptions":{"strict":false}}',
      'tsconfig.a.json': '{"compilerOptions":{"strict":true}}'
    })
    expect(await report(root)).toContain('Gap      TypeScript Strictness (tsconfig.spec.json)')
  })
  test('notes a risk on the line it concerns', async () => {
    const root = project({
      ...sample,
      'src/a.test.ts': "import { test } from 'vitest'\ntest.skip('x', () => {})\n"
    })
    expect(await report(root)).toMatch(/Unit Testing .*; risk: skipped-test-syntax/u)
  })
  test('says when not everything was read', async () => {
    const root = project({ ...sample, 'packages/x/package.json': '{' })
    expect(await report(root)).toContain('Not everything was read (')
  })
  test('stays short with many projects', async () => {
    const many = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [
        `packages/p${i}/package.json`,
        JSON.stringify({ name: 'p' + i, scripts: { test: 'vitest run' } })
      ])
    )
    const text = await report(project({ ...sample, ...many }))
    expect(text).toContain('more project(s) not shown')
    expect(text.split('\n').length).toBeLessThan(140)
  })
  test('accepts the options that never change the output', () => {
    expect(() => parse(['report', '--no-color', '--non-interactive', '.'], '/', '1')).not.toThrow()
  })
  test.each([
    ['--format', 'json'],
    ['--layer', '1'],
    ['a', 'b']
  ])('takes no %s', async (...options) => {
    const errors: string[] = []
    const code = await run(['report', ...options], {
      cwd: '/',
      version: '1.0.0',
      domain: (): object => domain,
      render: (): string => '',
      out: (): Promise<void> => Promise.resolve(),
      error: (text): Promise<void> => Promise.resolve(void errors.push(text))
    })
    expect([code, errors.join('')]).toEqual([2, 'EFT_INVALID_ARGUMENTS: Check --help.\n'])
  })
})
