// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import type {
  Assessment, AssessmentScope, CapabilityDefinition, DomainDocument, Evidence, Finding,
  Policy, Technology, Workspace, WorkspaceId, ProjectId, ModuleId, CapabilityId, EvidenceId, FindingId, PolicyId, ImplementationId
} from '../../packages/contracts/src/index.js'

const ajv = new Ajv2020({ strict: true })
const schema: object = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8'))
export const validate = ajv.compile<DomainDocument>(schema)

// Only introduce branded fixture strings after checking the corresponding definition.
type Identifiers = { WorkspaceId: WorkspaceId, ProjectId: ProjectId, ModuleId: ModuleId,
  CapabilityId: CapabilityId, EvidenceId: EvidenceId, FindingId: FindingId, PolicyId: PolicyId, ImplementationId: ImplementationId }
function id<K extends keyof Identifiers>(name: K, input: unknown): Identifiers[K] {
  const check = ajv.compile<Identifiers[K]>({ $ref: 'urn:eft:domain:v1#/$defs/' + name })
  if (!check(input)) throw new Error(name)
  return input
}

export const scope: Extract<AssessmentScope, { kind: 'project' }> = {
  kind: 'project', workspaceId: id('WorkspaceId', 'eft'), projectId: id('ProjectId', 'lib')
}
export const moduleId = id('ModuleId', 'main')
export const language: Technology = {
  id: 'python', name: 'Python', category: 'language', source: 'manifest',
  declaredVersion: { state: 'known', value: '>=3', source: 'manifest' },
  installedVersion: { state: 'unknown' }, resolvedVersion: { state: 'unknown' }
}
export const project = {
  id: scope.projectId, name: 'Library', relativePath: 'lib', technologies: [language], relationships: []
}
export const workspace: Workspace = {
  id: scope.workspaceId, name: 'Example', location: '.', projects: [project], technologies: [],
  metadata: { tags: ['example', { internal: true }, null, 2] }
}
export const secondProject = {
  ...project, id: id('ProjectId', 'api'), name: 'API', relativePath: 'api',
  technologies: [{ ...language, id: 'go', name: 'Go', declaredVersion: language.installedVersion }],
  relationships: [{ targetProjectId: project.id, kind: 'uses' }]
}
export const capability: CapabilityDefinition = {
  id: id('CapabilityId', 'quality.lint'), layer: 'lint-types-tests', name: 'Lint',
  category: 'quality', description: 'Check code conventions', version: '1.0.0'
}
export const ci = id('CapabilityId', 'verification.ci')
export const checks = id('CapabilityId', 'verification.required-checks')
export const angular = id('CapabilityId', 'angular.compatibility')
export const unit = id('CapabilityId', 'quality.unit-tests')
export const policy: Policy = {
  id: id('PolicyId', 'rules'), version: '1.0.0', capabilityId: capability.id, scope,
  requirement: 'required', expectedAssurance: 'verified', parameters: {}
}
export const evidence: Evidence = {
  id: id('EvidenceId', 'run'), scope, capabilityId: capability.id, type: 'command-execution',
  source: 'imported lint log', description: 'Violation detected', collectedAt: '2026-12-13T11:00:00Z',
  observedAt: '2026-12-13T10:00:00Z', payload: { exitCode: 1 }, limitations: ['Historical run']
}
export const assessment: Assessment = {
  capabilityId: capability.id, scope, evidenceIds: [evidence.id], limitations: [],
  policy: { policyId: policy.id, policyVersion: policy.version },
  applicability: 'applicable', availability: 'present', assurance: 'verified',
  controlHealth: 'healthy', executionOutcome: 'fail', policyCompliance: 'noncompliant',
  status: 'completed'
}
export const finding: Finding = {
  id: id('FindingId', 'item'), code: 'LINT-001', capabilityId: capability.id, scope,
  category: 'violation', description: 'Convention violated', severity: 'medium',
  evidenceIds: [evidence.id], limitations: [], policy: { policyId: policy.id, policyVersion: policy.version }
}
export const implementationIds = [id('ImplementationId', 'lint-a'), id('ImplementationId', 'lint-b')]
export const protectionId = id('EvidenceId', 'protection')
export const workflowPolicy = id('PolicyId', 'mandatory-ci')
export const checksPolicy = id('PolicyId', 'required-checks')
