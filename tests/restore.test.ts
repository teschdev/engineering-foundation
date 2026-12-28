// SPDX-License-Identifier: MPL-2.0
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, test } from 'vitest'
import {
  disposableMarker,
  inspectRestore,
  restore,
  type RestoreSubject
} from '../packages/apply/src/index.js'
import { createRestoreDesk } from '../packages/core/src/index.js'
import { openJournal } from '../packages/infrastructure/src/journal.js'
import { checkFilesystem } from '../packages/infrastructure/src/writer.js'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-back-'))
  created.push(directory)
  return directory
}
const padding = ' '.repeat(4000)
const before = `{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n${padding}`
const after = `{\n  "compilerOptions": {\n    "strict": true,\n    "target": "es2022"\n  }\n}\n${padding}`

// The executor runs in a child process, so that it can be killed or limited for real.
const child = `
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
registerHooks({
  resolve: (specifier, context, next) =>
    next(
      // Only the sources of this repository name a .ts file with .js. Dependencies do not.
      specifier.startsWith('.') && !context.parentURL?.includes('/node_modules/')
        ? specifier.replace(/\\.js$/, '.ts')
        : specifier,
      context
    )
})
const [repository, root, journal, step] = process.argv.slice(2)
const from = (path) => import(new URL(path, repository).href)
const { applyPlan } = await from('packages/apply/src/index.ts')
const { createChangePlanner } = await from('packages/assessment/src/index.ts')
const { createConsentDesk } = await from('packages/core/src/index.ts')
const schema = JSON.parse(readFileSync(new URL('schemas/v1/domain.schema.json', repository), 'utf8'))
const planner = createChangePlanner(schema)
const { plan } = await planner.plan({ root, eftVersion: '1.0.0' })
const desk = createConsentDesk()
const consent = await desk.grant(plan, plan.content.operations.map((o) => o.id))
// A file size limit makes a real write fail, as a full disk would.
process.on('SIGXFSZ', () => {})
const report = await applyPlan(
  { root, journal, presented: plan, consent, eftVersion: '1.0.0' },
  { planner, desk, at: (reached) => reached === step && process.kill(process.pid, 'SIGKILL') }
)
process.stdout.write(JSON.stringify(report))
`

interface Sample {
  root: string
  journal: string
  config: string
  run: (step: string, limit?: number) => ReturnType<typeof spawnSync>
  subject: () => RestoreSubject
}
function sample(): Sample {
  const root = temporary()
  const outside = temporary()
  const journal = join(outside, 'journal')
  const script = join(outside, 'run.mjs')
  writeFileSync(script, child)
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'sample', devDependencies: { typescript: '5.9.3' } })
  )
  writeFileSync(
    join(root, 'package-lock.json'),
    JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/typescript': { version: '5.9.3' } } })
  )
  const config = join(root, 'tsconfig.json')
  writeFileSync(config, before)
  chmodSync(config, 0o640)
  writeFileSync(join(root, disposableMarker), '')
  return {
    root,
    journal,
    config,
    run(step, limit): ReturnType<typeof spawnSync> {
      const command = [process.execPath, script, pathToFileURL(resolve('.') + '/').href, root, journal, step]
      const [program, ...args] = limit ? ['prlimit', `--fsize=${limit}`, ...command] : command
      return spawnSync(program!, args, { encoding: 'utf8' })
    },
    subject(): RestoreSubject {
      const attempt = readdirSync(journal)[0]!
      const operationId = openJournal(journal, root).open(attempt).operations[0]!.id
      return { root, journal, attempt, operationId }
    }
  }
}
const unlock = (root: string): void => rmSync(join(root, 'tsconfig.json.eft-lock'))
async function putBack(subject: RestoreSubject): ReturnType<typeof restore> {
  const desk = createRestoreDesk()
  return restore(subject, desk.grant(await inspectRestore(subject)), { desk })
}
const unresolved = (s: Sample): number => openJournal(s.journal, s.root).unresolved().length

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

describe.skipIf(!supported)('interruption', () => {
  test.each([
    ['staged', before],
    ['aside', null],
    ['published', after]
  ])('a process killed at %s is reported, keeps its lock and resumes nothing', async (step, content) => {
    const s = sample()
    expect(s.run(step).signal).toBe('SIGKILL')
    expect(existsSync(s.config) ? readFileSync(s.config, 'utf8') : null).toBe(content)
    expect(unresolved(s)).toBe(1)
    await expect(inspectRestore(s.subject()))
      .rejects.toThrow('unsafe-target')
      .catch(async () => expect(inspectRestore(s.subject())).rejects.toThrow('target-locked'))
    // A person removes the lock, and then decides what happens to the file.
    unlock(s.root)
    const result = await putBack(s.subject())
    expect([result.state, result.recorded, result.locked]).toEqual(['restored', true, false])
    expect(readFileSync(s.config, 'utf8')).toBe(before)
    expect(statSync(s.config).mode & 0o777).toBe(0o640)
    expect(unresolved(s)).toBe(0)
  })
  test('a write that fails for lack of space changes nothing', () => {
    const s = sample()
    const done = s.run('never', before.length + 4)
    expect(done.status).toBe(0)
    const report = JSON.parse(done.stdout as string) as { operations: { state: string; reason: string }[] }
    expect(report.operations.map((o) => [o.state, o.reason])).toEqual([['failed', 'EFBIG']])
    expect(readFileSync(s.config, 'utf8')).toBe(before)
    expect(readdirSync(s.root).filter((name) => /staged|aside|eft-lock/u.test(name))).toEqual([])
  })
})

describe.skipIf(!supported)('restoration', () => {
  function applied(): Sample {
    const s = sample()
    expect(s.run('never').status).toBe(0)
    expect(readFileSync(s.config, 'utf8')).toBe(after)
    return s
  }
  test('puts a completed change back and keeps what it replaced', async () => {
    const s = applied()
    const result = await putBack(s.subject())
    expect(result.state).toBe('restored')
    expect(readFileSync(s.config, 'utf8')).toBe(before)
    expect(readFileSync(join(s.root, result.replaced!), 'utf8')).toBe(after)
    expect(unresolved(s)).toBe(0)
  })
  test('cannot be spent twice, and nothing is left to restore afterwards', async () => {
    const s = applied()
    const subject = s.subject()
    const desk = createRestoreDesk()
    const consent = desk.grant(await inspectRestore(subject))
    expect((await restore(subject, consent, { desk })).state).toBe('restored')
    await expect(restore(subject, consent, { desk })).rejects.toThrow('consent-unknown-or-spent')
    await expect(inspectRestore(subject)).rejects.toThrow('nothing-to-restore')
  })
  test('lets go of an open attempt whose file a person changed, without writing', async () => {
    const s = sample()
    expect(s.run('published').signal).toBe('SIGKILL')
    unlock(s.root)
    writeFileSync(s.config, 'their work')
    const result = await putBack(s.subject())
    expect([result.state, unresolved(s)]).toEqual(['left-as-is', 0])
    expect(readFileSync(s.config, 'utf8')).toBe('their work')
  })
  test('does not undo, through a failed attempt, what another one wrote', async () => {
    const s = sample()
    expect(s.run('never', before.length + 4).status).toBe(0)
    const failed = s.subject()
    expect(s.run('never').status).toBe(0)
    await expect(inspectRestore(failed)).rejects.toThrow('nothing-to-restore')
    expect(readFileSync(s.config, 'utf8')).toBe(after)
  })
  test('settles an interrupted restoration together with the file', async () => {
    const s = applied()
    const subject = s.subject()
    const desk = createRestoreDesk()
    await restore(subject, desk.grant(await inspectRestore(subject)), {
      desk,
      at: (step) => {
        if (step === 'published') throw Error('stop')
      }
    })
    expect(unresolved(s)).toBe(1)
    unlock(s.root)
    expect((await putBack(subject)).state).toBe('restored')
    expect(unresolved(s)).toBe(0)
  })
  test('finishes after a stop that left the file with two names', async () => {
    const s = applied()
    const subject = s.subject()
    const [operation] = openJournal(s.journal, s.root).open(subject.attempt).operations
    linkSync(s.config, join(s.root, operation!.staged))
    expect((await putBack(subject)).state).toBe('restored')
    expect([readFileSync(s.config, 'utf8'), statSync(s.config).nlink]).toEqual([before, 1])
  })
  test('finishes after a restoration stopped with the file under two names', async () => {
    const s = applied()
    const subject = s.subject()
    const desk = createRestoreDesk()
    await restore(subject, desk.grant(await inspectRestore(subject)), {
      desk,
      at: (step) => {
        if (step === 'published') throw Error('stop')
      }
    })
    unlock(s.root)
    const journal = openJournal(s.journal, s.root)
    const restoration = journal.attempts().find((id) => id !== subject.attempt)!
    linkSync(s.config, join(s.root, journal.open(restoration).operations[0]!.staged))
    // Settling the restoration first must not strand the file.
    expect((await putBack({ ...subject, attempt: restoration })).state).toBe('left-as-is')
    expect((await putBack(subject)).state).toBe('restored')
    expect([readFileSync(s.config, 'utf8'), statSync(s.config).nlink, unresolved(s)]).toEqual([before, 1, 0])
  })
  test('is not blocked by a record of a copy that was removed and made again', () => {
    const s = sample()
    expect(s.run('published').signal).toBe('SIGKILL')
    rmSync(s.root, { recursive: true, force: true })
    mkdirSync(s.root)
    expect(unresolved(s)).toBe(0)
  })
  test('calls a file it created again uncertain, not failed, if it stops afterwards', async () => {
    const s = sample()
    expect(s.run('aside').signal).toBe('SIGKILL')
    unlock(s.root)
    const subject = s.subject()
    const desk = createRestoreDesk()
    const result = await restore(subject, desk.grant(await inspectRestore(subject)), {
      desk,
      at: () => {
        throw Error('stop')
      }
    })
    expect([result.state, result.locked]).toEqual(['indeterminate', true])
    expect(readFileSync(s.config, 'utf8')).toBe(before)
  })
  test('does not accept a new directory at the same path as the same project', async () => {
    const s = applied()
    const subject = s.subject()
    renameSync(s.root, s.root + '-old')
    created.push(s.root + '-old')
    mkdirSync(s.root)
    writeFileSync(join(s.root, disposableMarker), '')
    await expect(inspectRestore(subject)).rejects.toThrow('journal-other-project')
  })
  test('leaves a file someone else changed exactly as it is', async () => {
    const s = applied()
    const subject = s.subject()
    const desk = createRestoreDesk()
    const consent = desk.grant(await inspectRestore(subject))
    writeFileSync(s.config, 'their work')
    await expect(restore(subject, consent, { desk })).rejects.toThrow('altered-since')
    await expect(inspectRestore(subject)).rejects.toThrow('altered-since')
    expect(readFileSync(s.config, 'utf8')).toBe('their work')
    expect(existsSync(join(s.root, 'tsconfig.json.eft-lock'))).toBe(false)
  })
  test('needs a new consent, for this file, used once', async () => {
    const s = applied()
    const subject = s.subject()
    const desk = createRestoreDesk()
    const consent = desk.grant(await inspectRestore(subject))
    await expect(restore(subject, { ...consent }, { desk })).rejects.toThrow('consent-unknown-or-spent')
    await expect(restore({ ...subject, operationId: 'other' }, consent, { desk })).rejects.toThrow(
      'consent-for-another-restoration'
    )
    await expect(restore(subject, consent, { desk })).rejects.toThrow('consent-unknown-or-spent')
    expect(readFileSync(s.config, 'utf8')).toBe(after)
  })
  test('refuses a damaged copy and another project', async () => {
    const s = applied()
    const subject = s.subject()
    await expect(inspectRestore({ ...subject, root: sample().root })).rejects.toThrow('journal-other-project')
    writeFileSync(join(s.journal, subject.attempt, 'original-0'), 'damaged')
    await expect(putBack(subject)).rejects.toThrow('journal-original-mismatch')
    expect(readFileSync(s.config, 'utf8')).toBe(after)
  })
  test('reports an interrupted restoration as uncertain', async () => {
    const s = applied()
    const subject = s.subject()
    const desk = createRestoreDesk()
    const consent = desk.grant(await inspectRestore(subject))
    const result = await restore(subject, consent, {
      desk,
      at: (step) => {
        if (step === 'aside') throw Error('stop')
      }
    })
    expect([result.state, result.locked]).toEqual(['indeterminate', true])
    expect(readFileSync(join(s.root, result.replaced!), 'utf8')).toBe(after)
    expect(unresolved(s)).toBe(1)
  })
})
