// SPDX-License-Identifier: MPL-2.0
import type {
  ApplicabilityResult, AssessmentContext, AssessmentResult, CapabilityId, ImplementationId, Finding
} from './data.js'

export interface CapabilityImplementation {
  readonly id: ImplementationId
  readonly capabilityId: CapabilityId
  readonly supports: (context: AssessmentContext) => boolean | 'unknown'
  readonly applicability: (context: AssessmentContext) => ApplicabilityResult
  readonly assess: (context: AssessmentContext) => Promise<AssessmentResult | CapabilityExecutionResult>
}

// In-memory return only. Each component retains its own v1 wire shape.
export interface CapabilityExecutionResult {
  readonly result: AssessmentResult
  readonly findings: readonly Finding[]
}
