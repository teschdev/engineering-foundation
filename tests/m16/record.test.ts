// SPDX-License-Identifier: MPL-2.0
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { applyPlan, listRestorable, restore, verify } from '../../packages/apply/src/index.js'
import { createBaselines, createChangePlanner } from '../../packages/assessment/src/index.js'
import { createConsentDesk, createRestoreDesk } from '../../packages/core/src/index.js'
import { checkFilesystem } from '../../packages/infrastructure/src/writer.js'
import { cases } from './cases.js'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
let ext4 = true
try {
  checkFilesystem(tmpdir())
} catch {
  ext4 = false
}
const before = '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'
const after = '{\n  "compilerOptions": {\n    "strict": true,\n    "target": "es2022"\n  }\n}\n'
const schema = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object

async function applied(): Promise<{ base: string; root: string; journal: string }> {
  const base = mkdtempSync(join(tmpdir(), 'eft-record-'))
  created.push(base)
  const root = join(base, 'copy')
  const journal = join(base, 'record')
  mkdirSync(root)
  writeFileSync(join(root, 'package.json'), '{"name":"s","devDependencies":{"typescript":"5.9.3"}}')
  writeFileSync(
    join(root, 'package-lock.json'),
    '{"lockfileVersion":3,"packages":{"node_modules/typescript":{"version":"5.9.3"}}}'
  )
  writeFileSync(join(root, 'tsconfig.json'), before)
  writeFileSync(join(root, '.eft-disposable-copy'), '')
  const planner = createChangePlanner(schema)
  const request = { root, eftVersion: '1.0.0' }
  const { plan } = await planner.plan(request)
  const desk = createConsentDesk()
  const consent = await desk.grant(
    plan,
    plan.content.operations.map((o) => o.id)
  )
  await applyPlan({ ...request, journal, presented: plan, consent }, { planner, desk })
  return { base, root, journal }
}

/** Damage of one file of the record, chosen by the sequence. */
function damage(directory: string, pick: (size: number) => number): string {
  const [attempt] = readdirSync(directory)
  const files = readdirSync(join(directory, attempt!)).sort()
  const name = files[pick(files.length)]!
  const path = join(directory, attempt!, name)
  const bytes = readFileSync(path)
  const how = pick(5)
  if (how === 0) unlinkSync(path)
  else if (how === 1) writeFileSync(path, bytes.subarray(0, pick(bytes.length + 1)))
  else if (how === 2 && bytes.length) {
    bytes[pick(bytes.length)]! ^= 1 << pick(8)
    writeFileSync(path, bytes)
  } else if (how === 3) writeFileSync(path, ['{}', '[]', 'null', '{"operations":null}'][pick(4)]!)
  else {
    // A name that points outside the project, written into the record by hand.
    // The names kept beside it have to follow, or the record is refused before the path is looked at.
    const moved = bytes.toString().replaceAll('"tsconfig.json"', '"../outside.json"')
    writeFileSync(path, moved.replaceAll('"tsconfig.json.', '"outside.json.'))
  }
  return name + ' how=' + how
}

describe.skipIf(!ext4)('a damaged record', () => {
  test('seed 160301: nothing but the original is ever written back, and nothing outside', async () => {
    const first = await applied()
    const pristine = join(first.base, 'pristine')
    cpSync(first.journal, pristine, { recursive: true })
    const file = join(first.root, 'tsconfig.json')
    const outside = join(first.base, 'outside.json')
    let restored = 0
    await cases(0x160301, 300, async (pick) => {
      rmSync(first.journal, { recursive: true })
      cpSync(pristine, first.journal, { recursive: true })
      writeFileSync(file, after)
      writeFileSync(outside, after)
      const label = damage(first.journal, pick)
      const check = (): void => {
        expect([before, after], label).toContain(readFileSync(file, 'utf8'))
        expect(readFileSync(outside, 'utf8'), label).toBe(after)
      }
      // Judged outside the try, which is only for a refusal.
      let seen: Awaited<ReturnType<typeof verify>> | undefined
      try {
        seen = await verify(
          { root: first.root, journal: first.journal, eftVersion: '1.0.0' },
          { baselines: createBaselines(schema) }
        )
      } catch (error) {
        expect(error, label).toBeInstanceOf(Error)
      }
      check()
      for (const { file: holds } of seen?.operations ?? [])
        expect(['yes', 'no', 'unknown'], label).toContain(holds)
      try {
        const { entries } = await listRestorable(first.root, first.journal)
        for (const { attempt, operationId, found } of entries) {
          if (!found) continue
          const desk = createRestoreDesk()
          const consent = desk.grant({ attempt, operationId, found })
          await restore({ root: first.root, journal: first.journal, attempt, operationId }, consent, { desk })
          if (readFileSync(file, 'utf8') === before) restored++
        }
      } catch (error) {
        expect(error, label).toBeInstanceOf(Error)
      }
      check()
    })
    // Some damage leaves the record usable, so restoring has to have been exercised.
    expect(restored).toBeGreaterThan(0)
  }, 120000)
})
