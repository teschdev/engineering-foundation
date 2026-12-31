// SPDX-License-Identifier: MPL-2.0
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  applyPlan,
  inspectRestore,
  listRestorable,
  restore,
  verify,
  type ApplyServices
} from '../packages/apply/src/index.js'
import { createBaselines, createChangePlanner } from '../packages/assessment/src/index.js'
import {
  composeChanges,
  createConsentDesk,
  createRestoreDesk,
  documentTemplates,
  proposeDocument,
  sealPlan,
  type ChangePlan
} from '../packages/core/src/index.js'
import { openJournal } from '../packages/infrastructure/src/journal.js'
import {
  checkFilesystem,
  openTarget,
  rootIdentity,
  type Step
} from '../packages/infrastructure/src/writer.js'

/** M20, part 2: a file is created only where nothing exists, and undo removes only what EFT wrote. */
const domain = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object
const path = 'ARCHITECTURE.md'
const written = documentTemplates['architecture-overview']
const made: string[] = []
const temporary = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'eft-create-'))
  made.push(directory)
  return directory
}
afterEach(() => {
  for (const directory of made.splice(0)) rmSync(directory, { recursive: true, force: true })
})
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

/** No provider proposes a file yet, so the plan is put together as a provider would. */
async function ready(): Promise<{
  root: string
  journal: string
  apply: (at?: (step: Step) => void) => ReturnType<typeof applyPlan>
}> {
  const root = temporary()
  mkdirSync(join(root, '.git'))
  writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/main\n')
  writeFileSync(join(root, 'package.json'), '{"name":"sample","devDependencies":{"typescript":"5.9.3"}}')
  const journal = join(temporary(), 'record')
  const { baseline } = await createChangePlanner(domain).plan({ root, eftVersion: '1.0.0' })
  const { effect, preview } = await proposeDocument({
    path,
    template: 'architecture-overview',
    destination: 'absent',
    directory: 'present'
  })
  const { scope, capabilityId } = baseline.content.observations.find((o) => o.scope.kind === 'workspace')!
  const observed = {
    applicability: 'applicable',
    state: 'absent',
    providers: 1,
    editable: true,
    qualified: false
  } as const
  const changes = await composeChanges([{ target: { scope, capabilityId }, observed, effect: effect! }])
  const plan: ChangePlan = await sealPlan(baseline, changes, [preview!], new Date().toISOString())
  const desk = createConsentDesk()
  const consent = await desk.grant(
    plan,
    plan.content.operations.map((o) => o.id)
  )
  const services: ApplyServices = { planner: { plan: () => Promise.resolve({ baseline, plan }) }, desk }
  return {
    root,
    journal,
    apply: (at) =>
      applyPlan(
        { root, journal, presented: plan, consent, eftVersion: '1.0.0' },
        at ? { ...services, at } : services
      )
  }
}
async function undo(root: string, journal: string): Promise<{ found: string | null; state: string }> {
  const [entry] = (await listRestorable(root, journal)).entries
  const { attempt, operationId, found } = entry!
  const desk = createRestoreDesk()
  const consent = desk.grant({ attempt, operationId, found: found! })
  const result = await restore({ root, journal, attempt, operationId }, consent, { desk })
  return { found, state: result.state }
}
const at = (root: string): string => join(root, path)

describe.skipIf(!supported)('creating a file', () => {
  test('writes the previewed content and undo removes it', async () => {
    const { root, journal, apply } = await ready()
    const report = await apply()
    expect(report.operations).toMatchObject([{ state: 'completed', written: true, locked: false }])
    expect(readFileSync(at(root), 'utf8')).toBe(written)
    // A file of the project like any other, not one only its owner reads.
    expect(statSync(at(root)).mode & 0o777).toBe(0o644 & ~process.umask())
    expect([statSync(at(root)).nlink, existsSync(at(root) + '.eft-new')]).toEqual([1, false])
    const verified = await verify(
      { root, journal, eftVersion: '1.0.0' },
      { baselines: createBaselines(domain) }
    )
    expect(verified.operations).toMatchObject([{ recorded: 'completed', file: 'yes' }])
    expect(await undo(root, journal)).toEqual({ found: 'created', state: 'restored' })
    expect(existsSync(at(root))).toBe(false)
    expect(existsSync(at(root) + '.eft-lock')).toBe(false)
    expect(openJournal(journal, root).unresolved()).toEqual([])
  })

  test('never overwrites a file that is there', async () => {
    const { root, apply } = await ready()
    writeFileSync(at(root), 'mine\n')
    await expect(apply()).rejects.toThrow('destination-exists')
    expect(readFileSync(at(root), 'utf8')).toBe('mine\n')
    expect(existsSync(at(root) + '.eft-lock')).toBe(false)
  })

  test('the writer neither creates over a file nor removes one that holds something else', async () => {
    const { root } = await ready()
    writeFileSync(at(root), 'mine\n')
    const target = openTarget(root, path, rootIdentity(root))
    try {
      expect(target.create(new TextEncoder().encode(written), undefined, true)).toBe('occupied')
      expect(target.discard(new TextEncoder().encode(written))).toBe('changed')
    } finally {
      target.close(false)
    }
    expect(readFileSync(at(root), 'utf8')).toBe('mine\n')
  })

  test('leaves a file that a person changed since', async () => {
    const { root, journal, apply } = await ready()
    await apply()
    writeFileSync(at(root), written + 'mine\n')
    const [entry] = (await listRestorable(root, journal)).entries
    expect([entry!.found, entry!.blocked]).toEqual([null, 'altered-since'])
    expect(readFileSync(at(root), 'utf8')).toBe(written + 'mine\n')
  })

  for (const stop of ['ready', 'partial', 'written'] as const)
    test(`leaves no file, and nothing beside it after restore, when stopped at "${stop}"`, async () => {
      const { root, journal, apply } = await ready()
      const report = await apply((step) => {
        if (step === stop) throw Error('stopped')
      })
      expect(report.operations).toMatchObject([{ state: 'indeterminate' }])
      // Whole or absent: it is written beside and linked to the name only when complete.
      expect(existsSync(at(root))).toBe(false)
      rmSync(at(root) + '.eft-lock')
      expect(await undo(root, journal)).toEqual({ found: 'original', state: 'restored' })
      expect(existsSync(at(root) + '.eft-new')).toBe(false)
      expect(openJournal(journal, root).unresolved()).toEqual([])
    })

  test('keeps a file a person made after a creation that stopped, whatever it holds', async () => {
    for (const content of ['', written.slice(0, 5), written]) {
      const { root, journal, apply } = await ready()
      await apply((step) => {
        if (step === 'ready') throw Error('stopped')
      })
      rmSync(at(root) + '.eft-lock')
      writeFileSync(at(root), content)
      expect((await undo(root, journal)).found).toBe('altered')
      expect(readFileSync(at(root), 'utf8')).toBe(content)
    }
  })

  test('removes a file it linked but never recorded as created', async () => {
    const { root, journal, apply } = await ready()
    const { attempt } = await apply()
    // As a process that died between the link and the record would leave it.
    linkSync(at(root), at(root) + '.eft-new')
    for (const name of readdirSync(join(journal, attempt)).filter((n) => n.startsWith('event-')).slice(1))
      rmSync(join(journal, attempt, name))
    expect(await undo(root, journal)).toEqual({ found: 'created', state: 'restored' })
    expect([existsSync(at(root)), existsSync(at(root) + '.eft-new')]).toEqual([false, false])
  })

  test('does not remove a file that changed between the question and the removal', async () => {
    const { root, journal, apply } = await ready()
    await apply()
    const [entry] = (await listRestorable(root, journal)).entries
    const { attempt, operationId } = entry!
    const subject = { root, journal, attempt, operationId }
    const { found } = await inspectRestore(subject)
    const desk = createRestoreDesk()
    const consent = desk.grant({ attempt, operationId, found })
    const result = await restore(subject, consent, {
      desk,
      at: () => writeFileSync(at(root), 'mine now\n')
    })
    expect(result.state).toBe('failed')
    expect(readFileSync(at(root), 'utf8')).toBe('mine now\n')
  })

  test('a record that does not plainly say the file was created removes nothing', async () => {
    const { root, journal, apply } = await ready()
    const { attempt } = await apply()
    const intent = join(journal, attempt, 'intent.json')
    const original = readFileSync(intent, 'utf8')
    for (const [from, to] of [
      ['"created":true', '"creatad":true'],
      ['"planned":"intended-0"', '"planned":null'],
      ['"beforeDigest":null', '"beforeDigesu":null'],
      ['"backup":null', '"backuq":null']
    ] as const) {
      expect(original).toContain(from)
      writeFileSync(intent, original.replace(from, to))
      const listing = await listRestorable(root, journal)
      expect(listing.entries.filter((entry) => entry.found !== null)).toEqual([])
      expect(readFileSync(at(root), 'utf8')).toBe(written)
    }
  })
})
