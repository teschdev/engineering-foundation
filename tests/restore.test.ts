// SPDX-License-Identifier: MPL-2.0
import { halfWritten } from '../packages/apply/src/restore.js'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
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
import { readFileSync, writeFileSync } from 'node:fs'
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
  {
    planner,
    desk,
    at: (reached, path) => {
      // Someone saves just before the first byte, so that the attempt fails.
      if (step === 'meddle' && reached === 'ready') writeFileSync(root + '/' + path, 'meddled')
      if (reached === step) process.kill(process.pid, 'SIGKILL')
    }
  }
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
function sample(fill = padding): Sample {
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
  writeFileSync(config, before.replace(padding, fill))
  chmodSync(config, 0o640)
  mkdirSync(join(root, '.git'), { recursive: true })
  writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/main\n')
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

test.each([
  ['', 'abc', 'xyz', false],
  ['abc', 'abc', 'xyz', true],
  ['xbc', 'abc', 'xyz', true],
  ['xyz', 'abc', 'xyz', true],
  ['axc', 'abc', 'xyz', false],
  ['xy', 'abc', 'xyz', false],
  ['wxyz', 'abc', 'wxyz', true],
  ['abz', 'abc', 'xyz', false],
  ['xbcd', 'abcd', 'xy', true],
  ['wx', '', 'wxyz', true],
  ['wq', '', 'wxyz', false]
])('%j left by writing over %j with %j: %s', (found, from, to, expected) => {
  const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
  expect(halfWritten(bytes(found), bytes(from), bytes(to))).toBe(expected)
})

// These start other processes, which takes longer than the usual limit on a busy machine.
describe.skipIf(!supported)('interruption', { timeout: 30000 }, () => {
  const half = Math.ceil(after.length / 2)
  test.each([
    ['ready', before],
    ['partial', after.slice(0, half) + before.slice(half)],
    ['written', after]
  ])('a process killed at %s is reported, keeps its lock and resumes nothing', async (step, content) => {
    const s = sample()
    expect(s.run(step).signal).toBe('SIGKILL')
    expect(readFileSync(s.config, 'utf8')).toBe(content)
    expect(unresolved(s)).toBe(1)
    await expect(inspectRestore(s.subject())).rejects.toThrow('target-locked')
    // A person removes the lock, and then decides what happens to the file.
    unlock(s.root)
    const result = await putBack(s.subject())
    expect([result.state, result.recorded, result.locked]).toEqual(['restored', true, false])
    expect(readFileSync(s.config, 'utf8')).toBe(before)
    expect(statSync(s.config).mode & 0o777).toBe(0o640)
    expect(unresolved(s)).toBe(0)
  })
  test('nothing is written when the record does not fit', () => {
    const s = sample()
    const done = s.run('never', before.length + 4)
    expect(done.status).not.toBe(0)
    expect(done.stderr).toContain('EFBIG')
    expect(readFileSync(s.config, 'utf8')).toBe(before)
    expect(readdirSync(s.root).filter((name) => /eft-lock/u.test(name))).toEqual([])
  })
})

describe.skipIf(!supported)('restoration', { timeout: 30000 }, () => {
  function applied(): Sample {
    const s = sample()
    expect(s.run('never').status).toBe(0)
    expect(readFileSync(s.config, 'utf8')).toBe(after)
    return s
  }
  test('puts a completed change back and keeps what it replaced', async () => {
    const s = applied()
    const subject = s.subject()
    const result = await putBack(subject)
    expect([result.state, result.replaced]).toEqual(['restored', true])
    expect(readFileSync(s.config, 'utf8')).toBe(before)
    const journal = openJournal(s.journal, s.root)
    const restoration = journal.open(journal.attempts().find((id) => id !== subject.attempt)!)
    const kept = await restoration.original(restoration.operations[0]!.id)
    expect(new TextDecoder().decode(kept)).toBe(after)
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
    expect(s.run('partial').signal).toBe('SIGKILL')
    unlock(s.root)
    writeFileSync(s.config, 'their work')
    const result = await putBack(s.subject())
    expect([result.state, unresolved(s)]).toEqual(['left-as-is', 0])
    expect(readFileSync(s.config, 'utf8')).toBe('their work')
  })
  test('does not undo, through a failed attempt, what another one wrote', async () => {
    const s = sample()
    expect(s.run('meddle').status).toBe(0)
    const failed = s.subject()
    writeFileSync(s.config, before)
    expect(s.run('never').status).toBe(0)
    await expect(inspectRestore(failed)).rejects.toThrow('nothing-to-restore')
    expect(readFileSync(s.config, 'utf8')).toBe(after)
  })
  const stopped = async (s: Sample, at: 'partial' | 'written'): ReturnType<typeof restore> => {
    const subject = s.subject()
    const desk = createRestoreDesk()
    return restore(subject, desk.grant(await inspectRestore(subject)), {
      desk,
      at: (step) => {
        if (step === at) throw Error('stop')
      }
    })
  }
  test.each(['partial', 'written'] as const)(
    'finishes a restoration that stopped when %s',
    async (at) => {
      const s = applied()
      const subject = s.subject()
      const result = await stopped(s, at)
      expect([result.state, result.locked]).toEqual(['indeterminate', true])
      expect(unresolved(s)).toBe(1)
      unlock(s.root)
      expect((await putBack(subject)).state).toBe('restored')
      expect(readFileSync(s.config, 'utf8')).toBe(before)
      expect(unresolved(s)).toBe(0)
    }
  )
  test('finishes a restoration of a half written restoration', async () => {
    // A short file, so that stopping half way through the second write leaves something new.
    const short = ' '.repeat(30)
    const s = sample(short)
    expect(s.run('partial').signal).toBe('SIGKILL')
    unlock(s.root)
    const subject = s.subject()
    await stopped(s, 'partial')
    unlock(s.root)
    expect((await inspectRestore(subject)).found).toBe('partial')
    expect((await putBack(subject)).state).toBe('restored')
    expect(readFileSync(s.config, 'utf8')).toBe(before.replace(padding, short))
  })
  test.each(['never', 'partial'])(
    'does not let go of a restoration that left the file half written, after apply %s',
    async (step) => {
      const s = sample(' '.repeat(30))
      s.run(step)
      if (step !== 'never') unlock(s.root)
      const subject = s.subject()
      const original = before.replace(padding, ' '.repeat(30))
      await stopped(s, 'partial')
      unlock(s.root)
      const journal = openJournal(s.journal, s.root)
      const restoration = journal.attempts().find((id) => id !== subject.attempt)!
      await expect(inspectRestore({ ...subject, attempt: restoration })).rejects.toThrow(
        'restore-the-change-first'
      )
      expect((await putBack(subject)).state).toBe('restored')
      expect([readFileSync(s.config, 'utf8'), unresolved(s)]).toEqual([original, 0])
    }
  )
  test('takes back an empty file that creating it again left', async () => {
    const s = applied()
    const subject = s.subject()
    rmSync(s.config)
    const desk = createRestoreDesk()
    await restore(subject, desk.grant(await inspectRestore(subject)), {
      desk,
      at: () => {
        throw Error('stop')
      }
    })
    expect(readFileSync(s.config, 'utf8')).toBe('')
    unlock(s.root)
    expect((await putBack(subject)).state).toBe('restored')
    expect(readFileSync(s.config, 'utf8')).toBe(before)
  })
  test('writes nothing over an edit saved after the file was judged', async () => {
    const s = applied()
    const subject = s.subject()
    const desk = createRestoreDesk()
    const result = await restore(subject, desk.grant(await inspectRestore(subject)), {
      desk,
      checked: () => writeFileSync(s.config, 'their work')
    })
    expect([result.state, result.reason, result.replaced]).toEqual(['failed', 'changed', false])
    expect(readFileSync(s.config, 'utf8')).toBe('their work')
  })
  test('creates a missing file again, and finishes if that stops half way', async () => {
    const s = applied()
    const subject = s.subject()
    rmSync(s.config)
    // Nothing is half written when nothing is there: the attempt is complete, the file is gone.
    const result = await stopped(s, 'partial')
    expect([result.state, result.replaced]).toEqual(['indeterminate', false])
    unlock(s.root)
    expect((await putBack(subject)).state).toBe('restored')
    expect(readFileSync(s.config, 'utf8')).toBe(before)
    expect(statSync(s.config).mode & 0o777).toBe(0o600)
  })
  test('is not blocked by a record of a copy that was removed and made again', () => {
    const s = sample()
    expect(s.run('written').signal).toBe('SIGKILL')
    rmSync(s.root, { recursive: true, force: true })
    mkdirSync(s.root)
    expect(unresolved(s)).toBe(0)
  })
  test('does not accept a new directory at the same path as the same project', async () => {
    const s = applied()
    const subject = s.subject()
    renameSync(s.root, s.root + '-old')
    created.push(s.root + '-old')
    mkdirSync(s.root)
    mkdirSync(join(s.root, '.git'), { recursive: true })
    writeFileSync(join(s.root, '.git/HEAD'), 'ref: refs/heads/main\n')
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
  test('takes a shortened file for an edit when no write was unfinished', async () => {
    const s = applied()
    writeFileSync(s.config, after.slice(0, -3))
    await expect(inspectRestore(s.subject())).rejects.toThrow('altered-since')
  })
})
