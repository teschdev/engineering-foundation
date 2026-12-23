// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
import type { Assessment, AssessmentResult, Evidence } from '../../packages/contracts/src/index.js'
import {
  angular, assessment, checks, ci, evidence, finding, scope, unit, validate,
  protectionId, workflowPolicy, checksPolicy
} from './fixtures.js'

const uncertain: Assessment = {
  capabilityId: checks, scope, evidenceIds: [], applicability: 'applicable',
  availability: 'unknown', assurance: 'unknown', controlHealth: 'unknown',
  executionOutcome: 'not-run', policyCompliance: 'unknown', status: 'partial',
  limitations: ['Missing authoritative evidence']
}

function roundTrip(value: Assessment, items: readonly Evidence[] = []): Assessment {
  const data: AssessmentResult = { assessment: value, evidence: items }
  const decoded: unknown = JSON.parse(JSON.stringify({ schemaVersion: '1', data }))
  if (!validate(decoded) || !('assessment' in decoded.data)) throw new Error('Invalid result')
  expect(decoded.data).toStrictEqual(data)
  expect(value.evidenceIds).toEqual(items.map(item => item.id))
  for (const item of items) {
    expect(item.capabilityId).toBe(value.capabilityId)
    expect(item.scope).toEqual(value.scope)
  }
  return decoded.data.assessment
}

test('A healthy lint gate rejects a violation', (): void => {
  const lint = roundTrip(assessment, [evidence])
  expect(lint).toMatchObject({ controlHealth: 'healthy', executionOutcome: 'fail', policyCompliance: 'noncompliant' })
  expect(finding.evidenceIds).toContain(evidence.id)
  expect(finding.policy).toEqual(lint.policy)
})

test('B configured tests have no demonstrated execution', (): void => {
  const config: Evidence = { ...evidence, capabilityId: unit, type: 'configuration',
    description: 'Runner configured', source: 'test config', payload: {} }
  expect(roundTrip({ ...uncertain, capabilityId: unit, evidenceIds: [config.id],
    availability: 'present', assurance: 'configured' }, [config])).toMatchObject({
    executionOutcome: 'not-run', policyCompliance: 'unknown', assurance: 'configured'
  })
})

test('C GOV-001 accepted risk leaves required checks missing despite successful CI', (): void => {
  const run: Evidence = { ...evidence, capabilityId: ci, source: 'Foundation run',
    description: 'Successful CI', payload: { exitCode: 0 } }
  const protection: Evidence = { ...evidence, id: protectionId, capabilityId: checks, type: 'external-state',
    source: 'GOV-001 branch observation', description: 'No required checks', payload: { protected: false } }
  const workflow = roundTrip({ ...assessment, capabilityId: ci,
    policy: { policyId: workflowPolicy, policyVersion: "1.0.0" }, executionOutcome: 'pass' }, [run])
  expect(workflow).toMatchObject({ availability: 'present', assurance: 'verified',
    controlHealth: 'healthy', executionOutcome: 'pass', policyCompliance: 'noncompliant' })
  expect(roundTrip({ ...assessment, capabilityId: checks, evidenceIds: [protectionId],
    policy: { policyId: checksPolicy, policyVersion: "1.0.0" }, availability: 'missing', assurance: 'none',
    controlHealth: 'unknown', executionOutcome: 'not-run' }, [protection])).toMatchObject({
    availability: 'missing', policyCompliance: 'noncompliant'
  })
})

test('D unavailable protection data leaves required checks unknown', (): void => {
  expect(roundTrip(uncertain)).toMatchObject({ availability: 'unknown', policyCompliance: 'unknown' })
})

test('E Angular is not applicable to the Python project', (): void => {
  expect(roundTrip({ ...uncertain, capabilityId: angular, applicability: 'not-applicable',
    applicabilityReason: 'Python only', policyCompliance: 'not-applicable', limitations: [],
    status: 'completed' }).policyCompliance).toBe('not-applicable')
})

test('F an assessment error proves neither control failure nor violation', (): void => {
  expect(roundTrip({ ...uncertain, status: 'error', errors: [{ code: 'READ', message: 'Unavailable' }] }))
    .toMatchObject({ status: 'error', controlHealth: 'unknown', policyCompliance: 'unknown' })
  expect(roundTrip({ ...uncertain, controlHealth: 'failed', executionOutcome: 'error' }))
    .toMatchObject({ status: 'partial', controlHealth: 'failed', policyCompliance: 'unknown' })
})

test.each(['ai-analysis', 'human-confirmation'] as const)('G %s alone leaves enforcement unknown', (type): void => {
  const advisory: Evidence = { ...evidence, capabilityId: checks, type, source: 'Review',
    description: 'Claims checks are mandatory', payload: {} }
  expect(roundTrip({ ...uncertain, evidenceIds: [advisory.id] }, [advisory]).assurance).toBe('unknown')
})
