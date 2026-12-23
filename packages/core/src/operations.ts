// SPDX-License-Identifier: MPL-2.0
import type {
  ApplicabilityResult,
  AssessmentContext,
  AssessmentResult,
  AssessmentScope,
  CapabilityDefinition,
  CapabilityExecutionResult,
  CapabilityId,
  CapabilityImplementation,
  Finding,
  ImplementationId,
  Workspace,
  WorkspaceId
} from '@eft/contracts'

// Values crossing an implementation boundary cannot be trusted based on static types alone.
type Guard<T> = (value: unknown) => value is T
export interface AssessmentValidators {
  readonly isDefinition: Guard<CapabilityDefinition>
  readonly isCapabilityId: Guard<CapabilityId>
  readonly isImplementationId: Guard<ImplementationId>
  readonly isContext: Guard<AssessmentContext>
  readonly isApplicabilityResult: Guard<ApplicabilityResult>
  readonly isResult: Guard<AssessmentResult>
  readonly isFinding: Guard<Finding>
}

interface Target {
  readonly scope: AssessmentScope
  readonly capabilityId: CapabilityId
}
export interface ImplementationSelection extends Target {
  readonly implementationIds: readonly ImplementationId[]
}
export interface AssessmentRequest {
  readonly workspace: Workspace
  readonly scopes: readonly AssessmentScope[]
  readonly capabilityIds?: readonly CapabilityId[]
  readonly selections?: readonly ImplementationSelection[]
}
export interface Candidate {
  readonly implementationId: ImplementationId
  readonly compatibility: boolean | 'unknown' | 'error'
  readonly applicability?: ApplicabilityResult
}
export interface CapabilityResolution extends Target {
  readonly candidates: readonly Candidate[]
  readonly selected: readonly ImplementationId[]
  readonly reason?: DiagnosticCode
}
export type DiagnosticCode =
  | 'unknown-capability'
  | 'no-implementation'
  | 'invalid-selection'
  | 'unsupported-context'
  | 'compatibility-unknown'
  | 'compatibility-error'
  | 'invalid-compatibility'
  | 'applicability-error'
  | 'invalid-applicability'
  | 'applicability-unknown'
  | 'not-applicable'
  | 'ambiguous-implementation'
  | 'execution-error'
  | 'invalid-result'
  | 'inconsistent-result'
  | 'orphan-reference'
  | 'duplicate-evidence'
  | 'duplicate-finding'
  | 'unsupported-assurance'
  | 'unsupported-compliance'
  | 'conflicting-results'
export interface EngineDiagnostic extends Target {
  readonly implementationId?: ImplementationId
  readonly code: DiagnosticCode
  readonly phase: 'resolution' | 'execution' | 'validation' | 'consolidation'
}
export interface Execution extends Target, CapabilityExecutionResult {
  readonly implementationId: ImplementationId
}
export interface AssessmentRun {
  readonly workspaceId: WorkspaceId
  readonly scopes: readonly AssessmentScope[]
  readonly capabilityIds: readonly CapabilityId[]
  readonly resolutions: readonly CapabilityResolution[]
  readonly results: readonly Execution[]
  readonly diagnostics: readonly EngineDiagnostic[]
}
export interface AssessmentEngine {
  readonly definitions: readonly CapabilityDefinition[]
  readonly implementations: readonly CapabilityImplementation[]
  readonly definition: (id: CapabilityId) => CapabilityDefinition | undefined
  readonly implementation: (id: ImplementationId) => CapabilityImplementation | undefined
  readonly run: (request: AssessmentRequest) => Promise<AssessmentRun>
}
