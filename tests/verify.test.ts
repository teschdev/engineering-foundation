// SPDX-License-Identifier: MPL-2.0
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { applyPlan, verify, type ApplyServices } from '../packages/apply/src/index.js'
import { createBaselines, createChangePlanner } from '../packages/assessment/src/index.js'
import { createConsentDesk } from '../packages/core/src/index.js'
import { openJournal } from '../packages/infrastructure/src/journal.js'
import { checkFilesystem } from '../packages/infrastructure/src/writer.js'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-verify-'))
  created.push(directory)
  return directory
}
const schema = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object
const planner = createChangePlanner(schema)
const services = { baselines: createBaselines(schema) }
const config = '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'

function write(root: string, path: string, content: unknown): void {
  writeFileSync(join(root, path), typeof content === 'string' ? content : JSON.stringify(content))
}
function copy(): string {
  const root = temporary()
  write(root, 'package.json', { name: 'sample', devDependencies: { typescript: '5.9.3' } })
  write(root, 'package-lock.json', {
    lockfileVersion: 3,
    packages: { 'node_modules/typescript': { version: '5.9.3' } }
  })
  write(root, 'tsconfig.json', config)
  mkdirSync(join(root, 'src'))
  write(root, 'src/a.ts', 'export {}\n')
  mkdirSync(join(root, '.git'), { recursive: true })
  write(root, '.git/HEAD', 'ref: refs/heads/main\n')
  return root
}
async function applied(root = copy()): Promise<{ root: string; journal: string; attempt: string }> {
  const journal = join(temporary(), 'journal')
  const { plan } = await planner.plan({ root, eftVersion: '1.0.0' })
  const desk = createConsentDesk()
  const consent = await desk.grant(
    plan,
    plan.content.operations.map((o) => o.id)
  )
  const apply: ApplyServices = { planner, desk }
  const report = await applyPlan({ root, journal, presented: plan, consent, eftVersion: '1.0.0' }, apply)
  return { root, journal, attempt: report.attempt }
}
const request = (run: {
  root: string
  journal: string
}): { root: string; journal: string; eftVersion: string } => ({
  root: run.root,
  journal: run.journal,
  eftVersion: '1.0.0'
})
const state = (root: string): string[] =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((name) => `${name} ${statSync(join(root, name)).mtimeMs}`)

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

describe.skipIf(!supported)('verify', () => {
  test('answers file, setting and audit apart, and writes nothing', async () => {
    const run = await applied()
    const before = [state(run.root), state(run.journal)]
    const result = await verify(request(run), services)
    expect(result.attempt).toBe(run.attempt)
    expect(result.operations).toMatchObject([
      { path: 'tsconfig.json', recorded: 'completed', file: 'yes', setting: 'yes' }
    ])
    expect(result.changed).toContainEqual(
      expect.objectContaining({
        capabilityId: 'quality.type-safety',
        before: 'unknown',
        after: 'compliant'
      })
    )
    expect([state(run.root), state(run.journal)]).toEqual(before)
  })
  test('says the setting is off when another file overrides what was written', async () => {
    const run = await applied()
    write(run.root, 'tsconfig.app.json', {
      extends: './tsconfig.json',
      compilerOptions: { strictNullChecks: false }
    })
    const [operation] = (await verify(request(run), services)).operations
    expect(operation).toMatchObject({ file: 'yes', setting: 'no' })
  })
  test('says the file no longer holds what was written', async () => {
    const run = await applied()
    write(run.root, 'tsconfig.json', config)
    const [operation] = (await verify(request(run), services)).operations
    expect(operation).toMatchObject({ file: 'no', setting: 'unknown' })
  })
  test('finds nothing left to propose and changes nothing when planned again', async () => {
    const run = await applied()
    const before = state(run.root)
    const { plan } = await planner.plan({ root: run.root, eftVersion: '1.0.0' })
    expect(plan.content.operations).toEqual([])
    expect(state(run.root)).toEqual(before)
  })
  test('says no for a file that is gone or became a link', async () => {
    const run = await applied()
    rmSync(join(run.root, 'tsconfig.json'))
    expect((await verify(request(run), services)).operations[0]).toMatchObject({ file: 'no' })
    symlinkSync('src/a.ts', join(run.root, 'tsconfig.json'))
    expect((await verify(request(run), services)).operations[0]).toMatchObject({ file: 'no' })
  })
  test('still answers for the file when the earlier reading was not kept', async () => {
    const run = await applied()
    rmSync(join(run.journal, run.attempt, 'note.json'))
    const result = await verify(request(run), services)
    expect(result).toMatchObject({ incomparable: 'no-earlier-reading', changed: null, partial: true })
    expect(result.operations[0]).toMatchObject({ file: 'yes', setting: 'unknown' })
  })
  test('gives the room of the earlier reading back before putting a file back', async () => {
    const run = await applied()
    const journal = openJournal(run.journal, run.root)
    const stored = journal.open(run.attempt)
    const [operation] = stored.operations
    await journal.begin('restore:' + run.attempt, [
      { id: operation!.id, path: operation!.path, afterDigest: operation!.beforeDigest! }
    ])
    expect(existsSync(join(run.journal, run.attempt, 'note.json'))).toBe(false)
  })
  test('makes no record folder, and does not look past a damaged record', async () => {
    const run = await applied()
    const missing = join(temporary(), 'none')
    await expect(verify({ ...request(run), journal: missing }, services)).rejects.toThrow('nothing-to-verify')
    expect(existsSync(missing)).toBe(false)
    mkdirSync(join(run.journal, '00000000-0000-0000-0000-000000000000'))
    await expect(verify(request(run), services)).rejects.toThrow('journal-damaged')
  })
  test('refuses a record that was altered, or that is about another project', async () => {
    const run = await applied()
    await expect(verify({ ...request(run), root: copy(), attempt: run.attempt }, services)).rejects.toThrow(
      'journal-other-project'
    )
    await expect(verify({ ...request(run), root: copy() }, services)).rejects.toThrow('nothing-to-verify')
    const note = join(run.journal, run.attempt, 'note.json')
    writeFileSync(note, readFileSync(note, 'utf8').replace('"unknown"', '"compliant"'))
    await expect(verify(request(run), services)).rejects.toThrow('journal-note-mismatch')
  })
})
