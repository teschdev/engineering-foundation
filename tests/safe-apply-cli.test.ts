// SPDX-License-Identifier: MPL-2.0
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { run, type Terminal } from '../packages/apply-cli/src/index.js'
import { checkFilesystem } from '../packages/infrastructure/src/writer.js'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-term-'))
  created.push(directory)
  return directory
}
const before = '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'
const after = '{\n  "compilerOptions": {\n    "strict": true,\n    "target": "es2022"\n  }\n}\n'

function copy(marked = true): string {
  const root = temporary()
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'sample', devDependencies: { typescript: '5.9.3' } })
  )
  writeFileSync(
    join(root, 'package-lock.json'),
    JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/typescript': { version: '5.9.3' } } })
  )
  writeFileSync(join(root, 'tsconfig.json'), before)
  if (marked) writeFileSync(join(root, '.eft-disposable-copy'), '')
  return root
}
const snapshot = (root: string): unknown[] =>
  readdirSync(root)
    .sort()
    .map((name) => [name, readFileSync(join(root, name), 'utf8'), statSync(join(root, name)).mtimeMs])

interface Session {
  io: Terminal
  text: () => string
  questions: string[]
}
function session(answer = 'apply 1', interactive = true): Session {
  const lines: string[] = []
  const questions: string[] = []
  return {
    questions,
    text: () => lines.join('\n'),
    io: {
      cwd: tmpdir(),
      version: '1.0.0',
      interactive,
      domain: (): object => JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object,
      out: (line): void => void lines.push(line),
      ask: (question): Promise<string> => {
        questions.push(question)
        return Promise.resolve(answer)
      }
    }
  }
}
const supported =
  process.platform === 'linux' &&
  ((): boolean => {
    try {
      checkFilesystem(tmpdir())
      return true
    } catch {
      return false
    }
  })()

describe('safe-apply plan', () => {
  test('shows the change without altering a byte or a date, marker or not', async () => {
    const root = copy(false)
    const state = snapshot(root)
    const s = session()
    expect(await run(['plan', root], s.io)).toBe(0)
    expect(s.text()).toContain('tsconfig.json:3\n    + "strict": true,')
    expect(snapshot(root)).toEqual(state)
  })
  test('rejects what it does not understand', async () => {
    for (const args of [['delete'], ['apply', '.'], ['plan', '.', '--record', 'x'], ['plan', '.', '--yes']])
      expect(await run(args, session().io)).toBe(2)
  })
})

describe.skipIf(!supported)('safe-apply apply', () => {
  const start = (root: string): string[] => ['apply', root, '--record', join(temporary(), 'record')]
  test('applies after the exact answer and says where the original is', async () => {
    const root = copy()
    const s = session()
    expect(await run(start(root), s.io)).toBe(0)
    expect(readFileSync(join(root, 'tsconfig.json'), 'utf8')).toBe(after)
    expect(s.text()).toMatch(/ACLs are lost[\s\S]*completed: tsconfig.json\n {4}Original kept at tsconfig/u)
    expect(s.questions).toEqual(['Type "apply 1" to continue: '])
  })
  test.each(['', 'yes', 'y', 'apply 2', 'APPLY 1', ' apply 1'])(
    'changes nothing after "%s"',
    async (answer) => {
      const root = copy()
      const state = snapshot(root)
      const s = session(answer)
      expect(await run(start(root), s.io)).toBe(1)
      expect(snapshot(root)).toEqual(state)
    }
  )
  test('asks nothing without a terminal or without the marker', async () => {
    for (const [root, interactive] of [
      [copy(), false],
      [copy(false), true]
    ] as const) {
      const state = snapshot(root)
      const s = session('apply 1', interactive)
      expect(await run(start(root), s.io)).toBe(1)
      expect([s.questions, snapshot(root)]).toEqual([[], state])
    }
  })
  test('refuses a bad record folder before asking', async () => {
    const root = copy()
    for (const record of [join(temporary(), 'missing', 'record'), join(root, 'record')]) {
      const s = session()
      expect(await run(['apply', root, '--record', record], s.io)).toBe(1)
      expect(s.questions).toEqual([])
      expect(s.text()).toMatch(/record folder/u)
    }
  })
  test('says that a second change in one file waits for another run', async () => {
    const root = copy()
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({
        name: 'sample',
        dependencies: { '@angular/core': '19.2.0' },
        devDependencies: { typescript: '5.9.3' }
      })
    )
    writeFileSync(
      join(root, 'package-lock.json'),
      JSON.stringify({
        lockfileVersion: 3,
        packages: {
          'node_modules/typescript': { version: '5.9.3' },
          'node_modules/@angular/core': { version: '19.2.0' }
        }
      })
    )
    writeFileSync(
      join(root, 'tsconfig.json'),
      '{\n  "compilerOptions": {\n    "target": "es2022"\n  },\n  "angularCompilerOptions": {\n    "strictInjectionParameters": true\n  }\n}\n'
    )
    const s = session()
    expect(await run(start(root), s.io)).toBe(0)
    expect(s.text()).toContain('Waiting for another run')
    expect(s.text()).toContain('Run apply again')
    const next = session()
    expect(await run(['plan', root], next.io)).toBe(0)
    expect(next.text()).toContain('strictTemplates')
  })
  test('refuses in words when the file changes while the person reads', async () => {
    const root = copy()
    const s = session()
    const ask = s.io.ask
    const io: Terminal = {
      ...s.io,
      ask: (question): Promise<string> => {
        writeFileSync(join(root, 'tsconfig.json'), before.replace('es2022', 'es2023'))
        return ask(question)
      }
    }
    expect(await run(start(root), io)).toBe(1)
    expect(s.text()).toContain('nothing was changed: The project changed')
  })
})

describe.skipIf(process.platform !== 'linux')('safe-apply from the sources', () => {
  const command = (args: readonly string[], cwd: string): ReturnType<typeof spawnSync> =>
    spawnSync(process.execPath, [resolve('scripts/safe-apply.mts'), ...args], {
      cwd: resolve('.'),
      env: { ...process.env, INIT_CWD: cwd },
      encoding: 'utf8'
    })
  test('runs, resolving the directory from where the person was', () => {
    const root = copy()
    const done = command(['plan', '.'], root)
    expect([done.status, done.stderr]).toEqual([0, ''])
    expect(done.stdout).toContain('1 change(s) proposed')
  })
  test('does not apply when nobody can answer', () => {
    const root = copy()
    const done = command(['apply', root, '--record', join(temporary(), 'record')], root)
    expect(done.status).toBe(1)
    expect(readFileSync(join(root, 'tsconfig.json'), 'utf8')).toBe(before)
  })
})
