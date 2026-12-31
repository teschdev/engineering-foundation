// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { run, type Terminal } from '../packages/apply-cli/src/index.js'
import { proposeBooleanInsert } from '../packages/core/src/index.js'
import { checkFilesystem } from '../packages/infrastructure/src/writer.js'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-limit-'))
  created.push(directory)
  return directory
}
const config = '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'

function monorepo(count: number): string {
  const root = temporary()
  const put = (path: string, value: string): void => writeFileSync(join(root, path), value)
  put('package.json', JSON.stringify({ name: 'sample', workspaces: ['p/*'] }))
  put(
    'package-lock.json',
    JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/typescript': { version: '5.9.3' } } })
  )
  mkdirSync(join(root, 'p'))
  for (let i = 0; i < count; i++) {
    mkdirSync(join(root, 'p/p' + i))
    put(`p/p${i}/package.json`, JSON.stringify({ name: 'p' + i, devDependencies: { typescript: '5.9.3' } }))
    put(`p/p${i}/tsconfig.json`, config)
  }
  mkdirSync(join(root, '.git'), { recursive: true })
  put('.git/HEAD', 'ref: refs/heads/main\n')
  return root
}
const changed = (root: string, count: number): number =>
  Array.from({ length: count }, (_, i) => readFileSync(join(root, `p/p${i}/tsconfig.json`), 'utf8')).filter(
    (text) => text !== config
  ).length

async function setup(args: string[]): Promise<{ code: number; text: string }> {
  const lines: string[] = []
  const io: Terminal = {
    cwd: tmpdir(),
    version: '1.0.0',
    interactive: true,
    ci: false,
    domain: (): object => JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object,
    out: (line): void => void lines.push(line),
    error: (line): void => void lines.push(line),
    ask: (question): Promise<string> => Promise.resolve(/"(.*)"/u.exec(question)![1]!)
  }
  return { code: await run(args, io), text: lines.join('\n') }
}

let ext4 = true
try {
  checkFilesystem(tmpdir())
} catch {
  ext4 = false
}

describe.skipIf(!ext4)('operation limit', () => {
  test('sixteen changes are applied in one run', async () => {
    const root = monorepo(16)
    const record = join(temporary(), 'record')
    const first = await setup(['apply', root, '--record', record])
    expect(first.code).toBe(0)
    expect(first.text).toContain('16 change(s) proposed')
    expect(first.text).not.toContain('Waiting for another run')
    expect(changed(root, 16)).toBe(16)
  }, 60000)

  test('the seventeenth waits for the next run instead of refusing all of them', async () => {
    const root = monorepo(17)
    const record = join(temporary(), 'record')
    const first = await setup(['apply', root, '--record', record])
    expect(first.code).toBe(0)
    expect(first.text).toContain('16 change(s) proposed')
    expect(first.text).toContain('More changes are waiting')
    expect(changed(root, 17)).toBe(16)
    const second = await setup(['apply', root, '--record', record])
    expect(second.code).toBe(0)
    expect(second.text).toContain('1 change(s) proposed')
    expect(changed(root, 17)).toBe(17)
  }, 60000)
})

describe('file size and nesting limits', () => {
  const propose = async (text: string): Promise<unknown> =>
    proposeBooleanInsert({
      path: 'tsconfig.json',
      key: 'compilerOptions.strict',
      shared: false,
      bytes: new TextEncoder().encode(text)
    })

  test('a file of exactly 256 KiB is read and one byte more is not', async () => {
    const on = '{\n  "compilerOptions": {\n    "strict": true\n  }\n}\n'
    const sized = (bytes: number): string => on + ' '.repeat(bytes - on.length)
    expect(await propose(sized(262144))).toMatchObject({ state: 'satisfied' })
    expect(await propose(sized(262145))).toMatchObject({ editable: false, blocker: 'too-large' })
  })

  test('64 levels of nesting are read and 65 are not', async () => {
    // The root object and compilerOptions count as levels too.
    const nested = (levels: number): string =>
      `{\n  "compilerOptions": {\n    "a": ${'['.repeat(levels - 2)}${']'.repeat(levels - 2)}\n  }\n}\n`
    expect(await propose(nested(64))).toMatchObject({ editable: true })
    expect(await propose(nested(65))).toMatchObject({ editable: false, blocker: 'too-deep' })
  })
})
