// SPDX-License-Identifier: MPL-2.0
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { applyPlan, type ApplyServices } from '../packages/apply/src/index.js'
import { createChangePlanner } from '../packages/assessment/src/index.js'
import { createConsentDesk, type ChangePlan, type Consent } from '../packages/core/src/index.js'
import { openJournal } from '../packages/infrastructure/src/journal.js'
import { checkFilesystem } from '../packages/infrastructure/src/writer.js'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-run-'))
  created.push(directory)
  return directory
}
const schema = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object
const planner = createChangePlanner(schema)
const before = '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'
const after = '{\n  "compilerOptions": {\n    "strict": true,\n    "target": "es2022"\n  }\n}\n'

function write(root: string, path: string, content: unknown): void {
  writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content))
}
/** A repository with two TypeScript packages, so that a plan holds two operations. */
function copy(): string {
  const root = temporary()
  write(root, 'package.json', {
    name: 'sample',
    workspaces: ['apps/*'],
    devDependencies: { typescript: '5.9.3' }
  })
  write(root, 'package-lock.json', {
    lockfileVersion: 3,
    packages: { 'node_modules/typescript': { version: '5.9.3' } }
  })
  for (const app of ['a', 'b']) {
    mkdirSync(join(root, 'apps', app), { recursive: true })
    write(root, `apps/${app}/package.json`, { name: app, devDependencies: { typescript: '5.9.3' } })
    write(root, `apps/${app}/tsconfig.json`, before)
  }
  mkdirSync(join(root, '.git'), { recursive: true })
  write(root, '.git/HEAD', 'ref: refs/heads/main\n')
  return root
}
const first = 'apps/a/tsconfig.json'
const second = 'apps/b/tsconfig.json'
const read = (root: string, path: string): string => readFileSync(join(root, path), 'utf8')
const listing = (root: string): string[] => readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()

interface Run {
  root: string
  journal: string
  plan: ChangePlan
  consent: Consent
  services: ApplyServices
  apply: (at?: ApplyServices['at']) => ReturnType<typeof applyPlan>
}
async function ready(root = copy()): Promise<Run> {
  const journal = join(temporary(), 'journal')
  const { plan } = await planner.plan({ root, eftVersion: '1.0.0' })
  const desk = createConsentDesk()
  const consent = await desk.grant(
    plan,
    plan.content.operations.map((o) => o.id)
  )
  const services: ApplyServices = { planner, desk }
  return {
    root,
    journal,
    plan,
    consent,
    services,
    apply: (at) =>
      applyPlan(
        { root, journal, presented: plan, consent, eftVersion: '1.0.0' },
        at ? { ...services, at } : services
      )
  }
}

// The executor refuses anything but ext4, and so do these tests.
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

/** The original of the first operation, as the record holds it. */
async function kept(run: { root: string; journal: string }, report: { attempt: string }): Promise<string> {
  const stored = openJournal(run.journal, run.root).open(report.attempt)
  return new TextDecoder().decode(await stored.original(stored.operations[0]!.id))
}

describe.skipIf(!supported)('apply', () => {
  test('changes only the planned line, keeps the originals and settles the record', async () => {
    const run = await ready()
    chmodSync(join(run.root, first), 0o640)
    const others = read(run.root, 'package.json')
    const report = await run.apply()
    expect(report.operations.map((o) => [o.path, o.state])).toEqual([
      [first, 'completed'],
      [second, 'completed']
    ])
    expect([read(run.root, first), read(run.root, second)]).toEqual([after, after])
    expect(statSync(join(run.root, first)).mode & 0o777).toBe(0o640)
    expect(await kept(run, report)).toBe(before)
    expect(read(run.root, 'package.json')).toBe(others)
    expect(listing(run.root).filter((name) => /staged|eft-lock/u.test(name))).toEqual([])
    expect(openJournal(run.journal, run.root).unresolved()).toEqual([])
  })
  test('changes nothing without consent, with a spent one or with another one', async () => {
    const run = await ready()
    await run.apply()
    const state = listing(run.root)
    await expect(run.apply()).rejects.toThrow('stale-or-altered-plan')
    const other = await ready()
    await expect(
      applyPlan(
        {
          root: other.root,
          journal: other.journal,
          presented: other.plan,
          consent: run.consent,
          eftVersion: '1.0.0'
        },
        other.services
      )
    ).rejects.toThrow('consent-unknown-or-spent')
    expect(read(other.root, first)).toBe(before)
    expect(listing(run.root)).toEqual(state)
  })
  test('changes nothing after a file or the plan changed', async () => {
    const run = await ready()
    write(run.root, second, before.replace('es2022', 'es2023'))
    await expect(run.apply()).rejects.toThrow('stale-or-altered-plan')
    expect(read(run.root, first)).toBe(before)
  })
  test('writes only inside a Git repository', async () => {
    const root = copy()
    rmSync(join(root, '.git'), { recursive: true })
    const run = await ready(root)
    await expect(run.apply()).rejects.toThrow('not-a-git-repository')
    expect([read(root, first), existsSync(join(root, '.git'))]).toEqual([before, false])
  })
  test('refuses a second name, a read only file or a lock, before changing anything', async () => {
    const cases: readonly [(root: string) => void, string][] = [
      [(root): void => linkSync(join(root, second), join(temporary(), 'other')), 'stale-or-altered-plan'],
      [(root): void => chmodSync(join(root, second), 0o444), 'unsafe-target'],
      [(root): void => write(root, second + '.eft-lock', ''), 'target-locked']
    ]
    for (const [spoil, message] of cases) {
      const run = await ready()
      spoil(run.root)
      await expect(run.apply()).rejects.toThrow(message)
      expect(read(run.root, first)).toBe(before)
      expect(existsSync(join(run.root, first + '.eft-lock'))).toBe(false)
    }
  })
  test('touches nothing outside when a folder is swapped for a link', async () => {
    const run = await ready()
    const outside = temporary()
    write(outside, 'tsconfig.json', before)
    const report = await run.apply((step, path) => {
      if (step !== 'ready' || path !== first) return
      renameSync(join(run.root, 'apps/a'), join(run.root, 'moved'))
      symlinkSync(outside, join(run.root, 'apps/a'))
    })
    expect(read(outside, 'tsconfig.json')).toBe(before)
    expect(readdirSync(outside)).toEqual(['tsconfig.json'])
    expect([report.operations[0]!.state, report.operations[0]!.reason]).toEqual(['indeterminate', 'moved'])
    expect(read(run.root, 'moved/tsconfig.json')).toBe(after)
  })
  test('keeps the first result and does not start the rest when a file fails', async () => {
    const run = await ready()
    const report = await run.apply((step, path) => {
      if (step === 'written' && path === first) write(run.root, second, '{}')
    })
    expect(report.operations.map((o) => [o.state, o.reason])).toEqual([
      ['completed', null],
      ['failed', 'changed']
    ])
    expect([read(run.root, first), read(run.root, second)]).toEqual([after, '{}'])
    expect(openJournal(run.journal, run.root).unresolved()).toEqual([])
  })
  test('does not start the second file after the first stops half way', async () => {
    const run = await ready()
    const report = await run.apply((step) => {
      if (step === 'partial') throw Error('stop')
    })
    expect(report.operations.map((o) => o.state)).toEqual(['indeterminate', 'not-started'])
    expect([before, after]).not.toContain(read(run.root, first))
    expect(read(run.root, second)).toBe(before)
    expect(existsSync(join(run.root, first + '.eft-lock'))).toBe(true)
    expect(existsSync(join(run.root, second + '.eft-lock'))).toBe(false)
    expect(openJournal(run.journal, run.root).unresolved()).toHaveLength(1)
    const again = await ready(run.root)
    await expect(
      applyPlan(
        {
          root: run.root,
          journal: run.journal,
          presented: again.plan,
          consent: again.consent,
          eftVersion: '1.0.0'
        },
        again.services
      )
    ).rejects.toThrow('unresolved-attempt')
  })
  test('writes nothing over a file saved into before the first byte', async () => {
    const run = await ready()
    const report = await run.apply((step, path) => {
      if (step === 'ready' && path === first) write(run.root, first, 'their save')
    })
    expect(report.operations.map((o) => [o.state, o.reason, o.written])).toEqual([
      ['failed', 'changed', false],
      ['not-started', null, false]
    ])
    expect(read(run.root, first)).toBe('their save')
  })
  test('leaves a file saved over the name during the write', async () => {
    const run = await ready()
    const report = await run.apply((step, path) => {
      if (step !== 'partial' || path !== first) return
      write(run.root, first + '.tmp', 'their save')
      renameSync(join(run.root, first + '.tmp'), join(run.root, first))
    })
    expect(report.operations.map((o) => [o.state, o.reason])).toEqual([
      ['indeterminate', 'occupied'],
      ['not-started', null]
    ])
    expect(read(run.root, first)).toBe('their save')
    expect(await kept(run, report)).toBe(before)
  })
  test('reports a written file, whatever stopped the work afterwards', async () => {
    const run = await ready()
    const report = await run.apply((step) => {
      if (step === 'written') throw Error('stop')
    })
    const [done] = report.operations
    expect([done!.state, done!.locked, done!.written]).toEqual(['indeterminate', true, true])
    expect(await kept(run, report)).toBe(before)
    expect(read(run.root, first)).toBe(after)
  })
  test('does not create again a file removed before the write', async () => {
    const run = await ready()
    const report = await run.apply((step, path) => {
      if (step === 'ready' && path === first) rmSync(join(run.root, first))
    })
    expect(report.operations.map((o) => [o.state, o.reason, o.locked])).toEqual([
      ['failed', 'changed', false],
      ['not-started', null, false]
    ])
    expect(existsSync(join(run.root, first))).toBe(false)
    expect(listing(run.root).filter((name) => /eft-lock/u.test(name))).toEqual([])
  })
  test('returns the report when the record can no longer be written', async () => {
    const run = await ready()
    const report = await run.apply((step, path) => {
      if (step === 'written' && path === first) renameSync(run.journal, run.journal + '-gone')
    })
    expect(report.recorded).toBe(false)
    expect(report.operations.map((o) => [o.state, o.reason, o.locked])).toEqual([
      ['completed', 'record-failed', false],
      ['not-started', 'record-failed', false]
    ])
    renameSync(run.journal + '-gone', run.journal)
    expect(
      openJournal(run.journal, run.root)
        .unresolved()
        .map((u) => u.reason)
    ).toEqual(['unfinished'])
  })
  test('keeps the same file, with its extended attributes', async () => {
    const run = await ready()
    const config = join(run.root, first)
    const python = (code: string): string =>
      execFileSync('python3', ['-I', '-c', 'import os,sys\n' + code, config], { encoding: 'utf8' })
    python("os.setxattr(sys.argv[1], 'user.eft', b'kept')")
    const inode = statSync(config).ino
    await run.apply()
    expect(statSync(config).ino).toBe(inode)
    expect(python("print(os.getxattr(sys.argv[1], 'user.eft').decode())")).toBe('kept\n')
  })
  test('notices a project replaced under its own path', async () => {
    const run = await ready()
    const report = await run.apply((step, path) => {
      if (step !== 'written' || path !== first) return
      renameSync(run.root, run.root + '-old')
      created.push(run.root + '-old')
      mkdirSync(run.root)
    })
    expect(report.operations.map((o) => o.state)).toEqual(['indeterminate', 'not-started'])
    expect(readdirSync(run.root)).toEqual([])
  })
  test('never calls a written file failed, even if it disappears', async () => {
    const run = await ready()
    const report = await run.apply((step, path) => {
      if (step === 'written' && path === first) rmSync(join(run.root, first))
    })
    expect(report.operations.map((o) => [o.state, o.locked])).toEqual([
      ['indeterminate', true],
      ['not-started', false]
    ])
  })
})
