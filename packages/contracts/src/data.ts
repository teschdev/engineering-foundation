// SPDX-License-Identifier: MPL-2.0
import type * as Data from './domain.generated.js'

type Immutable<T> = T extends string ? T
  : T extends (infer Item)[] ? ReadonlyArray<Immutable<Item>>
  : { readonly [Key in keyof T]: Immutable<T[Key]> }

export type Applicability = Immutable<Data.Applicability>
export type ApplicabilityResult = Immutable<Data.ApplicabilityResult>
export type Assessment = Immutable<Data.Assessment>
export type AssessmentContext = Immutable<Data.AssessmentContext>
export type AssessmentError = Immutable<Data.AssessmentError>
export type AssessmentResult = Immutable<Data.AssessmentResult>
export type AssessmentScope = Immutable<Data.AssessmentScope>
export type AssessmentStatus = Immutable<Data.AssessmentStatus>
export type Assurance = Immutable<Data.Assurance>
export type Availability = Immutable<Data.Availability>
export type CapabilityDefinition = Immutable<Data.CapabilityDefinition>
export type CapabilityId = Immutable<Data.CapabilityId>
export type ControlHealth = Immutable<Data.ControlHealth>
export type DomainDocument = Immutable<Data.DomainDocument>
export type EngineeringLayer = Immutable<Data.EngineeringLayer>
export type Evidence = Immutable<Data.Evidence>
export type EvidenceId = Immutable<Data.EvidenceId>
export type EvidenceType = Immutable<Data.EvidenceType>
export type ExecutionOutcome = Immutable<Data.ExecutionOutcome>
export type Finding = Immutable<Data.Finding>
export type FindingCategory = Immutable<Data.FindingCategory>
export type FindingId = Immutable<Data.FindingId>
export type FindingSeverity = Immutable<Data.FindingSeverity>
export type ImplementationId = Immutable<Data.ImplementationId>
export type JsonObject = Immutable<Data.JsonObject>
export type JsonValue = Immutable<Data.JsonValue>
export type ModuleId = Immutable<Data.ModuleId>
export type Policy = Immutable<Data.Policy>
export type PolicyCompliance = Immutable<Data.PolicyCompliance>
export type PolicyId = Immutable<Data.PolicyId>
export type PolicyReference = Immutable<Data.PolicyReference>
export type PolicyRequirement = Immutable<Data.PolicyRequirement>
export type Project = Immutable<Data.Project>
export type ProjectId = Immutable<Data.ProjectId>
export type ProjectRelationship = Immutable<Data.ProjectRelationship>
export type Technology = Immutable<Data.Technology>
export type TechnologyVersion = Immutable<Data.TechnologyVersion>
export type Workspace = Immutable<Data.Workspace>
export type WorkspaceId = Immutable<Data.WorkspaceId>
export type EvaluationId = Immutable<Data.EvaluationId>
export type GapId = Immutable<Data.GapId>
export type RecommendationId = Immutable<Data.RecommendationId>
export type PlanId = Immutable<Data.PlanId>
export type PolicyDefinition = Immutable<Data.PolicyDefinition>
export type PolicyEvaluation = Immutable<Data.PolicyEvaluation>
export type Gap = Immutable<Data.Gap>
export type ChangeRecommendation = Immutable<Data.ChangeRecommendation>
export type ChangePlan = Immutable<Data.ChangePlan>
export type PlanningResult = Immutable<Data.PlanningResult>
export type PlanningDocument = Immutable<Data.PlanningDocument>
