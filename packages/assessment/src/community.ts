// SPDX-License-Identifier: MPL-2.0
import type { Policy, PolicyDefinition, PolicyEvaluation, AssessmentScope, Workspace } from '@eft/contracts'
import { evaluatePolicy, safeInput, type AssessmentRun, type PolicySupport } from '@eft/core'
import { canonical } from './canonical.js'
import { official } from './catalog.js'
import { domainGuards } from './guards.js'
import { inspect } from './properties.js'

type Row = readonly [
  id: string,
  level: Policy['requirement'],
  assurance: Policy['expectedAssurance'],
  placement: 'local' | 'shared',
  parameters?: Record<string, boolean>
]
const rows: readonly Row[] = [
  ['architecture.circular-dependencies', 'recommended', 'verified', 'local', { allowCycles: false }],
  [
    'architecture.module-boundaries',
    'optional',
    'configured',
    'local',
    { respectDeclaredRestrictions: true }
  ],
  ['architecture.structural-consistency', 'optional', 'configured', 'local'],
  ['angular.compatibility', 'required', 'verified', 'local', { requireCompatibleVersions: true }],
  ['quality.lint', 'required', 'configured', 'local'],
  ['quality.type-safety', 'required', 'verified', 'local', { strictNullChecks: true, noImplicitAny: true }],
  ['angular.template-type-safety', 'recommended', 'verified', 'local', { strictTemplates: true }],
  ['quality.unit-tests', 'required', 'configured', 'local'],
  ['quality.test-coverage', 'recommended', 'configured', 'local'],
  ['verification.build', 'required', 'configured', 'local'],
  ['verification.ci', 'required', 'configured', 'shared'],
  ['verification.security', 'recommended', 'configured', 'shared'],
  ['verification.required-checks', 'recommended', 'enforced', 'shared'],
  ['documentation.architecture', 'recommended', 'configured', 'shared'],
  ['documentation.agent-instructions', 'optional', 'configured', 'shared'],
  ['documentation.engineering-rules', 'recommended', 'configured', 'shared']
]
function supports(rule: Policy): boolean {
  const check = official.find((c) => c.id === rule.capabilityId)
  if (!check || !(rule.scope.kind === 'workspace' || (rule.scope.kind === 'project' && !check.workspaceOnly)))
    return false
  const parameters = rows.find(([id]) => id === rule.capabilityId)?.[4] ?? {}
  for (const [name, value] of Object.entries(rule.parameters)) {
    if (typeof value !== 'boolean') return false
    if (['requireHealthyControl', 'requireSuccessfulExecution'].includes(name)) {
      if (
        !value ||
        ![
          'quality.lint',
          'quality.unit-tests',
          'verification.build',
          'verification.ci',
          'verification.security'
        ].includes(rule.capabilityId)
      )
        return false
    } else if (
      !Object.hasOwn(parameters, name) ||
      (!['strictNullChecks', 'noImplicitAny', 'strictTemplates'].includes(name) && value !== parameters[name])
    )
      return false
  }
  return true
}

export interface PolicyEvaluator {
  community: (workspace: Workspace) => PolicyDefinition
  evaluate: (workspace: Workspace, run: AssessmentRun, definition: unknown) => readonly PolicyEvaluation[]
}
export interface ProtectionSnapshot {
  readonly revision: string
  readonly observedAt: string
}
export function createPolicyEvaluator(schema: object, snapshot?: ProtectionSnapshot): PolicyEvaluator {
  const { guard, validators } = domainGuards(schema)
  const workspaceGuard = guard<Workspace>('Workspace')
  const support: PolicySupport = {
    validators,
    definition: guard('PolicyDefinition'),
    evaluationId: guard('EvaluationId'),
    historicalAbsence: (f) => {
      if (
        !snapshot ||
        f.capabilityId !== 'verification.required-checks' ||
        f.type !== 'external-state' ||
        f.description !== 'historical-protection' ||
        f.source !== 'supplied-branch-observation' ||
        f.payload?.branch !== 'main' ||
        f.payload.revision !== snapshot.revision ||
        f.observedAt !== snapshot.observedAt ||
        !/^([a-f0-9]{40})$/.test(snapshot.revision) ||
        !Number.isFinite(Date.parse(snapshot.observedAt)) ||
        f.payload.protectedBranch !== false ||
        f.payload.requiredChecks !== 0
      )
        return
      return 'historical-only ' + snapshot.revision + ' ' + snapshot.observedAt
    },
    supports,
    inspect,
    known: (id, implementation) =>
      official.some(
        (c) => c.id === id && (implementation === undefined || implementation === c.adapter + '.' + id)
      )
  }
  function community(workspace: Workspace): PolicyDefinition {
    safeInput(workspace)
    if (!workspaceGuard(workspace) || workspace.projects.length > 128) throw Error('invalid-workspace')
    const shared: AssessmentScope = { kind: 'workspace', workspaceId: workspace.id }
    const local: AssessmentScope[] = workspace.projects
      .map((p) => p.id)
      .sort()
      .map((projectId) => ({ kind: 'project', workspaceId: workspace.id, projectId }))
    const version = '0.1.0'
    const requirements = rows.flatMap(
      ([capabilityId, requirement, expectedAssurance, placement, parameters]) =>
        (placement === 'shared' || !local.length ? [shared] : local).map((scope) => ({
          id: JSON.stringify([
            'community',
            capabilityId,
            scope.kind,
            scope.kind === 'project' ? scope.projectId : null
          ]),
          version,
          scope,
          capabilityId,
          requirement,
          expectedAssurance,
          parameters: { ...parameters }
        }))
    )
    const definition = {
      reference: { policyId: 'eft.community', policyVersion: version },
      name: 'Engineering Foundation Community',
      origin: 'official',
      description: 'Passive engineering foundations',
      requirements
    }
    if (!support.definition(definition)) throw Error('invalid-community')
    return definition
  }
  return {
    community,
    evaluate(workspace, run, definition): readonly PolicyEvaluation[] {
      safeInput(definition)
      if (!support.definition(definition) || definition.requirements.length > official.length * 129)
        throw Error('invalid-policy')
      if (definition.reference.policyId === 'eft.community') {
        const normalize = (p: PolicyDefinition): string =>
          canonical({
            ...p,
            requirements: [...p.requirements].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          })
        if (normalize(definition) !== normalize(community(workspace))) throw Error('community-mismatch')
      }
      return evaluatePolicy(workspace, run, definition, support)
    }
  }
}
