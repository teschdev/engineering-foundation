// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import type {
  AssessmentContext,
  AssessmentResult,
  CapabilityImplementation,
  CapabilityExecutionResult,
  ImplementationId,
  EvidenceId,
  FindingId,
  AssessmentScope,
  CapabilityId,
  Assessment
} from '../../packages/contracts/src/index.js'
import {
  createAssessmentEngine,
  type AssessmentEngine,
  type AssessmentValidators
} from '../../packages/core/src/index.js'
import { workspace, capability, scope, assessment, evidence, finding } from '../contracts/fixtures.js'

const ajv = new Ajv2020({ strict: true })
ajv.addSchema(JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')))
function guard<T>(name: string): (value: unknown) => value is T {
  return ajv.compile<T>({ $ref: 'urn:eft:domain:v1#/$defs/' + name })
}
export const validation: AssessmentValidators = {
  isDefinition: guard('CapabilityDefinition'),
  isContext: guard('AssessmentContext'),
  isCapabilityId: guard('CapabilityId'),
  isImplementationId: guard('ImplementationId'),
  isApplicabilityResult: guard('ApplicabilityResult'),
  isResult: guard('AssessmentResult'),
  isFinding: guard('Finding')
}
function checked<T>(validate: (data: unknown) => data is T, value: unknown): T {
  if (!validate(value)) throw new Error('Invalid fixture')
  return value
}
export const a = checked(validation.isImplementationId, 'a')
export const b = checked(validation.isImplementationId, 'b')
export const c = checked(validation.isImplementationId, 'c')
export const request = { workspace, scopes: [scope] }
export const selection = { capabilityId: capability.id, scope, implementationIds: [a, b] }
export const multiple = { ...request, selections: [selection] }
export function result(
  implementationId: ImplementationId = a,
  target: AssessmentScope = scope,
  capabilityId: CapabilityId = capability.id
): CapabilityExecutionResult {
  const suffix = JSON.stringify([implementationId, target, capabilityId])
  const id = checked(guard<EvidenceId>('EvidenceId'), suffix)
  const common = { scope: target, capabilityId }
  return {
    result: {
      assessment: { ...assessment, ...common, implementationId, evidenceIds: [id] },
      evidence: [{ ...evidence, ...common, id }]
    },
    findings: [
      { ...finding, ...common, id: checked(guard<FindingId>('FindingId'), suffix), evidenceIds: [id] }
    ]
  }
}
export function implementation(
  id: ImplementationId = a,
  changes: Partial<CapabilityImplementation> = {}
): CapabilityImplementation {
  return {
    id,
    capabilityId: capability.id,
    supports: (): boolean => true,
    applicability: () => ({ applicability: 'applicable', limitations: [] }),
    assess: async (context: AssessmentContext): Promise<CapabilityExecutionResult> =>
      result(id, context.scope, changes.capabilityId),
    ...changes
  }
}
export function engine(...entries: CapabilityImplementation[]): AssessmentEngine {
  return createAssessmentEngine([capability], entries, validation)
}
export function returns(
  data: AssessmentResult | CapabilityExecutionResult,
  id: ImplementationId = a
): CapabilityImplementation {
  return implementation(id, { assess: async () => data })
}
export function observed(changes: Partial<Omit<Assessment, 'applicability'>>): AssessmentResult {
  const base = result().result
  return { ...base, assessment: { ...base.assessment, ...changes } }
}
