// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { test, expect } from 'vitest'
import { domainGuards } from '../../packages/assessment/src/guards.js'
import {
  evaluatePolicy,
  type PolicySupport,
  type AssessmentRun,
  type Execution
} from '../../packages/core/src/index.js'
import type { Policy, Assessment, Evidence, PolicyEvaluation } from '../../packages/contracts/src/index.js'
import {
  workspace,
  policy,
  scope,
  assessment,
  evidence,
  implementationIds,
  finding,
  secondProject
} from '../contracts/fixtures.js'

const { validators, guard } = domainGuards(JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')))
const support: PolicySupport = {
  validators,
  definition: guard('PolicyDefinition'),
  evaluationId: guard('EvaluationId'),
  known: (id) => id === policy.capabilityId,
  supports: () => true,
  inspect: () => []
}
const implementationId = implementationIds[0]
if (!implementationId) throw Error()
const target = { scope, capabilityId: policy.capabilityId }
const fact: Evidence = { ...evidence, type: 'static-analysis', limitations: [], payload: { absent: true } }
const entry: Execution = {
  ...target,
  implementationId,
  result: {
    assessment: { ...assessment, implementationId, availability: 'missing', assurance: 'none' },
    evidence: [fact]
  },
  findings: [finding]
}
const resolution = {
  ...target,
  candidates: [
    { implementationId, compatibility: true, applicability: { applicability: 'applicable', limitations: [] } }
  ],
  selected: [implementationId]
} as const
const run: AssessmentRun = {
  workspaceId: workspace.id,
  scopes: [scope],
  capabilityIds: [policy.capabilityId],
  resolutions: [resolution],
  results: [entry],
  diagnostics: []
}
const definition = {
  name: 'Fixture',
  description: 'Fixture',
  origin: 'test',
  reference: { policyId: policy.id, policyVersion: policy.version },
  requirements: [policy]
}
function decide(
  rule: Partial<Policy> = {},
  a: Partial<
    Pick<Assessment, 'availability' | 'assurance' | 'status' | 'controlHealth' | 'executionOutcome'>
  > = {},
  facts: Evidence[] = [fact]
): PolicyEvaluation | undefined {
  const result = { assessment: { ...entry.result.assessment, ...a }, evidence: facts }
  return evaluatePolicy(
    workspace,
    { ...run, results: [{ ...entry, result }] },
    { ...definition, requirements: [{ ...policy, ...rule }] },
    support
  )[0]
}
test.each([
  ['required', 'noncompliant'],
  ['recommended', 'noncompliant'],
  ['optional', 'compliant'],
  ['disabled', 'not-applicable']
] as const)('proven absence for %s', (requirement, expected) => {
  expect(decide({ requirement })?.compliance).toBe(expected)
})
test('unsupported absence, error and missing assessment remain unknown', () => {
  expect(decide({}, {}, [{ ...fact, payload: {} }])?.compliance).toBe('unknown')
  expect(decide({}, { status: 'error' })?.compliance).toBe('unknown')
  expect(evaluatePolicy(workspace, { ...run, results: [] }, definition, support)[0]?.reasons).toEqual([
    'assessment'
  ])
})
test('resolution distinguishes outside scope from uncertain applicability', () => {
  for (const applicability of ['not-applicable', 'unknown'] as const) {
    const r = {
      ...resolution,
      selected: [],
      reason: applicability === 'unknown' ? ('applicability-unknown' as const) : ('not-applicable' as const),
      candidates: [
        {
          implementationId,
          compatibility: true,
          applicability: { applicability, applicabilityReason: 'context', limitations: [] }
        }
      ]
    }
    expect(
      evaluatePolicy(workspace, { ...run, results: [], resolutions: [r] }, definition, support)[0]?.compliance
    ).toBe(applicability)
  }
})
test('current external facts distinguish mandatory, absent and historical enforcement', () => {
  const rule = { expectedAssurance: 'enforced' } as const
  const a = { availability: 'present', assurance: 'configured' } as const
  const external: Evidence = {
    ...fact,
    type: 'external-state',
    description: 'mandatory-blocking',
    payload: { mandatory: false, current: true }
  }
  expect(decide(rule, a, [external])?.compliance).toBe('noncompliant')
  expect(decide(rule, a, [{ ...external, payload: { mandatory: false, current: false } }])?.compliance).toBe(
    'unknown'
  )
  expect(
    decide(rule, { ...a, assurance: 'enforced' }, [
      { ...external, payload: { mandatory: true, current: true } }
    ])?.compliance
  ).toBe('compliant')
})
test.each([
  ['healthy', 'fail', 'execution'],
  ['failed', 'pass', 'health'],
  ['healthy', 'not-run', 'verification'],
  ['healthy', 'pass', 'satisfied']
] as const)('separate %s from %s', (health, outcome, reason) => {
  const rule = {
    expectedAssurance: 'configured',
    parameters: { requireHealthyControl: true, requireSuccessfulExecution: true }
  } as const
  const a = {
    availability: 'present',
    assurance: 'configured',
    controlHealth: health,
    executionOutcome: outcome
  } as const
  expect(
    decide(rule, a, [{ ...fact, type: 'test-result', payload: { current: true, health, outcome } }])?.reasons
  ).toEqual([reason])
})
test('reject another project, orphan finding, duplicate result and duplicate rule', () => {
  const wrong = { ...fact, scope: { ...scope, projectId: secondProject.id } }
  for (const invalid of [
    [{ ...entry, result: { ...entry.result, evidence: [wrong] } }],
    [{ ...entry, result: { assessment: { ...entry.result.assessment, evidenceIds: [] }, evidence: [] } }],
    [entry, entry]
  ]) {
    expect(() => evaluatePolicy(workspace, { ...run, results: invalid }, definition, support)).toThrow()
  }
  expect(() =>
    evaluatePolicy(
      workspace,
      run,
      { ...definition, requirements: [policy, { ...policy, requirement: 'disabled' }] },
      support
    )
  ).toThrow('duplicate-requirement')
})
test('unknown availability is not a missing control and presence needs scoped evidence', () => {
  expect(
    decide({ expectedAssurance: 'configured' }, { availability: 'unknown', assurance: 'unknown' }, [
      { ...fact, payload: {} }
    ])?.compliance
  ).toBe('unknown')
  expect(
    decide({ expectedAssurance: 'configured' }, { availability: 'present', assurance: 'configured' }, [
      { ...fact, type: 'human-confirmation' }
    ])?.compliance
  ).toBe('unknown')
})
test('diagnosed conflict cannot select favorable observations', () => {
  const output = evaluatePolicy(
    workspace,
    { ...run, diagnostics: [{ ...target, phase: 'consolidation', code: 'conflicting-results' }] },
    definition,
    support
  )
  expect(output[0]?.compliance).toBe('unknown')
  expect(output[0]?.reasons).toEqual(['conflict'])
})
