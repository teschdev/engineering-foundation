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
    expect(text).toContain('Also detected, nothing found: android')
    expect(text).not.toContain('(android)')
  })
  test('shows a setting that fails the policy as a gap', async () => {
    const root = project({ ...sample, 'tsconfig.json': '{"compilerOptions":{"strict":false}}' })
    expect(await report(root)).toMatch(/Gap {6}TypeScript Strictness \(tsconfig\.json\)/u)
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
