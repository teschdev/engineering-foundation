// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createChangePlanner } from '../../packages/assessment/src/index.js'
import { createConsentDesk, sealPlan } from '../../packages/core/src/index.js'

// The planner makes no prerequisites today, so a plan that has one is sealed here.
test('a selection has to include what it depends on', async () => {
  const root = mkdtempSync(join(tmpdir(), 'eft-consent-'))
  try {
    const put = (path: string, value: string): void => writeFileSync(join(root, path), value)
    put('package.json', '{"name":"s","workspaces":["p/*"]}')
    put(
      'package-lock.json',
      '{"lockfileVersion":3,"packages":{"node_modules/typescript":{"version":"5.9.3"}}}'
    )
    for (const name of ['a', 'b']) {
      mkdirSync(join(root, 'p', name), { recursive: true })
      put(`p/${name}/package.json`, `{"name":"${name}","devDependencies":{"typescript":"5.9.3"}}`)
      put(`p/${name}/tsconfig.json`, '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n')
    }
    const schema = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object
    const { baseline, plan } = await createChangePlanner(schema).plan({ root, eftVersion: '1.0.0' })
    const [first, second] = plan.content.operations
    const sealed = await sealPlan(
      baseline,
      {
        intents: plan.content.intents,
        conflicts: plan.content.conflicts,
        operations: [first!, { ...second!, requires: [first!.id] }]
      },
      plan.content.operations.map((o) => o.preview),
      plan.createdAt
    )
    const desk = createConsentDesk()
    await expect(desk.grant(sealed, [second!.id])).rejects.toThrow('missing-prerequisite')
    expect((await desk.grant(sealed, [first!.id, second!.id])).operationIds).toHaveLength(2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
