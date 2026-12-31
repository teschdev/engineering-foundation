// SPDX-License-Identifier: MPL-2.0
// What runs inside the virtual machine of scripts/power-loss.mts. It is not run anywhere else: it
// changes and removes what is in /data. The sources run as they are, as in tests/restore.test.ts.
import { execFileSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync
} from 'node:fs'
import { registerHooks } from 'node:module'

registerHooks({
  resolve: (specifier, context, next) =>
    next(
      specifier.startsWith('.') && !context.parentURL?.includes('/node_modules/')
        ? specifier.replace(/\.js$/, '.ts')
        : specifier,
      context
    )
})

const root = '/data/project'
const record = '/data/record'
const config = `${root}/tsconfig.json`
const padding = ' '.repeat(4000)
const before = `{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n${padding}`
const after = `{\n  "compilerOptions": {\n    "strict": true,\n    "target": "es2022"\n  }\n}\n${padding}`

const given = new Map(
  readFileSync('/proc/cmdline', 'utf8')
    .split(/\s+/u)
    .map((word) => word.split('=') as [string, string])
)
const say = (line: string): void => void writeSync(1, `\n${line}\n`)
const flush = (): void => void execFileSync('/bin/busybox', ['sync'])

const { applyPlan, inspectRestore, restore } =
  await import('../packages/apply/src/index.js')
const { halfWritten } = await import('../packages/apply/src/restore.js')
const { createChangePlanner } = await import('../packages/assessment/src/index.js')
const { createConsentDesk, createRestoreDesk } = await import('../packages/core/src/index.js')
const { openJournal } = await import('../packages/infrastructure/src/journal.js')

/** Waits, at the named step, for the host to cut the power. */
function stop(reached: string): void {
  if (reached !== given.get('eft.step')) return
  // As if the system had written the file out on its own just before the cut. Only the file: a `sync`
  // of everything would also save a record that EFT had not.
  if (given.get('eft.flush') === '1') {
    const handle = openSync(config, 'r')
    fsyncSync(handle)
    closeSync(handle)
  }
  say('EFT-CUT')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
}

function prepare(): void {
  mkdirSync(root)
  writeFileSync(
    `${root}/package.json`,
    JSON.stringify({ name: 'sample', devDependencies: { typescript: '5.9.3' } })
  )
  writeFileSync(
    `${root}/package-lock.json`,
    JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/typescript': { version: '5.9.3' } } })
  )
  writeFileSync(config, before, { mode: 0o640 })
  mkdirSync(`${root}/.git`, { recursive: true })
  writeFileSync(`${root}/.git/HEAD`, 'ref: refs/heads/main\n')
  flush()
}

async function apply(at: (step: string) => void): Promise<void> {
  const schema = JSON.parse(readFileSync('/repo/schemas/v1/domain.schema.json', 'utf8'))
  const planner = createChangePlanner(schema)
  const { plan } = await planner.plan({ root, eftVersion: '1.0.0' })
  const desk = createConsentDesk()
  const consent = await desk.grant(
    plan,
    plan.content.operations.map((o) => o.id)
  )
  const report = await applyPlan(
    { root, journal: record, presented: plan, consent, eftVersion: '1.0.0' },
    { planner, desk, at }
  )
  if (readFileSync(config, 'utf8') !== after) throw Error('not applied: ' + JSON.stringify(report))
}

async function putBack(at?: (step: string) => void): Promise<string> {
  const journal = openJournal(record, root)
  // The attempt that applied, not one that was putting it back.
  const attempt = journal.attempts().find((id) => journal.open(id).restorationOf === null)!
  const operationId = journal.open(attempt).operations[0]!.id
  const subject = { root, journal: record, attempt, operationId }
  const desk = createRestoreDesk()
  const consent = desk.grant(await inspectRestore(subject))
  return (await restore(subject, consent, { desk, ...(at ? { at } : {}) })).state
}

const found = (): string => {
  if (!existsSync(config)) return 'absent'
  const content = readFileSync(config)
  if (content.equals(Buffer.from(before))) return 'before'
  if (content.equals(Buffer.from(after))) return 'after'
  return halfWritten(content, Buffer.from(before), Buffer.from(after)) ||
    halfWritten(content, Buffer.from(after), Buffer.from(before))
    ? 'half'
    : 'other'
}

if (given.get('eft.phase') === 'write') {
  prepare()
  if (given.get('eft.run') === 'restore') {
    await apply(() => {})
    flush()
    await putBack(stop)
  } else await apply(stop)
  // Reached only when the whole run finishes before the cut.
  stop('done')
} else {
  const result: Record<string, unknown> = { found: found() }
  try {
    const open = (): number => openJournal(record, root).unresolved().length
    result.unresolved = open()
    result.unreadable = openJournal(record, root)
      .unresolved()
      .filter((entry) => entry.reason === 'unreadable').length
    // A person removes a lock that the cut left, and then asks for the file back.
    rmSync(`${config}.eft-lock`, { force: true })
    try {
      result.restore = await putBack()
    } catch (error) {
      result.restore = (error as Error).message
    }
    result.then = found()
    result.open = open()
  } catch (error) {
    result.error = (error as Error).message
  }
  say('EFT-RESULT ' + JSON.stringify(result))
}
