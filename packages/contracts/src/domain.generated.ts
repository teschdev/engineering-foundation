// SPDX-License-Identifier: MPL-2.0
// Generated from schemas/v1/domain.schema.json. Do not edit.

/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "WorkspaceId".
 */
export type WorkspaceId = string & {readonly __brand: 'WorkspaceId'}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "ProjectId".
 */
export type ProjectId = string & {readonly __brand: 'ProjectId'}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "TechnologyVersion".
 */
export type TechnologyVersion =
  | {
      state: 'known'
      value: string
      source: string
    }
  | {
      state: 'unknown'
      source?: string
    }
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "JsonValue".
 */
export type JsonValue = string | boolean | number | null | JsonObject | JsonValue[]
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "AssessmentScope".
 */
export type AssessmentScope =
  | {
      kind: 'workspace'
      workspaceId: WorkspaceId
    }
  | {
      kind: 'project'
      workspaceId: WorkspaceId
      projectId: ProjectId
    }
  | {
      kind: 'module'
      workspaceId: WorkspaceId
      projectId: ProjectId
      moduleId: ModuleId
    }
  | {
      kind: 'file'
      workspaceId: WorkspaceId
      relativePath: string
      projectId?: ProjectId
    }
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "ModuleId".
 */
export type ModuleId = string & {readonly __brand: 'ModuleId'}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "CapabilityId".
 */
export type CapabilityId = string & {readonly __brand: 'CapabilityId'}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "EngineeringLayer".
 */
export type EngineeringLayer = 'code-architecture' | 'lint-types-tests' | 'verification' | 'text-instructions'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "PolicyId".
 */
export type PolicyId = string & {readonly __brand: 'PolicyId'}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "PolicyRequirement".
 */
export type PolicyRequirement = 'required' | 'recommended' | 'optional' | 'disabled'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "Assessment".
 */
export type Assessment =
  | {
      capabilityId: CapabilityId
      scope: AssessmentScope
      evidenceIds: EvidenceId[]
      policy?: PolicyReference
      limitations: string[]
      implementationId?: ImplementationId
      availability: Availability
      assurance: Assurance
      controlHealth: ControlHealth
      executionOutcome: ExecutionOutcome
      policyCompliance: PolicyCompliance
      status: AssessmentStatus
      errors?: AssessmentError[]
      applicability: 'applicable' | 'unknown'
      applicabilityReason?: string
    }
  | {
      capabilityId: CapabilityId
      scope: AssessmentScope
      evidenceIds: EvidenceId[]
      policy?: PolicyReference
      limitations: string[]
      implementationId?: ImplementationId
      availability: Availability
      assurance: Assurance
      controlHealth: ControlHealth
      executionOutcome: ExecutionOutcome
      policyCompliance: PolicyCompliance
      status: AssessmentStatus
      errors?: AssessmentError[]
      applicability: 'not-applicable'
      applicabilityReason: string
    }
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "EvidenceId".
 */
export type EvidenceId = string & {readonly __brand: 'EvidenceId'}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "ImplementationId".
 */
export type ImplementationId = string & {readonly __brand: 'ImplementationId'}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "Availability".
 */
export type Availability = 'present' | 'missing' | 'unknown'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "Assurance".
 */
export type Assurance = 'none' | 'configured' | 'verified' | 'enforced' | 'unknown'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "ControlHealth".
 */
export type ControlHealth = 'healthy' | 'degraded' | 'failed' | 'unknown'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "ExecutionOutcome".
 */
export type ExecutionOutcome = 'pass' | 'fail' | 'skipped' | 'error' | 'not-run'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "PolicyCompliance".
 */
export type PolicyCompliance = 'compliant' | 'noncompliant' | 'unknown' | 'not-applicable'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "AssessmentStatus".
 */
export type AssessmentStatus = 'completed' | 'partial' | 'not-assessed' | 'error'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "EvidenceType".
 */
export type EvidenceType =
  | 'file'
  | 'configuration'
  | 'static-analysis'
  | 'command-execution'
  | 'test-result'
  | 'ci-configuration'
  | 'external-state'
  | 'human-confirmation'
  | 'ai-analysis'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "FindingId".
 */
export type FindingId = string & {readonly __brand: 'FindingId'}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "FindingSeverity".
 */
export type FindingSeverity = 'info' | 'low' | 'medium' | 'high' | 'critical'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "FindingCategory".
 */
export type FindingCategory =
  | 'violation'
  | 'missing-control'
  | 'control-failure'
  | 'insufficient-evidence'
  | 'risk'
  | 'improvement'
  | 'assessment-error'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "ApplicabilityResult".
 */
export type ApplicabilityResult =
  | {
      limitations: string[]
      applicability: 'applicable' | 'unknown'
      applicabilityReason?: string
    }
  | {
      limitations: string[]
      applicability: 'not-applicable'
      applicabilityReason: string
    }
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "Applicability".
 */
export type Applicability = 'applicable' | 'not-applicable' | 'unknown'
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "EvaluationId".
 */
export type EvaluationId = string & {readonly __brand: 'EvaluationId'}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "GapId".
 */
export type GapId = string & {readonly __brand: 'GapId'}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "RecommendationId".
 */
export type RecommendationId = string & {readonly __brand: 'RecommendationId'}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "PlanId".
 */
export type PlanId = string & {readonly __brand: 'PlanId'}

export interface DomainDocument {
  schemaVersion: '1'
  data:
    | Workspace
    | Project
    | Technology
    | AssessmentScope
    | CapabilityDefinition
    | Policy
    | Assessment
    | Evidence
    | Finding
    | AssessmentContext
    | AssessmentResult
    | ApplicabilityResult
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "Workspace".
 */
export interface Workspace {
  id: WorkspaceId
  name: string
  location: string
  projects: Project[]
  technologies: Technology[]
  metadata?: JsonObject
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "Project".
 */
export interface Project {
  id: ProjectId
  name: string
  relativePath: string
  technologies: Technology[]
  relationships: ProjectRelationship[]
  kind?: string
  metadata?: JsonObject
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "Technology".
 */
export interface Technology {
  id: string
  name: string
  category: string
  source: string
  declaredVersion: TechnologyVersion
  resolvedVersion: TechnologyVersion
  installedVersion: TechnologyVersion
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "ProjectRelationship".
 */
export interface ProjectRelationship {
  targetProjectId: ProjectId
  kind: string
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "JsonObject".
 */
export interface JsonObject {
  [k: string]: JsonValue
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "CapabilityDefinition".
 */
export interface CapabilityDefinition {
  id: CapabilityId
  name: string
  description: string
  layer: EngineeringLayer
  category: string
  version: string
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "Policy".
 */
export interface Policy {
  capabilityId: CapabilityId
  scope: AssessmentScope
  id: PolicyId
  version: string
  requirement: PolicyRequirement
  expectedAssurance: 'none' | 'configured' | 'verified' | 'enforced'
  parameters: JsonObject
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "PolicyReference".
 */
export interface PolicyReference {
  policyId: PolicyId
  policyVersion: string
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "AssessmentError".
 */
export interface AssessmentError {
  code: string
  message: string
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "Evidence".
 */
export interface Evidence {
  capabilityId: CapabilityId
  scope: AssessmentScope
  id: EvidenceId
  type: EvidenceType
  source: string
  description: string
  collectedAt: string
  limitations: string[]
  observedAt?: string
  location?: string
  payload?: JsonObject
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "Finding".
 */
export interface Finding {
  capabilityId: CapabilityId
  scope: AssessmentScope
  evidenceIds: EvidenceId[]
  policy?: PolicyReference
  limitations: string[]
  id: FindingId
  code: string
  severity: FindingSeverity
  category: FindingCategory
  description: string
  recommendation?: string
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "AssessmentContext".
 */
export interface AssessmentContext {
  workspace: Workspace
  scope: AssessmentScope
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "AssessmentResult".
 */
export interface AssessmentResult {
  assessment: Assessment
  evidence: Evidence[]
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "PolicyDefinition".
 */
export interface PolicyDefinition {
  reference: PolicyReference
  name: string
  description: string
  origin: string
  /**
   * @minItems 1
   */
  requirements: [Policy, ...Policy[]]
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "PolicyEvaluation".
 */
export interface PolicyEvaluation {
  id: EvaluationId
  policy: PolicyReference
  requirement: Policy
  /**
   * @minItems 0
   */
  implementationIds: ImplementationId[]
  compliance: PolicyCompliance
  /**
   * @minItems 1
   */
  reasons: [
    (
      | 'disabled'
      | 'optional-absent'
      | 'outside-scope'
      | 'satisfied'
      | 'missing'
      | 'configuration'
      | 'enforcement'
      | 'verification'
      | 'evidence'
      | 'assessment'
      | 'conflict'
      | 'execution'
      | 'health'
    ),
    ...(
      | 'disabled'
      | 'optional-absent'
      | 'outside-scope'
      | 'satisfied'
      | 'missing'
      | 'configuration'
      | 'enforcement'
      | 'verification'
      | 'evidence'
      | 'assessment'
      | 'conflict'
      | 'execution'
      | 'health'
    )[]
  ]
  /**
   * @minItems 0
   */
  evidenceIds: EvidenceId[]
  /**
   * @minItems 0
   */
  findingIds: FindingId[]
  /**
   * @minItems 0
   */
  limitations: string[]
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "Gap".
 */
export interface Gap {
  id: GapId
  evaluationId: EvaluationId
  category: 'control' | 'configuration' | 'verification' | 'enforcement' | 'evidence' | 'assessment'
  reason: string
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "ChangeRecommendation".
 */
export interface ChangeRecommendation {
  id: RecommendationId
  scope: AssessmentScope
  /**
   * @minItems 1
   */
  capabilityIds: [CapabilityId, ...CapabilityId[]]
  /**
   * @minItems 1
   */
  gapIds: [GapId, ...GapId[]]
  action: 'investigate' | 'configure' | 'correct' | 'verify' | 'strengthen' | 'document'
  property: string
  guidance: string
  justification: string
  validation: string
  priority: 'high' | 'medium' | 'low' | 'informational'
  priorityReason: string
  /**
   * @minItems 0
   */
  dependencies: RecommendationId[]
  /**
   * @minItems 0
   */
  limitations: string[]
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "ChangePlan".
 */
export interface ChangePlan {
  id: PlanId
  policy: PolicyReference
  workspaceId: WorkspaceId
  /**
   * @minItems 1
   */
  scopes: [AssessmentScope, ...AssessmentScope[]]
  /**
   * @minItems 0
   */
  recommendations: ChangeRecommendation[]
  /**
   * @minItems 0
   */
  limitations: string[]
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "PlanningResult".
 */
export interface PlanningResult {
  /**
   * @minItems 1
   */
  evaluations: [PolicyEvaluation, ...PolicyEvaluation[]]
  /**
   * @minItems 0
   */
  gaps: Gap[]
  plan: ChangePlan
}
/**
 * This interface was referenced by `DomainDocument`'s JSON-Schema
 * via the `definition` "PlanningDocument".
 */
export interface PlanningDocument {
  schemaVersion: '1'
  data: PlanningResult
}
