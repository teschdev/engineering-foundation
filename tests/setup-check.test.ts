// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  system,
  usableName,
  withoutFontDownload,
  workspaceProjects,
  type Builder,
  type Workspace
} from '../packages/apply-cli/src/check.js'
import { run, type Terminal } from '../packages/apply-cli/src/index.js'
import { earlierState } from '../packages/apply/src/index.js'
import { installCommand, type Run } from '../packages/sandbox/src/index.js'
import { openJournal } from '../packages/infrastructure/src/journal.js'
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
  if (marked) {
    mkdirSync(join(root, '.git'), { recursive: true })
    writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/main\n')
  }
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
      projects: () => ({ built: [{ name: 'app', production: true }], without: [] }),
      unavailable: () => missing,
      cap: async () => null,
      installCommand: () => ['/usr/bin/sudo', '/usr/bin/apt-get', 'install', 'bubblewrap'],
      install: (command): boolean => {
        installs.push(command)
        if (options.installs !== false) missing = null
        return options.installs !== false
      },
      raise: (): void => {},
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

  test('a directory in no Git repository is built too', async () => {
    const made = fake(['passed'])
    const root = copy(false)
    await check(root, record(), session(made.builder, ['check']).io)
    expect(made.builds).not.toEqual([])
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
    expect(s.text()).toContain('Built for production, without downloading fonts')
    // First the original content from the record, then the project as it is.
    expect(made.builds).toEqual([before, null])
    expect(kept(folder)).toEqual([
      { eftVersion: '0.0.0', applications: [{ name: 'app', before: states[0], after: states[1] }] }
    ])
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

/** A record as apply leaves it, made directly, so that files can be changed more than once. */
async function change(root: string, folder: string, path: string, content: string): Promise<void> {
  const original = new Uint8Array(readFileSync(join(root, path)))
  const intended = new TextEncoder().encode(content)
  const digest = (bytes: Uint8Array): string => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  const attempt = await openJournal(folder, root).begin('plan', [
    {
      id: path,
      path,
      original,
      intended,
      beforeDigest: digest(original),
      afterDigest: digest(intended)
    }
  ])
  writeFileSync(join(root, path), content)
  attempt.mark(path, 'completed')
  // Attempts are ordered by the time their record was written.
  await new Promise((done) => setTimeout(done, 20))
}
function project(): string {
  const root = copy()
  writeFileSync(join(root, 'a'), 'a0')
  writeFileSync(join(root, 'b'), 'b0')
  return root
}

describe.skipIf(!writable)('what the record says was there before', () => {
  test('stacked changes to one file are undone to the first content', async () => {
    const root = project()
    const folder = record()
    await change(root, folder, 'a', 'a1')
    await change(root, folder, 'a', 'a2')
    const earlier = await earlierState(root, folder)
    expect(earlier.files.map((f) => [f.path, new TextDecoder().decode(f.content)])).toEqual([['a', 'a0']])
    expect(earlier.edited).toEqual([])
  })

  test('one edited file stops the comparison, though another could be undone', async () => {
    const root = project()
    const folder = record()
    await change(root, folder, 'a', 'a1')
    await change(root, folder, 'b', 'b1')
    writeFileSync(join(root, 'b'), 'mine')
    const made = fake(['passed'])
    expect(await check(root, folder, session(made.builder, ['check']).io)).toBe(0)
    expect(made.builds).toEqual([null])
  })

  test('an unfinished attempt is refused, before anything is installed', async () => {
    const root = project()
    const folder = record()
    await openJournal(folder, root).begin('plan', [{ id: 'a', path: 'a', afterDigest: 'sha256:0' }])
    const made = fake(['passed'], { missing: 'bubblewrap-missing' })
    const s = session(made.builder, ['install', 'check'])
    expect(await check(root, folder, s.io)).toBe(1)
    expect(s.text()).toContain('unresolved')
    expect(made.installs).toEqual([])
    expect(made.builds).toEqual([])
  })

  test('a file edited during the builds voids the answer', async () => {
    const root = project()
    const folder = record()
    await change(root, folder, 'a', 'a1')
    const made = fake(['passed', 'failed'])
    const builder: Builder = {
      ...made.builder,
      run: async (where, replace, application, cap) => {
        writeFileSync(join(root, 'a'), 'mine')
        return made.builder.run(where, replace, application, cap)
      }
    }
    const s = session(builder, ['check'])
    expect(await check(root, folder, s.io)).toBe(3)
    expect(s.text()).toContain('was edited while')
    expect(s.text()).not.toContain('Stopped building')
  })

  test('a record with nothing of this project is said', async () => {
    const made = fake(['passed'])
    const folder = record()
    const s = session(made.builder, ['check'])
    await check(copy(), folder, s.io)
    expect(s.text()).toContain(`is recorded in ${folder}: nothing to compare`)
  })
})

test('an interrupted build is not followed by another, and the signal is raised', async () => {
  const raised: string[] = []
  const made = fake(['passed'])
  const builder: Builder = {
    ...made.builder,
    raise: (signal) => void raised.push(signal),
    run: async (where, replace, application, cap) => {
      await made.builder.run(where, replace, application, cap)
      return {
        state: 'unavailable',
        reason: 'interrupted',
        output: '',
        signal: 'SIGINT',
        leftover: '/tmp/eft-check-left'
      }
    }
  }
  const s = session(builder, ['check'])
  expect(await check(copy(), record(), s.io)).toBe(3)
  expect(raised).toEqual(['SIGINT'])
  expect(s.text()).toContain('/tmp/eft-check-left')
  expect(made.builds).toHaveLength(1)
})

describe('the copy is built as for production, without downloading fonts', () => {
  const read = (workspace: object): unknown => {
    const changed = withoutFontDownload(JSON.stringify(workspace))
    return changed === null ? null : JSON.parse(changed)
  }
  const build = (builder: string, options: object, configurations: object = {}): object => ({
    projects: { app: { architect: { build: { builder, options, configurations } } } }
  })

  test('only the fonts are turned off, in the options and where a configuration sets optimization', () => {
    const builder = '@angular/build:application'
    const off = { scripts: true, styles: true, fonts: false }
    expect(
      read(
        build(
          builder,
          { tsConfig: 't' },
          {
            production: { tsConfig: 'p' },
            small: { optimization: true },
            kept: { optimization: { scripts: false, fonts: true } },
            development: { optimization: false }
          }
        )
      )
    ).toEqual(
      build(
        builder,
        { tsConfig: 't', optimization: off },
        {
          production: { tsConfig: 'p' },
          small: { optimization: off },
          kept: { optimization: { scripts: false, fonts: false } },
          development: { optimization: false }
        }
      )
    )
  })

  test('comments are read, and the older builders and "targets" count', () => {
    const text = `{ // workspace
      "projects": { "a": { "targets": { "build": { "builder": "@angular-devkit/build-angular:browser" } } }, } }`
    expect(withoutFontDownload(text)).toContain('"fonts":false')
  })

  test('every project with a build target is listed, libraries included, and the others are named', () => {
    const target = (configurations: object): object => ({ architect: { build: { configurations } } })
    const workspace = JSON.stringify({
      projects: {
        web: { projectType: 'application', ...target({ production: {} }) },
        admin: target({ development: {} }),
        ui: { projectType: 'library', ...target({ production: {} }) },
        docs: { projectType: 'application' }
      }
    })
    expect(workspaceProjects(workspace)).toEqual({
      built: [
        { name: 'web', production: true },
        { name: 'admin', production: false },
        { name: 'ui', production: true }
      ],
      without: ['docs']
    })
    expect(workspaceProjects('{}')).toEqual({ built: [], without: [] })
  })

  test('a name that would read as an option is not given to the CLI', () => {
    for (const name of ['app', '@scope/app', 'my-app.v2']) expect(usableName(name)).toBe(true)
    for (const name of ['--configuration=x', '-c', 'a b', '', '../x']) expect(usableName(name)).toBe(false)
  })

  test('a shape that is not the expected one stops nothing', () => {
    const builder = '@angular/build:application'
    for (const workspace of [
      { projects: { a: null } },
      { projects: { a: { architect: { build: { builder, options: 'text' } } } } },
      build(builder, {}, { x: null })
    ])
      expect(() => [read(workspace), workspaceProjects(JSON.stringify(workspace))]).not.toThrow()
    const deep = `{"projects":{"a":{"architect":{"build":{"builder":"${builder}","x":${'['.repeat(400_000)}`
    expect(withoutFontDownload(deep)).toBeNull()
    expect(() => workspaceProjects(deep)).not.toThrow()
  })

  test('another builder, or nothing to read, is left alone', () => {
    expect(read(build('@nx/angular:application', {}))).toBeNull()
    expect(withoutFontDownload('{}')).toBeNull()
    expect(withoutFontDownload('not json')).toBeNull()
  })
})

test('without a production configuration the answer does not claim one', async () => {
  const made = fake(['passed'])
  const builder = {
    ...made.builder,
    projects: (): Workspace => ({ built: [{ name: 'app', production: false }], without: [] })
  }
  const s = session(builder, ['check'])
  expect(await check(copy(), record(), s.io)).toBe(0)
  expect(s.text()).toContain('this was the default build')
  expect(s.text()).not.toContain('Built for production')
})

describe('a workspace with several applications', () => {
  const two = [
    { name: 'web', production: true },
    { name: 'admin', production: true }
  ]
  /** Answers by application, whatever the order. */
  function workspace(
    answers: Record<string, Run>,
    names = two,
    without: string[] = []
  ): { builder: Builder; built: string[] } {
    const built: string[] = []
    return {
      built,
      builder: {
        ...fake([]).builder,
        projects: (): Workspace => ({ built: names, without }),
        run: async (_, __, { name }): Promise<Run> => {
          built.push(name!)
          return answers[name!]!
        }
      }
    }
  }
  const passed: Run = { state: 'passed', output: '' }

  test('each is named in the question and answered by itself', async () => {
    const made = workspace({ web: passed, admin: { state: 'failed', output: 'TS2322 here' } })
    const s = session(made.builder, ['check'])
    expect(await check(copy(), record(), s.io)).toBe(3)
    expect(s.text()).toContain('2 projects are built one after the other: web, admin.')
    expect(s.text()).toContain('web: The project builds.')
    expect(s.text()).toContain('admin: The project does not build.')
    expect(made.built).toEqual(['web', 'admin'])
  })

  test('one that cannot be checked does not hide the others, and is not a success', async () => {
    const made = workspace({ web: { state: 'unavailable', reason: 'timed-out', output: '' }, admin: passed })
    const s = session(made.builder, ['check'])
    expect(await check(copy(), record(), s.io)).toBe(3)
    expect(s.text()).toContain('web: Could not check: the build did not finish in time.')
    expect(s.text()).toContain('admin: The project builds.')
  })

  test('a build that was killed does not stop the others', async () => {
    const made = workspace({
      web: { state: 'unavailable', reason: 'build-killed', output: '' },
      admin: passed
    })
    expect(await check(copy(), record(), session(made.builder, ['check']).io)).toBe(3)
    expect(made.built).toEqual(['web', 'admin'])
  })

  test('a failure already found is said when the sandbox stops starting', async () => {
    const made = workspace({
      web: { state: 'failed', output: 'TS2322 here' },
      admin: { state: 'unavailable', reason: 'sandbox-cannot-start', output: '' }
    })
    const s = session(made.builder, ['check'])
    expect(await check(copy(), record(), s.io)).toBe(3)
    expect(s.text()).toContain('web: The project does not build.')
  })

  test('projects that are not built are named, and nothing to build is not a success', async () => {
    const made = workspace({ web: passed, admin: passed }, two, ['e2e', 'a b'])
    const s = session(made.builder, ['check'])
    await check(copy(), record(), s.io)
    expect(s.text()).toContain('Not built, having no build target: e2e, "a b".')
    const none = session(workspace({}, []).builder, ['check'])
    expect(await check(copy(), record(), none.io)).toBe(3)
    expect(none.text()).toContain('no project with a build target')
  })

  test('a sandbox that does not start ends the run', async () => {
    const made = workspace({
      web: { state: 'unavailable', reason: 'sandbox-cannot-start', output: '' },
      admin: passed
    })
    expect(await check(copy(), record(), session(made.builder, ['check']).io)).toBe(3)
    expect(made.built).toEqual(['web'])
  })

  test('a name that reads as an option is not built', async () => {
    const made = workspace({ web: passed }, [{ name: '--output-path=x', production: true }, two[0]!])
    const s = session(made.builder, ['check'])
    expect(await check(copy(), record(), s.io)).toBe(3)
    expect(made.built).toEqual(['web'])
    expect(s.text()).toContain('cannot be given to the Angular CLI')
  })

  test.skipIf(!writable)('the answers of each are kept in the record', async () => {
    const { root, folder } = await applied()
    const made = workspace({ web: passed, admin: passed })
    expect(await check(root, folder, session(made.builder, ['check']).io)).toBe(0)
    expect(made.built).toEqual(['web', 'web', 'admin', 'admin'])
    expect(kept(folder)).toEqual([
      {
        eftVersion: '0.0.0',
        applications: two.map(({ name }) => ({ name, before: 'passed', after: 'passed' }))
      }
    ])
  })
})

test.skipIf(!writable)('the record keeps the ones that were not answered too', async () => {
  const { root, folder } = await applied()
  const made = fake(['passed', 'passed'])
  const builder: Builder = {
    ...made.builder,
    projects: () => ({
      built: [
        { name: 'web', production: true },
        { name: '-x', production: true }
      ],
      without: []
    })
  }
  expect(await check(root, folder, session(builder, ['check']).io)).toBe(3)
  expect(kept(folder)).toEqual([
    {
      eftVersion: '0.0.0',
      applications: [
        { name: 'web', before: 'passed', after: 'passed' },
        { name: '-x', reason: 'unusual-name' }
      ]
    }
  ])
})

test('the limit is said when the machine applies one, and is the one the build gets', async () => {
  const cap = { memoryBytes: 4 * 1024 ** 3, processes: 1024 }
  const given: unknown[] = []
  const made = fake(['passed'])
  const builder: Builder = {
    ...made.builder,
    cap: async () => cap,
    run: async (where, replace, application, got) => {
      given.push(got)
      return made.builder.run(where, replace, application, got)
    }
  }
  const s = session(builder, ['check'])
  expect(await check(copy(), record(), s.io)).toBe(0)
  expect(s.text()).toContain('it can use at most 4 GiB of memory and 1024 processes')
  expect(s.text()).not.toContain('are not limited here')
  expect(given).toEqual([cap])
})

test('without one, the answer says the build is not limited', async () => {
  const s = session(fake(['passed']).builder, ['check'])
  await check(copy(), record(), s.io)
  expect(s.text()).toContain('memory and processes are not limited here')
})

test.skipIf(!writable)(
  'a failure under a limit names it, also when it built without the changes',
  async () => {
    const cap = { memoryBytes: 4 * 1024 ** 3, processes: 1024 }
    const { root, folder } = await applied()
    const builder: Builder = { ...fake(['passed', 'failed']).builder, cap: async () => cap }
    const s = session(builder, ['check'])
    expect(await check(root, folder, s.io)).toBe(3)
    expect(s.text()).toContain('Stopped building')
    expect(s.text()).toContain('The build had at most 4 GiB of memory and 1024 processes')
  }
)
