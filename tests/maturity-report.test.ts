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
    expect(text).toContain('Has       TypeScript Strictness (tsconfig.json); off: strictBindCallApply')
    expect(text).toMatch(/Has +Unit Testing \(package\.json/u)
    expect(text).toMatch(/Unknown +ESLint Configuration/u)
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
    expect(await report(root)).toMatch(/Gap +TypeScript Strictness \(tsconfig\.json\)/u)
  })
  test('says found, not has, when the audit could not judge', async () => {
    const root = project({ ...sample, 'tsconfig.app.json': '{"extends":"@nope/base/tsconfig.json"}' })
    const text = await report(root)
    expect(text).toMatch(/Found +TypeScript Strictness/u)
    expect(text).not.toMatch(/Has +TypeScript Strictness/u)
  })
  test('names the absence of cycles, and cites no file the audit did not tie to one', async () => {
    expect(await report(project(sample))).toContain('Has       No circular dependencies')
    const root = project({
      ...sample,
      'src/a.ts': "import { b } from './b'\nexport const a = b\n",
      'src/b.ts': "import { a } from './a'\nexport const b = a\n"
    })
    // The audit records that there is a cycle, not which files form it.
    expect((await report(root)).split('\n')).toContain('   Gap       Circular Dependencies')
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
    expect(text).toContain('Could not judge anything in: packages/api')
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
    expect(workspace).toContain('Gap       Circular Dependencies')
    expect(workspace).not.toContain('packages/a/tsconfig.json')
    expect(member).toContain('Gap       TypeScript Strictness (packages/a/tsconfig.json)')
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
    expect(member).toContain('Gap       Circular Dependencies')
    expect(member).toContain('risk: skipped-test-syntax')
  })
  test('names only the offending file of a gap in a single project', async () => {
    const root = project({
      ...sample,
      'tsconfig.spec.json': '{"compilerOptions":{"strict":false}}',
      'tsconfig.a.json': '{"compilerOptions":{"strict":true}}'
    })
    expect(await report(root)).toContain('Gap       TypeScript Strictness (tsconfig.spec.json)')
  })
  test('notes a risk on the line it concerns', async () => {
    const root = project({
      ...sample,
      'src/a.test.ts': "import { test } from 'vitest'\ntest.skip('x', () => {})\n"
    })
    expect(await report(root)).toMatch(/Unit Testing .*; risk: skipped-test-syntax/u)
  })
  test('fits a monorepo of many packages on the page', async () => {
    const members = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [
        [`packages/p${i}/package.json`, JSON.stringify({ name: 'p' + i, scripts: { test: 'vitest run' } })],
        [`packages/p${i}/tsconfig.json`, '{"compilerOptions":{"strict":false}}']
      ]).flat()
    )
    const root = project({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
      ...members
    })
    const text = await report(root)
    expect(text.split('\n').length).toBeLessThanOrEqual(60)
    expect(text).toMatch(/\d+ more project\(s\) not shown, \d+ with gaps/u)
    expect(text).toContain('Next steps')
  })
  test('hides no project with a gap while showing a clean one', async () => {
    const members = Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [
        [`packages/p${i}/package.json`, JSON.stringify({ name: 'p' + i, scripts: { test: 'vitest run' } })],
        [`packages/p${i}/tsconfig.json`, '{"compilerOptions":{"strict":false}}']
      ]).flat()
    )
    const root = project({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
      ...members,
      'packages/zz/package.json': '{"name":"zz"}',
      'packages/zz/ARCHITECTURE.md': '# Architecture\n'
    })
    const text = await report(root)
    expect(text).toContain('not shown')
    expect(text).not.toContain('zz (packages/zz)')
  })
  test('keeps what the workspace meets through a document of a member', async () => {
    const root = project({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
      'packages/docs/package.json': '{"name":"docs"}',
      'packages/docs/ARCHITECTURE.md': '# Architecture\n'
    })
    const [workspace] = (await report(root)).split('docs (packages/docs)')
    expect(workspace).toMatch(/Has +Architecture Documentation/u)
  })
  test('lists a few broken scripts and counts the rest', async () => {
    const scripts = Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['lint:' + i, 'eslint .']))
    const root = project({
      'package.json': JSON.stringify({ name: 'x', scripts }),
      'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {} } })
    })
    const text = await report(root)
    expect(text).toContain('27 more script(s)')
    expect(text.split('\n').length).toBeLessThanOrEqual(60)
  })
  test('meets the policy when only a fixture does not', async () => {
    const root = project({
      ...sample,
      'tsconfig.json': '{"compilerOptions":{"strict":true}}',
      'examples/loose/tsconfig.json': '{"compilerOptions":{"strict":false}}'
    })
    expect(await report(root)).toMatch(/Has +TypeScript Strictness/u)
  })
  test('does not meet the policy with one of its flags outside the examples', async () => {
    const root = project({
      ...sample,
      'tsconfig.json': '{"compilerOptions":{"strictNullChecks":true}}',
      'examples/loose/tsconfig.json': '{"compilerOptions":{"strict":false}}'
    })
    expect(await report(root)).toMatch(/Found +TypeScript Strictness/u)
  })
  test('takes no document of an example member for the workspace', async () => {
    const root = project({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['examples/*'] }),
      'examples/x/package.json': '{"name":"x"}',
      'examples/x/ARCHITECTURE.md': '# Architecture\n'
    })
    expect(await report(root)).not.toMatch(/Has +Architecture Documentation/u)
  })
  test('says which documents were not found and where it looked', async () => {
    const text = await report(project(sample))
    expect(text).toMatch(/Not found +README \(looked in: the root, docs, \.github\)/u)
    expect(text).toMatch(/Not found +architecture document/u)
    expect(text).toMatch(/Not found +instructions for agents/u)
    expect(text).not.toMatch(/Unknown +[^\n]*Architecture Documentation/u)
  })
  test('claims no document missing that exists in any form', async () => {
    const root = project({
      ...sample,
      'README.rst': 'About\n',
      'docs/architecture.adoc': '= Architecture\n',
      'CLAUDE.md': '# Rules\n'
    })
    const text = await report(root)
    expect(text).not.toMatch(/Not found +(README|architecture|instructions)/u)
  })
  test.each([
    'docs/adr/0001-db.rst',
    'docs/architecture/c4.drawio',
    'docs/architecture.mdx',
    'docs/architecture.png',
    'docs/system-architecture.md',
    'ARCHITECTURE_OVERVIEW.md'
  ])('takes %s for an architecture document', async (file) => {
    const root = project({ ...sample, [file]: 'x\n' })
    expect(await report(root)).not.toMatch(/Not found +architecture/u)
  })
  test.each(['## System Architecture', '## 2. Architecture', 'Architecture\n===='])(
    'sees the heading %j',
    async (heading) => {
      const root = project({ ...sample, 'README.md': `# X\n\n${heading}\n\nParts.\n` })
      expect(await report(root)).not.toMatch(/Not found +architecture/u)
    }
  )
  test.each([
    'README.markdown',
    'README.mdx',
    'README.rdoc',
    'README_PT.md',
    'README.pt-BR.md',
    'README.pt-BR.rst'
  ])('takes %s for a README', async (file) => {
    const root = project({ ...sample, [file]: 'x\n' })
    expect(await report(root)).not.toMatch(/Not found +README/u)
  })
  test('shows a lint configuration written in code', async () => {
    const root = project({
      ...sample,
      'eslint.config.mjs': "import js from '@eslint/js'\nexport default [js.configs.recommended]\n"
    })
    expect(await report(root)).toMatch(/Found +ESLint Configuration \([^)]*eslint\.config\.mjs/u)
  })
  test('sees an architecture section inside the README', async () => {
    const root = project({ ...sample, 'README.md': '# X\n\n## Architecture\n\nOne part.\n' })
    expect(await report(root)).not.toMatch(/Not found +(README|architecture)/u)
  })
  test('shows a lint configuration whose rules it cannot judge', async () => {
    const root = project({ ...sample, '.eslintrc.json': '{"extends":["eslint:recommended"]}' })
    expect(await report(root)).toMatch(/Found +ESLint Configuration \([^)]*\.eslintrc\.json/u)
  })
  test('does not take what examples and fixtures declare for the project', async () => {
    const root = project({
      ...sample,
      'tsconfig.json': '{"compilerOptions":{"strict":true}}',
      'examples/loose/tsconfig.json': '{"compilerOptions":{"strict":false}}',
      'examples/app/package.json': JSON.stringify({ name: 'fixture', scripts: { lint: 'eslint .' } })
    })
    const text = await report(root)
    expect(text).not.toContain('examples/')
    expect(text).not.toContain('off:')
    expect(text).not.toContain('Turn on strict type checks')
    expect(text).not.toMatch(/fixture \(/u)
    expect(text).toContain('Examples and fixtures not counted: 2')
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
  describe('broken and not found', () => {
    const manifest = (
      scripts: Record<string, string>,
      devDependencies: Record<string, string> = {}
    ): string => JSON.stringify({ name: 'api', scripts, devDependencies })
    const lock = (...names: string[]): string =>
      JSON.stringify({
        lockfileVersion: 3,
        packages: Object.fromEntries(['', ...names.map((n) => 'node_modules/' + n)].map((k) => [k, {}]))
      })
    const workflow = (...steps: string[]): string =>
      'on: [pull_request]\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n' +
      steps.map((step) => `      - ${step}\n`).join('')
    const api = {
      'package.json': manifest({ lint: 'eslint "src/**/*.ts"', test: 'jest' }, { jest: '30.0.0' }),
      'package-lock.json': lock('jest'),
      '.github/workflows/ci.yml': workflow('run: npm ci', 'run: npm test -- --passWithNoTests')
    }
    const lines = async (files: Record<string, string>): Promise<string> =>
      (await report(project(files)))
        .split('\n')
        .filter((l) => /^ {3}(Broken|Not found)/u.test(l) && !/README|architecture|agents/u.test(l))
        .join('\n')

    test('name the script, the missing steps and the threshold, with where they looked', async () => {
      expect(await lines(api)).toBe(
        [
          '   Broken    "lint" script calls eslint, which is not in package.json or the lock file (package.json)',
          '   Not found coverage threshold (looked in: package.json)',
          '   Not found lint step in CI (looked in: .github/workflows/ci.yml)'
        ].join('\n')
      )
    })
    test.each([
      ['the lock file brings the tool', { 'package-lock.json': lock('jest', 'eslint') }],
      ['there is no lock file to confirm it', { 'package-lock.json': '' }]
    ])('do not call a script broken when %s', async (_, change) => {
      const files: Record<string, string> = { ...api, ...change }
      if (!files['package-lock.json']) delete files['package-lock.json']
      expect(await lines(files)).not.toContain('Broken')
    })
    test.each([
      ['runs the script', 'run: npm run lint', {}],
      ['runs it through another script', 'run: npm run verify', { verify: 'npm run lint && jest' }],
      ['calls the linter', 'run: npx eslint .', {}],
      ['runs a shell script that may lint', 'run: ./scripts/check.sh', {}],
      ['runs make', 'run: make check', {}],
      ['uses an action that may lint', 'uses: someone/quality-gate@v1', {}],
      ['runs a command held in a variable', 'run: $CHECK_COMMAND', {}]
    ])('say nothing about lint in CI when it %s', async (_, step, extra) => {
      const scripts = { lint: 'eslint .', test: 'jest', ...extra }
      const files = {
        ...api,
        'package.json': manifest(scripts, { jest: '30.0.0', eslint: '9.0.0' }),
        '.github/workflows/ci.yml': workflow(step, 'run: npm test')
      }
      expect(await lines(files)).not.toContain('lint step')
    })
    test('look only at workflows that run on a push or a pull request', async () => {
      const files = {
        ...api,
        '.github/workflows/ci.yml': workflow('run: npm test').replace(
          '[pull_request]',
          '{workflow_dispatch: {}}'
        )
      }
      expect(await lines(files)).toContain(
        'Not found workflow on push or pull request (looked in: .github/workflows)'
      )
    })
    test('are not held back by a tool run from a path in a variable', async () => {
      const step = 'run: yes | "$SDK/tools/bin/sdkmanager" "platforms;android-36"'
      const files = { ...api, '.github/workflows/android.yml': workflow(step) }
      expect(await lines(files)).toContain('Not found lint step in CI')
    })
    test('find a missing threshold beside a script that asks for a build configuration', async () => {
      const scripts = { start: 'ng serve --configuration development', test: 'jest' }
      expect(await lines({ ...api, 'package.json': manifest(scripts, { jest: '30.0.0' }) })).toContain(
        'coverage threshold'
      )
    })
    test('read past command substitutions and workflows that only publish tags', async () => {
      const gate = workflow('run: |\n          MAJOR=$(echo "$TAG" | cut -d. -f1)', 'run: npm test')
      const release = workflow('run: ./scripts/publish.sh').replace(
        '[pull_request]',
        "{push: {tags: ['v*']}}"
      )
      const files = { ...api, '.github/workflows/ci.yml': gate, '.github/workflows/release.yml': release }
      expect(await lines(files)).toContain('Not found lint step in CI (looked in: .github/workflows/ci.yml)')
    })
    test('find a missing test step', async () => {
      const files = { ...api, '.github/workflows/ci.yml': workflow('run: npm ci', 'run: npm run lint') }
      expect(await lines(files)).toContain('Not found test step in CI')
    })
    test.each([
      ['declares one', { 'jest.config.json': '{"coverageThreshold":{"global":{"lines":80}}}' }],
      ['builds on a preset', { 'jest.config.js': "module.exports = { preset: 'shared' }\n" }],
      ['imports another file', { 'jest.config.js': "module.exports = require('./base')\n" }]
    ])('say nothing about coverage when the configuration %s', async (_, extra) => {
      expect(await lines({ ...api, ...extra })).not.toContain('coverage')
    })
    test('note nothing when something could not be read', async () => {
      expect(await lines({ ...api, 'packages/x/package.json': '{' })).toBe('')
    })
    test('do not change the audit document', async () => {
      const { request } = parse(['audit', project(api)], '/', '1') as {
        request: Parameters<typeof execute>[0]
      }
      const json = render(await execute(request, { schema: domain }), 'json', '1.0.0', validate)
      expect(json).not.toMatch(/notes|Broken|Not found/u)
    })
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

// Each of these was claimed by an earlier version and is not so.
describe.skipIf(process.platform !== 'linux')('maturity report claims nothing in doubt', () => {
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/jest': {} } })
  const files = (
    change: Record<string, string>,
    step = 'npm test',
    on = '[push]'
  ): Record<string, string> => ({
    'package.json': JSON.stringify({
      name: 'api',
      scripts: { lint: 'eslint .', test: 'jest', ci: 'eslint . && jest' },
      devDependencies: { jest: '30.0.0', eslint: '9.0.0' }
    }),
    'package-lock.json': lock,
    '.github/workflows/ci.yml': `on: ${on}\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: ${JSON.stringify(step)}\n`,
    ...change
  })
  const noted = async (input: Record<string, string>): Promise<string> =>
    (await report(project(input)))
      .split('\n')
      .filter((l) => /^ {3}(Broken|Not found)/u.test(l))
      .join('\n')
  const manifest = (scripts: Record<string, string>, extra: object = {}): string =>
    JSON.stringify({ name: 'api', scripts, devDependencies: { jest: '30.0.0' }, ...extra })

  test.each([
    'corepack pnpm lint && corepack pnpm test',
    'xvfb-run -a npm test && npm run lint',
    'sudo npm test && ! npm run lint',
    'timeout 600 npm test',
    'if npm run lint; then npm test; fi',
    '{ npm run lint; npm test; }',
    'bun run lint && bun test',
    'mise run check',
    'yarn ci'
  ])('about CI running %s', async (step) => {
    expect(await noted(files({}, step))).not.toContain(' step in CI')
  })
  test.each([
    'jest -t "(unit|mocha)"',
    'command -v mocha && mocha || jest',
    'if [ -x node_modules/.bin/mocha ]; then mocha; fi',
    'npx mocha && pnpm dlx mocha'
  ])('about the script %s', async (script) => {
    expect(await noted(files({ 'package.json': manifest({ test: script }) }))).not.toContain('Broken')
  })
  test.each([
    ['an older pnpm lock', { 'pnpm-lock.yaml': "lockfileVersion: '5.4'\npackages:\n  /mocha/8.0.0: {}\n" }],
    ['a yarn project', { 'package.json': manifest({ test: 'mocha' }, { packageManager: 'yarn@4.0.0' }) }]
  ])('about a tool with %s', async (name, change) => {
    const input = files({ 'package.json': manifest({ test: 'mocha' }), ...change })
    if (name === 'an older pnpm lock') delete input['package-lock.json']
    expect(await noted(input)).not.toContain('Broken')
  })
  test.each([
    { 'jest.config.js': "module.exports = require('@org/jest-config')\n" },
    { 'vitest.config.ts': "import base from '@org/config'\nexport default base\n" },
    { 'package.json': manifest({ test: 'jest -c config/j.js' }) },
    { 'package.json': manifest({ test: 'nyc jest' }) }
  ])('about a threshold that may be elsewhere %#', async (change) => {
    expect(await noted(files(change))).not.toContain('coverage')
  })
  test.each(['yarn.lock', 'bun.lock'])('about a tool when there is a %s', async (name) => {
    const input = files({ 'package.json': manifest({ test: 'mocha' }), [name]: '# lock\n' })
    expect(await noted(input)).not.toContain('Broken')
  })
  test('about lint after a quoted hash', async () => {
    expect(await noted(files({}, 'echo "PR # $N" && npm run lint'))).not.toContain('lint step')
  })
  test('about a threshold in a configuration named by angular.json', async () => {
    const angular = {
      projects: { app: { architect: { test: { options: { karmaConfig: 'config/karma.conf.js' } } } } }
    }
    const input = files({
      'angular.json': JSON.stringify(angular),
      'config/karma.conf.js': 'module.exports = (c) => c.set({ coverageReporter: { check: {} } })\n'
    })
    expect(await noted(input)).not.toContain('coverage')
  })
  test('and still finds a broken script that names a test folder', async () => {
    const input = files({ 'package.json': manifest({ test: 'mocha test' }) })
    expect(await noted(input)).toContain('calls mocha')
  })
  test('about a threshold the unit test builder searches for', async () => {
    const angular = { projects: { app: { architect: { test: { options: { runnerConfig: true } } } } } }
    expect(await noted(files({ 'angular.json': JSON.stringify(angular) }))).not.toContain('coverage')
  })
  test('in time for a long run of blank lines', async () => {
    const started = Date.now()
    await noted(files({ 'package.json': manifest({ test: '\n'.repeat(200000) + 'x' }) }))
    expect(Date.now() - started).toBeLessThan(10000)
  })
  test('in time for a long unterminated quote', async () => {
    const started = Date.now()
    await noted(files({}, '"' + '\\"'.repeat(200000)))
    expect(Date.now() - started).toBeLessThan(10000)
  })
  test('about a long chain of scripts or a long comment', async () => {
    const chain = Object.fromEntries(Array.from({ length: 4000 }, (_, i) => ['a' + i, 'npm run a' + (i + 1)]))
    const input = files(
      { 'package.json': manifest(chain), 'jest.config.js': '// from' + ' '.repeat(200000) + '\n' },
      'npm run a0'
    )
    const started = Date.now()
    expect(await noted(input)).not.toContain(' step in CI')
    expect(Date.now() - started).toBeLessThan(10000)
  })
  test('and counts a push that only ignores tags as no gate', async () => {
    expect(await noted(files({}, 'npm test', "{push: {tags-ignore: ['x']}}"))).toContain(
      'workflow on push or pull request'
    )
  })
  test('and does not count installing a browser as a test', async () => {
    expect(await noted(files({}, 'npx playwright install --with-deps'))).toContain('test step in CI')
  })
  test('and notes a broken build script under verification', async () => {
    const input = files({ 'package.json': manifest({ build: 'nest build' }) })
    const text = await report(project(input))
    expect(text.slice(text.indexOf('3. Verification'))).toContain('"build" script calls nest')
  })
})

describe.skipIf(process.platform !== 'linux')('next steps', () => {
  const steps = (text: string): string[] =>
    (text.split('\nNext steps\n')[1] ?? '').split('\n').filter((l) => /^[1-9]\. /u.test(l))

  test('match the public example and its page', async () => {
    const text = await report(join(process.cwd(), 'examples/maturity-report'))
    expect(readFileSync('docs/MATURITY-REPORT.md', 'utf8')).toContain('```text\n' + text + '\n```')
    expect(steps(text)).toEqual(['1. Install eslint', '2. Run lint in CI', '3. Turn on strict type checks'])
    expect(text).toContain('(+4 more after these)')
    expect(text.split('\n').length).toBeLessThanOrEqual(60)
  })
  test('name the project they belong to, and do not repeat it for the workspace', async () => {
    const root = project({
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
      'packages/a/package.json': JSON.stringify({ name: 'a', devDependencies: { typescript: '5.9.3' } }),
      'packages/a/tsconfig.json': '{"compilerOptions":{"strict":false}}'
    })
    const found = steps(await report(root)).filter((l) => l.includes('strict type'))
    expect(found).toEqual([expect.stringMatching(/in packages\/a$/u)])
  })
  test('say there is none rather than make one up from what is unknown', async () => {
    const root = project({
      'package.json': JSON.stringify({ name: 'x', scripts: { check: './check.sh' } }),
      'README.md': '# x\n',
      'ARCHITECTURE.md': '# Architecture\n',
      'AGENTS.md': '# Agents\n',
      '.github/workflows/ci.yml':
        'on: [push]\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: ./check.sh\n'
    })
    const text = await report(root)
    expect(steps(text)).toEqual([])
    expect(text).toContain('Next steps\nNone: nothing was found broken, missing or below the policy.')
  })
})

describe.skipIf(process.platform !== 'linux')('next steps do not mislead', () => {
  const page = async (files: Record<string, string>): Promise<string> =>
    (await report(project(files))).split('\nNext steps\n')[1]!.split('\n\nDetails')[0]!
  const manifest = (scripts: Record<string, string>, extra: object = {}): string =>
    JSON.stringify({ name: 'api', scripts, devDependencies: { jest: '30.0.0' }, ...extra })
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/jest': {} } })
  const flow = (on: string, ...runs: string[]): string =>
    `on: ${on}\njobs:\n  a:\n    runs-on: x\n    steps:\n` + runs.map((r) => `      - run: ${r}\n`).join('')
  const base = { 'package.json': manifest({ lint: 'jest', test: 'jest' }), 'package-lock.json': lock }

  test.each([
    [
      'a workflow that runs the base branch',
      { '.github/workflows/a.yml': flow('[pull_request_target]', 'echo hi') }
    ],
    ['a workflow that installs nothing', { '.github/workflows/a.yml': flow('[pull_request]', 'echo hi') }],
    ['a deployment on push', { '.github/workflows/a.yml': flow('[push]', 'npm ci') }]
  ])('never names %s as the place for a step', async (_, extra) => {
    const files = {
      ...base,
      ...extra,
      '.github/workflows/b.yml': flow('[pull_request]', 'npm ci', 'npm test')
    }
    const text = await page(files)
    expect(text).toContain('in .github/workflows/b.yml')
    expect(text).not.toContain('a.yml')
  })
  test('names no file when no pull request workflow is fit', async () => {
    const text = await page({ ...base, '.github/workflows/deploy.yml': flow('[push]', 'npm ci') })
    expect(text).toContain('in a workflow that runs on pull_request and installs the dependencies')
  })
  test('does not ask to overwrite a workflow that exists', async () => {
    const text = await page({
      ...base,
      '.github/workflows/ci.yml': flow('{workflow_dispatch: {}}', 'npm test')
    })
    expect(text).toContain('add the pull_request trigger')
  })
  test('speaks of bun to a bun project', async () => {
    const files = {
      'package.json': manifest({ test: 'jest' }, { packageManager: 'bun@1.1.0' }),
      '.github/workflows/ci.yml': flow('[pull_request]', 'echo ready')
    }
    expect(await page(files)).toContain('"bun run test"')
  })
  test('finds the scripts of a member', async () => {
    const files = {
      'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/*'] }),
      'packages/a/package.json': manifest({ test: 'jest' }),
      '.github/workflows/ci.yml': flow('[pull_request]', 'npm ci')
    }
    expect(await page(files)).toContain('"npm run test" passes in packages/a')
  })
  test('asks to install a tool once, however many scripts miss it', async () => {
    const scripts = { lint: 'eslint .', 'lint:ci': 'eslint .', 'lint:fix': 'eslint --fix .' }
    const text = await page({ 'package.json': manifest(scripts), 'package-lock.json': lock })
    expect(text.match(/Install eslint/gu)).toHaveLength(1)
  })
  test('keeps a policy gap beside a broken script about the same thing', async () => {
    const text = await page({
      'package.json': manifest({ typecheck: 'tsc --noEmit' }),
      'package-lock.json': lock,
      'tsconfig.json': '{"compilerOptions":{"strict":false}}'
    })
    expect(text).toContain('Turn on strict type checks')
  })
  test('passes over a workflow that only some files start', async () => {
    const docs = flow("{pull_request: {paths: ['docs/**']}}", 'npm ci', 'npx eslint docs')
    const text = await page({
      ...base,
      '.github/workflows/a-docs.yml': docs,
      '.github/workflows/ci.yml': flow('[pull_request]', 'npm ci', 'npm run lint')
    })
    expect(text).not.toContain('a-docs.yml')
  })
  test('does not take the scripts or locks of examples for the project', async () => {
    const text = await page({
      'package.json': manifest({ lint: 'eslint .' }),
      'package-lock.json': lock,
      'examples/demo/package.json': manifest({ test: 'jest' }),
      'examples/demo/bun.lockb': 'x',
      '.github/workflows/ci.yml': flow('[pull_request]', 'npm ci', 'npm run lint')
    })
    expect(text).toContain('add a "test" script to package.json')
    expect(text).not.toContain('bun')
  })
  test.each([
    [{ test: 'vitest run' }, 'to the Vitest configuration'],
    [{ test: 'node run-tests.js' }, "to the test runner's configuration"]
  ])('names the runner the test script calls: %o', async (scripts, expected) => {
    const extra = { devDependencies: { jest: '30.0.0', vitest: '4.0.0' } }
    expect(await page({ 'package.json': manifest(scripts, extra) })).toContain(expected)
  })
})
