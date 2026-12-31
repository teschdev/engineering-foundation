// SPDX-License-Identifier: MPL-2.0
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { applyPlan, inspectRestore, restore } from '../packages/apply/src/index.js'
import { createChangePlanner } from '../packages/assessment/src/index.js'
import { createConsentDesk, createRestoreDesk } from '../packages/core/src/index.js'
import { checkFilesystem } from '../packages/infrastructure/src/writer.js'

const schema = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object
const off = '{\n  "compilerOptions": {\n    "strict": false,\n    "target": "es2022"\n  }\n}\n'
const on = off.replace('false', 'true')

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-replace-'))
  created.push(directory)
  return directory
}
function supported(): boolean {
  try {
    checkFilesystem(tmpdir())
    return process.platform === 'linux'
  } catch {
    return false
  }
}

describe.skipIf(!supported())('replacing a written false', () => {
  test('the file gets shorter by one byte and restore brings the original back', async () => {
    const root = temporary()
    const journal = join(temporary(), 'journal')
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'sample', devDependencies: { typescript: '6.0.3' } })
    )
    writeFileSync(
      join(root, 'package-lock.json'),
      JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/typescript': { version: '6.0.3' } } })
    )
    writeFileSync(join(root, 'tsconfig.json'), off)
    mkdirSync(join(root, '.git'), { recursive: true })
    writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/main\n')
    const planner = createChangePlanner(schema)
    const desk = createConsentDesk()
    const { plan } = await planner.plan({ root, eftVersion: '1.0.0' })
    const consent = await desk.grant(
      plan,
      plan.content.operations.map((o) => o.id)
    )
    const report = await applyPlan(
      { root, journal, presented: plan, consent, eftVersion: '1.0.0' },
      { planner, desk }
    )
    expect(report.operations.map((o) => o.state)).toEqual(['completed'])
    const read = (): string => readFileSync(join(root, 'tsconfig.json'), 'utf8')
    expect(read()).toBe(on)

    const subject = { root, journal, attempt: report.attempt, operationId: report.operations[0]!.id }
    const undo = createRestoreDesk()
    const restored = await restore(subject, undo.grant(await inspectRestore(subject)), { desk: undo })
    expect(restored.state).toBe('restored')
    expect(read()).toBe(off)
  })
})
