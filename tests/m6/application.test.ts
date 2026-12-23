// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import * as assessment from '../../packages/assessment/src/index.js'
import { execute, UsageError } from '../../packages/application/src/index.js'
import { fixture } from '../m4/fixture.js'

const context = {
  schema: JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')),
  clock: (): Date => new Date(0)
}
test('detect never starts audit, audit never starts planning, one audit per operation', async () => {
  const audit = vi.spyOn(assessment, 'createAudit')
  const planner = vi.spyOn(assessment, 'createPlanner')
  try {
    const root = fixture({ 'package.json': {} })
    await execute({ command: 'detect', root, filters: {} }, context)
    expect(audit).not.toHaveBeenCalled()
    const result = await execute({ command: 'audit', root, filters: { layer: 1 } }, context)
    expect(planner).not.toHaveBeenCalled()
    expect(result.command === 'audit' && result.audit.run.capabilityIds.length).toBe(16)
    const plan = await execute({ command: 'plan', root, filters: {} }, context)
    expect(plan.command === 'plan' && plan.document.data.evaluations).toEqual(
      result.command === 'audit' && result.evaluations
    )
    expect(audit).toHaveBeenCalledTimes(2)
  } finally {
    vi.restoreAllMocks()
  }
})
test('empty, unsupported selection and invalid roots stay distinct', async () => {
  const root = fixture({})
  await expect(execute({ command: 'detect', root, filters: {} }, context)).resolves.toMatchObject({
    discovery: { limitations: ['unrecognized-workspace'] }
  })
  await expect(execute({ command: 'audit', root, filters: {} }, context)).rejects.toThrow(
    'unrecognized-workspace'
  )
  await expect(execute({ command: 'plan', root, filters: { layer: 1 } }, context)).rejects.toThrow(UsageError)
  await expect(execute({ command: 'detect', root: root + '/missing', filters: {} }, context)).rejects.toThrow(
    'invalid-root'
  )
})
