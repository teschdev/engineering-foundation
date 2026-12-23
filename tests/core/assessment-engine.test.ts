// SPDX-License-Identifier: MPL-2.0
import { test, expect } from 'vitest'
import {
  workspace,
  project,
  scope,
  secondProject,
  language,
  unit,
  ci,
  angular,
  checks,
  capability,
  moduleId
} from '../contracts/fixtures.js'
import { createAssessmentEngine } from '../../packages/core/src/index.js'
import type {
  AssessmentScope,
  Technology,
  TechnologyVersion,
  AssessmentResult,
  EvidenceType,
  CapabilityId,
  Assessment
} from '../../packages/contracts/src/index.js'
import {
  engine,
  implementation,
  a,
  b,
  request,
  returns,
  result,
  observed,
  multiple,
  selection,
  validation
} from './fixtures.js'

const root: AssessmentScope = { kind: 'workspace', workspaceId: workspace.id }
const other = { ...scope, projectId: secondProject.id }
const polyglot = {
  ...workspace,
  projects: [{ ...project, technologies: [language, ...secondProject.technologies] }, secondProject]
}
test('independent projects survive execution failure and invalid selection', async (): Promise<void> => {
  const item = implementation(a, {
    assess: async (ctx) => {
      if (ctx.scope.kind === 'project' && ctx.scope.projectId === scope.projectId)
        throw new Error('confidential')
      return result(a, ctx.scope)
    }
  })
  const input = { workspace: polyglot, scopes: [scope, other, root] }
  const run = await engine(item).run(input)
  expect(run.results).toHaveLength(2)
  expect(run.results.some((x) => x.scope.kind === 'workspace')).toBe(true)
  expect(run.results.some((x) => x.scope.kind === 'project' && x.scope.projectId === other.projectId)).toBe(
    true
  )
  expect(run.diagnostics).toMatchObject([{ scope, code: 'execution-error' }])
  expect(JSON.stringify(run)).not.toContain('confidential')
  const skipped = await engine(item).run({ ...input, selections: [selection] })
  expect(skipped.results).toHaveLength(2)
  expect(skipped.diagnostics).toMatchObject([{ scope, code: 'invalid-selection' }])
})
test('execution errors never fabricate assessments or compliance', async (): Promise<void> => {
  const run = await engine(
    implementation(a, {
      assess: async () => {
        throw new Error('private')
      }
    }),
    implementation(b)
  ).run(multiple)
  expect(run.results.map((x) => x.implementationId)).toEqual([b])
  expect(run.diagnostics).toEqual([
    { phase: 'execution', code: 'execution-error', implementationId: a, scope, capabilityId: capability.id }
  ])
})
test('independent targets and inputs are deterministic across permutations', async (): Promise<void> => {
  const defs = [capability, { ...capability, id: unit }]
  const items = [implementation(), implementation(b, { capabilityId: unit })]
  const scopes: AssessmentScope[] = [
    root,
    other,
    scope,
    { ...scope, kind: 'module', moduleId },
    { ...scope, kind: 'file', relativePath: 'lib/main' }
  ]
  const instance = createAssessmentEngine(defs, items, validation)
  const input = { workspace: polyglot, scopes }
  const run = await instance.run(input)
  expect(run.results).toHaveLength(10)
  expect(run.diagnostics).toEqual([])
  expect(run).toEqual(await instance.run(input))
  const reversed = createAssessmentEngine([...defs].reverse(), [...items].reverse(), validation)
  expect(run).toEqual(
    await reversed.run({
      workspace: { ...polyglot, projects: [...polyglot.projects].reverse() },
      scopes: [...scopes].reverse(),
      capabilityIds: [unit, capability.id]
    })
  )
})
test('context prevents one candidate from mutating another target', async (): Promise<void> => {
  const run = await engine(
    implementation(a, {
      supports: (ctx) => Object.isFrozen(ctx.workspace.projects) && Object.isFrozen(ctx.scope)
    })
  ).run(request)
  expect(run.results).toHaveLength(1)
  expect(Object.isFrozen(workspace.projects)).toBe(false)
})
test('A healthy control rejects a violation without losing its evidence', async (): Promise<void> => {
  const run = await engine(implementation()).run(request)
  expect(run.results[0]?.result.assessment).toMatchObject({
    controlHealth: 'healthy',
    executionOutcome: 'fail',
    policyCompliance: 'noncompliant'
  })
  expect(run.results[0]?.result.evidence).toEqual(result().result.evidence)
  expect(run.results[0]?.findings).toEqual(result().findings)
})
async function evaluate(
  id: CapabilityId,
  changes: Partial<Omit<Assessment, 'applicability'>>,
  type: EvidenceType
): Promise<AssessmentResult | undefined> {
  const initial = result(a, scope, id).result
  const data = {
    assessment: { ...initial.assessment, ...changes },
    evidence: initial.evidence.map((e) => ({ ...e, type }))
  }
  const item = { ...returns(data), capabilityId: id }
  const run = await createAssessmentEngine([{ ...capability, id }], [item], validation).run(request)
  return run.results[0]?.result
}
test('B configured tests remain unexecuted, H unevaluated policy remains unknown', async (): Promise<void> => {
  const data = await evaluate(
    unit,
    {
      executionOutcome: 'not-run',
      assurance: 'configured',
      controlHealth: 'unknown',
      policyCompliance: 'unknown'
    },
    'configuration'
  )
  expect(data?.assessment).toMatchObject({
    availability: 'present',
    executionOutcome: 'not-run',
    assurance: 'configured',
    policyCompliance: 'unknown'
  })
})
test('C GOV-001 verified CI remains distinct from D unknown protection', async (): Promise<void> => {
  const workflow = await evaluate(ci, { executionOutcome: 'pass' }, 'command-execution')
  expect(workflow?.assessment).toMatchObject({
    executionOutcome: 'pass',
    assurance: 'verified',
    policyCompliance: 'noncompliant'
  })
  const missing = await evaluate(
    checks,
    { availability: 'missing', assurance: 'none', executionOutcome: 'not-run', controlHealth: 'unknown' },
    'external-state'
  )
  expect(missing?.assessment.availability).toBe('missing')
  const unknown = await evaluate(
    checks,
    {
      availability: 'unknown',
      assurance: 'unknown',
      policyCompliance: 'unknown',
      controlHealth: 'unknown',
      executionOutcome: 'not-run',
      status: 'partial',
      limitations: ['No access']
    },
    'external-state'
  )
  expect(unknown?.assessment).toMatchObject({
    availability: 'unknown',
    assurance: 'unknown',
    policyCompliance: 'unknown',
    limitations: ['No access']
  })
})
test('E non-applicable and unknown technology remain distinct', async (): Promise<void> => {
  const item = implementation(a, {
    capabilityId: angular,
    applicability: (ctx) =>
      ctx.workspace.projects.some((p) => p.technologies.some((t) => t.id === 'python'))
        ? { applicability: 'not-applicable', applicabilityReason: 'Python fixture', limitations: [] }
        : { applicability: 'unknown', limitations: ['Technology unknown'] }
  })
  const instance = createAssessmentEngine([{ ...capability, id: angular }], [item], validation)
  expect((await instance.run(request)).resolutions[0]?.reason).toBe('not-applicable')
  const run = await instance.run({
    ...request,
    workspace: { ...workspace, projects: [{ ...project, technologies: [] }] }
  })
  expect(run.resolutions[0]?.reason).toBe('applicability-unknown')
  expect(run.results).toEqual([])
})
test('F operational failure does not imply control failure', async (): Promise<void> => {
  const failed = observed({
    status: 'error',
    errors: [{ code: 'E', message: 'Unavailable' }],
    executionOutcome: 'not-run',
    assurance: 'unknown',
    controlHealth: 'unknown',
    policyCompliance: 'unknown'
  })
  const run = await engine(returns(failed)).run(request)
  expect(run.results[0]?.result).toEqual(failed)
})
test.each([
  'ai-analysis',
  'human-confirmation',
  'configuration',
  'file',
  'ci-configuration',
  'command-execution'
] as const)('G %s alone cannot establish mandatory blocking', async (type): Promise<void> => {
  const data = await evaluate(checks, { assurance: 'enforced' }, type)
  expect(data).toBeUndefined()
})
test('unreferenced evidence cannot rescue advisory claims', async (): Promise<void> => {
  const value = observed({ assurance: 'enforced' })
  const data = {
    ...value,
    evidence: [
      ...value.evidence.map((e) => ({ ...e, type: 'ai-analysis' }) as const),
      ...result(b).result.evidence.map((e) => ({ ...e, type: 'external-state' }) as const)
    ]
  }
  expect((await engine(returns(data)).run(request)).diagnostics[0]?.code).toBe('unsupported-assurance')
})

test('declared blocking can be preserved with external evidence, never inferred', async (): Promise<void> => {
  for (const assurance of ['enforced', 'verified', 'configured', 'unknown'] as const) {
    const data = await evaluate(checks, { assurance }, 'external-state')
    expect(data?.assessment.assurance).toBe(assurance)
  }
})
test('a successful run without policy evaluation has unknown compliance', async (): Promise<void> => {
  const data = observed({ executionOutcome: 'pass', policyCompliance: 'unknown' })
  const assessment = { ...data.assessment }
  Reflect.deleteProperty(assessment, 'policy')
  const run = await engine(returns({ ...data, assessment })).run(request)
  expect(run.results[0]?.result.assessment.policyCompliance).toBe('unknown')
})

test('mixed human and AI claims alone do not demonstrate enforcement', async (): Promise<void> => {
  const first = result().result.evidence
  const second = result(b).result.evidence
  const evidence = [
    ...first.map((e) => ({ ...e, type: 'human-confirmation' }) as const),
    ...second.map((e) => ({ ...e, type: 'ai-analysis' }) as const)
  ]
  const data = { ...observed({ assurance: 'enforced', evidenceIds: evidence.map((e) => e.id) }), evidence }
  const run = await engine(returns(data)).run(request)
  expect(run.results).toEqual([])
  expect(run.diagnostics[0]?.code).toBe('unsupported-assurance')
})
test.each(['configuration', 'ci-configuration', 'file'] as const)(
  'verification cannot rest on %s alone',
  async (type): Promise<void> => {
    expect(await evaluate(unit, { assurance: 'verified' }, type)).toBeUndefined()
  }
)
test('equivalent workspace order, relationships and technologies reach callbacks in stable order', async (): Promise<void> => {
  const left = { ...project, technologies: [language, ...secondProject.technologies] }
  const right = {
    ...secondProject,
    relationships: [...secondProject.relationships, { targetProjectId: project.id, kind: 'build' }]
  }
  const item = implementation(a, {
    assess: async (context) => {
      const value = result().result
      return {
        ...value,
        assessment: { ...value.assessment, limitations: [JSON.stringify(context.workspace)] }
      }
    }
  })
  const instance = engine(item)
  const x = await instance.run({ ...request, workspace: { ...workspace, projects: [left, right] } })
  const y = await instance.run({
    ...request,
    workspace: {
      ...workspace,
      projects: [
        { ...right, relationships: [...right.relationships].reverse() },
        { ...left, technologies: [...left.technologies].reverse() }
      ]
    }
  })
  expect(x.results).toHaveLength(1)
  expect(x).toEqual(y)
})

test('equal technology IDs resolve identically across key and item permutations', async (): Promise<void> => {
  const { id, category, installedVersion, resolvedVersion, declaredVersion } = language
  const common = { id, category, installedVersion, resolvedVersion }
  const first = { name: 'A', source: 'X', declaredVersion, ...common }
  const second = { source: 'Y', name: 'B', declaredVersion, ...common }
  const reversedKeys = [
    { source: first.source, name: first.name, ...common, declaredVersion },
    { name: second.name, source: second.source, ...common, declaredVersion }
  ]
  const instance = engine(
    implementation(a, {
      supports: (ctx) =>
        ctx.workspace.technologies[0]?.name === 'A' &&
        ctx.workspace.projects[0]?.technologies[0]?.name === 'A'
    })
  )
  const input = (technologies: typeof reversedKeys): typeof request => ({
    ...request,
    workspace: { ...workspace, technologies, projects: [{ ...project, technologies }] }
  })
  const baseline = await instance.run(input([first, second]))
  expect(baseline.resolutions[0]?.selected).toEqual([a])
  expect(baseline.results).toHaveLength(1)
  for (const items of [reversedKeys, [...reversedKeys].reverse(), [second, first]]) {
    expect(await instance.run(input(items))).toEqual(baseline)
  }
})

test('equal technology IDs use nested version values independently of key order', async (): Promise<void> => {
  const version = (value: string): TechnologyVersion => ({ state: 'known', value, source: 'fixture' })
  const first = { ...language, resolvedVersion: version('1') }
  const second = { ...language, resolvedVersion: version('2') }
  const instance = engine(
    implementation(a, {
      supports: (ctx) => {
        const v = ctx.workspace.technologies[0]?.resolvedVersion
        return v?.state === 'known' && v.value === '1'
      }
    })
  )
  const input = (technologies: readonly Technology[]): typeof request => ({
    ...request,
    workspace: { ...workspace, technologies }
  })
  const baseline = await instance.run(input([first, second]))
  expect(baseline.results).toHaveLength(1)
  expect(
    await instance.run(
      input([
        second,
        {
          ...first,
          resolvedVersion: { value: '1', source: 'fixture', state: 'known' }
        }
      ])
    )
  ).toEqual(baseline)
})
