// SPDX-License-Identifier: MPL-2.0
import { test, expect } from 'vitest'
import {
  capability,
  unit,
  scope,
  workspace,
  finding,
  secondProject,
  policy,
  checksPolicy
} from '../contracts/fixtures.js'
import {
  a,
  b,
  c,
  engine,
  request,
  selection,
  result,
  returns,
  implementation,
  multiple,
  observed
} from './fixtures.js'
import type { AssessmentResult, CapabilityExecutionResult } from '../../packages/contracts/src/index.js'

const envelope = result()
const pure = envelope.result
const { assessment } = pure
test('pure result and envelope keep their validated shape and provenance', async (): Promise<void> => {
  const run = await engine(returns(pure)).run(request)
  expect(run.results[0]).toMatchObject({ implementationId: a, result: pure, findings: [] })
  const extended = await engine(returns(envelope)).run(request)
  expect(extended.results[0]).toMatchObject({ implementationId: a, scope, ...envelope })
  expect(extended.results[0]?.findings[0]?.evidenceIds).toEqual(assessment.evidenceIds)
})
test.each([
  null,
  {},
  { result: pure },
  { ...envelope, findings: null },
  { ...envelope, findings: [finding, {}] },
  { ...envelope, ...pure },
  { ...pure, findings: [] },
  { ...envelope, extra: true },
  { ...envelope, result: { ...pure, evidence: 0 } },
  { ...pure, assessment: { ...assessment, status: 'pass' } }
])('rejects malformed return atomically %#', async (raw): Promise<void> => {
  const item = implementation()
  Reflect.set(item, 'assess', async () => raw)
  const run = await engine(item, implementation(b)).run(multiple)
  expect(run.results.map((x) => x.implementationId)).toEqual([b])
  expect(run.diagnostics).toMatchObject([{ code: 'invalid-result', implementationId: a }])
})

const foreign = { ...scope, projectId: secondProject.id }
const invalid: readonly [AssessmentResult | CapabilityExecutionResult, string][] = [
  [observed({ capabilityId: unit }), 'inconsistent-result'],
  [observed({ scope: foreign }), 'inconsistent-result'],
  [observed({ implementationId: b }), 'inconsistent-result'],
  [observed({ status: 'not-assessed' }), 'inconsistent-result'],
  [{ ...pure, assessment: { ...assessment, applicability: 'unknown' } }, 'inconsistent-result'],
  [{ ...pure, evidence: pure.evidence.map((e) => ({ ...e, scope: foreign })) }, 'inconsistent-result'],
  [{ ...pure, evidence: pure.evidence.map((e) => ({ ...e, capabilityId: unit })) }, 'inconsistent-result'],
  [{ ...pure, evidence: [] }, 'orphan-reference'],
  [{ ...envelope, findings: [finding] }, 'orphan-reference'],
  [{ ...envelope, findings: [{ ...finding, capabilityId: unit }] }, 'inconsistent-result'],
  [{ ...pure, evidence: [...pure.evidence, ...pure.evidence] }, 'duplicate-evidence'],
  [{ ...envelope, findings: [...envelope.findings, ...envelope.findings] }, 'duplicate-finding']
]
test.each(invalid)('local consistency rejects invalid data %#', async (data, code): Promise<void> => {
  const run = await engine(returns(data)).run(request)
  expect(run.results).toHaveLength(0)
  expect(run.diagnostics[0]?.code).toBe(code)
})
test('executed result requires implementation identity and definite compliance needs a policy reference', async (): Promise<void> => {
  for (const key of ['implementationId', 'policy']) {
    const copy = { ...assessment }
    Reflect.deleteProperty(copy, key)
    const run = await engine(returns({ ...pure, assessment: copy })).run(request)
    expect(run.diagnostics[0]?.code).toBe(key === 'policy' ? 'unsupported-compliance' : 'inconsistent-result')
    expect(run.results).toHaveLength(0)
  }
})
test('an invalid result cannot poison another result through an ID collision', async (): Promise<void> => {
  const run = await engine(returns(envelope), returns(envelope, b)).run(multiple)
  expect(run.results.map((x) => x.implementationId)).toEqual([a])
  expect(run.diagnostics.map((d) => d.code)).toEqual(['inconsistent-result'])
})
test.each(['evidence', 'finding'])(
  'colliding %s IDs exclude both owners and preserve an independent result',
  async (kind): Promise<void> => {
    const two = result(b)
    const other: CapabilityExecutionResult =
      kind === 'evidence'
        ? { result: observed({ implementationId: b }), findings: [] }
        : {
            ...two,
            findings: envelope.findings.map((f) => ({ ...f, evidenceIds: two.result.assessment.evidenceIds }))
          }
    const input = { ...request, selections: [{ ...selection, implementationIds: [c, b, a] }] }
    const items = [implementation(), returns(other, b), implementation(c)]
    const run = await engine(...items).run(input)
    expect(run.results.map((x) => x.implementationId)).toEqual([c])
    expect(run.diagnostics.map((d) => [d.code, d.implementationId])).toEqual([
      ['duplicate-' + kind, a],
      ['duplicate-' + kind, b]
    ])
    expect(run).toEqual(await engine(...items.reverse()).run(input))
  }
)
test('conflicting observations remain separate and traceable', async (): Promise<void> => {
  const other = result(b).result
  const absent = {
    ...other,
    assessment: {
      ...other.assessment,
      availability: 'missing',
      assurance: 'none',
      controlHealth: 'unknown',
      executionOutcome: 'not-run'
    }
  } as const
  const run = await engine(implementation(), returns(absent, b)).run(multiple)
  expect(run.results.map((x) => x.result.assessment.availability)).toEqual(['present', 'missing'])
  expect(run.diagnostics.map((d) => d.code)).toEqual(['conflicting-results', 'conflicting-results'])
})
test('all identity fields matter for file targets', async (): Promise<void> => {
  const file = { kind: 'file', workspaceId: workspace.id, relativePath: 'lib/a' } as const
  const run = await engine(returns(result(a, { ...file, relativePath: 'lib/b' }, capability.id))).run({
    ...request,
    scopes: [file]
  })
  expect(run.diagnostics[0]?.code).toBe('inconsistent-result')
})

test('cyclic implementation data is localized before invoking AJV', async (): Promise<void> => {
  const cyclic: Record<string, unknown> = {}
  cyclic.self = cyclic
  const item = implementation()
  Reflect.set(item, 'assess', async () => ({
    ...pure,
    evidence: pure.evidence.map((e) => ({ ...e, payload: cyclic }))
  }))
  const run = await engine(item, implementation(b)).run(multiple)
  expect(run.diagnostics[0]?.code).toBe('invalid-result')
  expect(run.results.map((r) => r.implementationId)).toEqual([b])
})

test('scope identity includes the owner of a shared file', async (): Promise<void> => {
  const shared = { kind: 'file', workspaceId: workspace.id, relativePath: 'readme' } as const
  const data = result(a, { ...shared, projectId: scope.projectId })
  expect((await engine(returns(data)).run({ ...request, scopes: [shared] })).diagnostics[0]?.code).toBe(
    'inconsistent-result'
  )
})
test('an orphaned assessment is rejected before duplicate checks across results', async (): Promise<void> => {
  const bad = {
    ...pure,
    assessment: { ...assessment, implementationId: b, evidenceIds: finding.evidenceIds }
  }
  const run = await engine(returns(pure), returns(bad, b)).run(multiple)
  expect(run.results.map((r) => r.implementationId)).toEqual([a])
  expect(run.diagnostics.map((d) => d.code)).toEqual(['orphan-reference'])
})
test('only result-local evidence can support findings', async (): Promise<void> => {
  const bad = {
    ...result(b),
    findings: result(b).findings.map((f) => ({ ...f, evidenceIds: assessment.evidenceIds }))
  }
  const run = await engine(returns(pure), returns(bad, b)).run(multiple)
  expect(run.results.map((r) => r.implementationId)).toEqual([a])
  expect(run.diagnostics[0]?.code).toBe('orphan-reference')
})

const rules = { policyId: policy.id, policyVersion: policy.version }
test.each([
  ['same policy', rules, 'compliant', 'present', true],
  ['another policy', { ...rules, policyId: checksPolicy }, 'compliant', 'present', false],
  ['another version', { ...rules, policyVersion: '2.0.0' }, 'compliant', 'present', false],
  ['unknown', rules, 'unknown', 'present', false],
  ['not applicable', rules, 'not-applicable', 'present', false],
  ['agreement', rules, 'noncompliant', 'present', false],
  ['both contradictions', rules, 'compliant', 'missing', true]
] as const)(
  'policy conflict detection for %s',
  async (_label, reference, policyCompliance, availability, conflict): Promise<void> => {
    const other = result(b).result
    const data = {
      ...other,
      assessment: { ...other.assessment, policy: reference, policyCompliance, availability }
    }
    const run = await engine(returns(data, b), returns(pure)).run(multiple)
    expect(run.results.map((entry) => [entry.implementationId, entry.result])).toEqual([
      [a, pure],
      [b, data]
    ])
    expect(run.diagnostics).toEqual(
      conflict
        ? [a, b].map((implementationId) => ({
            scope,
            capabilityId: capability.id,
            implementationId,
            phase: 'consolidation',
            code: 'conflicting-results'
          }))
        : []
    )
  }
)
