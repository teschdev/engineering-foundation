// SPDX-License-Identifier: MPL-2.0
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, test } from 'vitest'
import { inspectRestore, listRestorable, restore } from '../packages/apply/src/index.js'
import { createRestoreDesk } from '../packages/core/src/index.js'
import { checkFilesystem } from '../packages/infrastructure/src/writer.js'

/** M20 proofs for what part 2 and 3 write: a killed process, a full disk, someone else saving. */
const made: string[] = []
afterEach(() => {
  for (const directory of made.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-proof-'))
  made.push(directory)
  return directory
}

// The executor runs in a child process, so that it can be killed or limited for real.
const child = `
import { registerHooks } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
registerHooks({
  resolve: (specifier, context, next) =>
    next(
      specifier.startsWith('.') && !context.parentURL?.includes('/node_modules/')
        ? specifier.replace(/\\.js$/, '.ts')
        : specifier,
      context
    )
})
const [repository, root, journal, step, file] = process.argv.slice(2)
const from = (path) => import(new URL(path, repository).href)
const { applyPlan } = await from('packages/apply/src/index.ts')
const { createChangePlanner } = await from('packages/assessment/src/index.ts')
const { createConsentDesk } = await from('packages/core/src/index.ts')
const schema = JSON.parse(readFileSync(new URL('schemas/v1/domain.schema.json', repository), 'utf8'))
const planner = createChangePlanner(schema)
const { plan } = await planner.plan({ root, eftVersion: '1.0.0' })
const desk = createConsentDesk()
const consent = await desk.grant(plan, plan.content.operations.map((o) => o.id))
process.on('SIGXFSZ', () => {})
const report = await applyPlan(
  { root, journal, presented: plan, consent, eftVersion: '1.0.0' },
  {
    planner,
    desk,
    at: (reached, path) => {
      if (path !== file) return
      if (step === 'meddle' && reached === 'ready') writeFileSync(root + '/' + path, 'meddled')
      if (reached === step) process.kill(process.pid, 'SIGKILL')
    }
  }
)
process.stdout.write(JSON.stringify(report))
`

const config = `export default [\n  {}\n]\n// ${'x'.repeat(6000)}\n`
const rules = 'eslint.eft.mjs'
const wired = 'eslint.config.mjs'
interface Sample {
  root: string
  journal: string
  run: (step: string, file: string, limit?: number) => ReturnType<typeof spawnSync>
  tree: () => Record<string, string>
  gitRan: () => boolean
}
function sample(): Sample {
  const root = temporary()
  const outside = temporary()
  const journal = join(outside, 'record')
  const script = join(outside, 'run.mjs')
  const marker = join(outside, 'git-ran')
  writeFileSync(script, child)
  // A git that says it was started, ahead of any other on the path.
  writeFileSync(join(outside, 'git'), `#!/bin/sh\ntouch '${marker}'\n`)
  chmodSync(join(outside, 'git'), 0o755)
  for (const [path, content] of Object.entries({
    '.git/HEAD': 'ref: refs/heads/main\n',
    'package.json': '{"name":"s","devDependencies":{"eslint":"9.39.1"}}',
    'package-lock.json': '{"lockfileVersion":3,"packages":{"node_modules/eslint":{"version":"9.39.1"}}}',
    'node_modules/eslint/package.json': '{"name":"eslint","version":"9.39.1"}',
    'node_modules/@eslint-community/eslint-plugin-eslint-comments/package.json': '{"version":"4.5.0"}',
    'mine.txt': 'not committed\n',
    [wired]: config
  })) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  const tree = (): Record<string, string> =>
    Object.fromEntries(
      readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => [entry.name, readFileSync(join(root, entry.name), 'utf8')])
    )
  return {
    root,
    journal,
    tree,
    gitRan: () => existsSync(marker),
    run(step, file, limit): ReturnType<typeof spawnSync> {
      const command = [process.execPath, script, pathToFileURL(resolve('.') + '/').href, root, journal, step, file]
      const [program, ...args] = limit ? ['prlimit', `--fsize=${limit}`, ...command] : command
      return spawnSync(program!, args, {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${outside}:${process.env['PATH']!}` }
      })
    }
  }
}

/** What a person does afterwards: removes the locks, and restores until nothing is left to write. */
async function undo({ root, journal }: Sample): Promise<void> {
  for (const name of readdirSync(root)) if (name.endsWith('.eft-lock')) rmSync(join(root, name))
  for (let round = 0; round < 6; round++) {
    const next = (await listRestorable(root, journal)).entries.find((entry) => entry.found)
    if (!next) return
    const desk = createRestoreDesk()
    const subject = { root, journal, attempt: next.attempt, operationId: next.operationId }
    const result = await restore(subject, desk.grant(await inspectRestore(subject)), { desk })
    expect(result.state).toMatch(/^(restored|left-as-is)$/u)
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

describe.skipIf(!supported)('writing a rule', { timeout: 30000 }, () => {
  test.each([rules, wired].flatMap((file) => ['ready', 'partial', 'written'].map((step) => [file, step])))(
    'is undone after the process is killed writing %s at %s',
    async (file, step) => {
      const s = sample()
      const before = s.tree()
      expect(s.run(step, file).signal).toBe('SIGKILL')
      // Whatever was left, the configuration never names a file that is not whole.
      if (s.tree()[wired]!.includes(rules)) expect(s.tree()[rules]).toContain('require-description')
      await undo(s)
      expect(s.tree()).toEqual(before)
      expect(s.gitRan()).toBe(false)
    }
  )

  test('writes nothing to the project when the disk has no room for the record', () => {
    const s = sample()
    const before = s.tree()
    const done = s.run('never', rules, config.length + 4)
    expect(done.status).not.toBe(0)
    expect(done.stderr).toContain('EFBIG')
    expect(s.tree()).toEqual(before)
  })

  test('keeps what someone saved in the configuration in between, and the rest can be undone', async () => {
    const s = sample()
    const before = s.tree()
    expect(s.run('meddle', wired).status).toBe(0)
    expect(s.tree()[wired]).toBe('meddled')
    await undo(s)
    expect(s.tree()).toEqual({ ...before, [wired]: 'meddled' })
    expect(s.gitRan()).toBe(false)
  })
})
