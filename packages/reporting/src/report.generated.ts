// SPDX-License-Identifier: MPL-2.0
// Generated from schemas/v1/report.schema.json. Do not edit.
import type * as Domain from '@eft/contracts'

export type ReportDocument = Detect | Audit | Plan

export interface Detect {
  schemaVersion: '1.0.0'
  toolVersion: string
  operationStatus: 'completed' | 'partial'
  target: {
    root: '.'
  }
  limitations: string[]
  selection: {
    execution: 'full'
    presentation: 'full'
  }
  command: 'detect'
  /**
   * @maxItems 0
   */
  diagnostics: []
  result:
    | {
        recognition: 'recognized'
        workspace: Domain.Workspace
      }
    | {
        recognition: 'unrecognized' | 'inconclusive'
      }
}
export interface Audit {
  schemaVersion: '1.0.0'
  toolVersion: string
  operationStatus: 'completed' | 'partial'
  target: {
    root: '.'
  }
  limitations: string[]
  selection: {
    execution: 'full'
    presentation: 'partial' | 'full'
    layer?: number
    capability?: Domain.CapabilityId
    project?: Domain.ProjectId
  }
  policy: Domain.PolicyReference
  diagnostics: Diagnostic[]
  command: 'audit'
  result: {
    workspace: Domain.Workspace
    catalog: Capability[]
    resolutions: Resolution[]
    executions: Execution[]
    summary: Summary
    evaluations: Domain.PolicyEvaluation[]
  }
}
export interface Diagnostic {
  scope: Domain.AssessmentScope
  capabilityId: Domain.CapabilityId
  code: string
  phase: 'resolution' | 'execution' | 'validation' | 'consolidation'
  implementationId?: Domain.ImplementationId
}
export interface Capability {
  id: Domain.CapabilityId
  name: string
  layer: Domain.EngineeringLayer
  number: number
}
export interface Resolution {
  scope: Domain.AssessmentScope
  capabilityId: Domain.CapabilityId
  selected: Domain.ImplementationId[]
  reason?: string
  candidates: {
    implementationId: Domain.ImplementationId
    compatibility: boolean | ('unknown' | 'error')
    applicability?: Domain.ApplicabilityResult
  }[]
}
export interface Execution {
  scope: Domain.AssessmentScope
  capabilityId: Domain.CapabilityId
  implementationId: Domain.ImplementationId
  assessment: Domain.Assessment
  evidence: Domain.Evidence[]
  findings: Domain.Finding[]
}
export interface Summary {
  assessments: Count
  decisions: Count
  targets: Count
  diagnostics: Count
  findings: Count
  partialAssessments: number
  withoutAssessment: number
  compliance: {
    compliant: number
    noncompliant: number
    unknown: number
    'not-applicable': number
  }
}
export interface Count {
  available: number
  presented: number
  omitted: number
}
export interface Plan {
  schemaVersion: '1.0.0'
  toolVersion: string
  operationStatus: 'completed' | 'partial'
  target: {
    root: '.'
  }
  limitations: string[]
  selection: {
    execution: 'full'
    presentation: 'full'
  }
  policy: Domain.PolicyReference
  diagnostics: Diagnostic[]
  command: 'plan'
  result: {
    workspace: Domain.Workspace
    catalog: Capability[]
    resolutions: Resolution[]
    executions: Execution[]
    summary: Summary
    document: Domain.PlanningDocument
  }
}
