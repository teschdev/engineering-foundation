// SPDX-License-Identifier: MPL-2.0
import type {
  Assessment, CapabilityImplementation, CapabilityDefinition, EvidenceId, ProjectId,
  Workspace, AssessmentScope, ExecutionOutcome, JsonValue
} from '../../packages/contracts/src/index.js'

declare const project: ProjectId
declare const workspace: Workspace
declare const assessment: Omit<Assessment, 'applicabilityReason'>
declare const definition: CapabilityDefinition
declare const implementations: readonly [CapabilityImplementation, CapabilityImplementation]
export const ids: readonly CapabilityDefinition['id'][] = [
  definition.id, ...implementations.map(implementation => implementation.capabilityId)
]
// @ts-expect-error Project IDs cannot identify evidence.
export const wrongId: EvidenceId = project
// @ts-expect-error Project scope needs the owning workspace.
export const incomplete: AssessmentScope = { kind: 'project', projectId: project }
// @ts-expect-error Completion and execution are independent dimensions.
export const wrongOutcome: ExecutionOutcome = assessment.status
// @ts-expect-error Assessment of non-applicability needs a reason.
export const unjustified: Assessment = { ...assessment, applicability: 'not-applicable' }
// @ts-expect-error Public collections are immutable.
workspace.projects.push()
// @ts-expect-error Behavior cannot be serialized as JSON.
export const invalidPayload: JsonValue = implementations[0].assess
