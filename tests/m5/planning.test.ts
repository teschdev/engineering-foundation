// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { test, expect } from 'vitest'
import { audit, fixture } from '../m4/fixture.js'
import { createPlanner } from '../../packages/assessment/src/index.js'
import { orderRecommendations } from '../../packages/core/src/index.js'
import type { PlanningDocument } from '../../packages/contracts/src/index.js'

const planner = createPlanner(JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')))
const files = {
  'package.json': {},
  'tsconfig.json': { compilerOptions: { strict: false } },
  'eslint.config.js': 'throw Error()'
}
test('closed, non-executable plan with traceable gaps, deterministic priorities and round trip', async () => {
  const source = await audit(fixture(files))
  const policy = planner.community(source)
  const document = planner.plan(source, policy)
  const { plan, gaps, evaluations } = document.data
  expect(planner.validate(JSON.parse(JSON.stringify(document)), source, policy)).toBe(true)
  expect(Object.isFrozen(plan.recommendations)).toBe(true)
  expect(plan.recommendations[0]).toMatchObject({
    action: 'correct',
    priority: 'high',
    capabilityIds: ['quality.type-safety']
  })
  expect(plan.recommendations.find((r) => r.capabilityIds.some((id) => id === 'quality.lint'))).toMatchObject(
    { action: 'investigate', priority: 'medium' }
  )
  for (const r of plan.recommendations) {
    expect(r.gapIds.length).toBeGreaterThan(0)
    for (const id of r.gapIds) {
      const g = gaps.find((item) => item.id === id)
      const origin = evaluations.find((item) => item.id === g?.evaluationId)
      expect(origin?.requirement.scope).toEqual(r.scope)
      expect(['noncompliant', 'unknown']).toContain(origin?.compliance)
      if (origin?.compliance === 'unknown') expect(['investigate', 'verify']).toContain(r.action)
    }
  }
  const [item] = plan.recommendations
  for (const patch of [
    { script: 'execute' },
    { gapIds: [] },
    { guidance: 'replace everything' },
    { dependencies: [item?.id] }
  ]) {
    const altered = {
      ...document,
      data: {
        ...document.data,
        plan: { ...plan, recommendations: [{ ...item, ...patch }, ...plan.recommendations.slice(1)] }
      }
    }
    expect(planner.validate(altered, source, policy)).toBe(false)
  }
})
test('stable ordering, prerequisites and explicit rejection of conflicting, duplicate, orphan and cyclic actions', async () => {
  const source = await audit(fixture(files))
  const items = planner.plan(source, planner.community(source)).data.plan.recommendations
  const [a, b, c] = items
  if (!a || !b || !c) throw Error()
  expect(orderRecommendations([...items].reverse())).toEqual(items)
  const dependent = { ...a, dependencies: [b.id] }
  expect(orderRecommendations([dependent, b])).toEqual([b, dependent])
  expect(() => orderRecommendations([dependent, { ...b, dependencies: [a.id] }])).toThrow(
    'cyclic-dependencies'
  )
  expect(() => orderRecommendations([dependent])).toThrow('invalid-dependency')
  expect(() => orderRecommendations([{ ...a, dependencies: [a.id] }])).toThrow('invalid-dependency')
  expect(() => orderRecommendations([a, a])).toThrow('duplicate-recommendation')
  expect(() => orderRecommendations([a, { ...a, id: c.id, action: 'strengthen' }])).toThrow(
    'conflicting-recommendations'
  )
})
test('disabled control yields no actions and no changes to source', async () => {
  const source = await audit(fixture(files))
  const before = JSON.stringify(source)
  const policy = planner.community(source)
  const document: PlanningDocument = planner.plan(source, {
    ...policy,
    reference: { ...policy.reference, policyId: 'disabled' },
    requirements: policy.requirements.map((r) => ({ ...r, requirement: 'disabled' }))
  })
  expect(document.data.plan.recommendations).toEqual([])
  expect(document.data.gaps).toEqual([])
  expect(JSON.stringify(source)).toBe(before)
})
test('equivalent corrective actions keep every originating gap', async () => {
  const source = await audit(
    fixture({ 'package.json': {}, '.eslintrc.json': { rules: { eqeqeq: 'error' } } })
  )
  const policy = planner.community(source)
  const lint = policy.requirements.find((r) => r.capabilityId === 'quality.lint')
  const run = source.run
  if (!run || !lint) throw Error()
  const results = run.results.map((entry) => {
    if (entry.capabilityId !== lint.capabilityId) return entry
    const evidence = entry.result.evidence.map((f) => ({
      ...f,
      type: 'test-result' as const,
      payload: { current: true, outcome: 'fail', health: 'failed' }
    }))
    const assessment = {
      ...entry.result.assessment,
      executionOutcome: 'fail' as const,
      controlHealth: 'failed' as const
    }
    return { ...entry, result: { assessment, evidence } }
  })
  const selection = {
    ...policy,
    reference: { ...policy.reference, policyId: 'fixture' },
    requirements: [
      {
        ...lint,
        expectedAssurance: 'none',
        parameters: { requireHealthyControl: true, requireSuccessfulExecution: true }
      }
    ]
  }
  const { data } = planner.plan({ ...source, run: { ...run, results } }, selection)
  expect(data.gaps.map((g) => g.reason)).toEqual(['execution', 'health'])
  expect(data.plan.recommendations).toHaveLength(1)
  expect(data.plan.recommendations[0]?.gapIds).toEqual(data.gaps.map((g) => g.id).sort())
})
test('observed control failure precedes a new verification and cross-project edges are rejected', async () => {
  const source = await audit(
    fixture({
      'package.json': { workspaces: ['apps/*'] },
      'apps/a/package.json': { scripts: { test: 'vitest' } },
      'apps/b/package.json': { scripts: { test: 'vitest' } }
    })
  )
  const policy = planner.community(source)
  const run = source.run
  if (!run) throw Error()
  const results = run.results.map((entry) => {
    if (entry.capabilityId !== 'quality.unit-tests') return entry
    const evidence = entry.result.evidence.map((f) => ({
      ...f,
      type: 'test-result' as const,
      payload: { current: true, health: 'failed' }
    }))
    const assessment = { ...entry.result.assessment, controlHealth: 'failed' as const }
    return { ...entry, result: { assessment, evidence } }
  })
  const selection = {
    ...policy,
    reference: { ...policy.reference, policyId: 'health' },
    requirements: policy.requirements
      .filter((r) => r.capabilityId === 'quality.unit-tests')
      .map((r) => ({
        ...r,
        expectedAssurance: 'none',
        parameters: { requireHealthyControl: true, requireSuccessfulExecution: true }
      }))
  }
  const { data } = planner.plan({ ...source, run: { ...run, results } }, selection)
  const [a, b, c, d] = data.plan.recommendations
  if (!a || !b || !c || !d) throw Error()
  expect([a.action, b.action, c.action, d.action]).toEqual(['correct', 'correct', 'verify', 'verify'])
  expect(c.dependencies).toEqual([a.id])
  expect(d.dependencies).toEqual([b.id])
  expect(() => orderRecommendations([a, b, { ...c, dependencies: [b.id] }])).toThrow('invalid-dependency')
})
