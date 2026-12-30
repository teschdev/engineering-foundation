// SPDX-License-Identifier: MPL-2.0
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { system, type Builder } from '../packages/apply-cli/src/check.js'
import { run, type Terminal } from '../packages/apply-cli/src/index.js'
import { installCommand, type Run } from '../packages/sandbox/src/index.js'
import { checkFilesystem } from '../packages/infrastructure/src/writer.js'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-check-test-'))
  created.push(directory)
  return directory
}
const before = '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'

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

interface Fake {
  readonly builder: Builder
  /** What each build saw in tsconfig.json: null when the file was not replaced. */
  readonly builds: (string | null)[]
  readonly installs: (readonly string[])[]
}
function fake(states: ('passed' | 'failed')[], options: { missing?: string; installs?: boolean } = {}): Fake {
  const builds: (string | null)[] = []
  const installs: (readonly string[])[] = []
  let missing = options.missing ?? null
  return {
    builds,
    installs,
    builder: {
      hasBuild: () => true,
      unavailable: () => missing,
      installCommand: () => ['/usr/bin/sudo', '/usr/bin/apt-get', 'install', 'bubblewrap'],
      install: (command): boolean => {
        installs.push(command)
        if (options.installs !== false) missing = null
        return options.installs !== false
      },
      async run(_, replace): Promise<Run> {
        builds.push(replace.length ? new TextDecoder().decode(replace[0]!.content) : null)
        return { state: states[builds.length - 1]!, output: 'TS2532 somewhere' }
      }
    }
  }
}

function session(
  builder: Builder | undefined,
  answers: string[],
  { interactive = true, ci = false } = {}
): { io: Terminal; text: () => string; questions: string[] } {
  const lines: string[] = []
  const questions: string[] = []
  return {
    questions,
    text: () => lines.join('\n'),
    io: {
      cwd: tmpdir(),
      version: '0.0.0',
      interactive,
      ci,
      ...(builder ? { builder } : {}),
      domain: () => JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object,
      out: (text) => void lines.push(text),
      error: (text) => void lines.push(text),
      ask: async (question): Promise<string> => {
        questions.push(question)
        return answers.shift() ?? ''
      }
    }
  }
}

const writable = ((): boolean => {
  try {
    checkFilesystem(temporary())
    return true
  } catch {
    return false
  }
})()

const record = (): string => join(temporary(), 'record')
const check = (root: string, folder: string, io: Terminal): ReturnType<typeof run> =>
  run(['check', root, '--record', folder], io)

async function applied(): Promise<{ root: string; folder: string }> {
  const root = copy()
  const folder = record()
  const code = await run(['apply', root, '--record', folder], session(undefined, ['apply 1']).io)
  expect(code).toBe(0)
  return { root, folder }
}
const kept = (folder: string): unknown[] =>
  readdirSync(folder)
    .filter((attempt) => existsSync(join(folder, attempt, 'check.json')))
    .map((attempt) => JSON.parse(readFileSync(join(folder, attempt, 'check.json'), 'utf8')))

describe('check asks before running anything', () => {
  test('nothing is built in CI, without a terminal, or without the answer', async () => {
    for (const [options, answers] of [
      [{ ci: true }, ['check']],
      [{ interactive: false }, ['check']],
      [{}, ['yes']]
    ] as const) {
      const made = fake(['passed'])
      expect(await check(copy(), record(), session(made.builder, [...answers], options).io)).toBe(1)
      expect(made.builds).toEqual([])
      expect(made.installs).toEqual([])
    }
  })

  test('a directory that is not marked as disposable is refused', async () => {
    const made = fake(['passed'])
    expect(await check(copy(false), record(), session(made.builder, ['check']).io)).toBe(1)
    expect(made.builds).toEqual([])
  })

  test('the record folder is required', async () => {
    expect(await run(['check', copy()], session(fake([]).builder, []).io)).toBe(2)
  })

  test('a project without an Angular build is not built', async () => {
    const made = session(undefined, ['check'])
    expect(await check(copy(), record(), made.io)).toBe(3)
    expect(made.text()).toContain('no Angular build was found')
    expect(made.questions).toEqual([])
    expect(system.hasBuild(copy())).toBe(false)
  })

  test('a machine that cannot isolate builds nothing', async () => {
    const made = fake(['passed'], { missing: 'runs-as-root' })
    const s = session(made.builder, ['check'])
    expect(await check(copy(), record(), s.io)).toBe(3)
    expect(s.text()).toContain('not run as root')
    expect(made.builds).toEqual([])
  })
})

describe('bubblewrap is installed only when the person agrees', () => {
  test('the command is shown first, and without the word nothing is installed', async () => {
    const made = fake(['passed'], { missing: 'bubblewrap-missing' })
    const s = session(made.builder, ['yes'])
    expect(await check(copy(), record(), s.io)).toBe(1)
    expect(s.text()).toContain('/usr/bin/sudo /usr/bin/apt-get install bubblewrap')
    expect(made.installs).toEqual([])
    expect(made.builds).toEqual([])
  })

  test('never in CI', async () => {
    const made = fake(['passed'], { missing: 'bubblewrap-missing' })
    expect(await check(copy(), record(), session(made.builder, ['install'], { ci: true }).io)).toBe(1)
    expect(made.installs).toEqual([])
  })

  test('after the word, it is installed and the build is still asked for', async () => {
    const made = fake(['passed'], { missing: 'bubblewrap-missing' })
    const s = session(made.builder, ['install', 'check'])
    expect(await check(copy(), record(), s.io)).toBe(0)
    expect(s.questions).toHaveLength(2)
    expect(made.installs).toHaveLength(1)
    expect(made.builds).toEqual([null])
  })

  test('an installation that fails builds nothing', async () => {
    const made = fake(['passed'], { missing: 'bubblewrap-missing', installs: false })
    expect(await check(copy(), record(), session(made.builder, ['install', 'check']).io)).toBe(1)
    expect(made.builds).toEqual([])
  })

  test('the command uses fixed paths, and there is none on an unknown system', () => {
    const has =
      (...paths: string[]): ((path: string) => boolean) =>
      (path: string): boolean =>
        paths.includes(path)
    expect(installCommand(has('/usr/bin/dnf', '/usr/bin/sudo'))).toEqual([
      '/usr/bin/sudo',
      '/usr/bin/dnf',
      'install',
      'bubblewrap'
    ])
    expect(installCommand(has('/usr/bin/apt-get'))).toBeNull()
    expect(installCommand(has('/usr/bin/sudo'))).toBeNull()
  })
})

describe('the answer compares the build without the changes and with them', () => {
  test.skipIf(!writable).each([
    [['passed', 'passed'], 0, 'Still builds'],
    [['passed', 'failed'], 3, 'Stopped building'],
    [['failed', 'failed'], 3, 'Did not build before'],
    [['failed', 'passed'], 0, 'Builds with the changes, and did not without them']
  ] as const)('%j', async (states, code, answer) => {
    const { root, folder } = await applied()
    const made = fake([...states])
    const s = session(made.builder, ['check'])
    expect(await check(root, folder, s.io)).toBe(code)
    expect(s.text()).toContain(answer)
    // First the original content from the record, then the project as it is.
    expect(made.builds).toEqual([before, null])
    expect(kept(folder)).toEqual([{ eftVersion: '0.0.0', before: states[0], after: states[1] }])
    expect(readFileSync(join(root, 'tsconfig.json'), 'utf8')).toContain('"strict": true')
    expect(s.text().includes('TS2532')).toBe(states[1] === 'failed')
  })

  test.skipIf(!writable)('a file edited after the change is not compared', async () => {
    const { root, folder } = await applied()
    writeFileSync(join(root, 'tsconfig.json'), '{}')
    const made = fake(['passed'])
    const s = session(made.builder, ['check'])
    expect(await check(root, folder, s.io)).toBe(0)
    expect(s.text()).toContain('Not compared: tsconfig.json')
    expect(made.builds).toEqual([null])
  })

  test.skipIf(!writable)('a restored change is not an edit, and nothing is compared', async () => {
    const { root, folder } = await applied()
    expect(await run(['restore', root, '--record', folder], session(undefined, ['restore 1']).io)).toBe(0)
    const made = fake(['passed'])
    const s = session(made.builder, ['check'])
    expect(await check(root, folder, s.io)).toBe(0)
    expect(s.text()).not.toContain('Not compared')
    expect(s.text()).toContain('Run check again after apply')
    expect(made.builds).toEqual([null])
  })

  test('without a record there is one build, and no record folder is made', async () => {
    const made = fake(['failed'])
    const folder = record()
    const s = session(made.builder, ['check'])
    expect(await check(copy(), folder, s.io)).toBe(3)
    expect(s.text()).toContain('The project does not build.')
    expect(existsSync(folder)).toBe(false)
  })

  test('a copy that could not be deleted is told', async () => {
    const made = fake(['passed'])
    const builder: Builder = {
      ...made.builder,
      run: async () => ({ state: 'passed', output: '', leftover: '/tmp/eft-check-left' })
    }
    const s = session(builder, ['check'])
    await check(copy(), record(), s.io)
    expect(s.text()).toContain('/tmp/eft-check-left')
  })
})
