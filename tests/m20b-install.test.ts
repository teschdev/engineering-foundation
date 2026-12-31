// SPDX-License-Identifier: MPL-2.0
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { run, type Terminal } from '../packages/apply-cli/src/index.js'
import { listRestorable, removeAttempts, uninstall } from '../packages/apply/src/index.js'
import { createRestoreDesk } from '../packages/core/src/index.js'
import { system } from '../packages/apply-cli/src/check.js'
import { byHand, sandboxed, type Installer } from '../packages/apply-cli/src/install.js'
import { findNpm, knownNpm, runNpm, sandboxProgram } from '../packages/sandbox/src/index.js'
import { startRegistry, type Registry } from './helpers/registry.js'

/** M20B, part 6: a package is installed after two answers, and undo takes it out without a network. */
const domain = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object
const plugin = '@eslint-community/eslint-plugin-eslint-comments'
const made: string[] = []
const temporary = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'eft-install-'))
  made.push(directory)
  return directory
}
const config = "import js from 'eslint'\n\nexport default [\n  js\n]\n"

// Under CI a machine that cannot run these is a failure, not a reason to skip.
const runs =
  process.env['EFT_REQUIRE_SANDBOX'] === '1' ||
  ('bwrap' in sandboxProgram() && knownNpm(findNpm()?.version ?? '0.0.0'))

describe.skipIf(!runs)('installing', { timeout: 180_000 }, () => {
  let registry: Registry
  beforeAll(async () => {
    registry = await startRegistry()
    registry.publish({ name: 'eslint', version: '9.39.1' })
    registry.publish({ name: plugin, version: '4.8.1' })
    registry.publish({ name: 'left', version: '1.0.0' })
    registry.publish({ name: 'typescript', version: '5.9.3' })
    registry.publish({
      name: 'built',
      version: '1.0.0',
      scripts: { postinstall: 'node run.js' }
    })
  })
  afterAll(async () => {
    await registry.close()
  })
  beforeEach(() => {
    registry.asked.length = 0
  })
  afterEach(() => {
    for (const directory of made.splice(0)) rmSync(directory, { recursive: true, force: true })
  })

  /** A project as npm leaves it, installed from the registry of the test. */
  async function project(
    files: Record<string, string> = {},
    extra: Record<string, unknown> = {}
  ): Promise<string> {
    const root = temporary()
    const all: Record<string, string> = {
      'package.json':
        JSON.stringify(
          {
            name: 'app',
            version: '1.0.0',
            dependencies: { left: '1.0.0' },
            devDependencies: { eslint: '9.39.1' },
            ...extra
          },
          null,
          2
        ) + '\n',
      'eslint.config.mjs': config,
      '.npmrc': `registry=${registry.url}\n`,
      ...files
    }
    for (const [path, content] of Object.entries(all)) {
      mkdirSync(join(root, path, '..'), { recursive: true })
      writeFileSync(join(root, path), content)
    }
    // Not the blocking kind: the registry answers from this same process.
    await promisify(execFile)(
      process.execPath,
      [join(findNpm()!.directory, 'bin', 'npm-cli.js'), 'install', '--ignore-scripts', '--no-audit', '--no-fund', `--cache=${temporary()}`],
      // The settings pnpm puts in the environment of a test would win over the file of the project.
      { cwd: root, env: { PATH: process.env['PATH'], HOME: temporary() } }
    )
    registry.asked.length = 0
    return root
  }

  /** Every file of the project but what npm installed, and the digest of each. */
  function files(root: string): Record<string, string> {
    const found: Record<string, string> = {}
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      const path = join(entry.parentPath, entry.name).slice(root.length + 1)
      if (entry.isFile() && !path.split('/').includes('node_modules'))
        found[path] = createHash('sha256').update(readFileSync(join(root, path))).digest('hex')
    }
    return found
  }
  const installed = (root: string, name: string): boolean =>
    existsSync(join(root, 'node_modules', name, 'package.json'))

  function session(
    answers: (question: string) => string,
    installer: Installer = sandboxed
  ): { io: Terminal; text: () => string; questions: string[] } {
    const lines: string[] = []
    const questions: string[] = []
    return {
      text: () => lines.join('\n'),
      questions,
      io: {
        cwd: tmpdir(),
        version: '1.0.0',
        interactive: true,
        ci: false,
        domain: (): object => domain,
        out: (line): void => void lines.push(line),
        error: (line): void => void lines.push(line),
        installer,
        ask: (question): Promise<string> => {
          questions.push(question)
          return Promise.resolve(answers(question))
        }
      }
    }
  }
  const yes = (question: string): string =>
    question.includes('"yes"')
      ? 'yes'
      : question.includes('"install"')
        ? 'install'
        : question.includes('restore <number>')
          ? 'restore 1'
          : (/"(apply \d+)"/u.exec(question)?.[1] ?? 'no')
  const record = (): string => join(temporary(), 'record')

  test('asks twice, installs, writes the rule, and undo gives every byte back offline', async () => {
    const root = await project()
    const before = files(root)
    const journal = record()
    const first = session(yes)
    expect(await run(['apply', root, '--record', journal], first.io), first.text()).toBe(0)
    expect(first.questions).toEqual(['Type "yes" to contact them: ', 'Type "install" to continue: '])
    expect(first.text()).toContain(registry.url)
    expect(first.text()).toContain(`+ node_modules/${plugin} 4.8.1`)
    expect(installed(root, plugin)).toBe(true)
    expect(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))).toMatchObject({
      devDependencies: { [plugin]: '4.8.1' }
    })
    expect(readFileSync(join(root, 'eslint.config.mjs'), 'utf8')).toContain('eslint.eft')
    expect(existsSync(join(root, 'eslint.eft.mjs'))).toBe(true)

    // The rules and the line that loads them go first; the package they need cannot go before.
    registry.asked.length = 0
    const blocked = session(() => 'no')
    await run(['restore', root, '--record', journal], blocked.io)
    expect(blocked.text()).toContain('Not available: package.json. An ESLint configuration beside it still loads it')
    for (let turn = 0; turn < 3; turn++) {
      const undo = session(yes)
      expect(await run(['restore', root, '--record', journal], undo.io), undo.text()).toBe(0)
    }
    expect(files(root)).toEqual(before)
    expect(installed(root, plugin)).toBe(false)
    expect(installed(root, 'left')).toBe(true)
    expect(registry.asked).toEqual([])
  })

  test('contacts nothing without the first answer, and writes nothing without the second', async () => {
    const root = await project()
    const before = files(root)
    const journal = record()
    expect(await run(['apply', root, '--record', journal], session(() => 'no').io)).toBe(1)
    expect(registry.asked).toEqual([])
    const second = session((question) => (question.includes('"yes"') ? 'yes' : 'no'))
    expect(await run(['apply', root, '--record', journal], second.io), second.text()).toBe(1)
    expect(registry.asked.length).toBeGreaterThan(0)
    expect(files(root)).toEqual(before)
    expect(installed(root, plugin)).toBe(false)
    // What was resolved for it is not kept.
    expect(readdirSync(journal + '.packages')).toEqual([])
  })

  test.each<[string, (root: string) => void, string]>([
    ['another package manager', (root): void => writeFileSync(join(root, 'yarn.lock'), ''), 'another package manager'],
    [
      'an unnamed package',
      (root): void => {
        mkdirSync(join(root, 'node_modules/extra'))
        writeFileSync(join(root, 'node_modules/extra/package.json'), '{"version":"1.0.0"}')
      },
      'does not name'
    ],
    [
      'a credential',
      (root): void => writeFileSync(join(root, '.npmrc'), '//registry.invalid/:_authToken=x\n'),
      'credential'
    ]
  ])('is refused with instructions for %s, and nothing is asked or changed', async (_name, change, said) => {
    const root = await project()
    change(root)
    const before = files(root)
    const answer = session(yes)
    expect(await run(['apply', root, '--record', record()], answer.io), answer.text()).toBe(1)
    expect(answer.questions).toEqual([])
    expect(answer.text()).toContain(said)
    // Another package manager is not told to run npm.
    expect(answer.text()).toContain(
      said === 'another package manager'
        ? 'with your package manager'
        : `npm install --save-dev --save-exact ${plugin}@4.8.1`
    )
    expect(registry.asked).toEqual([])
    expect(files(root)).toEqual(before)
  })

  test('a stop while installing leaves an attempt that restore settles', async () => {
    const root = await project()
    const before = files(root)
    const journal = record()
    const failing: Installer = {
      unavailable: () => null,
      npm: (call) =>
        call.network ? runNpm(call) : Promise.resolve({ state: 'failed', output: 'disk full' })
    }
    const stopped = session(yes, failing)
    expect(await run(['apply', root, '--record', journal], stopped.io), stopped.text()).toBe(3)
    expect(stopped.text()).toContain('Run restore')
    expect(existsSync(join(root, 'eslint.eft.mjs'))).toBe(false)
    const next = session(yes)
    expect(await run(['apply', root, '--record', journal], next.io)).toBe(1)
    const undo = session(yes)
    expect(await run(['restore', root, '--record', journal], undo.io), undo.text()).toBe(0)
    expect(files(root)).toEqual(before)
  })

  test('an edit of the person after installing is not written over', async () => {
    const root = await project()
    const journal = record()
    expect(await run(['apply', root, '--record', journal], session(yes).io)).toBe(0)
    writeFileSync(join(root, 'package.json'), readFileSync(join(root, 'package.json'), 'utf8') + '\n')
    const edited = readFileSync(join(root, 'package.json'), 'utf8')
    for (let turn = 0; turn < 3; turn++) await run(['restore', root, '--record', journal], session(yes).io)
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(edited)
    expect(installed(root, plugin)).toBe(true)
  })

  test('a workspace gets the dependency at the root and keeps every lockfile entry', async () => {
    const root = await project(
      { 'libs/x/package.json': '{ "name": "x", "version": "1.0.0", "dependencies": { "left": "1.0.0" } }\n' },
      { workspaces: ['libs/*'] }
    )
    const entries = (): string[] =>
      Object.keys((JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as { packages: object }).packages)
    const earlier = entries()
    const before = files(root)
    const journal = record()
    const answer = session(yes)
    expect(await run(['apply', root, '--record', journal], answer.io), answer.text()).toBe(0)
    expect(entries()).toEqual(expect.arrayContaining(earlier))
    for (let turn = 0; turn < 3; turn++)
      expect(await run(['restore', root, '--record', journal], session(yes).io)).toBe(0)
    expect(files(root)).toEqual(before)
  })

  /** M20B, part 7: the tool that is missing is offered, and a no costs only what needs it. */
  test.each<[string, boolean, string]>([
    ['refused', false, 'Nothing was installed.'],
    ['accepted', true, `installed: ${plugin}`]
  ])('offers bubblewrap when it is missing: %s', async (_name, accepted, said) => {
    const root = await project({
      'tsconfig.json': '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n',
      'src/main.ts': 'export const a = 1\n'
    }, { devDependencies: { eslint: '9.39.1', typescript: '5.9.3' } })
    let present = false
    const commands: string[][] = []
    const installer: Installer = {
      unavailable: () => (present ? null : 'bubblewrap-missing'),
      npm: runNpm
    }
    const answer = session((question) => (question.includes('"install" to continue') && !present && !accepted ? 'no' : yes(question)), installer)
    const io: Terminal = {
      ...answer.io,
      builder: {
        ...system,
        installCommand: () => ['/usr/bin/sudo', '/usr/bin/apt-get', 'install', 'bubblewrap'],
        install: (command) => {
          commands.push([...command])
          return (present = true)
        }
      }
    }
    await run(['apply', root, '--record', record()], io)
    expect(answer.text()).toContain('bubblewrap is needed to run npm isolated')
    expect(answer.text()).toContain(said)
    expect(commands).toHaveLength(accepted ? 1 : 0)
    expect(installed(root, plugin)).toBe(accepted)
    expect(existsSync(join(root, 'eslint.eft.mjs'))).toBe(accepted)
    expect(answer.text().includes('Not applied, and so not met:')).toBe(!accepted)
  })

  test('installs nothing when a file of the unit cannot be written', async () => {
    const root = await project()
    // A file its owner cannot write, which is read and planned all the same.
    chmodSync(join(root, 'eslint.config.mjs'), 0o444)
    const before = files(root)
    const answer = session(yes)
    expect(await run(['apply', root, '--record', record()], answer.io), answer.text()).toBe(1)
    expect(answer.questions).toEqual([])
    expect(registry.asked).toEqual([])
    expect(files(root)).toEqual(before)
  })

  test('does not say nothing changed when the files fail after installing', async () => {
    const root = await project()
    const installer: Installer = {
      unavailable: () => null,
      npm: async (call) => {
        const answer = await runNpm(call)
        if (!call.network) chmodSync(join(root, 'eslint.config.mjs'), 0o444)
        return answer
      }
    }
    const answer = session(yes, installer)
    expect(await run(['apply', root, '--record', record()], answer.io), answer.text()).toBe(3)
    expect(answer.text()).toContain('The package is installed and the files were not written')
    expect(answer.text()).not.toContain('nothing was changed')
  })

  /** What the independent review found. */
  const undoUntilPackages = async (root: string, journal: string): Promise<void> => {
    for (let turn = 0; turn < 2; turn++)
      expect(await run(['restore', root, '--record', journal], session(yes).io)).toBe(0)
  }

  test.each(['package.json', 'package-lock.json'])(
    'an undo stopped while writing %s is finished by the next one',
    async (stopped) => {
      const root = await project()
      const before = files(root)
      const journal = record()
      expect(await run(['apply', root, '--record', journal], session(yes).io)).toBe(0)
      await undoUntilPackages(root, journal)
      const [entry] = (await listRestorable(root, journal)).entries
      const desk = createRestoreDesk()
      const subject = { root, journal, attempt: entry!.attempt }
      const consent = desk.grant({ attempt: entry!.attempt, operationId: entry!.operationId, found: 'installed' })
      let cut = false
      const stoppedRun = await uninstall(subject, consent, {
        desk,
        npm: runNpm,
        at: (step, path) => {
          if (step === 'partial' && path === stopped && !cut) {
            cut = true
            throw Error('stopped')
          }
        }
      })
      expect(cut).toBe(true)
      expect(stoppedRun.state).toBe('indeterminate')
      // What the lock beside a stopped write asks of a person.
      for (const name of ['package.json', 'package-lock.json']) rmSync(join(root, name + '.eft-lock'), { force: true })
      const again = session(yes)
      expect(await run(['restore', root, '--record', journal], again.io), again.text()).toBe(0)
      expect(files(root)).toEqual(before)
    }
  )

  test.each<[string, (root: string) => void, string]>([
    [
      'a lockfile npm would write again',
      (root): void => {
        const path = join(root, 'package.json')
        writeFileSync(path, readFileSync(path, 'utf8').replace('"version": "1.0.0"', '"version": "1.0.1"'))
      },
      'disagrees'
    ],
    [
      'a manifest without a name',
      (root): void => {
        const path = join(root, 'package.json')
        writeFileSync(path, readFileSync(path, 'utf8').replace('"name": "app",', ''))
      },
      'has no name'
    ]
  ])('does not install over %s', async (_name, change, said) => {
    const root = await project()
    change(root)
    const before = files(root)
    const answer = session(yes)
    expect(await run(['apply', root, '--record', record()], answer.io), answer.text()).toBe(1)
    expect(answer.text()).toContain(said)
    expect(files(root)).toEqual(before)
  })

  test('does not say nothing changed when another unit was applied first', async () => {
    const root = await project(
      { 'tsconfig.json': '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n', 'src/main.ts': 'export const a = 1\n' },
      { devDependencies: { eslint: '9.39.1', typescript: '5.9.3' } }
    )
    chmodSync(join(root, 'eslint.config.mjs'), 0o444)
    const answer = session(yes)
    expect(await run(['apply', root, '--record', record()], answer.io), answer.text()).toBe(3)
    expect(readFileSync(join(root, 'tsconfig.json'), 'utf8')).toContain('"strict": true')
    expect(answer.text()).not.toContain('nothing was changed')
  })

  test('clean leaves the packages of an installation still waiting for its answer', async () => {
    const root = await project()
    const journal = record()
    let cleaned = false
    const answer = session(yes)
    const io: Terminal = {
      ...answer.io,
      ask: (question): Promise<string> => {
        if (question.includes('"install"')) {
          removeAttempts(journal, [])
          cleaned = true
        }
        return answer.io.ask(question)
      }
    }
    expect(await run(['apply', root, '--record', journal], io), answer.text()).toBe(0)
    expect(cleaned).toBe(true)
    expect(installed(root, plugin)).toBe(true)
  })

  test('undo does not remove a package the person added since', async () => {
    const root = await project()
    const journal = record()
    expect(await run(['apply', root, '--record', journal], session(yes).io)).toBe(0)
    await undoUntilPackages(root, journal)
    mkdirSync(join(root, 'node_modules/mine'))
    writeFileSync(join(root, 'node_modules/mine/package.json'), '{"name":"mine","version":"1.0.0"}')
    const answer = session(yes)
    await run(['restore', root, '--record', journal], answer.io)
    expect(answer.text()).toContain('does not name')
    expect(installed(root, 'mine')).toBe(true)
    expect(installed(root, plugin)).toBe(true)
  })

  test('clean deletes the packages with the record', async () => {
    const root = await project()
    const journal = record()
    expect(await run(['apply', root, '--record', journal], session(yes).io)).toBe(0)
    expect(readdirSync(journal + '.packages')).toHaveLength(1)
    // With nothing removed, nothing of a record that stays goes.
    removeAttempts(journal, [])
    expect(readdirSync(journal + '.packages')).toHaveLength(1)
    const clean = session((question) => /"(clean \d+)"/u.exec(question)?.[1] ?? 'no')
    expect(await run(['clean', '--record', journal], clean.io), clean.text()).toBe(0)
    expect(readdirSync(journal + '.packages')).toEqual([])
  })

  test('the command shown keeps a folder of the project as one word of a shell', () => {
    const shown = byHand({ kind: 'add-dependency', path: "a;rm -rf 'x'/package.json", name: plugin, version: '4.8.1' })
    expect(shown).toContain("--workspace='a;rm -rf '\\''x'\\'''")
  })

  test('the plan says the package, in a version of its own', async () => {
    const root = await project()
    const answer = session(() => 'no')
    expect(await run(['plan', root, '--format', 'json'], answer.io)).toBe(0)
    const document = JSON.parse(answer.text()) as { schemaVersion: string; dependencies: object[] }
    expect(document.schemaVersion).toBe('1.3.0')
    expect(document.dependencies).toMatchObject([{ path: 'package.json', name: plugin, version: '4.8.1' }])
    const schema = JSON.parse(readFileSync('schemas/v1/setup.schema.json', 'utf8')) as object
    expect(new Ajv2020({ strict: false }).validate(schema, document)).toBe(true)
    expect(registry.asked).toEqual([])
  })
})
