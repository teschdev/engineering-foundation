// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { applyPlan, listRestorable, restore, type ApplyServices } from '../../packages/apply/src/index.js'
import { createChangePlanner } from '../../packages/assessment/src/index.js'
import { createConsentDesk, createRestoreDesk } from '../../packages/core/src/index.js'
import { checkFilesystem } from '../../packages/infrastructure/src/writer.js'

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

async function apply(
  at?: (root: string) => ApplyServices['at']
): Promise<{ root: string; journal: string; report: Awaited<ReturnType<typeof applyPlan>> }> {
  const base = mkdtempSync(join(tmpdir(), 'eft-executor-'))
  created.push(base)
  const root = join(base, 'copy')
  const journal = join(base, 'record')
  mkdirSync(root)
  const put = (path: string, value: string): void => writeFileSync(join(root, path), value)
  put('package.json', '{"name":"s","workspaces":["p/*"]}')
  put('package-lock.json', '{"lockfileVersion":3,"packages":{"node_modules/typescript":{"version":"5.9.3"}}}')
  for (const name of ['a', 'b']) {
    mkdirSync(join(root, 'p', name), { recursive: true })
    put(`p/${name}/package.json`, `{"name":"${name}","devDependencies":{"typescript":"5.9.3"}}`)
    put(`p/${name}/tsconfig.json`, before)
  }
  mkdirSync(join(root, '.git'), { recursive: true })
  put('.git/HEAD', 'ref: refs/heads/main\n')
  const schema = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object
  const planner = createChangePlanner(schema)
  const request = { root, eftVersion: '1.0.0' }
  const { plan } = await planner.plan(request)
  const desk = createConsentDesk()
  const consent = await desk.grant(
    plan,
    plan.content.operations.map((o) => o.id)
  )
  const report = await applyPlan(
    { ...request, journal, presented: plan, consent },
    { planner, desk, ...(at ? { at: at(root)! } : {}) }
  )
  return { root, journal, report }
}

describe.skipIf(!ext4)('the executor', () => {
  test('writes nothing into a folder that was moved after it was opened', async () => {
    let moved = false
    const { root, report } = await apply((root) => (): void => {
      if (moved) return
      moved = true
      renameSync(join(root, 'p/b'), join(root, 'p/old'))
      mkdirSync(join(root, 'p/b'))
    })
    expect(report.operations[1]).toMatchObject({ state: 'failed', reason: 'moved' })
    expect(readFileSync(join(root, 'p/old/tsconfig.json'), 'utf8')).toBe(before)
  })

  test('restores only what the person was told, with or without Git', async () => {
    const { root, journal } = await apply()
    const [entry] = (await listRestorable(root, journal)).entries
    const { attempt, operationId, path } = entry!
    const written = readFileSync(join(root, path), 'utf8')
    const ask = (found: 'applied' | 'original'): ReturnType<typeof restore> => {
      const desk = createRestoreDesk()
      const consent = desk.grant({ attempt, operationId, found })
      return restore({ root, journal, attempt, operationId }, consent, { desk })
    }
    await expect(ask('original')).rejects.toThrow('altered-since')
    // Git has no part in it: without the repository the file is restored all the same.
    rmSync(join(root, '.git'), { recursive: true })
    expect((await ask('applied')).state).toBe('restored')
    expect(readFileSync(join(root, path), 'utf8')).not.toBe(written)
  })
})
