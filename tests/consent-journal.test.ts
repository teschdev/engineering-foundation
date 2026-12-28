// SPDX-License-Identifier: MPL-2.0
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { createChangePlanner, rederivePlan } from '../packages/assessment/src/index.js'
import { createConsentDesk, type ChangePlan } from '../packages/core/src/index.js'
import { openJournal, overlaps } from '../packages/infrastructure/src/journal.js'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-apply-'))
  created.push(directory)
  return directory
}
const schema = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object
const planner = createChangePlanner(schema)

function project(): { root: string; config: string } {
  const root = temporary()
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'sample', devDependencies: { typescript: '5.9.3' } })
  )
  writeFileSync(
    join(root, 'package-lock.json'),
    JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/typescript': { version: '5.9.3' } } })
  )
  const config = join(root, 'tsconfig.json')
  writeFileSync(config, '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n')
  return { root, config }
}
const request = (root: string): { root: string; eftVersion: string } => ({ root, eftVersion: '1.0.0' })
async function planned(): Promise<{ root: string; config: string; plan: ChangePlan; id: string }> {
  const sample = project()
  const { plan } = await planner.plan(request(sample.root))
  return { ...sample, plan, id: plan.content.operations[0]!.id }
}

describe('rederivation', () => {
  test('returns a plan derived here when the presented one still holds', async () => {
    const { root, plan } = await planned()
    const fresh = await rederivePlan(planner, plan, request(root))
    expect(fresh).not.toBe(plan)
    expect(fresh.content).toEqual(plan.content)
  })
  test('refuses a plan after the project changed', async () => {
    const { root, config, plan } = await planned()
    writeFileSync(config, '{\n  "compilerOptions": {\n    "target": "es2023"\n  }\n}\n')
    await expect(rederivePlan(planner, plan, request(root))).rejects.toThrow('stale-or-altered-plan')
  })
  test('refuses an edited plan and a plan of another project', async () => {
    const { root, plan } = await planned()
    const edited = structuredClone(plan) as { content: { eftVersion: string } } & ChangePlan
    edited.content.eftVersion = '9.9.9'
    await expect(rederivePlan(planner, edited, request(root))).rejects.toThrow('plan-digest-mismatch')
    const other = project()
    writeFileSync(other.config, '{\n  "compilerOptions": {\n    "noEmit": true\n  }\n}\n')
    await expect(rederivePlan(planner, plan, request(other.root))).rejects.toThrow('stale-or-altered-plan')
  })
})

describe('consent', () => {
  test('holds for the same content derived again later', async () => {
    const { root, plan, id } = await planned()
    const desk = createConsentDesk()
    const consent = await desk.grant(plan, [id])
    const later = createChangePlanner(schema, () => new Date(Date.now() + 60000))
    const fresh = await rederivePlan(later, plan, request(root))
    expect(fresh.digest).not.toBe(plan.digest)
    expect(desk.redeem(consent, fresh)).toHaveLength(1)
  })
  test('is spent by its first use', async () => {
    const { plan, id } = await planned()
    const desk = createConsentDesk()
    const consent = await desk.grant(plan, [id])
    expect(desk.redeem(consent, plan).map((o) => o.id)).toEqual([id])
    expect(() => desk.redeem(consent, plan)).toThrow('consent-unknown-or-spent')
  })
  test('cannot be copied, forged or carried to another session', async () => {
    const { plan, id } = await planned()
    const desk = createConsentDesk()
    const consent = await desk.grant(plan, [id])
    expect(() => desk.redeem({ ...consent }, plan)).toThrow('consent-unknown-or-spent')
    expect(() => createConsentDesk().redeem(consent, plan)).toThrow('consent-unknown-or-spent')
  })
  test('belongs to one plan and is spent even when refused', async () => {
    const { plan, id } = await planned()
    const desk = createConsentDesk()
    const consent = await desk.grant(plan, [id])
    expect(() => desk.redeem(consent, { ...plan, semanticId: 'sha256:other' })).toThrow(
      'consent-for-another-plan'
    )
    expect(() => desk.redeem(consent, plan)).toThrow('consent-unknown-or-spent')
  })
  test('hands out what was shown, whatever happens to the plan afterwards', async () => {
    const { plan, id } = await planned()
    const desk = createConsentDesk()
    const consent = await desk.grant(plan, [id])
    const effect = plan.content.operations[0]!.effect as { path: string }
    effect.path = 'elsewhere.json'
    expect(desk.redeem(consent, plan)[0]!.effect.path).toBe('tsconfig.json')
  })
  test('is refused for an empty, repeated or unknown selection', async () => {
    const { plan, id } = await planned()
    for (const selection of [[], [id, id], ['sha256:unknown'], [id, 'sha256:unknown']])
      await expect(createConsentDesk().grant(plan, selection)).rejects.toThrow('invalid-selection')
  })
})

describe.skipIf(process.platform !== 'linux')('journal', () => {
  async function started(): Promise<{
    root: string
    directory: string
    id: string
    original: Uint8Array
    begin: ReturnType<ReturnType<typeof openJournal>['begin']>
  }> {
    const { root, config, plan, id } = await planned()
    const directory = join(temporary(), 'journal')
    const effect = plan.content.operations[0]!.effect
    if (effect.kind !== 'insert-boolean') throw Error('unexpected-effect')
    const original = readFileSync(config)
    const begin = openJournal(directory, root).begin(plan.semanticId, [
      {
        id,
        path: effect.path,
        original,
        beforeDigest: effect.beforeDigest,
        afterDigest: effect.afterDigest
      }
    ])
    return { root, directory, id, original, begin }
  }

  test('keeps the original privately, outside the project, before anything changes', async () => {
    const { root, directory, original, begin } = await started()
    const before = readdirSync(root).sort()
    const attempt = await begin
    const [operation] = attempt.operations
    expect(readFileSync(join(attempt.directory, operation!.backup!))).toEqual(original)
    expect(statSync(directory).mode & 0o777).toBe(0o700)
    for (const name of readdirSync(attempt.directory))
      expect(statSync(join(attempt.directory, name)).mode & 0o777).toBe(0o600)
    expect(operation!.aside).toBe(`tsconfig.json.${attempt.id}.aside`)
    expect(readdirSync(root).sort()).toEqual(before)
  })
  test('an attempt stays unresolved until every operation is settled', async () => {
    const { root, directory, id, begin } = await started()
    const attempt = await begin
    const reasons = (): string[] =>
      openJournal(directory, root)
        .unresolved()
        .map((u) => u.reason)
    expect(reasons()).toEqual(['unfinished'])
    attempt.mark(id, 'prepared')
    attempt.mark(id, 'indeterminate')
    expect(reasons()).toEqual(['unfinished'])
    attempt.mark(id, 'completed')
    expect(reasons()).toEqual([])
    expect(() => attempt.mark('sha256:unknown', 'completed')).toThrow('journal-unknown-event')
  })
  test('a damaged or half written record counts as unresolved', async () => {
    const { root, directory, begin } = await started()
    const attempt = await begin
    const other = project()
    expect(openJournal(directory, other.root).unresolved()).toEqual([])
    const reasons = (at: string): string[] =>
      openJournal(directory, at)
        .unresolved()
        .map((u) => u.reason)
    writeFileSync(join(attempt.directory, 'event-0000.json'), '{')
    expect(reasons(root)).toEqual(['unreadable'])
    for (const damaged of ['{}', '{"project":"x","directory":"1:1","operations":[]}']) {
      writeFileSync(join(attempt.directory, 'intent.json'), damaged)
      expect(reasons(other.root)).toEqual(['unreadable'])
    }
  })
  test('an open attempt is still seen after a rename, and from a root above or below', async () => {
    const { root, directory, begin } = await started()
    await begin
    const seen = (at: string): number => openJournal(directory, at).unresolved().length
    mkdirSync(join(root, 'nested'))
    expect(seen(join(root, 'nested'))).toBe(1)
    // Begun below, seen from above.
    const below = join(temporary(), 'journal')
    await openJournal(below, join(root, 'nested')).begin('plan', [
      { id: 'a', path: 'a.md', afterDigest: 'x' }
    ])
    expect(openJournal(below, root).unresolved()).toHaveLength(1)
    renameSync(root, root + '-renamed')
    created.push(root + '-renamed')
    expect(seen(root + '-renamed')).toBe(1)
  })
  test('a journal replaced after it was opened receives nothing', async () => {
    const { root, plan, id } = await planned()
    const directory = join(temporary(), 'journal')
    const journal = openJournal(directory, root)
    renameSync(directory, directory + '-old')
    symlinkSync(root, directory)
    const before = readdirSync(root)
    await expect(journal.begin(plan.semanticId, [{ id, path: 'a.md', afterDigest: 'x' }])).rejects.toThrow(
      'journal-moved'
    )
    expect(readdirSync(root)).toEqual(before)
  })
  test('sees through bind mounts', () => {
    const line = (root: string, point: string, device = '8:1'): string =>
      `1 0 ${device} ${root} ${point} rw - ext4 /dev/sda rw`
    const table = [line('/', '/'), line('/home/p', '/mnt/p'), line('/srv/data', '/home/p/data')].join('\n')
    expect(overlaps('/home/p/j', '/home/p', table)).toBe(true)
    // The same directory under another name, and a directory mounted inside the project.
    expect(overlaps('/mnt/p/j', '/home/p', table)).toBe(true)
    expect(overlaps('/srv/data/j', '/home/p', table)).toBe(true)
    expect(overlaps('/var/j', '/home/p', table)).toBe(false)
    expect(overlaps('/mnt/q/j', '/home/p', table + '\n' + line('/home/p', '/mnt/q', '8:2'))).toBe(false)
  })
  test('refuses to keep bytes that are not the ones planned', async () => {
    const { root, config, plan, id } = await planned()
    const journal = openJournal(join(temporary(), 'journal'), root)
    const effect = plan.content.operations[0]!.effect
    if (effect.kind !== 'insert-boolean') throw Error('unexpected-effect')
    writeFileSync(config, '{}')
    await expect(
      journal.begin(plan.semanticId, [
        {
          id,
          path: effect.path,
          original: readFileSync(config),
          beforeDigest: effect.beforeDigest,
          afterDigest: effect.afterDigest
        }
      ])
    ).rejects.toThrow('journal-original-mismatch')
  })
  test('must be outside the project and private', () => {
    const { root } = project()
    const outside = temporary()
    expect(() => openJournal(join(root, 'journal'), root)).toThrow('journal-inside-project')
    symlinkSync(root, join(outside, 'link'))
    expect(() => openJournal(join(outside, 'link', 'journal'), root)).toThrow('journal-inside-project')
    expect(() => openJournal('journal', root)).toThrow('journal-path-not-absolute')
    expect(readdirSync(root)).not.toContain('journal')
    mkdirSync(join(outside, 'open'))
    chmodSync(join(outside, 'open'), 0o755)
    expect(() => openJournal(join(outside, 'open'), root)).toThrow('journal-not-private')
  })
  test('no passive entry point can reach the writer', () => {
    for (const name of ['index.ts', 'formats.ts', 'external.ts'])
      expect(readFileSync(resolve('packages/infrastructure/src', name), 'utf8')).not.toMatch(
        /\.\/(journal|writer)/u
      )
  })
})
